// enrollment.js: Enrollment Records, School Year & Section, Enrollment History.
// Super Admin / Admin: read only. Registrar: read + New Enrollment. Cashier: Enrollment History only (read only).
// Payment status is shown where the role is allowed to read payments (otherwise the column shows a dash).
import { boot, $, esc, SY, sb } from './common.js';
import { STATUS, PAGE, chip, fullName, fmtDate, kpis, pills, card, table, pager, wire, loadYears, yearSelect, searchBox, searchOr, fetchAll, audit, deny, fail, nat } from './schoolui.js';

const DEFAULT_CAPACITY = 40;   // sections.capacity is used when that column exists; otherwise every section counts as 40 seats. Confirm with the school.
const FEE_COL = 'fee_plan_id';                          // enrollments.fee_plan_id (the Cashier's payment queue reads this)
const ENR_TYPES = ['New', 'Continuing', 'Transferee', 'Returning'];   // enrollments.enrollment_type: confirm your values
const ENR = 'enrollment_id,enrollment_status,enrollment_type,enrolled_at,sy_id,grade_id,section_id,learners!inner(learner_id,lrn,fname,mname,lname,suffix)';
const S = { tab: 'records', sy: null, q: '', page: 0, section: null };
let me, years = [];

const count = async (status) => (await sb.from('enrollments').select('enrollment_id', { count: 'exact', head: true }).eq('sy_id', S.sy).eq('enrollment_status', status)).count ?? 0;
const gs = (r) => esc([r.grade_levels?.grade_lvl_name, r.sections?.section_name].filter(Boolean).join(' - ') || '-');
const note = () => (me.role === 'registrar' ? '' : '<p class="muted">Read only. The Registrar creates and maintains enrollments. Payment status is shown where permitted.</p>');
const tone = (text, t) => `<span class="chip ${t}">${esc(text)}</span>`;
const profile = (r) => `<a href="learner-search.html?id=${r.learners.learner_id}">View</a>`;

// Paid / Partial / Pending / Not started, worked out from the learner's payment transactions.
// If the role may not read payments, the column shows a dash.
async function paymentStatus(ids) {
  const out = {};
  if (!ids.length) return out;
  const { data, error } = await sb.from('payment_transactions').select('enrollment_id,transaction_status').in('enrollment_id', ids);
  if (error) return null;
  ids.forEach((id) => { out[id] = 'Not started'; });
  const by = {};
  (data ?? []).forEach((t) => { (by[t.enrollment_id] ||= []).push(String(t.transaction_status || '')); });
  for (const [id, list] of Object.entries(by)) {
    out[id] = list.some((s) => /partial/i.test(s)) ? 'Partial' : list.some((s) => /paid|verif|complete|posted|confirm/i.test(s)) ? 'Paid' : 'Pending';
  }
  return out;
}
const payChip = (s) => (s == null ? '-' : tone(s, { Paid: 'green', Partial: 'amber', Pending: 'blue', 'Not started': 'gray' }[s] || 'gray'));

async function enrollmentRows(filter) {
  let q = sb.from('enrollments').select(ENR, { count: 'exact' }).order('enrolled_at', { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
  q = filter(q);
  if (S.q.trim()) q = q.or(searchOr(S.q), { referencedTable: 'learners' });
  const { data, count, error } = await q;
  if (error) throw error;
  const [g, sc] = await Promise.all([sb.from('grade_levels').select('grade_id,grade_lvl_name'), sb.from('sections').select('section_id,section_name')]);
  const gm = Object.fromEntries((g.data ?? []).map((x) => [x.grade_id, x.grade_lvl_name])), sm = Object.fromEntries((sc.data ?? []).map((x) => [x.section_id, x.section_name]));
  const ym = Object.fromEntries(years.map((y) => [y.sy_id, y.yr_label]));
  return { count, data: (data ?? []).map((r) => ({ ...r, grade_levels: { grade_lvl_name: gm[r.grade_id] }, sections: { section_name: sm[r.section_id] }, school_years: { yr_label: ym[r.sy_id] } })) };
}

const panels = {
  async records() {
    const { data, count } = await enrollmentRows((q) => (S.section ? q.eq('sy_id', S.sy).eq('section_id', S.section) : q.eq('sy_id', S.sy)));
    const pay = await paymentStatus(data.map((r) => r.enrollment_id));
    const clear = S.section ? '<button class="btn sm" type="button" data-act="all">Show all sections</button>' : '';
    const add = me.role === 'registrar' ? '<button class="btn solid sm" type="button" data-act="new">+ New Enrollment</button>' : '';
    return card('Enrollment Records', 'Current enrollment status for each learner', searchBox(S.q) + yearSelect(years, S.sy) + clear + add,
      table([['Learner', (r) => `<b>${esc(fullName(r.learners))}</b>`], ['LRN', (r) => esc(r.learners.lrn)], ['Grade and section', gs],
        ['Status', (r) => chip(r.enrollment_status)], ['Payment status', (r) => payChip(pay ? pay[r.enrollment_id] : null)], ['Action', profile]],
        data, 'No enrollments found for this school year.') + pager(S.page, count) + note());
  },
  async sections() {
    const [sec, gl, enr] = await Promise.all([
      sb.from('sections').select('*').eq('sy_id', S.sy),
      sb.from('grade_levels').select('grade_id,grade_lvl_name,sort_order'),
      fetchAll(() => sb.from('enrollments').select('enrollment_id,section_id').eq('sy_id', S.sy).not('section_id', 'is', null).order('enrollment_id')),
    ]);
    if (sec.error) throw sec.error;
    const tally = {}; enr.forEach((e) => { tally[e.section_id] = (tally[e.section_id] || 0) + 1; });
    const gmap = Object.fromEntries((gl.data ?? []).map((x) => [x.grade_id, x]));
    const rows = (sec.data ?? []).map((s) => ({ ...s, grade_levels: gmap[s.grade_id], n: tally[s.section_id] || 0, cap: Number(s.capacity) || DEFAULT_CAPACITY }))
      .sort((a, b) => (a.grade_levels?.sort_order ?? 0) - (b.grade_levels?.sort_order ?? 0) || nat(a.section_name, b.section_name));
    const avail = (r) => { const left = r.cap - r.n; return left <= 0 ? tone('Full', 'red') : tone(`${left} slot${left === 1 ? '' : 's'} left`, left <= 1 ? 'amber' : 'green'); };
    return card('School Year & Section', 'Sections for the selected school year and how full they are', yearSelect(years, S.sy),
      table([['Grade level', (r) => esc(r.grade_levels?.grade_lvl_name)], ['Section', (r) => esc(r.section_name)], ['Adviser', (r) => esc(r.adviser ?? '-')],
        ['Enrolled', (r) => r.n], ['Capacity', (r) => r.cap], ['Availability', avail],
        ['Action', (r) => `<button class="act" type="button" data-act="section" data-id="${r.section_id}">View</button>`]],
        rows, 'No sections have been set up for this school year.') + note());
  },
  async history() {
    const { data, count } = await enrollmentRows((q) => q.neq('sy_id', SY.id));
    return card('Enrollment History', 'Earlier school years for each learner', searchBox(S.q),
      table([['Learner', (r) => `<b>${esc(fullName(r.learners))}</b>`], ['LRN', (r) => esc(r.learners.lrn)], ['School year', (r) => esc(r.school_years?.yr_label)],
        ['Grade and section', gs], ['Outcome', (r) => chip(r.enrollment_status)], ['Recorded', (r) => fmtDate(r.enrolled_at)], ['Action', profile]],
        data, 'No earlier enrollments found.') + pager(S.page, count) + note());
  },
};

async function draw() {
  const cash = me.role === 'cashier';
  const tabs = cash ? [['history', 'Enrollment History']] : [['records', 'Enrollment Records'], ['sections', 'School Year & Section'], ['history', 'Enrollment History']];
  if (cash) S.tab = 'history';
  try {
    let head = '';
    if (!cash) {
      const [a, b, c] = await Promise.all([count(STATUS.enrolled), count(STATUS.pending), count(STATUS.transferred)]);
      head = kpis([{ l: 'Enrolled', v: a.toLocaleString(), s: `School Year ${years.find((y) => y.sy_id === S.sy)?.yr_label ?? ''}` },
        { l: 'Pending Enrollment', v: b.toLocaleString(), s: 'Waiting for documents or fees' }, { l: 'Transferred out', v: c.toLocaleString(), s: 'This school year' }]);
    }
    $('#content').innerHTML = head + pills(tabs, S.tab) + (await panels[S.tab]());
  } catch (e) { $('#content').innerHTML = fail(e); }
  wire({
    tab: (t) => { S.tab = t; S.page = 0; if (t !== 'records') S.section = null; draw(); }, page: (p) => { S.page = p; draw(); },
    sy: (v) => { S.sy = v; S.page = 0; S.section = null; draw(); }, q: (v) => { S.q = v; S.page = 0; return draw(); },
    act: (a, d) => {
      if (a === 'section') { S.section = +d.id; S.tab = 'records'; S.page = 0; draw(); }
      if (a === 'all') { S.section = null; S.page = 0; draw(); }
      if (a === 'new' && me.role === 'registrar') openNew();
    },
  });
}

// Registrar only
async function openNew() {
  const [g, s, fp] = await Promise.all([
    sb.from('grade_levels').select('grade_id,grade_lvl_name').order('sort_order'),
    sb.from('sections').select('section_id,grade_id,section_name').eq('sy_id', SY.id).order('section_name'),
    sb.from('fee_plans').select('*'),
  ]);
  const plans = (fp.data ?? []).filter((p) => (typeof p.is_active === 'boolean' ? p.is_active : /^active$/i.test(String(p.is_active))));
  const d = document.createElement('dialog');
  d.innerHTML = `<form id="nf"><h2>New Enrollment</h2><p class="muted">School year ${esc(SY.label)}</p>
    <label>LRN<input class="fld" name="lrn" required inputmode="numeric" autocomplete="off"></label>
    <label>Grade level<select class="fld" name="grade" required>${(g.data ?? []).map((x) => `<option value="${x.grade_id}">${esc(x.grade_lvl_name)}</option>`).join('')}</select></label>
    <label>Section<select class="fld" name="section"></select></label>
    <label>Fee plan<select class="fld" name="plan"></select></label>
    <label>Enrollment type<select class="fld" name="etype">${ENR_TYPES.map((t) => `<option>${t}</option>`).join('')}</select></label>
    <p class="err" id="nerr" hidden></p>
    <div class="actions"><button class="btn" type="button" id="ncancel">Cancel</button><button class="btn solid" type="submit">Enroll learner</button></div></form>`;
  document.body.append(d); d.showModal();
  const f = d.querySelector('form');
  const fill = () => { f.section.innerHTML = '<option value="">No section yet</option>' +
    (s.data ?? []).filter((x) => String(x.grade_id) === f.grade.value).map((x) => `<option value="${x.section_id}">${esc(x.section_name)}</option>`).join(''); };
  const fillPlans = () => { f.plan.innerHTML = '<option value="">Assign later</option>' +
    plans.filter((p) => p.applies_to == null || String(p.applies_to) === f.grade.value).map((p) => `<option value="${p.fee_plan_id}">${esc(p.plan_name ?? p.plan_code ?? 'Fee plan ' + p.fee_plan_id)}</option>`).join(''); };
  f.grade.onchange = () => { fill(); fillPlans(); }; fill(); fillPlans();
  const close = () => { d.close(); d.remove(); };
  d.querySelector('#ncancel').onclick = close;
  const err = (m) => { const p = d.querySelector('#nerr'); p.textContent = m; p.hidden = false; };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const { data: l } = await sb.from('learners').select('learner_id').eq('lrn', f.lrn.value.trim()).maybeSingle();
    if (!l) return err('No learner has that LRN. Add the learner first.');
    const dup = await sb.from('enrollments').select('enrollment_id', { count: 'exact', head: true }).eq('learner_id', l.learner_id).eq('sy_id', SY.id);
    if (dup.count) return err('This learner is already enrolled for the current school year.');
    const row = { learner_id: l.learner_id, sy_id: SY.id, grade_id: +f.grade.value, section_id: f.section.value ? +f.section.value : null,
      enrollment_status: STATUS.pending, enrolled_at: new Date().toISOString(), enrollment_type: f.etype.value, ...(f.plan.value ? { [FEE_COL]: +f.plan.value } : {}) };
    const ins = await sb.from('enrollments').insert(row).select('enrollment_id').single();
    if (ins.error) return err(ins.error.message);
    await audit(me, 'CREATE_ENROLLMENT', 'enrollments', ins.data.enrollment_id, null, row);
    close(); S.sy = SY.id; S.tab = 'records'; draw();
  };
}

boot(async (user) => {
  me = user;
  if (!['super_admin', 'admin', 'registrar', 'cashier'].includes(me.role)) return deny();
  years = await loadYears();
  S.sy ??= SY.id;
  await draw();
}, { search: false });
