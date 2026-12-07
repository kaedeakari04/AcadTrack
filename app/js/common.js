// common.js: shared by every AcadTrack page (sign-in, sidebar, top bar, current school year).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
export const $ = (s) => document.querySelector(s);
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ===== roles =====
export const ROLE_KEY = { 'Super Admin': 'super_admin', Admin: 'admin', Registrar: 'registrar', Cashier: 'cashier', Faculty: 'academic_staff', 'Academic Staff': 'academic_staff' };
export const ROLE_NAME = { super_admin: 'Super Admin', admin: 'Admin', registrar: 'Registrar', cashier: 'Cashier', academic_staff: 'Academic Staff' };
export const PRIORITY = ['super_admin', 'admin', 'registrar', 'cashier', 'academic_staff'];
// One role per account. Everyone lands on the dashboard except Academic Staff, who land on Learner Search.
export const landing = (role) => (role === 'academic_staff' ? 'learner-search.html' : 'dashboard.html');
export const SY = { id: -1, label: '', start: null };   // current school year, filled in by boot()

// writes a sign-in or sign-out event to audit_logs. Never blocks the page if the write fails.
export async function logAuth(action, uid, detail = null) {
  try { await sb.from('audit_logs').insert({ user_id: uid, action, table_affected: 'auth', record_id: String(uid), old_value: null, new_value: detail }); } catch { /* ignore */ }
}

export const SEARCH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';

// ===== sidebar (follows the AcadTrack "Sidebar Modules by User Role" doc) =====
const DASHBOARD = ['', [['Dashboard', '', 'dashboard.html']]];
const NAV = {
  super_admin: [
    DASHBOARD,
    ['Learners', [['Learner Search', '', 'learner-search.html'], ['All Learners', 'View Only', 'learners.html']]],
    ['School', [['Enrollment', 'View Only', 'enrollment.html'], ['School Forms', 'View Only', 'forms.html'], ['Documents', 'View Only', 'documents.html'], ['Completeness & Alerts', 'School-wide', 'school.html'], ['Reports', 'All Reports', 'reports.html']]],
    ['PEAC', [['PEAC Records', '', 'peac.html'], ['PEAC Access', '', 'peac-access.html']]],
    ['Finance', [['Transactions', '', 'finance.html'], ['Fee Plans', '', 'fee-plans.html'], ['Financial Holds', '', 'financial-holds.html']]],
    ['Administration', [['Users & Roles', '', 'security.html'], ['Settings', '', 'settings.html'], ['Audit Logs', '', 'security.html?tab=audit']]],
  ],
  admin: [
    DASHBOARD,
    ['Learners', [['Learner Search', '', 'learner-search.html'], ['All Learners', 'View Only', 'learners.html']]],
    ['School', [['Enrollment', 'View Only', 'enrollment.html'], ['School Forms', 'View Only', 'forms.html'], ['Documents', 'Review & View', 'documents.html'], ['Completeness & Alerts', 'School-wide', 'school.html'], ['Reports', 'All Reports', 'reports.html'], ['Settings', 'View Only', 'settings.html']]],
    ['PEAC', [['PEAC Records', '', 'peac.html']]],
    ['Finance', [['Payments', 'View Only', 'finance.html'], ['Fee Plans', 'View Only', 'fee-plans.html'], ['Financial Holds', 'View Only', 'financial-holds.html']]],
  ],
  registrar: [
    DASHBOARD,
    ['Learners', [['Learner Search', '', 'learner-search.html'], ['All Learners', '', 'learners.html']]],
    ['School', [['Enrollment', '', 'enrollment.html'], ['School Forms', '', 'forms.html'], ['Documents', '', 'documents.html'], ['Completeness & Alerts', 'Per Learner & Worklist', 'school.html'], ['Reports', 'Missing Documents Only', 'reports.html'], ['Settings', 'View Only', 'settings.html']]],
    ['PEAC', [['PEAC Records', '', 'peac.html'], ['PEAC Access', 'Cashier & Academic Staff Grants', 'peac-access.html']]],
    ['Finance', [['Payments / Transactions', 'View Only', 'finance.html'], ['Fee Plans', 'View Only', 'fee-plans.html'], ['Financial Holds', 'View Only', 'financial-holds.html']]],
  ],
  academic_staff: [
    ['Learners (Profile View Only)', [['Learner Search', '', 'learner-search.html'], ['Learner Profiles', 'View Only', 'learners.html']]],
  ],
  cashier: [
    DASHBOARD,
    ['Learners (Limited View)', [['Learner Search', 'Limited View', 'learner-search.html'], ['Enrollment History', 'Read Only', 'enrollment.html']]],
    ['Finance', [['Payment Queue', '', 'payment-queue.html'], ['Payments & Transactions', '', 'payments.html'], ['Transaction Checking', '', 'checking.html'], ['Fee Plans', 'View Only', 'fee-plans.html'], ['Financial Holds', '', 'holds.html'], ['Withdrawal Payments', '', 'withdrawals.html']]],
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
  const known = groups.flatMap(([, items]) => items.map((i) => i[2].split('?')[0]));
  // Dashboard is highlighted on dashboard.html, or on any page not listed in the sidebar (e.g. index.html)
  const here = page + location.search, auditTab = /[?&]tab=audit/.test(location.search);
  const isOn = (h) => (h.includes('?') ? h === here : h === page && !auditTab && !/[?&]new=1/.test(location.search)) || (h === 'dashboard.html' && !known.includes(page));
  const link = ([l, n, h], ic = '') =>
    `<a class="nav ${isOn(h) ? 'on' : ''}" href="${h}">${ic}<span class="t">${esc(l)}</span>${n ? `<small>${esc(n)}</small>` : ''}</a>`;

  $('#nav').innerHTML = groups.map(([title, items]) => {
    if (!title) return items.map((i) => link(i, icon('Dashboard'))).join('');   // Dashboard: plain link
    const active = items.some((i) => i[2].split('?')[0] === page);
    const open = active ? ' open' : '';
    return `<details class="dd"${open}><summary class="nav${active ? ' grp-on' : ''}">${icon(title)}<span class="t">${esc(title)}</span></summary>` +
      `<div class="dd-items">${items.map((i) => link(i)).join('')}</div></details>`;
  }).join('');
}


// ===== page shell (sidebar + top bar). Pages draw into #content. =====
function mountShell() {
  document.body.innerHTML = `
  <div class="app" id="app" hidden>
    <aside>
      <div class="brand">
        <img class="logo" src="../assets/acadtrack-logo.png" alt="AcadTrack logo">
        <div><b>AcadTrack</b><small id="roleLabel"></small></div>
      </div>
      <nav id="nav"></nav>
      <button class="side-out" id="signoutSide" type="button">
        <svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4M16 17l5-5-5-5M21 12H9"/></svg>
        <span class="t">Sign out</span>
      </button>
    </aside>
    <main>
      <header class="top">
        <label class="search">${SEARCH_SVG}<input id="globalSearch" type="search" placeholder="Search by LRN or name" aria-label="Search learners"></label>
        <div class="right">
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
  const signOut = async () => {
    const { data: { session } } = await sb.auth.getSession();
    if (session) await logAuth('LOGOUT', session.user.id);
    await sb.auth.signOut(); location.replace('index.html?r=out');
  };
  $('#signout').addEventListener('click', signOut);
  $('#signoutSide').addEventListener('click', signOut);
  $('#globalSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.value.trim()) location.href = 'learner-search.html?q=' + encodeURIComponent(e.target.value.trim());
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.user')) $('.user')?.removeAttribute('open'); });
}

// Sends the user back to the sign-in page. `r` is a reason code shown there (see js/login.js).
async function toLogin(r = '') {
  await sb.auth.signOut();
  location.replace('index.html' + (r ? '?r=' + r : ''));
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

// ===== boot: require a session (else go to index.html), check profile and roles, then call render(me, ctx) =====
let timer;
export async function boot(render, { refresh = 0, search = true } = {}) {
  mountShell();
  if (!search) $('#globalSearch').closest('.search').remove();   // learner pages have their own search
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return location.replace('index.html');
  const uid = session.user.id;

  const { data: prof } = await sb.from('profiles').select('user_id,full_name,is_active').eq('user_id', uid).maybeSingle();
  if (!prof) return toLogin('nopr');
  if (prof.is_active === false) return toLogin('off');

  const { data: ur } = await sb.from('user_roles').select('role_id').eq('user_id', uid);
  const { data: rl } = ur?.length ? await sb.from('roles').select('assigned_role').in('role_id', ur.map((r) => r.role_id)) : { data: [] };
  const myRoles = PRIORITY.filter((k) => (rl ?? []).some((r) => ROLE_KEY[r.assigned_role] === k));
  if (!myRoles.length) return toLogin('norole');

  const sy = await sb.from('school_years').select('sy_id,yr_label,start_date').eq('is_current', true).maybeSingle();
  Object.assign(SY, { id: sy.data?.sy_id ?? -1, label: sy.data?.yr_label ?? '', start: sy.data?.start_date ?? null });

  // Academic Staff have no dashboard
  if (myRoles[0] === 'academic_staff' && location.pathname.split('/').pop() === 'dashboard.html') return location.replace(landing('academic_staff'));

  $('#app').hidden = false;
  $('#avatar').textContent = prof.full_name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

  const show = async (role) => {
    const me = { id: uid, full_name: prof.full_name, role };
    $('#roleLabel').textContent = ROLE_NAME[role]; $('#who').textContent = prof.full_name;
    clearInterval(timer);
    const ctx = await loadCtx(me);
    renderNav(role, ctx);
    const safe = async () => { try { await render(me, ctx); } catch (e) { console.error(e); $('#content').innerHTML = `<section class="card"><p class="err">Could not load this page: ${esc(e?.message || e)}</p></section>`; } };
    await safe();
    if (refresh) timer = setInterval(safe, refresh);
  };
  await show(myRoles[0]);   // one role per account (if old data has several, the highest-ranked one is used)
}