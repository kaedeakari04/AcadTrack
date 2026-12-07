// documents.js: Document Records, Pending Review, Returned Documents, Document History.
// Admin: reviews pending documents (preview, approve, or return with a required reason).
// Registrar: uploads documents and new versions after a return. Super Admin: read only.
import { boot, $, esc, sb } from './common.js';
import { DOC, DOC_BUCKET, PAGE, chip, fullName, fmtDate, kpis, pills, card, table, pager, wire, searchBox, searchOr, fileUrl, audit, deny, fail } from './schoolui.js';

const qs = new URLSearchParams(location.search);
const S = { tab: ['records', 'pending', 'returned', 'history'].includes(qs.get('tab')) ? qs.get('tab') : 'records', type: '', q: '', page: 0, sel: +qs.get('id') || null };
let me, types = [];
const cache = new Map();
const LD = 'learner_docu_id,docu_status,remarks,learner_id,docutype_id,learners!inner(lrn,fname,mname,lname,suffix),document_types(docu_name),docu_ver(version_id,version_no,file_path,is_current,uploaded_at)';
const cur = (r) => (r.docu_ver || []).find((v) => v.is_current) || [...(r.docu_ver || [])].sort((a, b) => b.version_no - a.version_no)[0];
const NOTE = '<p class="muted">Read only. The Admin reviews documents and the Registrar uploads and maintains them.</p>';
const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const count = async (st) => (await sb.from('learner_documents').select('learner_docu_id', { count: 'exact', head: true }).eq('docu_status', st)).count ?? 0;
const typeSel = () => `<label class="inl">Type: <select class="fld" id="tf"><option value="">All types</option>${types.map((t) => `<option value="${t.docutype_id}" ${String(t.docutype_id) === S.type ? 'selected' : ''}>${esc(t.docu_name)}</option>`).join('')}</select></label>`;
const isAdmin = () => me.role === 'admin';
const isRegistrar = () => me.role === 'registrar';

// When each document was approved/returned, taken from the audit log (written by decide() below).
// If this role cannot read audit_logs, the pages fall back to the upload date.
async function decisions(ids) {
  const by = new Map();
  if (!ids.length) return by;
  try {
    const { data, error } = await sb.from('audit_logs').select('record_id,action,created_at').in('action', ['APPROVE_DOCUMENT', 'RETURN_DOCUMENT'])
      .in('record_id', ids.map(String)).order('created_at');
    if (error) throw error;
    (data ?? []).forEach((a) => { const k = +a.record_id; if (!by.has(k)) by.set(k, []); by.get(k).push(a); });
  } catch { /* fall back to upload dates */ }
  return by;
}

function actions(r, tab) {
  const a = [];
  if (isAdmin() && tab === 'pending' && r.docu_status === DOC.pending) a.push(`<button class="act" type="button" data-act="select" data-id="${r.learner_docu_id}">Review</button>`);
  a.push(`<button class="act" type="button" data-act="view" data-id="${r.learner_docu_id}">View file</button>`);
  if (isRegistrar() && r.docu_status === DOC.returned) a.push(`<button class="act" type="button" data-act="reupload" data-id="${r.learner_docu_id}">Upload new version</button>`);
  return `<span class="acts">${a.join('')}</span>`;
}

const panels = {
  async list() {
    const st = { records: null, pending: DOC.pending, returned: DOC.returned }[S.tab];
    let q = sb.from('learner_documents').select(LD, { count: 'exact' }).order('learner_docu_id', { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (st) q = q.eq('docu_status', st);
    if (S.type) q = q.eq('docutype_id', +S.type);
    if (S.q.trim()) q = q.or(searchOr(S.q), { referencedTable: 'learners' });
    const { data, count, error } = await q; if (error) throw error;
    data.forEach((r) => cache.set(r.learner_docu_id, r));
    const dec = S.tab === 'returned' ? await decisions(data.map((r) => r.learner_docu_id)) : new Map();
    const returnedOn = (r) => { const l = (dec.get(r.learner_docu_id) || []).filter((a) => a.action === 'RETURN_DOCUMENT'); return fmtDate(l.length ? l[l.length - 1].created_at : cur(r)?.uploaded_at); };
    const cols = [['Learner', (r) => `<b>${esc(fullName(r.learners))}</b>`], ['Document type', (r) => esc(r.document_types?.docu_name)]];
    if (S.tab === 'records') cols.push(['Status', (r) => chip(r.docu_status)], ['Last updated', (r) => fmtDate(cur(r)?.uploaded_at)]);
    if (S.tab === 'pending') cols.push(['Submitted by', () => 'Registrar'], ['Last updated', (r) => fmtDate(cur(r)?.uploaded_at)]);
    if (S.tab === 'returned') cols.push(['Reason returned', (r) => esc(r.remarks || '-')], ['Returned by', () => 'Admin'], ['Returned on', returnedOn]);
    cols.push(['Action', (r) => actions(r, S.tab)]);
    const meta = {
      records: ['Document Records', 'The latest version of every learner document'],
      pending: ['Pending Review', isAdmin() ? 'Documents submitted by the Registrar that need your decision' : 'Submitted by the Registrar and waiting for the Admin'],
      returned: ['Returned Documents', isAdmin() ? 'Documents you returned and the reason given to the Registrar' : 'Returned by the Admin and waiting on the Registrar'],
    }[S.tab];
    const up = isRegistrar() ? '<button class="btn solid sm" type="button" data-act="new">+ Upload document</button>' : '';
    const showNote = !isRegistrar() && !(isAdmin() && S.tab === 'pending');
    const html = card(meta[0], meta[1], searchBox(S.q) + typeSel() + up, table(cols, data, 'No documents found.') + pager(S.page, count) + (showNote ? NOTE : ''));
    return S.tab === 'pending' && isAdmin() ? html + (await reviewPanel()) : html;
  },

  async history() {
    let q = sb.from('docu_ver').select('version_id,learner_docu_id,version_no,is_current,uploaded_at,file_path,learner_documents!inner(docu_status,docutype_id,learners!inner(lrn,fname,mname,lname,suffix),document_types(docu_name))', { count: 'exact' })
      .order('uploaded_at', { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (S.type) q = q.eq('learner_documents.docutype_id', +S.type);
    if (S.q.trim()) q = q.or(searchOr(S.q), { referencedTable: 'learner_documents.learners' });
    const { data, count, error } = await q; if (error) throw error;
    const dec = await decisions([...new Set(data.map((r) => r.learner_docu_id))]);
    // A Registrar can only upload a new version after a return, so every older version was returned.
    const decision = (r) => (r.is_current ? r.learner_documents.docu_status : DOC.returned);
    const decidedOn = (r) => {
      if (!/^(Approved|Returned)$/.test(decision(r))) return '-';
      const hit = (dec.get(r.learner_docu_id) || []).find((a) => a.created_at >= r.uploaded_at);
      return fmtDate(hit?.created_at ?? r.uploaded_at);
    };
    return card('Document History', 'Past versions and review decisions', searchBox(S.q) + typeSel(),
      table([['Learner', (r) => `<b>${esc(fullName(r.learner_documents.learners))}</b>`], ['Document type', (r) => esc(r.learner_documents.document_types?.docu_name)],
        ['Version', (r) => `v${r.version_no}${r.is_current ? ' (current)' : ''}`], ['Decision', (r) => chip(decision(r))], ['Decided on', decidedOn],
        ['Decided by', (r) => (/^(Approved|Returned)$/.test(decision(r)) ? 'Admin' : '-')],
        ['Action', (r) => `<button class="act" type="button" data-act="path" data-path="${esc(r.file_path)}">View file</button>`]], data, 'No document versions yet.') + pager(S.page, count) + (isRegistrar() ? '' : NOTE));
  },
};

// Admin only. "Review selected document": preview on the left, reason + Approve / Return on the right.
async function reviewPanel() {
  const empty = (msg) => `<section class="card"><h2>Review selected document</h2><p class="muted">${msg}</p></section>`;
  if (!S.sel) return empty('Choose Review on a document above to preview it and make a decision.');
  let r = cache.get(S.sel);
  if (!r) {   // opened from a dashboard link: load that one document
    const { data } = await sb.from('learner_documents').select(LD).eq('learner_docu_id', S.sel).maybeSingle();
    if (data) { r = data; cache.set(r.learner_docu_id, r); }
  }
  if (!r || r.docu_status !== DOC.pending) { S.sel = null; return empty('That document is no longer waiting for review.'); }
  const v = cur(r);
  const url = v ? await fileUrl(v.file_path) : null;
  const isImg = /\.(png|jpe?g|gif|webp)$/i.test(v?.file_path || '');
  const preview = !url ? '<span class="muted">No file has been uploaded yet.</span>'
    : isImg ? `<img src="${esc(url)}" alt="Document preview">` : `<iframe src="${esc(url)}" title="Document preview"></iframe>`;
  return `<section class="card review" id="review"><div class="rv-grid">
    <div><h2>Review selected document</h2><p class="muted">${esc(fullName(r.learners))} | ${esc(r.document_types?.docu_name)} | Uploaded ${esc(fmtDate(v?.uploaded_at))}</p>
      <div class="preview">${preview}</div></div>
    <div><h2>Reason for return (required when returning)</h2>
      <textarea id="reason" class="fld" rows="5" placeholder="Tell the Registrar what needs to be corrected"></textarea>
      <p class="hint">Returned documents appear in the Registrar's worklist for follow-up.</p>
      <p class="err" id="rerr" hidden></p>
      <div class="actions"><button class="btn solid sm" type="button" data-act="approve" data-id="${r.learner_docu_id}">Approve document</button>
        <button class="btn sm" type="button" data-act="return" data-id="${r.learner_docu_id}">Return to Registrar</button></div></div>
  </div></section>`;
}

async function draw() {
  try {
    const [a, b, c, resub, appr] = await Promise.all([count(DOC.pending), count(DOC.returned), count(DOC.approved),
      sb.from('docu_ver').select('version_id', { count: 'exact', head: true }).gte('uploaded_at', startOfDay()).gt('version_no', 1),
      sb.from('audit_logs').select('*', { count: 'exact', head: true }).eq('action', 'APPROVE_DOCUMENT').gte('created_at', daysAgo(7))]);
    // "Approved this week" comes from the audit log; if this role cannot read it, show the all-time total instead.
    const week = appr.error ? { v: c, s: 'All time, school-wide' } : { v: appr.count ?? 0, s: 'School-wide' };
    const head = kpis([{ l: 'Pending review', v: a.toLocaleString(), s: `${(resub.count ?? 0).toLocaleString()} resubmitted today` },
      { l: 'Returned', v: b.toLocaleString(), s: 'Waiting on the Registrar' }, { l: appr.error ? 'Approved' : 'Approved this week', v: week.v.toLocaleString(), s: week.s }]);
    const tabs = [['records', 'Document Records'], ['pending', 'Pending Review'], ['returned', 'Returned Documents'], ['history', 'Document History']];
    $('#content').innerHTML = head + pills(tabs, S.tab) + (await (S.tab === 'history' ? panels.history() : panels.list()));
    if (S.sel && S.tab === 'pending' && isAdmin()) $('#review')?.scrollIntoView({ block: 'nearest' });
  } catch (e) { $('#content').innerHTML = fail(e); }
  wire({
    tab: (t) => { S.tab = t; S.page = 0; S.sel = null; draw(); }, page: (p) => { S.page = p; draw(); }, q: (v) => { S.q = v; S.page = 0; return draw(); },
    change: (el) => { if (el.id === 'tf') { S.type = el.value; S.page = 0; draw(); } },
    act: async (a, d) => {
      const id = +d.id;
      if (a === 'view') { const v = cur(cache.get(id)); return v ? openFile(v.file_path) : alert('No file has been uploaded yet.'); }
      if (a === 'path') return openFile(d.path);
      if (a === 'select' && isAdmin()) { S.sel = id; return draw(); }
      if (a === 'approve' && isAdmin()) return decide(id, DOC.approved);
      if (a === 'return' && isAdmin()) return decide(id, DOC.returned);
      if (a === 'reupload' && isRegistrar()) { const r = cache.get(id); const f = await pick(); if (f) return run(() => addVersion(r, f)); }
      if (a === 'new' && isRegistrar()) openNew();
    },
  });
}
const openFile = async (p) => { const u = await fileUrl(p); u ? window.open(u, '_blank', 'noopener') : alert('Could not open this file.'); };
const pick = () => new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.pdf,image/*'; i.onchange = () => res(i.files[0] || null); i.click(); });
const run = async (fn) => { try { await fn(); await draw(); } catch (e) { alert(e.message || e); } };

async function decide(id, status) {
  const r = cache.get(id); let remarks = null;
  if (status === DOC.returned) {
    remarks = ($('#reason')?.value || '').trim();
    if (!remarks) { const e = $('#rerr'); e.textContent = 'Enter the reason for returning this document.'; e.hidden = false; $('#reason').focus(); return; }
  }
  // only a document that is still waiting for review can be decided (guards against two reviewers acting at once)
  const { data, error } = await sb.from('learner_documents').update({ docu_status: status, remarks }).eq('learner_docu_id', id).eq('docu_status', DOC.pending).select('learner_docu_id');
  if (error) return alert(error.message);
  if (!data?.length) { alert('This document was already decided. The list has been refreshed.'); S.sel = null; return draw(); }
  await audit(me, status === DOC.approved ? 'APPROVE_DOCUMENT' : 'RETURN_DOCUMENT', 'learner_documents', id, { docu_status: r?.docu_status }, { docu_status: status, remarks });
  S.sel = null; S.page = 0;
  draw();
}

// Registrar: adds a new version of a document (creates the document row on first upload) and sends it to review
async function addVersion(ld, file) {
  let id = ld.learner_docu_id;
  if (!id) {
    const ins = await sb.from('learner_documents').insert({ learner_id: ld.learner_id, docutype_id: ld.docutype_id, docu_status: DOC.pending }).select('learner_docu_id').single();
    if (ins.error) throw ins.error; id = ins.data.learner_docu_id;
  }
  const { data: vs } = await sb.from('docu_ver').select('version_no').eq('learner_docu_id', id).order('version_no', { ascending: false }).limit(1);
  const next = (vs?.[0]?.version_no ?? 0) + 1;
  const path = `${ld.learner_id}/${ld.docutype_id}/v${next}-${file.name.replace(/[^\w.-]/g, '_')}`;
  const up = await sb.storage.from(DOC_BUCKET).upload(path, file); if (up.error) throw up.error;
  await sb.from('docu_ver').update({ is_current: false }).eq('learner_docu_id', id);
  const v = await sb.from('docu_ver').insert({ learner_docu_id: id, version_no: next, file_path: path, is_current: true, uploaded_by: me.id, uploaded_at: new Date().toISOString() });
  if (v.error) throw v.error;
  await sb.from('learner_documents').update({ docu_status: DOC.pending, remarks: null }).eq('learner_docu_id', id);
  await audit(me, 'UPLOAD_DOCUMENT', 'docu_ver', id, null, { version_no: next, file_path: path });
}

function openNew() {
  const d = document.createElement('dialog');
  d.innerHTML = `<form><h2>Upload document</h2><label>LRN<input class="fld" name="lrn" required inputmode="numeric" autocomplete="off"></label>
    <label>Document type<select class="fld" name="dt" required>${types.map((t) => `<option value="${t.docutype_id}">${esc(t.docu_name)}</option>`).join('')}</select></label>
    <label>File<input class="fld" name="file" type="file" accept=".pdf,image/*" required></label><p class="err" id="nerr" hidden></p>
    <div class="actions"><button class="btn" type="button" id="c">Cancel</button><button class="btn solid" type="submit">Upload</button></div></form>`;
  document.body.append(d); d.showModal();
  const close = () => { d.close(); d.remove(); }; d.querySelector('#c').onclick = close;
  const f = d.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = (m) => { const p = d.querySelector('#nerr'); p.textContent = m; p.hidden = false; };
    const { data: l } = await sb.from('learners').select('learner_id').eq('lrn', f.lrn.value.trim()).maybeSingle();
    if (!l) return err('No learner has that LRN.');
    const { data: ex } = await sb.from('learner_documents').select('learner_docu_id').eq('learner_id', l.learner_id).eq('docutype_id', +f.dt.value).maybeSingle();
    try { await addVersion({ learner_docu_id: ex?.learner_docu_id, learner_id: l.learner_id, docutype_id: +f.dt.value }, f.file.files[0]); close(); draw(); } catch (x) { err(x.message || String(x)); }
  };
}

boot(async (user) => {
  me = user;
  if (!['super_admin', 'admin', 'registrar'].includes(me.role)) return deny();
  const { data, error } = await sb.from('document_types').select('docutype_id,docu_name').eq('is_active', true).order('docu_name');
  if (error) { $('#content').innerHTML = fail(error); return; }
  types = data ?? [];
  await draw();
}, { search: false });
