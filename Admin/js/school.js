// school.js (Admin): Completeness & Alerts. School-wide completeness and alerts. READ ONLY.
// (The Registrar has the per-learner worklist; the Admin sees the school-wide picture.)
import { boot, $, esc, SY } from './common.js';
import { kpis, deny, fail } from './schoolui.js';
import { loadCompleteness, TARGET } from './completeness.js';

let data;

function draw() {
  const L = data.learners, total = L.length, done = L.filter((l) => l.complete).length;
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
  const open = data.missingItems + data.incompleteForms + data.returned;
  const head = kpis([{ l: 'Records complete', v: `${pct(done, total)}%`, s: 'School-wide average' },
    { l: 'Learners with missing items', v: (total - done).toLocaleString(), s: 'Across all grade levels' },
    { l: 'Open alerts', v: open.toLocaleString(), s: 'School-wide' }]);

  const rows = data.grades.map((g) => { const x = L.filter((l) => l.grade_id === g.grade_id); return { name: g.grade_lvl_name, n: x.length, p: pct(x.filter((l) => l.complete).length, x.length) }; }).filter((r) => r.n);
  const bars = rows.length ? rows.map((r) => `<div class="bar"><span class="lab">${esc(r.name)}</span><div class="track"><div class="fill ${r.p < TARGET ? 'warn' : ''}" style="width:${r.p}%"></div></div><span class="n">${r.p}%</span></div>`).join('')
    + `<p class="muted">Amber bars are below the ${TARGET}% school target.</p>` : '<p class="empty">No enrolled learners for the current school year.</p>';
  const al = [['Missing documents', 'Required items not yet submitted', data.missingItems], ['Incomplete school forms', 'Forms not yet marked complete', data.incompleteForms],
    ['Documents returned', 'Waiting on the Registrar', data.returned]];
  $('#content').innerHTML = head + `<div class="split"><section class="card"><h2>Record completeness by grade level (school-wide)</h2>${bars}</section>` +
    `<section class="card"><h2>School-wide alerts</h2>${al.map(([t, s, n]) => `<div class="item"><div><b>${t}</b><br><span>${s}</span></div><i>${n.toLocaleString()}</i></div>`).join('')}</section></div>`;
}

boot(async (me) => {
  if (me.role !== 'admin') return deny();
  try { data = await loadCompleteness(SY.id); draw(); } catch (e) { $('#content').innerHTML = fail(e); }
}, { search: false });
