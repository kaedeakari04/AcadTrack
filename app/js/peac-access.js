import { boot, $, esc, ROLE_KEY, ROLE_NAME, sb } from './common.js';
import { kpis, card, table, wire, fmtDate, fetchAll, audit, deny, fail } from './schoolui.js';
import { modal, opts, tag, peacNo } from './modal.js';

const G = { table: 'peac_access_grants', id: 'grant_id', by: 'granted_by', peac: 'peac_id' };  
const LEVELS = ['View', 'Edit'];
const MANAGEABLE = ['cashier', 'academic_staff'];
const S = { show: 'active', q: '' };
let me, users = new Map(), grants = [];

const rolesOf = (id) => users.get(id)?.roles ?? [];
const can = (id) => me.role === 'super_admin' || (['registrar', 'admin'].includes(me.role) && rolesOf(id).length > 0 && rolesOf(id).every((r) => MANAGEABLE.includes(r)));
const stateOf = (g) => (g.revoked_at ? 'Revoked' : g.expires_at && new Date(g.expires_at) < new Date() ? 'Expired' : 'Active');
const roleText = (id) => rolesOf(id).map((r) => ROLE_NAME[r]).join(', ') || '-';
const endOfDay = (v) => (v ? new Date(v + 'T23:59:59').toISOString() : null);

async function load() {
  const [pr, ur, rl, gr] = await Promise.all([
    fetchAll(() => sb.from('profiles').select('user_id,full_name,is_active').order('full_name')),
    fetchAll(() => sb.from('user_roles').select('user_id,role_id').order('user_id')),
    sb.from('roles').select('role_id,assigned_role'),
    fetchAll(() => sb.from(G.table).select('*').order('granted_at', { ascending: false })),
  ]);
  if (rl.error) throw rl.error;
  const label = Object.fromEntries((rl.data ?? []).map((r) => [r.role_id, ROLE_KEY[r.assigned_role]]));
  users = new Map(pr.map((p) => [p.user_id, { id: p.user_id, name: p.full_name, active: p.is_active !== false, roles: [] }]));
  ur.forEach((r) => { const u = users.get(r.user_id); if (u && label[r.role_id]) u.roles.push(label[r.role_id]); });
  grants = gr;
}

async function draw() {
  try {
    await load();
    const now = Date.now(), soon = now + 30 * 864e5;
    const act = grants.filter((g) => stateOf(g) === 'Active');
    const head = kpis([{ l: 'Active grants', v: act.length, s: 'Right now' },
      { l: 'Expiring in 30 days', v: act.filter((g) => g.expires_at && new Date(g.expires_at) <= soon).length, s: 'Renew or let lapse' },
      { l: 'Edit-level grants', v: act.filter((g) => g.access_level === 'Edit').length, s: 'Can change PEAC entries' }]);
    const s = S.q.trim().toLowerCase();
    const rows = grants.filter((g) => (S.show === 'all' || stateOf(g) === 'Active') && (!s || (users.get(g.user_id)?.name ?? '').toLowerCase().includes(s)));
    const controls = `<input class="fld" id="q" type="search" placeholder="Search by name" aria-label="Search by name" value="${esc(S.q)}">` +
      `<select class="fld" id="sh" aria-label="Show"><option value="active" ${S.show === 'active' ? 'selected' : ''}>Active only</option><option value="all" ${S.show === 'all' ? 'selected' : ''}>All grants</option></select>` +
      '<button class="btn solid sm" type="button" data-act="new">+ New grant</button>';
    const state = (g) => { const x = stateOf(g); return tag(x, x === 'Active' ? 'green' : x === 'Expired' ? 'pink' : 'dim'); };
    const buttons = (g) => {
      if (!can(g.user_id) || stateOf(g) === 'Revoked') return '-';
      return `<span class="acts"><button class="pbtn" type="button" data-act="edit" data-id="${g[G.id]}">Change</button>` +
        (stateOf(g) === 'Active' ? `<button class="pbtn danger" type="button" data-act="revoke" data-id="${g[G.id]}">Revoke</button>` : '') + '</span>';
    };
    const foot = me.role === 'super_admin' ? 'Super Admin can manage grants for any role.' : `The ${ROLE_NAME[me.role]} can manage grants for Cashier and Academic Staff only.`;
    $('#content').innerHTML = head + card('PEAC Access Grants', 'Who can open PEAC records outside their default role', controls,
      table([['User', (g) => `<b>${esc(users.get(g.user_id)?.name ?? 'Unknown user')}</b>`], ['Role', (g) => esc(roleText(g.user_id))], ['Applies to', (g) => esc(g[G.peac] ? peacNo(g[G.peac]) : 'All records')],
        ['Level', (g) => tag(g.access_level, g.access_level === 'Edit' ? 'lblue' : 'dim')], ['Granted', (g) => fmtDate(g.granted_at)],
        ['Expires', (g) => (g.expires_at ? fmtDate(g.expires_at) : 'No expiry')], ['Status', state], ['Action', buttons]], rows, 'No grants to show.') + `<p class="muted">${foot}</p>`);
  } catch (e) { $('#content').innerHTML = fail(e); }
  wire({
    q: (v) => { S.q = v; return draw(); },
    change: (el) => { if (el.id === 'sh') { S.show = el.value; draw(); } },
    act: (a, d) => { if (a === 'new') newGrant(); if (a === 'edit') editGrant(grants.find((g) => String(g[G.id]) === d.id)); if (a === 'revoke') revoke(grants.find((g) => String(g[G.id]) === d.id)); },
  });
}

const levelField = (v) => `<label>Access level<select class="fld" name="lvl">${opts(LEVELS.map((l) => [l, l === 'Edit' ? 'Edit (view and change)' : 'View only']), v)}</select></label>`;
const expiryField = (v) => `<label>Expires on (optional)<input class="fld" name="exp" type="date" value="${esc(v ?? '')}"></label>`;

async function newGrant() {
  const held = new Set(grants.filter((g) => stateOf(g) === 'Active').map((g) => g.user_id));
  const pick = [...users.values()].filter((u) => u.active && can(u.id) && !held.has(u.id));
  if (!pick.length) return alert('There is no eligible user without an active grant.');
  const { data: recs } = await sb.from('peac_records').select('peac_id').order('peac_id', { ascending: false }).limit(300);
  const scope = `<label>Applies to<select class="fld" name="rec">${opts([['', 'All PEAC records'], ...(recs ?? []).map((r) => [r.peac_id, peacNo(r.peac_id)])], '')}</select></label>`;
  modal('New PEAC access grant',
    `<label>User<select class="fld" name="usr">${opts(pick.map((u) => [u.id, `${u.name} (${roleText(u.id)})`]), '')}</select></label>` + scope + levelField('View') + expiryField(''),
    async (f) => {
      const e = f.elements, uid = e.usr.value;
      if (!can(uid)) throw new Error('You cannot grant access to this role.');
      const { data: ex, error: exErr } = await sb.from(G.table).select(G.id).eq('user_id', uid).is('revoked_at', null)
        .or(`expires_at.is.null,expires_at.gte.${new Date().toISOString()}`).limit(1);
      if (exErr) throw exErr;
      if (ex?.length) throw new Error('This user already has active access. Use Change or Revoke on their existing grant instead.');
      const row = { user_id: uid, access_level: e.lvl.value, granted_at: new Date().toISOString(), expires_at: endOfDay(e.exp.value), [G.peac]: e.rec.value ? +e.rec.value : null };
      if (G.by) row[G.by] = me.id;
      const { error } = await sb.from(G.table).insert(row);
      if (error) throw error;
      await audit(me, 'GRANT_PEAC_ACCESS', G.table, uid, null, row);
      await draw();
    }, 'Grant access');
}

function editGrant(g) {
  modal('Change grant', `<p class="muted">${esc(users.get(g.user_id)?.name ?? '')}</p>` + levelField(g.access_level) + expiryField(g.expires_at?.slice(0, 10)),
    async (f) => {
      const e = f.elements, vals = { access_level: e.lvl.value, expires_at: endOfDay(e.exp.value) };
      const { error } = await sb.from(G.table).update(vals).eq(G.id, g[G.id]);
      if (error) throw error;
      await audit(me, 'UPDATE_PEAC_ACCESS', G.table, g[G.id], { access_level: g.access_level, expires_at: g.expires_at }, vals);
      await draw();
    });
}

async function revoke(g) {
  if (!confirm(`Revoke PEAC access for ${users.get(g.user_id)?.name ?? 'this user'}?`)) return;
  const at = new Date().toISOString();
  const { error } = await sb.from(G.table).update({ revoked_at: at }).eq(G.id, g[G.id]);
  if (error) return alert(error.message);
  await audit(me, 'REVOKE_PEAC_ACCESS', G.table, g[G.id], { revoked_at: null }, { revoked_at: at });
  draw();
}

boot(async (user) => {
  me = user;
  if (!['super_admin', 'admin', 'registrar'].includes(me.role)) return deny();
  await draw();
}, { search: false });