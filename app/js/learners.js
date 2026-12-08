// learners.js: Learner Search (with the learner profile) and All Learners. View only.
import { sb, $, esc, boot, SY } from './common.js';
import { audit } from './schoolui.js';
import { modal, opts } from './modal.js';

const PAGE = document.body.dataset.page;                // 'search' or 'all'
const READERS = ['super_admin', 'admin', 'registrar', 'academic_staff'];   // roles allowed to read the learners table (RLS)
const SIZE = 25;
let me;
const isReg = () => ['registrar', 'super_admin'].includes(me?.role);   // Registrar and Super Admin can add and edit learners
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
const note = (t) => (isReg() ? '' : `<div class="note">${esc(t)}</div>`);
const NOTE_FULL = 'Read-only access to full learner records. Creating and editing is handled by the Registrar and Super Admin.';

// ===== Registrar: add and edit learner =====
const SEXES = ['Female', 'Male'];
const ADDR_TYPE = 'Permanent';                        // learner_addresses.address_type for a new address: confirm your values
let dupOk = '';                                       // possible duplicate the Registrar has already confirmed
const wild = (s) => s.replace(/[%_,()*\\]/g, ' ').trim();   // keeps typed text from acting as an ilike pattern

function learnerDialog(ctx) {
  const l = ctx?.l, g = ctx?.g, a = ctx?.a, v = (x) => esc(x ?? '');
  modal(l ? 'Edit learner' : 'Add learner',
    `<label>LRN (12 digits)<input class="fld" name="lrn" required inputmode="numeric" maxlength="12" autocomplete="off" value="${v(l?.lrn)}" ${l ? 'readonly' : ''}></label>
     <label>First name<input class="fld" name="fn" required value="${v(l?.fname)}"></label>
     <label>Middle name (optional)<input class="fld" name="mn" value="${v(l?.mname)}"></label>
     <label>Last name<input class="fld" name="ln" required value="${v(l?.lname)}"></label>
     <label>Suffix (optional)<input class="fld" name="sf" value="${v(l?.suffix)}"></label>
     <label>Sex<select class="fld" name="sx" required>${opts(SEXES.map((s) => [s, s]), l?.sex)}</select></label>
     <label>Date of birth<input class="fld" name="dob" type="date" required value="${v(l?.birthdate?.slice(0, 10))}"></label>
     <label>Guardian name<input class="fld" name="gn" required value="${v(g?.full_name)}"></label>
     <label>Relationship (optional)<input class="fld" name="gr" value="${v(g?.relationship)}"></label>
     <label>Guardian contact number<input class="fld" name="gc" required inputmode="tel" value="${v(g?.contact_num)}"></label>
     <label>Street (optional)<input class="fld" name="st" value="${v(a?.street)}"></label>
     <label>Barangay (optional)<input class="fld" name="bg" value="${v(a?.barangay)}"></label>
     <label>Municipality or city<input class="fld" name="mu" required value="${v(a?.municipality)}"></label>
     <label>Province<input class="fld" name="pv" required value="${v(a?.province)}"></label>`,
    async (f) => {
      const e = f.elements, t = (k) => e[k].value.trim();
      const row = { fname: t('fn'), mname: t('mn') || null, lname: t('ln'), suffix: t('sf') || null, sex: e.sx.value, birthdate: e.dob.value };
      const gd = { full_name: t('gn'), relationship: t('gr') || null, contact_num: t('gc') };
      const ad = { street: t('st') || null, barangay: t('bg') || null, municipality: t('mu'), province: t('pv') };
      if (new Date(row.birthdate) > new Date()) throw new Error('The date of birth cannot be in the future.');

      if (!l) {
        const lrn = t('lrn');
        if (!/^\d{12}$/.test(lrn)) throw new Error('The LRN must be exactly 12 digits.');
        const same = await sb.from('learners').select('fname,lname').eq('lrn', lrn).maybeSingle();
        if (same.error) throw same.error;
        if (same.data) throw new Error(`LRN ${lrn} already belongs to ${same.data.fname} ${same.data.lname}. Search for that learner instead of adding a new one.`);
        // possible duplicate: same name and date of birth under a different LRN
        const like = await sb.from('learners').select('lrn,fname,lname').ilike('fname', wild(row.fname)).ilike('lname', wild(row.lname)).eq('birthdate', row.birthdate).limit(3);
        if (like.error) throw like.error;
        const sig = `${row.fname}|${row.lname}|${row.birthdate}`.toLowerCase();
        if (like.data?.length && dupOk !== sig) {
          dupOk = sig;
          throw new Error(`Possible duplicate: ${like.data.map((x) => `${x.fname} ${x.lname} (LRN ${x.lrn})`).join(', ')} has the same name and date of birth. If this is a different learner, select Save learner again.`);
        }
        const ins = await sb.from('learners').insert({ lrn, ...row }).select('learner_id').single();
        if (ins.error) throw ins.error;
        const id = ins.data.learner_id;
        const [gi, ai] = await Promise.all([
          sb.from('stud_guardian').insert({ learner_id: id, ...gd, is_primary: true }),
          sb.from('learner_addresses').insert({ learner_id: id, address_type: ADDR_TYPE, ...ad }),
        ]);
        await audit(me, 'CREATE_LEARNER', 'learners', id, null, { lrn, ...row });
        if (gi.error || ai.error) throw new Error(`The learner was added, but the ${gi.error ? 'guardian' : 'address'} could not be saved (${(gi.error || ai.error).message}). Open the learner and select Edit learner to add it.`);
        location.href = `learner-search.html?id=${id}`;
        return;
      }

      const up = await sb.from('learners').update(row).eq('learner_id', l.learner_id);
      if (up.error) throw up.error;
      let gw;
      if (g) { const q = sb.from('stud_guardian').update(gd).eq('learner_id', l.learner_id); gw = g.is_primary ? q.eq('is_primary', true) : q.eq('full_name', g.full_name); }
      else gw = sb.from('stud_guardian').insert({ learner_id: l.learner_id, ...gd, is_primary: true });
      const aw = a ? sb.from('learner_addresses').update(ad).eq('learner_id', l.learner_id).eq('address_type', a.address_type)
        : sb.from('learner_addresses').insert({ learner_id: l.learner_id, address_type: ADDR_TYPE, ...ad });
      const [gr, ar] = await Promise.all([gw, aw]);
      if (gr.error) throw gr.error;
      if (ar.error) throw ar.error;
      await audit(me, 'UPDATE_LEARNER', 'learners', l.learner_id,
        { fname: l.fname, mname: l.mname, lname: l.lname, suffix: l.suffix, sex: l.sex, birthdate: l.birthdate, guardian: g?.full_name ?? null }, { ...row, guardian: gd.full_name });
      await renderProfile(l.learner_id);
    }, l ? 'Save changes' : 'Save learner');
}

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
        ${isReg() ? '<button class="btn solid sm" id="edit" type="button">Edit learner</button>' : ''}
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
    $('#edit')?.addEventListener('click', () => learnerDialog(ctx));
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
        ${isReg() ? '<button class="btn solid sm" id="addBtn" type="button">+ Add learner</button>' : ''}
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
  $('#addBtn')?.addEventListener('click', () => learnerDialog());
  $('#q').focus();
  if (q0.trim().length >= 2) run();
  if (isReg() && new URLSearchParams(location.search).get('new')) learnerDialog();   // sidebar "Add Learner" link
}

// ===== All Learners =====
async function renderAll() {
  $('#content').innerHTML = note('Read-only access to all learners records.') + `
    <div class="card">
      <div class="filters">
        <input id="q" class="fld grow" type="search" placeholder="Search by LRN or name" aria-label="Search learners">
        <select id="fGrade" class="fld" aria-label="Grade level"><option value="">All grades</option></select>
        <select id="fStatus" class="fld" aria-label="Enrollment status"><option value="">All statuses</option></select>
        ${isReg() ? '<button class="btn solid sm" id="addBtn" type="button">+ Add learner</button>' : ''}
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
  $('#addBtn')?.addEventListener('click', () => learnerDialog());
  ['#fGrade', '#fStatus'].forEach((s) => $(s).addEventListener('change', reset));
  $('#prev').addEventListener('click', () => { page--; load(); });
  $('#next').addEventListener('click', () => { page++; load(); });
  load();
}

boot((user) => {
  me = user;
  const id = new URLSearchParams(location.search).get('id');
  document.title = PAGE === 'all' ? 'AcadTrack · All Learners' : 'AcadTrack · Learner Search';
  if (!READERS.includes(me.role)) {
    $('#content').innerHTML = `<div class="card"><b>Not available yet</b>${msg('This page is not built for the ' + esc(me.role.replace('_', ' ')) + ' role yet. Use the dashboard to find a learner.')}</div>`;
    return;
  }
  if (PAGE === 'search' && id) return renderProfile(id);
  return PAGE === 'all' ? renderAll() : renderSearch();
}, { search: false });