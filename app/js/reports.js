// reports.js: Super Admin / Admin: all report categories. Registrar: Missing Documents only.
import { boot, $, esc, SY, sb } from './common.js';
import { STATUS, card, table, wire, fullName, downloadCsv, deny, fail } from './schoolui.js';
import { loadCompleteness } from './completeness.js';

let me, open = '', shown = null;   // shown = the report currently on screen (used by Export CSV)
const ALL = [
  { id: 'overview', t: 'Reports Overview', d: 'A summary of enrollment, completeness, and document activity for the school.', who: ['super_admin', 'admin'] },
  { id: 'missing', t: 'Missing Documents', d: 'Learners who still have required documents that were never submitted.', who: ['super_admin', 'admin', 'registrar'] },
  // The access matrix gives Admin and Super Admin three report categories but names only two. Confirm the third with the school.
  { id: 'other', t: 'Other Authorized Reports', d: 'Report name to be confirmed with the school.', who: ['super_admin', 'admin'], off: true },
];
const count = async (st) => (await sb.from('enrollments').select('enrollment_id', { count: 'exact', head: true }).eq('sy_id', SY.id).eq('enrollment_status', st)).count ?? 0;

const stamp = () => `Updated ${new Date().toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;

async function build(id) {
  const c = await loadCompleteness(SY.id, { names: id === 'missing' });
  if (id === 'missing') {
    const g = Object.fromEntries(c.grades.map((x) => [x.grade_id, x.grade_lvl_name]));
    const rows = c.learners.filter((l) => l.missing.length).map((l) => [l.learners?.lrn, fullName(l.learners), g[l.grade_id] || '', l.missing.join('; ')]);
    return { name: 'missing-documents', head: ['LRN', 'Learner', 'Grade', 'Missing documents'], rows,
      html: table([['LRN', (r) => esc(r[0])], ['Learner', (r) => `<b>${esc(r[1])}</b>`], ['Grade', (r) => esc(r[2])], ['Missing documents', (r) => esc(r[3])]], rows, 'No learners are missing required documents.') };
  }
  const [a, b, t] = await Promise.all([count(STATUS.enrolled), count(STATUS.pending), count(STATUS.transferred)]);
  const done = c.learners.filter((l) => l.complete).length;
  const rows = [['Enrolled learners', a], ['Pending enrollments', b], ['Transferred out', t], ['Records complete', `${c.learners.length ? Math.round((done / c.learners.length) * 100) : 0}%`],
    ['Learners with missing items', c.learners.length - done], ['Required items not yet submitted', c.missingItems], ['Documents returned', c.returned], ['Forms not yet complete', c.incompleteForms]];
  return { name: 'reports-overview', head: ['Measure', 'Value'], rows, html: table([['Measure', (r) => esc(r[0])], ['Value', (r) => `<b>${esc(String(r[1]))}</b>`]], rows) };
}

async function draw() {
  const mine = ALL.filter((r) => r.who.includes(me.role));
  const intro = me.role === 'registrar' ? 'The Registrar can open the Missing Documents report.' : `${me.role === 'admin' ? 'Admin' : 'Super Admin'} can open every report category.`;
  let result = '';
  if (open) {
    try { const r = await build(open); shown = r; result = card(ALL.find((x) => x.id === open).t, `School year ${SY.label}`, '<button class="btn sm" type="button" data-act="csv">Export CSV</button>', r.html); }
    catch (e) { result = fail(e); }
  }
  $('#content').innerHTML = `<p class="muted">${intro}</p><div class="rgrid">${mine.map((r) => `<section class="card"><h2>${esc(r.t)}</h2><p>${esc(r.d)}</p>` +
    `<p class="muted">${r.off ? 'Not available yet' : esc(stamp())}</p>` +
    `<div class="actions"><button class="btn solid sm" type="button" data-act="open" data-id="${r.id}" ${r.off ? 'disabled' : ''}>Open Report</button>` +
    `<button class="btn sm" type="button" data-act="export" data-id="${r.id}" ${r.off ? 'disabled' : ''}>Export</button></div></section>`).join('')}</div>${result}`;
  wire({ act: async (a, d) => {
    if (a === 'open') { open = d.id; return draw(); }
    if (a === 'csv') { const r = shown; if (!r) return; return downloadCsv(`${r.name}.csv`, r.head, r.rows); }
    if (a === 'export') { try { const r = await build(d.id); downloadCsv(`${r.name}.csv`, r.head, r.rows); } catch (e) { alert(e.message || e); } }
  } });
}

boot(async (user) => {
  me = user;
  if (!['super_admin', 'admin', 'registrar'].includes(me.role)) return deny();
  await draw();
}, { search: false });
