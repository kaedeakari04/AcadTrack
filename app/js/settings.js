import { boot, $, esc, sb } from './common.js';
import { pills, card, table, wire, fmtDate, nat, audit, deny, fail } from './schoolui.js';
import { modal, opts, tag } from './modal.js';

const Y = { end: 'end_date' };           
const REQ = ['Required', 'Optional'];    
const S = { tab: 'years' };
let me, edit = false;
const store = { years: [], types: [], forms: [] };
const find = (k, idCol, id) => store[k].find((r) => String(r[idCol]) === String(id));
const note = '<p class="muted">View only. Only the Super Admin can change settings.</p>';
const add = (label) => (edit ? `<button class="btn solid sm" type="button" data-act="new">${label}</button>` : '');
const btn = (a, id, t) => `<button class="act" type="button" data-act="${a}" data-id="${id}">${t}</button>`;

const panels = {
  async years() {
    const { data, error } = await sb.from('school_years').select('*').order('start_date', { ascending: false });
    if (error) throw error;
    store.years = data ?? [];
    return card('School Years', 'The current school year decides what every page shows', add('+ New school year'),
      table([['School year', (r) => `<b>${esc(r.yr_label)}</b>`], ['Starts', (r) => fmtDate(r.start_date)], ['Ends', (r) => fmtDate(r[Y.end])],
        ['Status', (r) => (r.is_current ? tag('Current', 'green') : tag('Past', 'gray'))],
        ['Action', (r) => (edit ? `<span class="acts">${btn('edit', r.sy_id, 'Edit')}${r.is_current ? '' : btn('current', r.sy_id, 'Set as current')}</span>` : '-')]],
        store.years, 'No school years yet.') + (edit ? '' : note));
  },
  async types() {
    const { data, error } = await sb.from('document_types').select('*').order('docu_name');
    if (error) throw error;
    store.types = data ?? [];
    return card('Document Types', 'Documents the school collects. Turn a type off instead of deleting it', add('+ New document type'),
      table([['Document type', (r) => `<b>${esc(r.docu_name)}</b>`], ['Requirement', (r) => esc(r.requirement || '-')],
        ['Status', (r) => (r.is_active ? tag('Active', 'green') : tag('Inactive', 'gray'))],
        ['Action', (r) => (edit ? `<span class="acts">${btn('edit', r.docutype_id, 'Edit')}${btn('toggle', r.docutype_id, r.is_active ? 'Deactivate' : 'Activate')}</span>` : '-')]],
        store.types, 'No document types yet.') + (edit ? '' : note));
  },
  async forms() {
    const { data, error } = await sb.from('sf_forms').select('*');
    if (error) throw error;
    store.forms = (data ?? []).sort((a, b) => nat(a.sf_code, b.sf_code));
    return card('SF Forms', 'The list of school forms (SF1 to SF10)', add('+ New form'),
      table([['Code', (r) => `<b>${esc(r.sf_code)}</b>`], ['Name', (r) => esc(r.sf_name)], ['Action', (r) => (edit ? btn('edit', r.sf_form_id, 'Edit') : '-')]],
        store.forms, 'No forms yet.') + (edit ? '' : note));
  },
};

async function draw() {
  const tabs = [['years', 'School Years'], ['types', 'Document Types'], ['forms', 'SF Forms']];
  try { $('#content').innerHTML = pills(tabs, S.tab) + (await panels[S.tab]()); } catch (e) { $('#content').innerHTML = fail(e); }
  wire({ tab: (t) => { S.tab = t; draw(); },
    act: (a, d) => {
      if (a === 'new') return dialogs[S.tab]();
      if (a === 'edit') return dialogs[S.tab](find(S.tab, { years: 'sy_id', types: 'docutype_id', forms: 'sf_form_id' }[S.tab], d.id));
      if (a === 'current') return setCurrent(+d.id);
      if (a === 'toggle') return toggleType(+d.id);
    } });
}

// insert or update one row, log it, redraw
async function save(table, idCol, row, vals, action) {
  const q = row ? sb.from(table).update(vals).eq(idCol, row[idCol]) : sb.from(table).insert(vals);
  const { error } = await q;
  if (error) throw error;
  await audit(me, (row ? 'UPDATE_' : 'CREATE_') + action, table, row?.[idCol] ?? vals[Object.keys(vals)[0]], row ?? null, vals);
  await draw();
}

const dialogs = {
  years: (r) => modal(r ? 'Edit school year' : 'New school year',
    `<label>School year (for example 2026-2027)<input class="fld" name="lbl" required value="${esc(r?.yr_label ?? '')}"></label>
     <label>Starts<input class="fld" name="from" type="date" required value="${esc(r?.start_date?.slice(0, 10) ?? '')}"></label>
     <label>Ends<input class="fld" name="to" type="date" required value="${esc(r?.[Y.end]?.slice(0, 10) ?? '')}"></label>`,
    (f) => { const e = f.elements; if (e.to.value < e.from.value) throw new Error('The end date must be after the start date.');
      return save('school_years', 'sy_id', r, { yr_label: e.lbl.value.trim(), start_date: e.from.value, [Y.end]: e.to.value }, 'SCHOOL_YEAR'); }),
  types: (r) => modal(r ? 'Edit document type' : 'New document type',
    `<label>Document type<input class="fld" name="dn" required value="${esc(r?.docu_name ?? '')}"></label>
     <label>Requirement<select class="fld" name="rq">${opts(REQ.map((x) => [x, x]), r?.requirement ?? REQ[0])}</select></label>`,
    (f) => { const e = f.elements; const v = { docu_name: e.dn.value.trim(), requirement: e.rq.value }; if (!r) v.is_active = true; return save('document_types', 'docutype_id', r, v, 'DOCUMENT_TYPE'); }),
  forms: (r) => modal(r ? 'Edit form' : 'New form',
    `<label>Code (for example SF1)<input class="fld" name="cd" required value="${esc(r?.sf_code ?? '')}"></label>
     <label>Name<input class="fld" name="nm2" required value="${esc(r?.sf_name ?? '')}"></label>`,
    (f) => { const e = f.elements; return save('sf_forms', 'sf_form_id', r, { sf_code: e.cd.value.trim().toUpperCase(), sf_name: e.nm2.value.trim() }, 'SF_FORM'); }),
};

async function setCurrent(id) {
  const y = find('years', 'sy_id', id);
  if (!confirm(`Make ${y.yr_label} the current school year? Every page will switch to it.`)) return;
  const a = await sb.from('school_years').update({ is_current: false }).neq('sy_id', id);
  if (a.error) return alert(a.error.message);
  const b = await sb.from('school_years').update({ is_current: true }).eq('sy_id', id);
  if (b.error) return alert(b.error.message);
  await audit(me, 'SET_CURRENT_SCHOOL_YEAR', 'school_years', id, null, { is_current: true });
  location.reload();
}

async function toggleType(id) {
  const t = find('types', 'docutype_id', id), next = !t.is_active;
  if (!next && !confirm(`Deactivate ${t.docu_name}? It stops counting toward completeness.`)) return;
  const { error } = await sb.from('document_types').update({ is_active: next }).eq('docutype_id', id);
  if (error) return alert(error.message);
  await audit(me, 'UPDATE_DOCUMENT_TYPE', 'document_types', id, { is_active: t.is_active }, { is_active: next });
  draw();
}

boot(async (user) => {
  me = user;
  if (!['super_admin', 'admin', 'registrar'].includes(me.role)) return deny();   // Admin and Registrar: view only
  edit = me.role === 'super_admin';
  await draw();
}, { search: false });
