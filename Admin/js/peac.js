// peac.js (Admin): PEAC Records and PEAC Details. The Admin has read/write access to PEAC by default (no access grant needed).
// Managing PEAC access grants is NOT an Admin permission (that belongs to the Registrar and Super Admin), so no grant screen is here.
import { boot, $, esc, sb } from './common.js';
import { PAGE, chip, fmtDate, kpis, pills, card, table, pager, wire, searchBox, audit, deny, fail } from './schoolui.js';

// ===== things to confirm with your database (the schema file does not include the PEAC tables) =====
// Column names below are best guesses from the rest of the code (dashboard uses peac_records.certification_status and
// peac_entries.entry_title / summary / drive_url / added_at). Change a name here if your table differs; a column that
// is not found in the data is simply left out of the page and the edit form.
const REC = { table: 'peac_records', id: 'peac_record_id', title: 'record_title', year: 'school_year', status: 'certification_status', updated: 'updated_at' };
const ENT = { table: 'peac_entries', id: 'peac_entry_id', record: 'peac_record_id', title: 'entry_title', summary: 'summary', url: 'drive_url', added: 'added_at' };

const S = { tab: 'records', q: '', page: 0 };
let me;
const cache = { records: new Map(), entries: new Map() };
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : '');
const has = (r, k) => r && Object.prototype.hasOwnProperty.call(r, k);
const recName = (r) => r[REC.title] ?? r.title ?? r.name ?? `PEAC record ${r[REC.id]}`;
const NOTE = '<p class="muted">The Admin can view and edit PEAC records. PEAC access grants are managed by the Registrar and Super Admin.</p>';

async function statuses() {   // the status values already used in the data (the edit form only offers these)
  const { data } = await sb.from(REC.table).select(REC.status).limit(2000);
  return [...new Set((data ?? []).map((r) => r[REC.status]).filter(Boolean))].sort();
}

const panels = {
  async records() {
    const { data, count, error } = await sb.from(REC.table).select('*', { count: 'exact' }).order(REC.id, { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []).filter((r) => !S.q.trim() || `${recName(r)} ${r[REC.year] ?? ''}`.toLowerCase().includes(S.q.trim().toLowerCase()));
    rows.forEach((r) => cache.records.set(r[REC.id], r));
    const cols = [['Record', (r) => `<b>${esc(recName(r))}</b>`]];
    if (has(rows[0], REC.year)) cols.push(['School year', (r) => esc(r[REC.year] ?? '-')]);
    cols.push(['Status', (r) => chip(r[REC.status])]);
    if (has(rows[0], REC.updated)) cols.push(['Last updated', (r) => fmtDate(r[REC.updated])]);
    cols.push(['Action', (r) => `<span class="acts"><button class="act" type="button" data-act="details" data-id="${r[REC.id]}">View details</button><button class="act" type="button" data-act="edit" data-id="${r[REC.id]}">Edit</button></span>`]);
    return card('PEAC Records', 'PEAC certification records and their status', searchBox(S.q), table(cols, rows, 'No PEAC records found.') + pager(S.page, count ?? 0) + NOTE);
  },
  async details() {
    let q = sb.from(ENT.table).select('*', { count: 'exact' }).order(ENT.added, { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (S.record) q = q.eq(ENT.record, S.record);
    const { data, count, error } = await q; if (error) throw error;
    const rows = (data ?? []).filter((r) => !S.q.trim() || `${r[ENT.title]} ${r[ENT.summary] ?? ''}`.toLowerCase().includes(S.q.trim().toLowerCase()));
    rows.forEach((r) => cache.entries.set(r[ENT.id], r));
    const clear = S.record ? '<button class="btn sm" type="button" data-act="allrec">Show all records</button>' : '';
    const file = (r) => (safeUrl(r[ENT.url]) ? `<a href="${esc(r[ENT.url])}" target="_blank" rel="noopener">Open file</a>` : '-');
    return card('PEAC Details', S.record ? 'Entries and files for the selected PEAC record' : 'Entries and files across all PEAC records', searchBox(S.q) + clear,
      table([['Entry', (r) => `<b>${esc(r[ENT.title])}</b>`], ['Summary', (r) => esc(r[ENT.summary] || '-')], ['Added', (r) => fmtDate(r[ENT.added])], ['File', file],
        ['Action', (r) => `<button class="act" type="button" data-act="editentry" data-id="${r[ENT.id]}">Edit</button>`]], rows, 'No PEAC entries found.') + pager(S.page, count ?? 0) + NOTE);
  },
};

async function draw() {
  try {
    const [a, b] = await Promise.all([
      sb.from(REC.table).select('*', { count: 'exact', head: true }),
      sb.from(ENT.table).select('*', { count: 'exact', head: true }),
    ]);
    if (a.error) throw a.error;
    const head = kpis([{ l: 'PEAC records', v: (a.count ?? 0).toLocaleString(), s: 'Admin has read and write access' }, { l: 'PEAC entries', v: (b.error ? '-' : (b.count ?? 0).toLocaleString()), s: 'Files and notes on record' }]);
    $('#content').innerHTML = head + pills([['records', 'PEAC Records'], ['details', 'PEAC Details']], S.tab) + (await panels[S.tab]());
  } catch (e) { $('#content').innerHTML = fail(e); }
  wire({
    tab: (t) => { S.tab = t; S.page = 0; S.q = ''; S.record = null; draw(); }, page: (p) => { S.page = p; draw(); }, q: (v) => { S.q = v; S.page = 0; return draw(); },
    act: (a, d) => {
      if (a === 'details') { S.record = +d.id; S.tab = 'details'; S.page = 0; S.q = ''; return draw(); }
      if (a === 'allrec') { S.record = null; S.page = 0; return draw(); }
      if (a === 'edit') return editRecord(cache.records.get(+d.id));
      if (a === 'editentry') return editEntry(cache.entries.get(+d.id));
    },
  });
}

// small modal editor: fields = [{ k, label, type, options }]; saves only what changed and writes an audit row
function editor(title, row, fields, save) {
  const d = document.createElement('dialog');
  const input = (f) => (f.type === 'select'
    ? `<select class="fld" name="${f.k}">${f.options.map((o) => `<option ${o === row[f.k] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
    : f.type === 'area' ? `<textarea class="fld" name="${f.k}" rows="3">${esc(row[f.k] ?? '')}</textarea>` : `<input class="fld" name="${f.k}" value="${esc(row[f.k] ?? '')}">`);
  d.innerHTML = `<form><h2>${esc(title)}</h2>${fields.map((f) => `<label>${esc(f.label)}${input(f)}</label>`).join('')}<p class="err" id="nerr" hidden></p>
    <div class="actions"><button class="btn" type="button" id="c">Cancel</button><button class="btn solid" type="submit">Save changes</button></div></form>`;
  document.body.append(d); d.showModal();
  const close = () => { d.close(); d.remove(); };
  d.querySelector('#c').onclick = close;
  d.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, patch = {}, before = {};
    fields.forEach(({ k }) => { const v = f[k].value.trim(); if (v !== String(row[k] ?? '')) { patch[k] = v || null; before[k] = row[k] ?? null; } });
    if (!Object.keys(patch).length) return close();
    const err = await save(patch, before);
    if (err) { const p = d.querySelector('#nerr'); p.textContent = err; p.hidden = false; return; }
    close(); draw();
  };
}

async function editRecord(r) {
  if (!r) return;
  const known = await statuses();
  const fields = [];
  if (has(r, REC.title)) fields.push({ k: REC.title, label: 'Record title' });
  fields.push({ k: REC.status, label: 'Certification status', type: 'select', options: [...new Set([r[REC.status], ...known].filter(Boolean))] });
  editor(`Edit ${recName(r)}`, r, fields, async (patch, before) => {
    const { error } = await sb.from(REC.table).update(patch).eq(REC.id, r[REC.id]);
    if (error) return error.message;
    await audit(me, 'UPDATE_PEAC_RECORD', REC.table, r[REC.id], before, patch);
  });
}
async function editEntry(r) {
  if (!r) return;
  editor('Edit PEAC entry', r, [{ k: ENT.title, label: 'Title' }, { k: ENT.summary, label: 'Summary', type: 'area' }, { k: ENT.url, label: 'File link (https://…)' }], async (patch, before) => {
    if (patch[ENT.url] && !safeUrl(patch[ENT.url])) return 'The file link must start with https://';
    const { error } = await sb.from(ENT.table).update(patch).eq(ENT.id, r[ENT.id]);
    if (error) return error.message;
    await audit(me, 'UPDATE_PEAC_ENTRY', ENT.table, r[ENT.id], before, patch);
  });
}

boot(async (user) => {
  me = user;
  if (me.role !== 'admin') return deny();
  await draw();
}, { search: false });
