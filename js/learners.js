// learners.js: powers learner-search.html and learners.html (view only).
import { sb, $, esc, boot, SY, SEARCH_SVG } from './common.js';

const PAGE = document.body.dataset.page;               // 'search' or 'all'
const READERS = ['super_admin', 'admin', 'registrar'];  // roles allowed to read the learners table (RLS)
const SIZE = 25;
const CACHE = {};                                       // learner_id -> { l: learner, en: enrollment }

// ===== helpers =====
const initials = (l) => `${l.fname?.[0] ?? ''}${l.lname?.[0] ?? ''}`.toUpperCase();
const fullName = (l) => `${l.lname}, ${l.fname}${l.mname ? ' ' + l.mname[0] + '.' : ''}${l.suffix ? ' ' + l.suffix : ''}`;
const klass = (en) => (en ? [en.grade, en.section].filter(Boolean).join(' · ') || '—' : 'Not enrolled this year');
const tone = (s) => {
  const t = String(s ?? '').toLowerCase();
  if (/enrolled|active|complete/.test(t)) return 'green';
  if (/pending|waiting|incomplete/.test(t)) return 'amber';
  if (/transfer|drop|withdraw|inactive|graduat/.test(t)) return 'gray';
  return 'blue';
};
const chip = (t) => `<span class="chip ${tone(t)}">${esc(t || '—')}</span>`;
const fmtDate = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' }) : '—');
const age = (d) => {
  const b = new Date(d + 'T00:00:00'), n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--;
  return a;
};
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const msg = (t) => `<span class="muted">${t}</span>`;

async function lookup(table, col, ids) {               // rows keyed by id, no foreign-key embeds needed
  const u = [...new Set(ids.filter((x) => x != null))];
  if (!u.length) return {};
  const { data, error } = await sb.from(table).select('*').in(col, u);
  if (error) throw error;
  return Object.fromEntries(data.map((r) => [r[col], r]));
}
async function distinct(table, col, extra = (q) => q) {
  const { data } = await extra(sb.from(table).select(col).limit(5000));
  return [...new Set((data ?? []).map((r) => r[col]).filter(Boolean))].sort();
}
const options = (sel, list) => $(sel).insertAdjacentHTML('beforeend', list.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join(''));
async function fillGrades() {
  const { data } = await sb.from('grade_levels').select('grade_id,grade_lvl_name').order('sort_order');
  $('#fGrade').insertAdjacentHTML('beforeend', (data ?? []).map((g) => `<option value="${g.grade_id}">${esc(g.grade_lvl_name)}</option>`).join(''));
}

// current-year enrollment, grade and section for a list of learners
async function enrich(list) {
  const ids = list.map((l) => l.learner_id);
  if (!ids.length) return {};
  const { data: en, error } = await sb.from('enrollments')
    .select('learner_id,grade_id,section_id,enrollment_status,enrolled_at,enrollment_type').eq('sy_id', SY.id).in('learner_id', ids);
  if (error) throw error;
  const [gr, sc] = await Promise.all([
    lookup('grade_levels', 'grade_id', en.map((e) => e.grade_id)),
    lookup('sections', 'section_id', en.map((e) => e.section_id)),
  ]);
  const by = {};
  en.forEach((e) => { by[e.learner_id] = { ...e, grade: gr[e.grade_id]?.grade_lvl_name, section: sc[e.section_id]?.section_name }; });
  return by;
}

async function findLearners({ text = '', grade = '', estatus = '', lstatus = '', from = 0, to = SIZE - 1 }) {
  let q = sb.from('learners').select('*', { count: 'exact' });
  for (const t of text.split(/\s+/).map((x) => x.replace(/[%,()*\\]/g, '')).filter(Boolean)) {
    q = q.or(`lrn.ilike.%${t}%,fname.ilike.%${t}%,mname.ilike.%${t}%,lname.ilike.%${t}%`);
  }
  if (lstatus) q = q.eq('learner_status', lstatus);
  if (grade || estatus) {                               // grade and enrollment status live on enrollments
    let e = sb.from('enrollments').select('learner_id').eq('sy_id', SY.id).limit(5000);
    if (grade) e = e.eq('grade_id', grade);
    if (estatus) e = e.eq('enrollment_status', estatus);
    const { data, error } = await e;
    if (error) throw error;
    if (!data.length) return { rows: [], total: 0 };
    q = q.in('learner_id', data.map((r) => r.learner_id));
  }
  const { data, error, count } = await q.order('lname').order('fname').range(from, to);
  if (error) throw error;
  const en = await enrich(data);
  data.forEach((l) => { CACHE[l.learner_id] = { l, en: en[l.learner_id] }; });
  return { rows: data, total: count ?? data.length };
}

// ===== learner details panel (view only) =====
function ensureDrawer() {
  if ($('#drawer')) return;
  document.body.insertAdjacentHTML('beforeend', '<dialog class="drawer" id="drawer"></dialog>');
  $('#drawer').addEventListener('click', (e) => { if (e.target.id === 'drawer' || e.target.closest('[data-close]')) $('#drawer').close(); });
}
async function openLearner(id) {
  const { l, en } = CACHE[id];
  const d = $('#drawer');
  const field = (k, v) => `<dt>${esc(k)}</dt><dd>${v}</dd>`;
  const head = `<div class="dr-top"><div class="ini big">${esc(initials(l))}</div>
    <div class="who"><h2>${esc(fullName(l))}</h2><span class="muted">LRN ${esc(l.lrn)}</span></div>
    <button class="btn sm" data-close type="button">Close</button></div>
    <h3>Learner</h3><dl class="dl">${field('Sex', esc(l.sex))}${field('Birthdate', esc(fmtDate(l.birthdate)) + (l.birthdate ? ` (${age(l.birthdate)} yrs)` : ''))}${field('Learner status', chip(l.learner_status))}</dl>
    <h3>Enrollment · School Year ${esc(SY.label)}</h3>${en
      ? `<dl class="dl">${field('Grade and section', esc(klass(en)))}${field('Status', chip(en.enrollment_status))}${field('Type', esc(en.enrollment_type || '—'))}${field('Enrolled on', esc(en.enrolled_at ? fmtDate(en.enrolled_at.slice(0, 10)) : '—'))}</dl>`
      : msg('Not enrolled this school year.')}`;
  const tail = (g, a) => `<h3>Guardians</h3>${g}<h3>Addresses</h3>${a}<p class="muted" style="margin-top:24px">View only. The Registrar edits learner records.</p></div>`;
  d.innerHTML = `<div class="dr">${head}${tail(msg('Loading…'), msg('Loading…'))}`;
  if (!d.open) d.showModal();

  const [g, a] = await Promise.all([
    sb.from('stud_guardian').select('*').eq('learner_id', id).order('is_primary', { ascending: false }),
    sb.from('learner_addresses').select('*').eq('learner_id', id),
  ]);
  const guardians = g.error ? `<span class="err">${esc(g.error.message)}</span>` : g.data.map((x) =>
    `<div class="item"><div><b>${esc(x.full_name)}</b><br><span>${esc([x.relationship, x.contact_num, x.occupation].filter(Boolean).join(' · '))}</span></div><i>${x.is_primary ? chip('Primary') : ''}</i></div>`).join('') || msg('No guardian on record.');
  const addresses = a.error ? `<span class="err">${esc(a.error.message)}</span>` : a.data.map((x) =>
    `<div class="item"><div><b>${esc(x.address_type)}</b><br><span>${esc([x.street, x.barangay, x.municipality, x.province, x.zipcode].filter(Boolean).join(', ') || '—')}</span></div></div>`).join('') || msg('No address on record.');
  d.innerHTML = `<div class="dr">${head}${tail(guardians, addresses)}`;
}

// ===== Learner Search =====
async function renderSearch() {
  const q0 = new URLSearchParams(location.search).get('q') ?? '';
  $('#content').innerHTML = `
    <div class="page-head"><h1>Learner Search</h1><p>Find a learner by LRN or name. View only.</p></div>
    <div class="card">
      <div class="filters">
        <label class="search grow">${SEARCH_SVG}<input id="q" type="search" placeholder="Search by LRN or name" value="${esc(q0)}" aria-label="Search learners"></label>
        <select id="fGrade" class="fld" aria-label="Grade level"><option value="">All grade levels</option></select>
      </div>
      <div id="out">${msg('Type at least 2 characters of a name or LRN.')}</div>
    </div>`;
  await fillGrades();
  let seq = 0;
  const run = async () => {
    const text = $('#q').value.trim(), out = $('#out'), my = ++seq;
    if (text.length < 2) { out.innerHTML = msg('Type at least 2 characters of a name or LRN.'); return; }
    out.innerHTML = msg('Searching…');
    try {
      const { rows, total } = await findLearners({ text, grade: $('#fGrade').value, to: 19 });
      if (my !== seq) return;
      out.innerHTML = rows.length
        ? `<div class="meta" style="margin-bottom:6px">${total.toLocaleString('en-PH')} match${total === 1 ? '' : 'es'}${total > rows.length ? `, showing the first ${rows.length}. Add more of the name or LRN to narrow it down.` : ''}</div>` +
          rows.map((l) => `<button class="res" type="button" data-id="${l.learner_id}"><span class="ini">${esc(initials(l))}</span>
            <span class="who"><b>${esc(fullName(l))}</b><span>LRN ${esc(l.lrn)} · ${esc(klass(CACHE[l.learner_id].en))}</span></span>${chip(l.learner_status)}</button>`).join('')
        : msg('No learner found.');
    } catch (e) { if (my === seq) out.innerHTML = `<span class="err">Could not search: ${esc(e.message)}</span>`; }
  };
  $('#q').addEventListener('input', debounce(run));
  $('#fGrade').addEventListener('change', run);
  $('#out').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) openLearner(b.dataset.id); });
  $('#q').focus();
  if (q0.trim().length >= 2) run();
}

// ===== All Learners =====
async function renderAll() {
  $('#content').innerHTML = `
    <div class="page-head"><h1>All Learners</h1><p>Every learner on record, with their School Year ${esc(SY.label)} enrollment. View only.</p></div>
    <div class="card">
      <div class="filters">
        <label class="search grow">${SEARCH_SVG}<input id="q" type="search" placeholder="Filter by LRN or name" aria-label="Filter learners"></label>
        <select id="fGrade" class="fld" aria-label="Grade level"><option value="">All grade levels</option></select>
        <select id="fEnroll" class="fld" aria-label="Enrollment status"><option value="">All enrollment statuses</option></select>
        <select id="fStatus" class="fld" aria-label="Learner status"><option value="">All learner statuses</option></select>
        <button class="btn" id="clear" type="button">Clear</button>
      </div>
      <div class="meta"><span id="count"></span>
        <div class="pager"><button class="btn sm" id="prev" type="button">Previous</button><span id="pg"></span><button class="btn sm" id="next" type="button">Next</button></div></div>
      <div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>LRN</th><th>Learner</th><th>Sex</th><th>Grade and section</th><th>Enrollment</th><th>Learner status</th></tr></thead>
        <tbody id="rows"></tbody></table></div>
    </div>`;
  const [, enrollStatuses, learnerStatuses] = await Promise.all([
    fillGrades(),
    distinct('enrollments', 'enrollment_status', (q) => q.eq('sy_id', SY.id)),
    distinct('learners', 'learner_status'),
  ]);
  options('#fEnroll', enrollStatuses);
  options('#fStatus', learnerStatuses);

  let page = 0, seq = 0;
  const row = (l) => {
    const en = CACHE[l.learner_id].en;
    return `<tr tabindex="0" data-id="${l.learner_id}"><td>${esc(l.lrn)}</td><td class="nm">${esc(fullName(l))}</td><td>${esc(l.sex)}</td>
      <td>${esc(klass(en))}</td><td>${en ? chip(en.enrollment_status) : msg('—')}</td><td>${chip(l.learner_status)}</td></tr>`;
  };
  const load = async () => {
    const my = ++seq;
    $('#rows').innerHTML = `<tr><td colspan="6">${msg('Loading…')}</td></tr>`;
    try {
      const { rows, total } = await findLearners({
        text: $('#q').value, grade: $('#fGrade').value, estatus: $('#fEnroll').value, lstatus: $('#fStatus').value,
        from: page * SIZE, to: page * SIZE + SIZE - 1,
      });
      if (my !== seq) return;
      const pages = Math.max(1, Math.ceil(total / SIZE));
      $('#count').textContent = `${total.toLocaleString('en-PH')} learner${total === 1 ? '' : 's'}`;
      $('#pg').textContent = `Page ${page + 1} of ${pages}`;
      $('#prev').disabled = page === 0;
      $('#next').disabled = page + 1 >= pages;
      $('#rows').innerHTML = rows.map(row).join('') || `<tr><td colspan="6">${msg('No learners match these filters.')}</td></tr>`;
    } catch (e) { if (my === seq) $('#rows').innerHTML = `<tr><td colspan="6" class="err">Could not load: ${esc(e.message)}</td></tr>`; }
  };
  const reset = () => { page = 0; load(); };
  $('#q').addEventListener('input', debounce(reset));
  ['#fGrade', '#fEnroll', '#fStatus'].forEach((s) => $(s).addEventListener('change', reset));
  $('#clear').addEventListener('click', () => { $('#q').value = ''; ['#fGrade', '#fEnroll', '#fStatus'].forEach((s) => { $(s).value = ''; }); reset(); });
  $('#prev').addEventListener('click', () => { page--; load(); });
  $('#next').addEventListener('click', () => { page++; load(); });
  $('#rows').addEventListener('click', (e) => { const r = e.target.closest('tr[data-id]'); if (r) openLearner(r.dataset.id); });
  $('#rows').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const r = e.target.closest('tr[data-id]'); if (r) openLearner(r.dataset.id); } });
  load();
}

boot((me) => {
  document.title = PAGE === 'all' ? 'AcadTrack · All Learners' : 'AcadTrack · Learner Search';
  if (!READERS.includes(me.role)) {
    $('#content').innerHTML = `<div class="card"><b>Not available yet</b>${msg('This page is not built for the ' + esc(me.role.replace('_', ' ')) + ' role yet. Use the dashboard to find a learner.')}</div>`;
    return;
  }
  ensureDrawer();
  return PAGE === 'all' ? renderAll() : renderSearch();
});
