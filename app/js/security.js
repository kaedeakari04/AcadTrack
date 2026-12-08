import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { boot, $, esc, ROLE_KEY, ROLE_NAME, PRIORITY, sb } from './common.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { PAGE, kpis, pills, card, table, pager, wire, fmtDate, fetchAll, downloadCsv, audit, deny, fail, clean } from './schoolui.js';
import { modal, opts, tag, peacNo } from './modal.js';


const BLOCKED = [['super_admin', 'registrar'], ['super_admin', 'cashier']];
const clash = (keys) => BLOCKED.find(([a, b]) => keys.includes(a) && keys.includes(b));

const S = { tab: new URLSearchParams(location.search).get('tab') === 'audit' ? 'audit' : 'users',
  q: '', role: '', active: '', page: 0, who: '', action: '', tbl: '', from: '', to: '' };
let me, roles = [], users = [], loaded = false, logs = [];
const opt = { actions: [], tables: [] };

const say = (t) => { const x = String(t ?? '').replace(/_/g, ' ').toLowerCase(); return x.charAt(0).toUpperCase() + x.slice(1); };
// ===== readable audit log wording =====
const ACT = {
  LOGIN: ['Signed in', '{a} signed in.'],
  LOGOUT: ['Signed out', '{a} signed out.'],
  CREATE_USER: ['User added', '{a} added a new user: {t}.'],
  UPDATE_USER: ['User edited', '{a} edited the account of {t}.'],
  ACTIVATE_USER: ['User reactivated', '{a} reactivated the account of {t}.'],
  DEACTIVATE_USER: ['User deactivated', '{a} deactivated the account of {t}.'],
  GRANT_PEAC_ACCESS: ['PEAC access granted', '{a} granted PEAC access to {t}.'],
  UPDATE_PEAC_ACCESS: ['PEAC access changed', '{a} changed the PEAC access of {t}.'],
  REVOKE_PEAC_ACCESS: ['PEAC access revoked', '{a} revoked the PEAC access of {t}.'],
  CREATE_PEAC_RECORD: ['PEAC record created', '{a} created PEAC record {t}.'],
  UPDATE_PEAC_RECORD: ['PEAC record updated', '{a} updated PEAC record {t}.'],
  CREATE_PEAC_ENTRY: ['PEAC file added', '{a} added a file to PEAC record {t}.'],
  UPDATE_PEAC_ENTRY: ['PEAC file replaced', '{a} replaced a PEAC file: {t}.'],
  CREATE_LOGIN_SLIDE: ['Login photo added', '{a} added a photo to the login slideshow.'],
  REPLACE_LOGIN_SLIDE: ['Login photo replaced', '{a} replaced a photo in the login slideshow.'],
  DELETE_LOGIN_SLIDE: ['Login photo deleted', '{a} deleted a photo from the login slideshow.'],
  MOVE_LOGIN_SLIDE: ['Login photo reordered', '{a} changed the order of the login slideshow photos.'],
  SHOW_LOGIN_SLIDE: ['Login photo shown', '{a} made a login slideshow photo visible.'],
  HIDE_LOGIN_SLIDE: ['Login photo hidden', '{a} hid a login slideshow photo.'],
  MOVE_PEAC_ENTRY: ['PEAC file moved', '{a} moved a PEAC file to another school year: {t}.'],
  CREATE_LEARNER: ['Learner added', '{a} added the learner {t}.'],
  UPDATE_LEARNER: ['Learner updated', '{a} updated the learner record of {t}.'],
  VIEW_PROFILE: ['Profile viewed', '{a} viewed the profile of {t}.'],
};
const act = (a) => ACT[String(a ?? '').toUpperCase()];
const actionLabel = (a) => act(a)?.[0] ?? say(a);
const TABLE = { profiles: 'Users', login_slides: 'Login slideshow', peac_records: 'PEAC records', peac_entries: 'PEAC files', peac_access_grants: 'PEAC access', learners: 'Learners', auth: 'Sign-ins' };
const FIELD = { is_active: 'Account status', full_name: 'Full name', employee_id: 'Employee ID', roles: 'Role', access_level: 'Access level',
  expires_at: 'Expires', revoked_at: 'Access', peac_id: 'Applies to', granted_by: 'Granted by', certification_status: 'PEAC status',
  valid_until: 'Valid until', renewal_due: 'Renewal due', remarks: 'Remarks', entry_title: 'File name', summary: 'Summary', drive_url: 'Drive link',
  fname: 'First name', mname: 'Middle name', lname: 'Last name', suffix: 'Suffix', sex: 'Sex', birthdate: 'Date of birth', lrn: 'LRN', guardian: 'Guardian' };
const HIDE = ['user_id', 'granted_at', 'added_by', 'added_at', 'sy_id'];   // already in the sentence, or just an internal id
const nameOf = (id) => userOf(id)?.full_name ?? 'Unknown user';
function fmtVal(k, v) {
  if (k === 'revoked_at') return v ? 'Revoked' : 'Active';
  if (k === 'expires_at') return v ? fmtDate(v) : 'No expiry';
  if (k === 'is_active') return v ? 'Active' : 'Deactivated';
  if (k === 'peac_id') return v ? peacNo(+v) : 'All PEAC records';
  if (k === 'granted_by') return nameOf(v);
  if (v == null || v === '') return '—';
  if (Array.isArray(v)) return v.join(', ') || '—';
  if (k === 'valid_until' || k === 'renewal_due' || k === 'birthdate' || /_at$/.test(k)) return fmtDate(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
const when = (t) => (t ? new Date(t).toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-');
const byRank = (keys) => PRIORITY.filter((k) => keys.includes(k));
const roleText = (u) => byRank(u?.keys ?? []).map((k) => ROLE_NAME[k]).join(', ') || 'No role';
const userOf = (id) => users.find((u) => u.user_id === id);

async function loadUsers() {
  if (loaded) return;
  const [pr, ur, rl] = await Promise.all([
    fetchAll(() => sb.from('profiles').select('*').order('full_name').order('user_id')),
    fetchAll(() => sb.from('user_roles').select('user_id,role_id').order('user_id').order('role_id')),
    sb.from('roles').select('role_id,assigned_role'),
  ]);
  if (rl.error) throw rl.error;
  roles = (rl.data ?? []).map((r) => ({ ...r, key: ROLE_KEY[r.assigned_role] })).filter((r) => r.key)
    .sort((a, b) => PRIORITY.indexOf(a.key) - PRIORITY.indexOf(b.key));
  const key = Object.fromEntries(roles.map((r) => [String(r.role_id), r.key]));
  const map = new Map(pr.map((p) => [p.user_id, { ...p, keys: [], roleIds: [] }]));
  ur.forEach((r) => { const u = map.get(r.user_id); if (u && key[String(r.role_id)]) { u.keys.push(key[String(r.role_id)]); u.roleIds.push(String(r.role_id)); } });
  users = [...map.values()];
  loaded = true;
}

// ===== Users & Roles =====
function usersPanel() {
  const s = S.q.trim().toLowerCase();
  const rows = users.filter((u) => (!s || `${u.full_name} ${u.employee_id ?? ''}`.toLowerCase().includes(s)) && (!S.role || u.keys.includes(S.role))
    && (!S.active || String(u.is_active !== false) === S.active));
  const slice = rows.slice(S.page * PAGE, S.page * PAGE + PAGE);
  const head = kpis([{ l: 'Total users', v: users.length.toLocaleString(), s: 'All accounts with a profile' },
    { l: 'Active', v: users.filter((u) => u.is_active !== false).length.toLocaleString(), s: 'Can sign in' },
    { l: 'Without a role', v: users.filter((u) => !u.keys.length).length.toLocaleString(), s: 'Cannot sign in until a role is assigned' }]);
  const controls = `<input class="fld" id="q" type="search" placeholder="Search by name or employee ID" aria-label="Search users" value="${esc(S.q)}">` +
    `<select class="fld" id="fr" aria-label="Role"><option value="">All roles</option>${opts(roles.map((r) => [r.key, ROLE_NAME[r.key]]), S.role)}</select>` +
    `<select class="fld" id="fs" aria-label="Status"><option value="">All statuses</option>${opts([['true', 'Active'], ['false', 'Deactivated']], S.active)}</select>` +
    '<button class="btn solid sm" type="button" data-act="new">+ Add user</button>';
  return head + card('Users & Roles', 'Accounts, the roles they hold, and whether they can sign in', controls,
    table([['Name', (u) => `<b>${esc(u.full_name)}</b>`], ['Employee ID', (u) => esc(String(u.employee_id ?? '-').toUpperCase())],
      ['Roles', (u) => (u.keys.length ? byRank(u.keys).map((k) => tag(ROLE_NAME[k], 'blue')).join(' ') : tag('No role', 'red'))],
      ['Status', (u) => (u.is_active === false ? tag('Deactivated', 'gray') : tag('Active', 'green'))], ['Created', (u) => fmtDate(u.created_at)],
      ['Action', (u) => `<span class="acts"><button class="act" type="button" data-act="edit" data-id="${esc(u.user_id)}">Edit</button>` +
        (u.user_id === me.id ? '' : `<button class="act" type="button" data-act="toggle" data-id="${esc(u.user_id)}">${u.is_active === false ? 'Activate' : 'Deactivate'}</button>`) + '</span>']],
      slice, 'No users match these filters.') + pager(S.page, rows.length));
}

function roleBoxes(u) {
  const ks = byRank(u?.keys ?? []), self = u && u.user_id === me.id;
  const idOf = (k) => roles.find((r) => r.key === k)?.role_id ?? '';
  const lock = self && ks[0] === 'super_admin' ? 'disabled' : '';   
  return `<label>Role<select class="fld" name="r1" required ${lock}><option value="">Choose a role</option>${opts(roles.map((r) => [r.role_id, ROLE_NAME[r.key]]), idOf(ks[0]))}</select></label>` +
    (ks.length > 1 ? '<p class="muted">This user has more than one role. Saving keeps only the role chosen here.</p>' : '');
}
const picked = (f) => [roles.find((r) => String(r.role_id) === f.elements.r1.value)].filter(Boolean);
function checkRoles(list) {
  if (!list.length) throw new Error('Choose at least one role. A user with no role cannot sign in.');
  const c = clash(list.map((r) => r.key));
  if (c) throw new Error(`${ROLE_NAME[c[0]]} cannot be combined with ${ROLE_NAME[c[1]]}.`);
}

function userDialog(u) {
  const base = `<label>Full name<input class="fld" name="fn" required value="${esc(u?.full_name ?? '')}"></label>` +
    `<label>Employee ID<input class="fld" name="emp" required style="text-transform:uppercase" value="${esc(u?.employee_id ?? '')}"></label>`;
  const login = u ? '' : '<label>Email<input class="fld" name="eml" type="email" required autocomplete="off"></label>' +
    '<label>Temporary password (8 or more characters)<input class="fld" name="pw" type="password" minlength="8" required autocomplete="new-password"></label>';
  modal(u ? 'Edit user' : 'Add user', base + login + roleBoxes(u), async (f) => {
    const e = f.elements, list = picked(f);
    checkRoles(list);
    const prof = { full_name: e.fn.value.trim(), employee_id: e.emp.value.trim().toUpperCase() };
    if (!u) {

      const tmp = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
      const { data, error } = await tmp.auth.signUp({ email: e.eml.value.trim(), password: e.pw.value, options: { data: { full_name: prof.full_name } } });
      if (error) throw error;
      if (!data.user || data.user.identities?.length === 0) throw new Error('That email is already registered.');
      const uid = data.user.id;
      const p = await sb.from('profiles').insert({ user_id: uid, ...prof, is_active: true });
      if (p.error) throw new Error(`The login was created but the profile was not: ${p.error.message}`);
      const r = await sb.from('user_roles').insert(list.map((x) => ({ user_id: uid, role_id: x.role_id })));
      if (r.error) {
        await sb.from('profiles').delete().eq('user_id', uid);   // undo the half-made user so it does not show up with no role
        throw new Error(`The login was created but the roles could not be saved (${r.error.message}). Ask a developer to remove the orphan login for ${e.eml.value.trim()} in Supabase Auth before retrying.`);
      }
      await audit(me, 'CREATE_USER', 'profiles', uid, null, { ...prof, roles: list.map((x) => ROLE_NAME[x.key]) });
    } else {
      const p = await sb.from('profiles').update(prof).eq('user_id', u.user_id);
      if (p.error) throw p.error;
      const keep = new Set(list.map((x) => String(x.role_id)));
      const add = list.filter((x) => !u.roleIds.includes(String(x.role_id)));
      const drop = roles.filter((r) => u.roleIds.includes(String(r.role_id)) && !keep.has(String(r.role_id)));
      if (drop.length) { const d = await sb.from('user_roles').delete().eq('user_id', u.user_id).in('role_id', drop.map((r) => r.role_id)); if (d.error) throw d.error; }
      if (add.length) { const a = await sb.from('user_roles').insert(add.map((x) => ({ user_id: u.user_id, role_id: x.role_id }))); if (a.error) throw a.error; }
      await audit(me, 'UPDATE_USER', 'profiles', u.user_id, { full_name: u.full_name, employee_id: u.employee_id, roles: byRank(u.keys).map((k) => ROLE_NAME[k]) },
        { ...prof, roles: list.map((x) => ROLE_NAME[x.key]) });
    }
    loaded = false; await draw();
  }, u ? 'Save changes' : 'Create user');
}

async function toggle(u) {
  if (u.user_id === me.id) return alert('You cannot deactivate your own account.');
  const next = u.is_active === false;
  if (!next && !confirm(`Deactivate ${u.full_name}? They will no longer be able to sign in.`)) return;
  const { error } = await sb.from('profiles').update({ is_active: next }).eq('user_id', u.user_id);
  if (error) return alert(error.message);
  await audit(me, next ? 'ACTIVATE_USER' : 'DEACTIVATE_USER', 'profiles', u.user_id, { is_active: !next }, { is_active: next });
  loaded = false; draw();
}

// ===== Audit Logs (read only) =====
function logQuery(q) {
  const w = S.who.trim().toLowerCase();
  if (w) {
    const ids = users.filter((u) => u.full_name.toLowerCase().includes(w)).map((u) => u.user_id);
    q = q.in('user_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  }
  if (S.action) q = q.eq('action', S.action);
  if (S.tbl) q = q.eq('table_affected', S.tbl);
  if (S.from) q = q.gte('created_at', new Date(S.from + 'T00:00:00').toISOString());
  if (S.to) q = q.lte('created_at', new Date(S.to + 'T23:59:59').toISOString());
  return q;
}
const kind = (a) => (/REVOKE|DELETE|DEACTIVATE|RETURN|BLOCKED/i.test(a) ? 'amber' : /CREATE|GRANT|APPROVE|ACTIVATE|UPLOAD|LOGIN/i.test(a) ? 'green' : 'gray');

async function auditPanel() {
  if (!opt.actions.length) {
    const { data } = await sb.from('audit_logs').select('action,table_affected').order('created_at', { ascending: false }).limit(3000);
    opt.actions = [...new Set((data ?? []).map((r) => r.action).filter(Boolean))].sort();
    opt.tables = [...new Set((data ?? []).map((r) => r.table_affected).filter(Boolean))].sort();
  }
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const cnt = async (since) => { let q = sb.from('audit_logs').select('*', { count: 'exact', head: true }); if (since) q = q.gte('created_at', since.toISOString()); return (await q).count ?? 0; };
  const [{ data, count: total, error }, today, week, all] = await Promise.all([
    logQuery(sb.from('audit_logs').select('*', { count: 'exact' }).order('created_at', { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1)),
    cnt(day), cnt(new Date(Date.now() - 7 * 864e5)), cnt(),
  ]);
  if (error) throw error;
  logs = data ?? [];
  const controls = `<input class="fld" id="q" type="search" placeholder="Search by user name" aria-label="Search by user name" value="${esc(S.who)}">` +
    `<select class="fld" id="fa" aria-label="Action"><option value="">All actions</option>${opts(opt.actions.map((a) => [a, actionLabel(a)]), S.action)}</select>` +
    `<select class="fld" id="ft" aria-label="Table"><option value="">All tables</option>${opts(opt.tables.map((t) => [t, TABLE[t] ?? t]), S.tbl)}</select>` +
    `<label class="inl">From <input class="fld" id="df" type="date" value="${esc(S.from)}"></label><label class="inl">To <input class="fld" id="dt" type="date" value="${esc(S.to)}"></label>` +
    '<button class="btn sm" type="button" data-act="csv">Export CSV</button>';
  return kpis([{ l: 'Events today', v: today.toLocaleString(), s: 'Since midnight' }, { l: 'Last 7 days', v: week.toLocaleString(), s: 'All users' }, { l: 'All events', v: all.toLocaleString(), s: 'Read only' }]) +
    card('Audit Logs', 'Every recorded action, newest first. Logs cannot be edited or deleted', controls,
      table([['When', (l) => esc(when(l.created_at))],
        ['User', (l) => (l.user_id ? `<b>${esc(userOf(l.user_id)?.full_name ?? 'Unknown user')}</b><br><span class="muted">${esc(roleText(userOf(l.user_id)))}</span>` : '<b>System</b>')],
        ['Action', (l) => tag(actionLabel(l.action), kind(l.action))],
        ['Details', (l) => `<button class="act" type="button" data-act="log" data-i="${logs.indexOf(l)}">View</button>`]], logs, 'No log entries match these filters.') + pager(S.page, total ?? 0));
}

async function targetOf(l) {   // who or what the log entry is about, in words
  const a = String(l.action ?? '').toUpperCase(), t = l.table_affected, id = l.record_id;
  const nv = l.new_value ?? {}, ov = l.old_value ?? {};
  try {
    if (t === 'profiles') return userOf(id)?.full_name ?? nv.full_name ?? ov.full_name ?? 'a user';
    if (t === 'peac_access_grants') {
      let uid = a === 'GRANT_PEAC_ACCESS' ? id : (nv.user_id ?? ov.user_id);
      if (!uid) { const { data } = await sb.from('peac_access_grants').select('user_id').eq('grant_id', id).maybeSingle(); uid = data?.user_id; }
      return uid ? nameOf(uid) : 'a user';
    }
    if (t === 'peac_records') return peacNo(+id);
    if (t === 'peac_entries') {
      if (a === 'CREATE_PEAC_ENTRY') return peacNo(+id);
      const { data } = await sb.from('peac_entries').select('entry_title,peac_id').eq('entry_id', id).maybeSingle();
      return data ? `"${data.entry_title}" (${peacNo(data.peac_id)})` : 'a file';
    }
    if (t === 'learners') {
      const { data } = await sb.from('learners').select('fname,lname,lrn').eq('learner_id', id).maybeSingle();
      return data ? `${data.fname} ${data.lname} (LRN ${data.lrn})` : `learner ${id}`;
    }
  } catch { /* fall through to the generic wording */ }
  return `record ${id ?? '-'}`;
}

async function showLog(l) {
  const [title, text] = act(l.action) ?? [say(l.action), '{a} performed this action on {t}.'];
  const target = await targetOf(l);
  const actor = l.user_id ? `<b>${esc(nameOf(l.user_id))}</b> <span class="muted">(${esc(roleText(userOf(l.user_id)))})</span>` : '<b>System</b>';
  const sentence = text.replace('{a}', () => actor).replace('{t}', () => `<b>${esc(target)}</b>`);
  const line = (label, html) => `<div style="display:flex;gap:10px;padding:5px 0;border-bottom:1px solid rgba(0,0,0,.08)"><span class="muted" style="min-width:140px">${esc(label)}</span><span>${html}</span></div>`;
  const lab = (k) => FIELD[k] ?? say(k);
  const ov = l.old_value, nv = l.new_value, isObj = (v) => v && typeof v === 'object';
  let heading = '', body = '';
  if (isObj(ov) && isObj(nv)) {
    const keys = [...new Set([...Object.keys(ov), ...Object.keys(nv)])].filter((k) => !HIDE.includes(k) && JSON.stringify(ov[k]) !== JSON.stringify(nv[k]));
    heading = 'What changed';
    body = keys.map((k) => line(lab(k), `${esc(fmtVal(k, ov[k]))} &rarr; <b>${esc(fmtVal(k, nv[k]))}</b>`)).join('') || '<p class="muted">No field values changed.</p>';
  } else if (isObj(nv)) {
    const keys = Object.keys(nv).filter((k) => !HIDE.includes(k) && ((nv[k] != null && nv[k] !== '') || k === 'peac_id' || k === 'expires_at'));
    heading = 'Details saved';
    body = keys.map((k) => line(lab(k), esc(fmtVal(k, nv[k])))).join('');
  }
  const j = (v) => `<pre style="white-space:pre-wrap;word-break:break-word;margin:4px 0 8px;font-size:12px;max-height:160px;overflow:auto">${v == null ? '-' : esc(JSON.stringify(v, null, 2))}</pre>`;
  modal(title,
    `<p style="margin:0 0 4px">${sentence}</p><p class="muted" style="margin:0 0 12px">${esc(when(l.created_at))}</p>` +
    (heading ? `<b>${heading}</b>${body}` : '') +
    `<details style="margin-top:14px"><summary class="muted" style="cursor:pointer">Technical details</summary>` +
    `<p class="muted">Table: ${esc(l.table_affected ?? '-')} &middot; Record: ${esc(l.record_id ?? '-')}</p><b>Before</b>${j(ov)}<b>After</b>${j(nv)}</details>`,
    async () => {}, 'Close', true);
}

async function exportCsv() {
  const { data, error } = await logQuery(sb.from('audit_logs').select('*').order('created_at', { ascending: false }).range(0, 4999));
  if (error) return alert(error.message);
  const j = (v) => (v == null ? '' : JSON.stringify(v));
  downloadCsv('audit-logs.csv', ['When', 'User', 'Role', 'Action', 'Table', 'Record', 'Before', 'After'],
    data.map((l) => [new Date(l.created_at).toISOString(), userOf(l.user_id)?.full_name ?? (l.user_id ? 'Unknown user' : 'System'), roleText(userOf(l.user_id)), l.action, l.table_affected, l.record_id, j(l.old_value), j(l.new_value)]));
  if (data.length === 5000) alert('Exported the newest 5,000 entries. Narrow the dates to export older ones.');
}

async function draw() {
  const tabs = [['users', 'Users & Roles'], ['audit', 'Audit Logs']];
  try { await loadUsers(); $('#content').innerHTML = pills(tabs, S.tab) + (S.tab === 'users' ? usersPanel() : await auditPanel()); }
  catch (e) { $('#content').innerHTML = fail(e); }
  wire({
    tab: (t) => { location.href = t === 'audit' ? 'security.html?tab=audit' : 'security.html'; },
    page: (p) => { S.page = p; draw(); },
    q: (v) => { if (S.tab === 'audit') S.who = v; else S.q = v; S.page = 0; return draw(); },
    change: (el) => {
      const m = { fr: 'role', fs: 'active', fa: 'action', ft: 'tbl', df: 'from', dt: 'to' }[el.id];
      if (m) { S[m] = el.value; S.page = 0; draw(); }
    },
    act: (a, d) => {
      if (a === 'new') userDialog();
      if (a === 'edit') userDialog(userOf(d.id));
      if (a === 'toggle') toggle(userOf(d.id));
      if (a === 'log') showLog(logs[+d.i]);
      if (a === 'csv') exportCsv();
    },
  });
}

boot(async (user) => {
  me = user;
  if (me.role !== 'super_admin') return deny();
  await draw();
}, { search: false });