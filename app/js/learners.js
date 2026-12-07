// learners.js: Learner Search (with the learner profile) and All Learners. View only.
import { sb, $, esc, boot, SY } from './common.js';

const PAGE = document.body.dataset.page;                // 'search' or 'all'
const READERS = ['super_admin', 'admin', 'registrar'];   // roles allowed to read the learners table (RLS)
const SIZE = 25;
const CACHE = {};                                        // learner_id -> { l, en, docs }
const OPEN_DOC = /missing|return/i;                      // document statuses that count as "missing"

// ===== helpers =====
const initials = (l) => `${l.fname?.[0] ?? ''}${l.lname?.[0] ?? ''}`.toUpperCase();
const shortName = (l) => `${l.fname} ${l.lname}${l.suffix ? ' ' + l.suffix : ''}`;
const klass = (en, sep = ' - ') => (en ? [en.grade, en.section].filter(Boolean).join(sep) || '—' : 'Not enrolled this year');
const tone = (s) => {
  const t = String(s ?? '').toLowerCase();
  if (/paid|settled/.test(t)) return 'green';
  if (/enrolled|active/.test(t)) return 'yel';
  if (/pending|waiting|hold|incomplete/.test(t)) return 'amber';
  if (/transfer|drop|withdraw|inactive|graduat/.test(t)) return 'gray';
  return 'blue';
};
const chip = (t, c) => `<span class="chip ${c ?? tone(t)}">${esc(t || '—')}</span>`;
const docTone = (s) => (/missing|return/i.test(s) ? 'red' : /pending|resubmit/i.test(s) ? 'amber' : 'green');
const fmtDate = (d) => (d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' }) : '—');
const peso = (n) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(n || 0);
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const msg = (t) => `<span class="muted">${t}</span>`;
const note = (t) => `<div class="note">${esc(t)}</div>`;
const NOTE_FULL = 'Read-only access to full learner records. Creating and editing is handled by the Registrar.';

async function lookup(table, col, ids) {                // rows keyed by id, no foreign-key embeds needed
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
const table = (heads, body, none) => (body
  ? `<div class="tbl-wrap"><table class="tbl"><thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
  : msg(none));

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
// how many documents each learner is missing
async function docInfo(ids) {
  if (!ids.length) return {};
  const { data, error } = await sb.from('learner_documents').select('learner_id,docu_status').in('learner_id', ids);
  if (error) throw error;
  const by = {};
  data.forEach((d) => { const x = (by[d.learner_id] ??= { total: 0, missing: 0 }); x.total++; if (OPEN_DOC.test(d.docu_status)) x.missing++; });
  return by;
}

async function findLearners({ text = '', grade = '', estatus = '', from = 0, to = SIZE - 1, withDocs = false }) {
  let q = sb.from('learners').select('*', { count: 'exact' });
  for (const t of text.split(/\s+/).map((x) => x.replace(/[%,()*\\]/g, '')).filter(Boolean)) {
    q = q.or(`lrn.ilike.%${t}%,fname.ilike.%${t}%,mname.ilike.%${t}%,lname.ilike.%${t}%`);
  }
  if (grade || estatus) {                                // grade and enrollment status live on enrollments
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
  const ids = data.map((l) => l.learner_id);
  const [en, docs] = await Promise.all([enrich(data), withDocs ? docInfo(ids) : {}]);
  data.forEach((l) => { CACHE[l.learner_id] = { l, en: en[l.learner_id], docs: docs[l.learner_id] }; });
  return { rows: data, total: count ?? data.length };
}

// ===== Learner profile (opened from Learner Search or All Learners) =====
const TAB = {
  profile: async ({ l, en, g, a }) => {
    const f = (k, v) => `<div><dt>${esc(k)}:</dt><dd>${v || '—'}</dd></div>`;
    const addr = a ? ([a.municipality, a.province].filter(Boolean).join(', ') || [a.street, a.barangay].filter(Boolean).join(', ')) : '';
    return `<dl class="pf">${f('LRN', esc(l.lrn))}${f('Sex', esc(l.sex))}
      ${f('Guardian', g ? esc(g.full_name) + (g.relationship ? ` <span class="muted">(${esc(g.relationship)})</span>` : '') : '')}
      ${f('Grade & Section', en ? esc([en.grade, en.section].filter(Boolean).join(' | ')) : '')}${f('Date of birth', esc(fmtDate(l.birthdate)))}
      ${f('Emergency contact', g ? esc(g.contact_num) : '')}${f('Status', esc(en?.enrollment_status ?? l.learner_status))}${f('Address', esc(addr))}</dl>`;
  },
  enrollment: async ({ l }) => {
    const { data, error } = await sb.from('enrollments').select('*').eq('learner_id', l.learner_id).order('enrolled_at', { ascending: false });
    if (error) throw error;
    const [sy, gr, sc] = await Promise.all([
      lookup('school_years', 'sy_id', data.map((e) => e.sy_id)),
      lookup('grade_levels', 'grade_id', data.map((e) => e.grade_id)),
      lookup('sections', 'section_id', data.map((e) => e.section_id)),
    ]);
    return table(['School year', 'Grade', 'Section', 'Status', 'Type', 'Enrolled on'], data.map((e) =>
      `<tr><td>${esc(sy[e.sy_id]?.yr_label ?? '—')}</td><td>${esc(gr[e.grade_id]?.grade_lvl_name ?? '—')}</td><td>${esc(sc[e.section_id]?.section_name ?? '—')}</td>
       <td>${chip(e.enrollment_status)}</td><td>${esc(e.enrollment_type || '—')}</td><td>${esc(fmtDate(e.enrolled_at))}</td></tr>`).join(''), 'No enrollment records.');
  },
  documents: async ({ l }) => {
    const { data: ld, error } = await sb.from('learner_documents').select('*').eq('learner_id', l.learner_id);
    if (error) throw error;
    const ids = ld.map((d) => d.learner_docu_id);
    const [ty, ver] = await Promise.all([
      lookup('document_types', 'docutype_id', ld.map((d) => d.docutype_id)),
      ids.length ? sb.from('docu_ver').select('learner_docu_id,uploaded_at').eq('is_current', true).in('learner_docu_id', ids) : { data: [] },
    ]);
    const up = Object.fromEntries((ver.data ?? []).map((v) => [v.learner_docu_id, v.uploaded_at]));
    return table(['Document', 'Requirement', 'Status', 'Last upload', 'Remarks'], ld.map((d) =>
      `<tr><td class="nm">${esc(ty[d.docutype_id]?.docu_name ?? 'Document')}</td><td>${esc(ty[d.docutype_id]?.requirement ?? '—')}</td>
       <td>${chip(d.docu_status, docTone(d.docu_status))}</td><td>${esc(up[d.learner_docu_id] ? fmtDate(up[d.learner_docu_id]) : '—')}</td><td>${esc(d.remarks || '—')}</td></tr>`).join(''), 'No documents on record.');
  },
  payments: async ({ l }) => {
    const { data: en, error: e1 } = await sb.from('enrollments').select('enrollment_id').eq('learner_id', l.learner_id);
    if (e1) throw e1;
    const eids = en.map((e) => e.enrollment_id);
    const { data: tx, error } = eids.length
      ? await sb.from('payment_transactions').select('*').in('enrollment_id', eids).order('created_at', { ascending: false })
      : { data: [] };
    if (error) throw error;
    const tids = tx.map((t) => t.transaction_id);
    const holds = tids.length ? (await sb.from('payment_holds').select('transaction_id,reason').is('released_at', null).in('transaction_id', tids)).data ?? [] : [];
    const held = Object.fromEntries(holds.map((h) => [h.transaction_id, h.reason]));
    return table(['Date', 'Amount', 'Mode', 'Status'], tx.map((t) =>
      `<tr><td>${esc(fmtDate(t.created_at))}</td><td>${esc(peso(t.amount))}</td><td>${esc(t.payment_mode)}</td>
       <td>${chip(t.transaction_status)}${held[t.transaction_id] ? ' ' + chip('On hold', 'amber') : ''}</td></tr>`).join(''), 'No payments on record.');
  },
};

async function renderProfile(id) {
  const c = $('#content'), top = note(NOTE_FULL);
  c.innerHTML = top + `<div class="card">${msg('Loading…')}</div>`;
  try {
    const { data: l, error } = await sb.from('learners').select('*').eq('learner_id', id).maybeSingle();
    if (error) throw error;
    if (!l) {
      c.innerHTML = top + `<div class="card"><b>Learner not found</b>${msg('This learner does not exist or you do not have access.')}<a class="btn sm" href="learner-search.html">Back to search</a></div>`;
      return;
    }
    const [enMap, gq, aq] = await Promise.all([
      enrich([l]),
      sb.from('stud_guardian').select('*').eq('learner_id', id).order('is_primary', { ascending: false }),
      sb.from('learner_addresses').select('*').eq('learner_id', id),
    ]);
    const en = enMap[l.learner_id];
    const addrs = aq.data ?? [];
    const ctx = { l, en, g: gq.data?.[0], a: addrs.find((x) => /perm|home|resid/i.test(x.address_type)) ?? addrs[0] };

    c.innerHTML = top + `
      <div class="card pf-head"><span class="ini xl">${esc(initials(l))}</span>
        <div class="pf-who"><h1 class="pf-name">${esc(shortName(l))}</h1>
          <div class="pf-meta"><span>LRN ${esc(l.lrn)} | ${esc(en ? [en.grade, en.section].filter(Boolean).join(' | ') || '—' : 'Not enrolled this year')}</span>${chip(en?.enrollment_status ?? l.learner_status)}</div></div>
        <button class="btn sm" id="back" type="button">Back</button></div>
      <div class="tabs" role="tablist">${[['profile', 'Profile'], ['enrollment', 'Enrollment'], ['documents', 'Documents'], ['payments', 'Payments']]
        .map(([k, t]) => `<button class="tab" role="tab" type="button" data-tab="${k}">${t}</button>`).join('')}</div>
      <div class="card" id="tab"></div>`;

    const show = async (t) => {
      document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
      const box = $('#tab');
      box.innerHTML = msg('Loading…');
      try { box.innerHTML = await TAB[t](ctx); }
      catch (e) { box.innerHTML = `<span class="err">Could not load: ${esc(e.message)}</span>`; }
    };
    $('.tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
    $('#back').addEventListener('click', () => (history.length > 1 ? history.back() : (location.href = 'learner-search.html')));
    show('profile');
  } catch (e) { c.innerHTML = top + `<div class="card err">Could not load the learner: ${esc(e.message)}</div>`; }
}

// ===== Learner Search =====
async function renderSearch() {
  const q0 = new URLSearchParams(location.search).get('q') ?? '';
  $('#content').innerHTML = note(NOTE_FULL) + `
    <div class="card">
      <div class="filters">
        <input id="q" class="fld grow" type="search" placeholder="Search by LRN or name" value="${esc(q0)}" aria-label="Search learners">
        <select id="fGrade" class="fld" aria-label="Grade level"><option value="">All grades</option></select>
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
          rows.map((l) => { const { en } = CACHE[l.learner_id];
            return `<a class="res" href="learner-search.html?id=${l.learner_id}"><span class="ini">${esc(initials(l))}</span>
              <span class="who"><b>${esc(shortName(l))}</b><span>LRN ${esc(l.lrn)} · ${esc(klass(en))}</span></span>${chip(en?.enrollment_status ?? l.learner_status)}</a>`; }).join('')
        : msg('No learner found.');
    } catch (e) { if (my === seq) out.innerHTML = `<span class="err">Could not search: ${esc(e.message)}</span>`; }
  };
  $('#q').addEventListener('input', debounce(run));
  $('#fGrade').addEventListener('change', run);
  $('#q').focus();
  if (q0.trim().length >= 2) run();
}

// ===== All Learners =====
async function renderAll() {
  $('#content').innerHTML = note('Read-only access to all learners records.') + `
    <div class="card">
      <div class="filters">
        <input id="q" class="fld grow" type="search" placeholder="Search by LRN or name" aria-label="Search learners">
        <select id="fGrade" class="fld" aria-label="Grade level"><option value="">All grades</option></select>
        <select id="fStatus" class="fld" aria-label="Enrollment status"><option value="">All statuses</option></select>
      </div>
      <div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>Learner</th><th>LRN</th><th>Grade/Section</th><th>Status</th><th>Documents</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div>
      <div class="meta"><span id="count"></span>
        <div class="pager"><button class="btn sm" id="prev" type="button">Previous</button><span id="pg"></span><button class="btn sm" id="next" type="button">Next</button></div></div>
    </div>`;
  const [, statuses] = await Promise.all([fillGrades(), distinct('enrollments', 'enrollment_status', (q) => q.eq('sy_id', SY.id))]);
  options('#fStatus', statuses);

  let page = 0, seq = 0;
  const docCell = (d) => (!d || !d.total ? msg('—') : d.missing ? chip(`${d.missing} missing`, d.missing > 1 ? 'red' : 'amber') : chip('Complete', 'green'));
  const row = (l) => {
    const { en, docs } = CACHE[l.learner_id];
    return `<tr><td><span class="nmw"><span class="ini sm">${esc(initials(l))}</span>${esc(shortName(l))}</span></td><td>${esc(l.lrn)}</td>
      <td>${esc(en ? klass(en) : '—')}</td><td>${chip(en?.enrollment_status ?? l.learner_status)}</td><td>${docCell(docs)}</td>
      <td><a class="btn sm view" href="learner-search.html?id=${l.learner_id}">View</a></td></tr>`;
  };
  const load = async () => {
    const my = ++seq;
    $('#rows').innerHTML = `<tr><td colspan="6">${msg('Loading…')}</td></tr>`;
    try {
      const { rows, total } = await findLearners({
        text: $('#q').value, grade: $('#fGrade').value, estatus: $('#fStatus').value,
        from: page * SIZE, to: page * SIZE + SIZE - 1, withDocs: true,
      });
      if (my !== seq) return;
      const pages = Math.max(1, Math.ceil(total / SIZE));
      $('#count').textContent = `Showing ${rows.length} of ${total.toLocaleString('en-PH')} learner${total === 1 ? '' : 's'}`;
      $('#pg').textContent = `Page ${page + 1} of ${pages}`;
      $('#prev').disabled = page === 0;
      $('#next').disabled = page + 1 >= pages;
      $('#rows').innerHTML = rows.map(row).join('') || `<tr><td colspan="6">${msg('No learners match these filters.')}</td></tr>`;
    } catch (e) { if (my === seq) $('#rows').innerHTML = `<tr><td colspan="6" class="err">Could not load: ${esc(e.message)}</td></tr>`; }
  };
  const reset = () => { page = 0; load(); };
  $('#q').addEventListener('input', debounce(reset));
  ['#fGrade', '#fStatus'].forEach((s) => $(s).addEventListener('change', reset));
  $('#prev').addEventListener('click', () => { page--; load(); });
  $('#next').addEventListener('click', () => { page++; load(); });
  load();
}

boot((me) => {
  const id = new URLSearchParams(location.search).get('id');
  document.title = PAGE === 'all' ? 'AcadTrack · All Learners' : 'AcadTrack · Learner Search';
  if (!READERS.includes(me.role)) {
    $('#content').innerHTML = `<div class="card"><b>Not available yet</b>${msg('This page is not built for the ' + esc(me.role.replace('_', ' ')) + ' role yet. Use the dashboard to find a learner.')}</div>`;
    return;
  }
  if (PAGE === 'search' && id) return renderProfile(id);
  return PAGE === 'all' ? renderAll() : renderSearch();
}, { search: false });
