import { boot, $, esc, SY, sb } from './common.js';
import { PAGE, kpis, card, table, pager, wire, loadYears, yearSelect, fmtDate, audit, deny, fail } from './schoolui.js';
import { modal, opts, isHttps, tag, peacNo } from './modal.js';


const T = { rec: 'peac_records', id: 'peac_id', sy: 'sy_id', status: 'certification_status', until: 'valid_until', due: 'renewal_due', note: 'remarks',
  ent: 'peac_entries', entId: 'entry_id' };   

let STATUSES = ['Submitted'];
const TONE = { Active: 'green', Certified: 'green', 'Needs update': 'amber', Returned: 'amber', Incomplete: 'pink', Submitted: 'lblue', Draft: 'dim' };
const st = (s) => tag(s, TONE[s] || 'gray');

const S = { sy: null, q: '', status: '', page: 0, open: null };
let me, ctx, years = [], canEdit = false, current = null;
const entries = new Map();
const yl = (id) => years.find((y) => y.sy_id === id)?.yr_label ?? '';
const statusList = (cur) => (cur && !STATUSES.includes(cur) ? [...STATUSES, cur] : STATUSES);
const viewNote = '<p class="muted">View only. Ask the Registrar or Super Admin if you need edit access.</p>';
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);

async function list() {
  const today = ymd(Date.now()), soon = ymd(Date.now() + 30 * 864e5);
  const cnt = async (f = (q) => q) => (await f(sb.from(T.rec).select(T.id, { count: 'exact', head: true }).eq(T.sy, S.sy))).count ?? 0;
  let q = sb.from(T.rec).select('*', { count: 'exact' }).eq(T.sy, S.sy).order(T.id, { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
  if (S.status) q = q.eq(T.status, S.status);
  const digits = S.q.replace(/\D/g, '').slice(0, 9);          
  if (digits) q = q.eq(T.id, +digits);
  const [{ data, count: total, error }, all, sub, due] = await Promise.all([q, cnt(), cnt((x) => x.eq(T.status, 'Submitted')), cnt((x) => x.gte(T.due, today).lte(T.due, soon))]);
  if (error) throw error;
  const rows = data ?? [], tally = {};
  if (rows.length) {
    const { data: en, error: e2 } = await sb.from(T.ent).select(T.id).in(T.id, rows.map((r) => r[T.id]));
    if (e2) throw e2;
    (en ?? []).forEach((e) => { tally[e[T.id]] = (tally[e[T.id]] || 0) + 1; });
  }
  const sel = `<select class="fld" id="sf" aria-label="Status"><option value="">All statuses</option>${opts(STATUSES.map((s) => [s, s]), S.status)}</select>`;
  const find = `<input class="fld" id="q" type="search" placeholder="Search by record number" aria-label="Search by record number" value="${esc(S.q)}">`;
  const add = canEdit ? '<button class="btn solid sm" type="button" data-act="new">+ New record</button>' : '';
  return kpis([{ l: 'PEAC records', v: all.toLocaleString(), s: `School Year ${yl(S.sy)}` }, { l: 'Open for review', v: sub.toLocaleString(), s: 'Submitted' },
    { l: 'Renewal due in 30 days', v: due.toLocaleString(), s: 'Renew or let them lapse' }]) +
    card('PEAC Records', canEdit ? 'View and edit PEAC records' : 'View PEAC records', find + sel + yearSelect(years, S.sy) + add,
      table([['Record no.', (r) => `<b>${esc(peacNo(r[T.id]))}</b>`], ['PEAC status', (r) => st(r[T.status])], ['Files', (r) => `${tally[r[T.id]] || 0} Files`],
        ['Valid until', (r) => fmtDate(r[T.until])], ['Renewal due', (r) => fmtDate(r[T.due])],
        ['Action', (r) => `<button class="act" type="button" data-act="open" data-id="${r[T.id]}">${canEdit ? 'Edit' : 'View'}</button>`]], rows, 'No PEAC records for this school year.') +
      pager(S.page, total ?? 0) + (canEdit ? '<p class="muted">You have read and write access to PEAC records and files.</p>' : viewNote));
}

async function detail() {
  const { data: rec, error } = await sb.from(T.rec).select('*').eq(T.id, S.open).maybeSingle();
  if (error) throw error;
  if (!rec) { S.open = null; return list(); }
  current = rec;
  const { data, error: e2 } = await sb.from(T.ent).select('*').eq(T.id, S.open).order('added_at', { ascending: false });
  if (e2) throw e2;
  const rows = data ?? [];
  entries.clear(); rows.forEach((r) => entries.set(String(r[T.entId]), r));
  const dis = canEdit ? '' : 'disabled';
  const form = `<form class="peac-form" id="pf"><h2>PEAC-related information</h2>
    <label>PEAC status<select class="fld" name="st" ${dis}>${opts(statusList(rec[T.status]).map((s) => [s, s]), rec[T.status])}</select></label>
    <label>Valid until<input class="fld" name="vu" type="date" value="${esc(rec[T.until] ?? '')}" ${dis}></label>
    <label>Renewal due<input class="fld" name="rd" type="date" value="${esc(rec[T.due] ?? '')}" ${dis}></label>
    <label>Remarks<input class="fld" name="rm" placeholder="Remarks" value="${esc(rec[T.note] ?? '')}" ${dis}></label>
    ${canEdit ? '<div class="actions"><button class="btn solid" type="submit">Save changes</button><button class="btn" type="button" data-act="back">Cancel</button></div>' : ''}</form>`;
  const files = rows.map((r) => `<div class="file"><div><b>${esc(r.entry_title)}</b><span>${esc(r.summary ? r.summary + ' | ' : '')}added ${esc(fmtDate(r.added_at))}</span></div>` +
    `<span class="acts">${isHttps(r.drive_url) ? `<a href="${esc(r.drive_url)}" target="_blank" rel="noopener">View</a>` : ''}` +
    `${canEdit ? `<button class="act" type="button" data-act="edit" data-id="${r[T.entId]}">Replace</button>` : ''}</span></div>`).join('') || '<p class="empty">No files yet.</p>';
  return `<p class="muted"><button class="act" type="button" data-act="back">&larr; Back to records</button> &nbsp;|&nbsp; ${esc(peacNo(rec[T.id]))} - School year ${esc(yl(rec[T.sy]))}</p>` +
    `<div class="peac-edit"><section class="card">${form}</section>` +
    `<section class="card files"><div class="ch"><h2>PEAC Files</h2>${canEdit ? '<button class="btn sm" type="button" data-act="newentry">+ Add file</button>' : ''}</div>${files}</section></div>`;
}

async function draw() {
  try { $('#content').innerHTML = await (S.open ? detail() : list()); } catch (e) { $('#content').innerHTML = fail(e); }
  const pf = $('#pf'); if (pf && canEdit) pf.onsubmit = save;
  wire({
    page: (p) => { S.page = p; draw(); }, sy: (v) => { S.sy = v; S.page = 0; draw(); }, q: (v) => { S.q = v; S.page = 0; return draw(); },
    change: (el) => { if (el.id === 'sf') { S.status = el.value; S.page = 0; draw(); } },
    act: (a, d) => {
      if (a === 'open') { S.open = d.id; draw(); }
      if (a === 'back') { S.open = null; draw(); }
      if (a === 'new') newRecord();
      if (a === 'newentry') entryDialog();
      if (a === 'edit') entryDialog(entries.get(d.id));
    },
  });
}

async function save(e) {
  e.preventDefault();
  const f = e.target.elements;
  const vals = { [T.status]: f.st.value, [T.until]: f.vu.value || null, [T.due]: f.rd.value || null, [T.note]: f.rm.value.trim() || null };
  const old = { [T.status]: current[T.status], [T.until]: current[T.until], [T.due]: current[T.due], [T.note]: current[T.note] };
  const { error } = await sb.from(T.rec).update(vals).eq(T.id, S.open);
  if (error) return alert(error.message);
  await audit(me, 'UPDATE_PEAC_RECORD', T.rec, S.open, old, vals);
  draw();
}

function newRecord() {
  modal('New PEAC record',
    `<label>School year<select class="fld" name="sy">${opts(years.map((y) => [y.sy_id, y.yr_label]), S.sy)}</select></label>
     <label>Status<select class="fld" name="st">${opts(statusList().map((s) => [s, s]), STATUSES[0])}</select></label>
     <label>Valid until<input class="fld" name="vu" type="date"></label>
     <label>Renewal due<input class="fld" name="rd" type="date"></label>
     <label>Remarks<input class="fld" name="rm"></label>`,
    async (f) => {
      const e = f.elements;
      const row = { [T.sy]: +e.sy.value, [T.status]: e.st.value, [T.until]: e.vu.value || null, [T.due]: e.rd.value || null, [T.note]: e.rm.value.trim() || null };
      const { data, error } = await sb.from(T.rec).insert(row).select(T.id).single();
      if (error) throw error;
      await audit(me, 'CREATE_PEAC_RECORD', T.rec, data[T.id], null, row);
      S.sy = row[T.sy]; S.open = String(data[T.id]); await draw();
    }, 'Create record');
}

function entryDialog(row) {
  modal(row ? 'Replace file' : 'Add file',
    `<label>File name<input class="fld" name="ttl" required value="${esc(row?.entry_title ?? '')}"></label>
     <label>Summary<input class="fld" name="sum" value="${esc(row?.summary ?? '')}"></label>
     <label>Drive link<input class="fld" name="url" type="url" required placeholder="https://" value="${esc(row?.drive_url ?? '')}"></label>`,
    async (f) => {
      const e = f.elements, url = e.url.value.trim();
      if (!isHttps(url)) throw new Error('The link must start with https://');
      const vals = { entry_title: e.ttl.value.trim(), summary: e.sum.value.trim() || null, drive_url: url };
      if (row) {
        const { error } = await sb.from(T.ent).update(vals).eq(T.entId, row[T.entId]);
        if (error) throw error;
        await audit(me, 'UPDATE_PEAC_ENTRY', T.ent, row[T.entId], { entry_title: row.entry_title, drive_url: row.drive_url }, vals);
      } else {
        const ins = { ...vals, [T.id]: +S.open, added_by: me.id, added_at: new Date().toISOString() };
        const { error } = await sb.from(T.ent).insert(ins);
        if (error) throw error;
        await audit(me, 'CREATE_PEAC_ENTRY', T.ent, S.open, null, ins);
      }
      await draw();
    });
}

boot(async (user, c) => {
  me = user; ctx = c;
  const full = ['super_admin', 'admin', 'registrar'].includes(me.role);
  const granted = ['academic_staff', 'cashier'].includes(me.role) && ctx.grant;
  if (!full && !granted) return deny();
  canEdit = full || ctx.canEditPeac;
  years = await loadYears(); S.sy ??= SY.id; S.open = null;
  const { data } = await sb.from(T.rec).select(T.status).limit(2000);
  STATUSES = [...new Set(['Submitted', ...(data ?? []).map((r) => r[T.status]).filter(Boolean)])];
  await draw();
}, { search: false });