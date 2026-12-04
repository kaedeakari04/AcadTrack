// forms.js: SF1-SF10 Overview, Forms by School Year, Form Records.
// Super Admin / Admin: read only. Registrar: can also change the status of existing form records.
import { boot, $, esc, SY, sb } from './common.js';
import { SF, SF_BUCKET, PAGE, chip, fullName, fmtDate, kpis, pills, card, table, pager, wire, loadYears, yearSelect, fetchAll, fileUrl, audit, deny, fail, nat } from './schoolui.js';

const S = { tab: 'overview', sy: null, form: '', page: 0 };
let me, years = [], forms = [];
const note = '<p class="muted">Read only. The Registrar maintains the digital school forms. The SF form list is configured under Settings.</p>';

// status of one form for one school year, worked out from its records
function derive(recs) {
  if (!recs?.length) return { st: 'Not started', last: null };
  const last = recs.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), '');
  if (recs.some((r) => r.sf_status === 'Needs update')) return { st: 'Needs update', last };
  if (recs.every((r) => r.sf_status === 'Complete')) return { st: 'Complete', last };
  return { st: 'In progress', last };
}
const group = (recs, key) => recs.reduce((m, r) => ((m[key(r)] ||= []).push(r), m), {});
const yl = () => years.find((y) => y.sy_id === S.sy)?.yr_label ?? '';

async function overviewRows() {
  const recs = await fetchAll(() => sb.from('sf_records').select('sf_form_id,sf_status,updated_at,enrollments!inner(sy_id)').eq('enrollments.sy_id', S.sy).order('sf_record_id'));
  const g = group(recs, (r) => r.sf_form_id);
  return forms.map((f) => ({ ...f, ...derive(g[f.sf_form_id]) }));
}

const panels = {
  async overview(rows) {
    return card('SF1-SF10 Overview', 'Every digital school form for the selected school year', yearSelect(years, S.sy),
      table([['Form', (r) => `<b>${esc(r.sf_code)}</b>`], ['Name', (r) => esc(r.sf_name)], ['Status', (r) => chip(r.st)], ['Last updated', (r) => fmtDate(r.last)],
        ['Action', (r) => `<button class="act" type="button" data-act="openform" data-id="${r.sf_form_id}">View form</button>`]], rows, 'No school forms are configured yet.') + (me.role === 'registrar' ? '' : note));
  },
  async byyear() {
    const recs = await fetchAll(() => sb.from('sf_records').select('sf_form_id,sf_status,updated_at,enrollments(sy_id)').order('sf_record_id'));
    const bySy = group(recs.filter((r) => r.enrollments), (r) => r.enrollments.sy_id);
    const rows = years.map((y) => {
      const sts = Object.values(group(bySy[y.sy_id] ?? [], (r) => r.sf_form_id)).map((x) => derive(x).st);
      const n = (s) => sts.filter((x) => x === s).length;
      return { y, done: n('Complete'), prog: n('In progress'), upd: n('Needs update'), none: forms.length - sts.length };
    });
    return card('Forms by School Year', 'How many forms are in each status, year by year', '',
      table([['School year', (r) => esc(r.y.yr_label)], ['Complete', (r) => `${r.done} of ${forms.length}`], ['In progress', (r) => r.prog], ['Needs update', (r) => r.upd], ['Not started', (r) => r.none],
        ['Action', (r) => `<button class="act" type="button" data-act="openyear" data-id="${r.y.sy_id}">Open year</button>`]], rows, 'No school years found.') + (me.role === 'registrar' ? '' : note));
  },
  async records() {
    let q = sb.from('sf_records').select('sf_record_id,sf_status,updated_at,digital_file_path,digital_link,sf_form_id,enrollments!inner(sy_id,learners(fname,mname,lname,suffix))', { count: 'exact' })
      .eq('enrollments.sy_id', S.sy).order('updated_at', { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (S.form) q = q.eq('sf_form_id', +S.form);
    const { data, count, error } = await q; if (error) throw error;
    const sel = `<label class="inl">Form: <select class="fld" id="ff"><option value="">All forms</option>${forms.map((f) => `<option value="${f.sf_form_id}" ${String(f.sf_form_id) === S.form ? 'selected' : ''}>${esc(f.sf_code)}</option>`).join('')}</select></label>`;
    const status = (r) => me.role === 'registrar'
      ? `<select class="fld sm" data-sf="${r.sf_record_id}" aria-label="Status">${SF.map((s) => `<option ${s === r.sf_status ? 'selected' : ''}>${s}</option>`).join('')}</select>` : chip(r.sf_status);
    const view = (r) => r.digital_link ? `<a href="${esc(r.digital_link)}" target="_blank" rel="noopener">View</a>`
      : r.digital_file_path ? `<button class="act" type="button" data-act="file" data-path="${esc(r.digital_file_path)}">View</button>` : '-';
    return card('Form Records', 'Records filed under each form, by learner', sel + yearSelect(years, S.sy),
      table([['Learner', (r) => esc(fullName(r.enrollments?.learners))], ['Form', (r) => esc(forms.find((f) => f.sf_form_id === r.sf_form_id)?.sf_code)], ['School year', () => esc(yl())], ['Status', status],
        ['Last updated', (r) => fmtDate(r.updated_at)], ['Action', view]], data, 'No form records for this school year yet.') + pager(S.page, count) + (me.role === 'registrar' ? '' : note));
  },
};

async function draw() {
  try {
    const rows = await overviewRows();
    const done = rows.filter((r) => r.st === 'Complete').length, prog = rows.filter((r) => r.st === 'In progress').length;
    const upd = rows.filter((r) => r.st === 'Needs update').length, none = rows.filter((r) => r.st === 'Not started').length;
    const head = kpis([{ l: 'Complete', v: `${done} of ${forms.length}`, s: `Forms of ${yl()}` }, { l: 'In progress', v: prog, s: 'Being filled in by the Registrar' },
      { l: 'Need attention', v: upd + none, s: `${upd} need an update, ${none} not started` }]);
    const tabs = [['overview', 'SF1-SF10 Overview'], ['byyear', 'Forms by School Year'], ['records', 'Form Records']];
    $('#content').innerHTML = head + pills(tabs, S.tab) + (await panels[S.tab](rows));
  } catch (e) { $('#content').innerHTML = fail(e); }
  wire({
    tab: (t) => { S.tab = t; S.page = 0; if (t !== 'records') S.form = ''; draw(); }, page: (p) => { S.page = p; draw(); },
    sy: (v) => { S.sy = v; S.page = 0; draw(); },
    act: async (a, d) => {
      if (a === 'openform') { S.form = d.id; S.tab = 'records'; S.page = 0; draw(); }
      if (a === 'openyear') { S.sy = +d.id; S.tab = 'overview'; draw(); }
      if (a === 'file') { const u = await fileUrl(d.path, SF_BUCKET); u ? window.open(u, '_blank', 'noopener') : alert('Could not open this file.'); }
    },
    change: async (el) => {
      if (el.id === 'ff') { S.form = el.value; S.page = 0; return draw(); }
      if (el.dataset.sf) {
        const { error } = await sb.from('sf_records').update({ sf_status: el.value, updated_by: me.id, updated_at: new Date().toISOString() }).eq('sf_record_id', +el.dataset.sf);
        if (error) alert(error.message); else await audit(me, 'UPDATE_SF_RECORD', 'sf_records', el.dataset.sf, null, { sf_status: el.value });
        draw();
      }
    },
  });
}

boot(async (user) => {
  me = user;
  if (!['super_admin', 'admin', 'registrar'].includes(me.role)) return deny();
  years = await loadYears(); S.sy ??= SY.id;
  const { data, error } = await sb.from('sf_forms').select('sf_form_id,sf_code,sf_name');
  if (error) { $('#content').innerHTML = fail(error); return; }
  forms = (data ?? []).sort((a, b) => nat(a.sf_code, b.sf_code));
  await draw();
}, { search: false });
