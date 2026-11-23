// common.js: shared by every AcadTrack page (sign-in, sidebar, top bar, current school year).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { SUPABASE_URL, SUPABASE_ANON_KEY, DEV_EMAIL, DEV_PASSWORD } from './config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
export const $ = (s) => document.querySelector(s);
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ===== roles =====
export const ROLE_KEY = { 'Super Admin': 'super_admin', Admin: 'admin', Registrar: 'registrar', Cashier: 'cashier', Faculty: 'academic_staff' };
export const ROLE_NAME = { super_admin: 'Super Admin', admin: 'Admin', registrar: 'Registrar', cashier: 'Cashier', academic_staff: 'Academic Staff' };
export const PRIORITY = ['super_admin', 'admin', 'registrar', 'cashier', 'academic_staff'];
export const SY = { id: -1, label: '', start: null };   // current school year, filled in by boot()

export const SEARCH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';

// ===== sidebar (follows the AcadTrack "Sidebar Modules by User Role" doc) =====
const DASHBOARD = ['', [['Dashboard', '', 'dashboard.html']]];
const NAV = {
  super_admin: [
    DASHBOARD,
    ['Learners', [['Learner Search', '', 'learner-search.html'], ['All Learners', 'View Only', 'learners.html']]],
    ['School', [['Enrollment', 'View Only', 'enrollment.html'], ['School Forms', 'View Only', 'forms.html'], ['Documents', 'View Only', 'documents.html'], ['Completeness & Alerts', 'School-wide', 'school.html'], ['Reports', 'All Reports', 'reports.html']]],
    ['PEAC', [['PEAC Records', '', 'peac.html'], ['PEAC Access', '', 'peac-access.html']]],
    ['Finance', [['Payments', 'View Only', 'finance.html'], ['Fee Plans', '', 'finance.html'], ['Financial Holds', 'View Only', 'finance.html']]],
    ['Administration', [['Users & Roles', '', 'security.html'], ['Settings', '', 'settings.html'], ['Audit Logs', '', 'security.html']]],
  ],
  admin: [
    DASHBOARD,
    ['Learners', [['Learner Search', '', 'learner-search.html'], ['All Learners', 'View Only', 'learners.html']]],
    ['School', [['Enrollment', 'View Only', 'enrollment.html'], ['School Forms', 'View Only', 'forms.html'], ['Documents', 'Review & View', 'documents.html'], ['Completeness & Alerts', 'School-wide', 'school.html'], ['Reports', 'All Reports', 'reports.html']]],
    ['PEAC', [['PEAC Records', '', 'peac.html']]],
    ['Finance', [['Payments', 'View Only', 'finance.html'], ['Fee Plans', 'View Only', 'finance.html']]],
  ],
  registrar: [
    DASHBOARD,
    ['Learners', [['Learner Search', '', 'learner-search.html'], ['All Learners', '', 'learners.html'], ['Add Learner', '', 'add-learner.html']]],
    ['School', [['Enrollment', '', 'enrollment.html'], ['School Forms', '', 'forms.html'], ['Documents', '', 'documents.html'], ['Completeness & Alerts', 'Per Learner & Worklist', 'school.html'], ['Reports', 'Missing Documents Only', 'reports.html']]],
    ['PEAC', [['PEAC Records', '', 'peac.html'], ['PEAC Access', 'Cashier & Academic Staff Grants', 'peac-access.html']]],
    ['Finance', [['Payments / Transactions', 'View Only', 'finance.html'], ['Fee Plans', 'View Only', 'finance.html'], ['Financial Holds', 'View Only', 'finance.html']]],
  ],
  academic_staff: [
    DASHBOARD,
    ['Learners (Profile View Only)', [['Learner Search', '', 'learner-search.html'], ['Learner Profiles', 'View Only', 'learners.html']]],
  ],
  cashier: [
    DASHBOARD,
    ['Learners (Limited View)', [['Learner Search', '', 'learner-search.html'], ['Learner Profiles', 'Limited View', 'profile.html'], ['Enrollment History', 'Read Only', 'enrollment.html']]],
    ['Finance', [['Payment Queue', '', 'finance.html'], ['Payments & Transactions', '', 'finance.html'], ['Fee Plans', 'View Only', 'finance.html'], ['Financial Holds', 'Manage', 'finance.html']]],
  ],
};

const ICON = {
  Dashboard: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  Learners: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17.5" cy="9" r="2.4"/><path d="M16.5 14.2c2.6.3 4.5 2.4 4.5 5"/>',
  School: '<path d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6M12 5V2"/>',
  PEAC: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  Finance: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>',
  Administration: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
};
const icon = (title) => {
  const k = Object.keys(ICON).find((x) => title.startsWith(x));
  return k ? `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>` : '';
};

export function renderNav(role, ctx) {
  const groups = [...NAV[role]];
  // PEAC (If Granted): Academic Staff and Cashier
  if ((role === 'academic_staff' || role === 'cashier') && ctx.grant) {
    groups.push(['PEAC (If Granted)', [['PEAC Records', ctx.canEditPeac ? 'View & Edit' : 'View Only', 'peac.html']]]);
  }
  const page = location.pathname.split('/').pop() || 'dashboard.html';
  const known = groups.flatMap(([, items]) => items.map((i) => i[2]));
  // Dashboard is highlighted on dashboard.html, or on any page not listed in the sidebar (e.g. index.html)
  const isOn = (h) => h === page || (h === 'dashboard.html' && !known.includes(page));
  const link = ([l, n, h], ic = '') =>
    `<a class="nav ${isOn(h) ? 'on' : ''}" href="${h}">${ic}<span class="t">${esc(l)}</span>${n ? `<small>${esc(n)}</small>` : ''}</a>`;

  $('#nav').innerHTML = groups.map(([title, items]) => {
    if (!title) return items.map((i) => link(i, icon('Dashboard'))).join('');   // Dashboard: plain link
    const open = items.some((i) => i[2] === page) ? ' open' : '';
    return `<details class="dd"${open}><summary class="nav">${icon(title)}<span class="t">${esc(title)}</span></summary>` +
      `<div class="dd-items">${items.map((i) => link(i)).join('')}</div></details>`;
  }).join('');
}


// ===== page shell (sidebar + top bar). Pages draw into #content. =====
function mountShell() {
  document.body.innerHTML = `
  <div class="app" id="app" hidden>
    <aside>
      <div class="brand">
        <img class="logo" src="./assets/acadtrack-logo.png" alt="AcadTrack logo">
        <div><b>AcadTrack</b><small id="roleLabel"></small></div>
      </div>
      <nav id="nav"></nav>
    </aside>
    <main>
      <header class="top">
        <label class="search">${SEARCH_SVG}<input id="globalSearch" type="search" placeholder="Search learners LRN..." aria-label="Search learners"></label>
        <div class="right">
          <select id="roleSwitch" class="btn" hidden aria-label="Switch role"></select>
          <button class="bell" type="button" aria-label="Notifications">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>
          </button>
          <details class="user">
            <summary><span class="avatar" id="avatar"></span><b id="who"></b></summary>
            <div class="menu"><button id="signout" type="button">Sign out</button></div>
          </details>
        </div>
      </header>
      <div class="content" id="content"></div>
    </main>
  </div>`;
  $('#signout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
  $('#globalSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.value.trim()) location.href = 'learner-search.html?q=' + encodeURIComponent(e.target.value.trim());
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.user')) $('.user')?.removeAttribute('open'); });
}

function showLogin(msg = '') {
  document.body.innerHTML = `<p style="padding:40px;font:16px 'Open Sans',sans-serif;color:#9B1C1C">${esc(msg)}</p>`;
}

// PEAC access grant (Academic Staff and Cashier see "PEAC (If Granted)" in the sidebar)
async function loadCtx(me) {
  const ctx = { me, grant: null, canEditPeac: false };
  if (me.role === 'academic_staff' || me.role === 'cashier') {
    const { data } = await sb.from('peac_access_grants').select('access_level').eq('user_id', me.id)
      .is('revoked_at', null).or(`expires_at.is.null,expires_at.gte.${new Date().toISOString()}`).limit(1);
    ctx.grant = data?.[0] ?? null;
    ctx.canEditPeac = ctx.grant?.access_level === 'Edit';
  }
  return ctx;
}

// ===== boot: sign in (dev auto sign-in), check profile and roles, then call render(me, ctx) =====
let timer;
export async function boot(render, { refresh = 0 } = {}) {
  mountShell();
  let { data: { session } } = await sb.auth.getSession();
  if (!session) {
    const r = await sb.auth.signInWithPassword({ email: DEV_EMAIL, password: DEV_PASSWORD });
    if (r.error) return showLogin('Auto sign-in failed: ' + r.error.message);
    session = r.data.session;
  }
  const uid = session.user.id;

  const { data: prof } = await sb.from('profiles').select('user_id,full_name,is_active').eq('user_id', uid).maybeSingle();
  if (!prof) return showLogin('This account has no profile row yet. Add one in the profiles table.');
  if (prof.is_active === false) return showLogin('This account is deactivated.');

  const { data: ur } = await sb.from('user_roles').select('role_id').eq('user_id', uid);
  const { data: rl } = ur?.length ? await sb.from('roles').select('assigned_role').in('role_id', ur.map((r) => r.role_id)) : { data: [] };
  const myRoles = PRIORITY.filter((k) => (rl ?? []).some((r) => ROLE_KEY[r.assigned_role] === k));
  if (!myRoles.length) return showLogin('This account has no role assigned. Add a row in user_roles.');

  const sy = await sb.from('school_years').select('sy_id,yr_label,start_date').eq('is_current', true).maybeSingle();
  Object.assign(SY, { id: sy.data?.sy_id ?? -1, label: sy.data?.yr_label ?? '', start: sy.data?.start_date ?? null });

  $('#app').hidden = false;
  $('#avatar').textContent = prof.full_name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

  const sw = $('#roleSwitch');
  const show = async (role) => {
    const me = { id: uid, full_name: prof.full_name, role };
    $('#roleLabel').textContent = ROLE_NAME[role]; $('#who').textContent = ROLE_NAME[role];
    clearInterval(timer);
    const ctx = await loadCtx(me);
    renderNav(role, ctx);
    await render(me, ctx);
    if (refresh) timer = setInterval(() => render(me, ctx), refresh);
  };
  if (sw && myRoles.length > 1) {
    sw.hidden = false;
    sw.innerHTML = myRoles.map((r) => `<option value="${r}">${ROLE_NAME[r]}</option>`).join('');
    sw.onchange = () => show(sw.value);
  }
  await show(myRoles[0]);
}
