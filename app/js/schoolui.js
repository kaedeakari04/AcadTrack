// school-ui.js: helpers shared by the School Records pages (enrollment, forms, documents, school, reports).
import { sb, $, esc } from './common.js';

// ===== things to confirm with your database (values are NOT in the schema file) =====
export const DOC_BUCKET = 'learner-documents';   // Supabase Storage bucket for docu_ver.file_path
export const SF_BUCKET = 'school-forms';         // bucket for sf_records.digital_file_path
export const STATUS = { enrolled: 'Enrolled', pending: 'Pending', transferred: 'Transferred Out' };   // enrollments.enrollment_status
export const DOC = { pending: 'Pending Review', returned: 'Returned', approved: 'Approved' };         // learner_documents.docu_status
export const SF = ['Complete', 'In progress', 'Needs update'];                                         // sf_records.sf_status
export const REQUIRED = 'required%';             // document_types.requirement values that count as required (ilike)
export const PAGE = 25;

const CHIP = { Enrolled: 'green', Approved: 'green', Complete: 'green', Promoted: 'green', Pending: 'blue', 'Pending Review': 'blue',
  'In progress': 'amber', Returned: 'amber', Retained: 'amber', 'Needs update': 'amber', 'To Review': 'red', Missing: 'red',
  'Not started': 'gray', 'Transferred Out': 'gray' };
export const chip = (s) => `<span class="chip ${CHIP[s] || 'gray'}">${esc(s || '-')}</span>`;
export const fullName = (l) => (l ? [l.fname, l.mname && l.mname[0] + '.', l.lname, l.suffix].filter(Boolean).join(' ') : '');
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '-');
export const nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
export const clean = (s) => s.replace(/[,()%*]/g, ' ').trim();
export const searchOr = (q) => { const s = clean(q); return `lrn.ilike.%${s}%,fname.ilike.%${s}%,lname.ilike.%${s}%`; };

// ===== markup =====
export const kpis = (items) => `<div class="kpis">${items.map((k) =>
  `<div class="card"><span class="l">${esc(k.l)}</span><span class="v">${esc(k.v)}</span><span class="s">${esc(k.s || '')}</span></div>`).join('')}</div>`;
export const pills = (tabs, active) => `<div class="pills" role="tablist">${tabs.map(([id, l]) =>
  `<button class="pill" role="tab" type="button" data-tab="${id}" aria-selected="${id === active}">${esc(l)}</button>`).join('')}</div>`;
export const card = (title, sub, controls, inner) =>
  `<section class="card"><div class="panel-h"><div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div><div class="filters">${controls || ''}</div></div>${inner}</section>`;
export const searchBox = (v = '') => `<input class="fld" id="q" type="search" placeholder="Search by LRN or name" aria-label="Search by LRN or name" value="${esc(v)}">`;
export const yearSelect = (list, v) => `<label class="inl">School year: <select class="fld" id="sy">${list.map((y) =>
  `<option value="${y.sy_id}" ${y.sy_id === v ? 'selected' : ''}>${esc(y.yr_label)}</option>`).join('')}</select></label>`;
export function table(cols, rows, empty = 'Nothing here yet.') {
  if (!rows.length) return `<p class="empty">${esc(empty)}</p>`;
  return `<div class="tbl-wrap plain"><table class="tbl plain"><thead><tr>${cols.map((c) => `<th scope="col">${esc(c[0])}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td>${c[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
export const pager = (page, total) => {
  const pages = Math.max(1, Math.ceil(total / PAGE));
  return `<div class="meta"><span>${total ? `Showing ${page * PAGE + 1}-${Math.min(total, (page + 1) * PAGE)} of ${total}` : ''}</span>` +
    `<div class="pager"><button class="btn sm" type="button" data-pg="${page - 1}" ${page <= 0 ? 'disabled' : ''}>Previous</button><span>Page ${page + 1} of ${pages}</span>` +
    `<button class="btn sm" type="button" data-pg="${page + 1}" ${page + 1 >= pages ? 'disabled' : ''}>Next</button></div></div>`;
};
export const deny = () => { $('#content').innerHTML = '<div class="note">This page is not available for your role.</div>'; };
export const fail = (e) => `<section class="card"><p class="err">Could not load this page: ${esc(e?.message || e)}. Check that the tables exist and that your role is allowed to read them.</p></section>`;

// one place that wires tabs, paging, filters and row actions for a page
export function wire(h) {
  const c = $('#content');
  c.onclick = (e) => {
    const t = e.target.closest('[data-tab],[data-pg],[data-act]');
    if (!t || t.disabled) return;
    if (t.dataset.tab) h.tab?.(t.dataset.tab);
    else if (t.dataset.pg) h.page?.(+t.dataset.pg);
    else if (t.dataset.act) h.act?.(t.dataset.act, t.dataset);
  };
  c.onchange = (e) => { if (e.target.id === 'sy') h.sy?.(+e.target.value); else h.change?.(e.target); };
  let tm;
  c.oninput = (e) => {
    if (e.target.id !== 'q' || !h.q) return;
    const v = e.target.value; clearTimeout(tm);
    tm = setTimeout(async () => { await h.q(v); const i = $('#q'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 350);
  };
}

// ===== data =====
export async function loadYears() {
  const { data, error } = await sb.from('school_years').select('sy_id,yr_label,is_current').order('start_date', { ascending: false });
  if (error) throw error;
  return data ?? [];
}
export async function fetchAll(make) {   // make() must return a fresh query each call
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make().range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}
export const audit = (me, action, table, id, oldV, newV) =>
  sb.from('audit_logs').insert({ user_id: me.id, action, table_affected: table, record_id: String(id), old_value: oldV ?? null, new_value: newV ?? null });
export async function fileUrl(path, bucket = DOC_BUCKET) {
  const { data } = await sb.storage.from(bucket).createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
}
export function downloadCsv(name, head, rows) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([[head, ...rows].map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
