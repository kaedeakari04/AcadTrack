// school.js: Completeness & Alerts. Super Admin / Admin: school-wide. Registrar: per-learner worklist.
import { boot, $, esc, SY } from './common.js';
import { PAGE, kpis, card, table, pager, wire, searchBox, fullName, deny, fail } from './schoolui.js';
import { loadCompleteness, TARGET } from './completeness.js';

const S = { q: '', page: 0 };
let me, data;

function schoolWide() {
  const L = data.learners, total = L.length;
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
  const rows = data.grades.map((g) => { const x = L.filter((l) => l.grade_id === g.grade_id); return { name: g.grade_lvl_name, n: x.length, p: pct(x.filter((l) => l.complete).length, x.length) }; }).filter((r) => r.n);
  const bars = rows.length ? rows.map((r) => `<div class="bar"><span class="lab">${esc(r.name)}</span><div class="track"><div class="fill ${r.p < TARGET ? 'warn' : ''}" style="width:${r.p}%"></div></div><span class="n">${r.p}%</span></div>`).join('')
    + `<p class="muted">Amber bars are below the ${TARGET}% school target.</p>` : '<p class="empty">No enrolled learners for the current school year.</p>';
  const al = [['Missing documents', 'Required items not yet submitted', data.missingItems], ['Incomplete school forms', 'Forms not yet marked complete', data.incompleteForms], ['Documents returned', 'Waiting on the Registrar', data.returned]];
  return `<div style="display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))"><section class="card"><h2>Record completeness by grade level (school-wide)</h2>${bars}</section>` +
    `<section class="card"><h2>School-wide alerts</h2>${al.map(([t, s, n]) => `<div class="item"><div><b>${t}</b><br><span>${s}</span></div><i>${n.toLocaleString()}</i></div>`).join('')}</section></div>`;
}

function worklist() {
  const gname = Object.fromEntries(data.grades.map((g) => [g.grade_id, g.grade_lvl_name]));
  const s = S.q.trim().toLowerCase();
  const rows = data.learners.filter((l) => !l.complete && (!s || `${l.learners?.lrn} ${fullName(l.learners)}`.toLowerCase().includes(s)));
  const page = rows.slice(S.page * PAGE, S.page * PAGE + PAGE);
  return card('Learner Worklist', 'Learners with outstanding requirements for follow-up', searchBox(S.q),
    table([['Learner', (l) => `<b>${esc(fullName(l.learners))}</b>`], ['LRN', (l) => esc(l.learners?.lrn)], ['Grade', (l) => esc(gname[l.grade_id] || '-')],
      ['Not submitted', (l) => esc(l.missing.join(', ') || '-')], ['Returned or in review', (l) => esc(l.outstanding.join(', ') || '-')],
      ['Action', (l) => `<a href="learner-search.html?id=${l.learner_id}">Open profile</a>`]], page, 'No learners have outstanding requirements.') + pager(S.page, rows.length));
}

function draw() {
  const L = data.learners, done = L.filter((l) => l.complete).length;
  const head = kpis([{ l: 'Records complete', v: `${L.length ? Math.round((done / L.length) * 100) : 0}%`, s: me.role === 'registrar' ? 'Current school year' : 'School-wide average' },
    { l: 'Learners with missing items', v: (L.length - done).toLocaleString(), s: 'Across all grade levels' },
    { l: 'Open alerts', v: (data.missingItems + data.incompleteForms + data.returned).toLocaleString(), s: 'School-wide' }]);
  $('#content').innerHTML = head + (me.role === 'registrar' ? worklist() : schoolWide());
  wire({ page: (p) => { S.page = p; draw(); }, q: (v) => { S.q = v; S.page = 0; draw(); } });
}

boot(async (user) => {
  me = user;
  if (!['super_admin', 'admin', 'registrar'].includes(me.role)) return deny();
  try { data = await loadCompleteness(SY.id, { names: me.role === 'registrar' }); draw(); } catch (e) { $('#content').innerHTML = fail(e); }
}, { search: false });
