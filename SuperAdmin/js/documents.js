// documents.js: Document Records, Pending Review, Returned Documents, Document History.
// Super Admin: read only. Admin: approve or return documents. Registrar: upload documents and new versions.
import { boot, $, esc, sb } from './common.js';
import { DOC, DOC_BUCKET, PAGE, chip, fullName, fmtDate, kpis, pills, card, table, pager, wire, searchBox, searchOr, fileUrl, audit, deny, fail } from './schoolui.js';

const S = { tab: 'records', type: '', q: '', page: 0 };
let me, types = [];
const cache = new Map();
const LD = 'learner_docu_id,docu_status,remarks,learner_id,docutype_id,learners!inner(lrn,fname,mname,lname,suffix),document_types(docu_name),docu_ver(version_id,version_no,file_path,is_current,uploaded_at)';
const cur = (r) => (r.docu_ver || []).find((v) => v.is_current) || [...(r.docu_ver || [])].sort((a, b) => b.version_no - a.version_no)[0];
const count = async (st) => (await sb.from('learner_documents').select('learner_docu_id', { count: 'exact', head: true }).eq('docu_status', st)).count ?? 0;
const note = '<p class="muted">Read only. The Admin reviews documents and the Registrar uploads and maintains them.</p>';
const typeSel = () => `<label class="inl">Type: <select class="fld" id="tf"><option value="">All types</option>${types.map((t) => `<option value="${t.docutype_id}" ${String(t.docutype_id) === S.type ? 'selected' : ''}>${esc(t.docu_name)}</option>`).join('')}</select></label>`;

function actions(r) {
  const a = [`<button class="act" type="button" data-act="view" data-id="${r.learner_docu_id}">View file</button>`];
  if (me.role === 'admin' && r.docu_status === DOC.pending) {
    a.push(`<button class="act" type="button" data-act="approve" data-id="${r.learner_docu_id}">Approve</button>`,
      `<button class="act" type="button" data-act="return" data-id="${r.learner_docu_id}">Return</button>`);
  }
  if (me.role === 'registrar' && r.docu_status === DOC.returned) a.push(`<button class="act" type="button" data-act="reupload" data-id="${r.learner_docu_id}">Upload new version</button>`);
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
    const cols = [['Learner', (r) => `<b>${esc(fullName(r.learners))}</b>`], ['Document type', (r) => esc(r.document_types?.docu_name)]];
    if (S.tab === 'records') cols.push(['Status', (r) => chip(r.docu_status)]);
    if (S.tab === 'pending') cols.push(['Submitted by', () => 'Registrar']);
    if (S.tab === 'returned') cols.push(['Reason returned', (r) => esc(r.remarks || '-')]);
    cols.push(['Last updated', (r) => fmtDate(cur(r)?.uploaded_at)], ['Action', actions]);
    const meta = { records: ['Document Records', 'The latest version of every learner document'], pending: ['Pending Review', 'Submitted by the Registrar and waiting for the Admin'],
      returned: ['Returned Documents', 'Returned by the Admin and waiting on the Registrar'] }[S.tab];
    const up = me.role === 'registrar' ? '<button class="btn solid sm" type="button" data-act="new">+ Upload document</button>' : '';
    return card(meta[0], meta[1], searchBox(S.q) + typeSel() + up, table(cols, data, 'No documents found.') + pager(S.page, count) + (me.role === 'registrar' ? '' : note));
  },
  async history() {
    let q = sb.from('docu_ver').select('version_id,version_no,is_current,uploaded_at,remarks,file_path,learner_documents!inner(docutype_id,learners!inner(lrn,fname,mname,lname,suffix),document_types(docu_name))', { count: 'exact' })
      .order('uploaded_at', { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (S.type) q = q.eq('learner_documents.docutype_id', +S.type);
    if (S.q.trim()) q = q.or(searchOr(S.q), { referencedTable: 'learner_documents.learners' });
    const { data, count, error } = await q; if (error) throw error;
    return card('Document History', 'Every uploaded version of every document', searchBox(S.q) + typeSel(),
      table([['Learner', (r) => `<b>${esc(fullName(r.learner_documents.learners))}</b>`], ['Document type', (r) => esc(r.learner_documents.document_types?.docu_name)],
        ['Version', (r) => `v${r.version_no}${r.is_current ? ' (current)' : ''}`], ['Uploaded', (r) => fmtDate(r.uploaded_at)], ['Remarks', (r) => esc(r.remarks || '-')],
        ['Action', (r) => `<button class="act" type="button" data-act="path" data-path="${esc(r.file_path)}">View file</button>`]], data, 'No document versions yet.') + pager(S.page, count) + (me.role === 'registrar' ? '' : note));
  },
};

async function draw() {
  try {
    const [a, b, c] = await Promise.all([count(DOC.pending), count(DOC.returned), count(DOC.approved)]);
    const head = kpis([{ l: 'Pending review', v: a.toLocaleString(), s: 'Waiting for the Admin' }, { l: 'Returned', v: b.toLocaleString(), s: 'Waiting on the Registrar' }, { l: 'Approved', v: c.toLocaleString(), s: 'School-wide' }]);
    const tabs = [['records', 'Document Records'], ['pending', 'Pending Review'], ['returned', 'Returned Documents'], ['history', 'Document History']];
    $('#content').innerHTML = head + pills(tabs, S.tab) + (await (S.tab === 'history' ? panels.history() : panels.list()));
  } catch (e) { $('#content').innerHTML = fail(e); }
  wire({
    tab: (t) => { S.tab = t; S.page = 0; draw(); }, page: (p) => { S.page = p; draw(); }, q: (v) => { S.q = v; S.page = 0; return draw(); },
    change: (el) => { if (el.id === 'tf') { S.type = el.value; S.page = 0; draw(); } },
    act: async (a, d) => {
      const id = +d.id;
      if (a === 'view') { const v = cur(cache.get(id)); return v ? openFile(v.file_path) : alert('No file has been uploaded yet.'); }
      if (a === 'path') return openFile(d.path);
      if (a === 'approve') return decide(id, DOC.approved);
      if (a === 'return') return decide(id, DOC.returned);
      if (a === 'reupload') { const r = cache.get(id); const f = await pick(); if (f) return run(() => addVersion(r, f)); }
      if (a === 'new') openNew();
    },
  });
}
const openFile = async (p) => { const u = await fileUrl(p); u ? window.open(u, '_blank', 'noopener') : alert('Could not open this file.'); };
const pick = () => new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.pdf,image/*'; i.onchange = () => res(i.files[0] || null); i.click(); });
const run = async (fn) => { try { await fn(); await draw(); } catch (e) { alert(e.message || e); } };

async function decide(id, status) {
  const r = cache.get(id); let remarks = null;
  if (status === DOC.returned) { remarks = prompt('Reason for returning this document:'); if (!remarks?.trim()) return; }
  const { error } = await sb.from('learner_documents').update({ docu_status: status, remarks }).eq('learner_docu_id', id);
  if (error) return alert(error.message);
  await audit(me, status === DOC.approved ? 'APPROVE_DOCUMENT' : 'RETURN_DOCUMENT', 'learner_documents', id, { docu_status: r.docu_status }, { docu_status: status, remarks });
  draw();
}

// adds a new version of a document (creates the document row on first upload) and sends it to review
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
