// dashboard.js: Admin dashboard. Overview, school-wide alerts, document review summary and shortcuts.
import { sb, $, esc, SY, boot } from './common.js';

// ===== STATUS WORDS: change these to match what is stored in your tables =====
const S = {
  doc:  { missing: 'Missing', pending: 'Pending Review', resubmitted: 'Resubmitted', returned: 'Returned' }, // learner_documents.docu_status
  enroll: { enrolled: 'Enrolled' },        // enrollments.enrollment_status
  sf:   { incomplete: 'Incomplete' },      // sf_records.sf_status
  peac: { review: 'Submitted' },           // peac_records.certification_status
};

// ===== helpers =====
const num = (n) => Number(n || 0).toLocaleString('en-PH');
const peso = (n) => {
  n = Number(n || 0);
  return n >= 1e6 ? `₱ ${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : `₱ ${Math.round(n).toLocaleString('en-PH')}`;
};
const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso), t = new Date(), y = new Date();
  y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};
const name = (p) => (p ? `${p.fname} ${p.lname}` : 'Unknown learner');

async function count(table, build = (q) => q) {
  const { count: c, error } = await build(sb.from(table).select('*', { count: 'exact', head: true }));
  if (error) throw error;
  return c ?? 0;
}
async function rows(table, cols, build = (q) => q) {
  const { data, error } = await build(sb.from(table).select(cols));
  if (error) throw error;
  return data ?? [];
}
async function byId(ids, source, idCol) {   // related rows by id (no foreign-key embeds needed)
  const u = [...new Set(ids.filter((x) => x != null))];
  if (!u.length) return {};
  const d = await rows(source, '*', (q) => q.in(idCol, u));
  return Object.fromEntries(d.map((r) => [r[idCol], r]));
}

const chip = (text, tone = 'gray') => `<span class="chip ${tone}">${esc(text)}</span>`;
const bar = (label, text, pct, warn, stack) =>
  `<div class="bar${stack ? ' stack' : String(label).length > 10 ? ' wide' : ''}"><span class="lab">${esc(label)}</span><div class="track"><div class="fill ${warn ? 'warn' : ''}" style="width:${Math.max(0, Math.min(100, pct))}%"></div></div><span class="n">${esc(text)}</span></div>`;
const empty = (t = 'Nothing to show yet.') => `<span class="muted">${t}</span>`;
const docChip = (s) => ({ [S.doc.pending]: chip('Pending Review', 'blue'), [S.doc.resubmitted]: chip('Resubmitted', 'green'), [S.doc.returned]: chip('Need correction', 'amber') }[s] ?? chip(s));
const openDocs = (q) => q.in('docu_status', [S.doc.missing, S.doc.returned]);

const completeness = async () => {
  const d = await rows('grade_completeness', 'grade_lvl_name,sort_order,pct', (q) => q.order('sort_order'));
  return {
    avg: d.length ? Math.round(d.reduce((a, g) => a + Number(g.pct), 0) / d.length) : 0,
    html: d.length ? d.map((g) => bar(g.grade_lvl_name, g.pct + '%', g.pct, g.pct < 85)).join('') : empty(),
  };
};

// ===== KPI boxes =====
async function kpis() {
  const [review, resub, comp, alerts, enrolled] = await Promise.all([
    count('learner_documents', (q) => q.in('docu_status', [S.doc.pending, S.doc.resubmitted])),
    count('docu_ver', (q) => q.gte('uploaded_at', startOfDay()).gt('version_no', 1)),   // a new version of an existing document = resubmitted
    completeness(),
    count('learner_documents', openDocs),
    count('enrollments', (q) => q.eq('sy_id', SY.id).eq('enrollment_status', S.enroll.enrolled)),
  ]);
  return [['Documents to review', num(review), `${num(resub)} resubmitted today`], ['Records complete', comp.avg + '%', 'School-wide average'],
    ['Open alerts', num(alerts), 'Across all grade levels'], ['Enrolled learners', num(enrolled), 'View only']];
}

// ===== panels =====
const panels = [
  { title: 'Documents awaiting review', link: ['documents.html?tab=pending', 'Open Documents'], wide: true, render: async () => {
    const d = await rows('learner_documents', 'learner_docu_id,learner_id,docutype_id,docu_status',
      (q) => q.in('docu_status', [S.doc.pending, S.doc.resubmitted, S.doc.returned]).order('learner_docu_id', { ascending: false }).limit(6));
    const ids = d.map((x) => x.learner_docu_id);
    const [pe, ty, ver] = await Promise.all([
      byId(d.map((x) => x.learner_id), 'learner_basic', 'learner_id'),
      byId(d.map((x) => x.docutype_id), 'document_types', 'docutype_id'),
      ids.length ? rows('docu_ver', 'learner_docu_id,uploaded_at', (q) => q.eq('is_current', true).in('learner_docu_id', ids)) : [],
    ]);
    const up = Object.fromEntries(ver.map((v) => [v.learner_docu_id, v.uploaded_at]));
    return d.map((x) => {
      const p = pe[x.learner_id];
      return `<div class="item rv"><div><b>${esc(name(p))}</b><br><span>${esc(ty[x.docutype_id]?.docu_name ?? 'Document')} | ${esc(p?.grade_lvl_name ?? '')}</span></div>` +
        `<span class="when">${esc(when(up[x.learner_docu_id]))}</span>${docChip(x.docu_status)}` +
        `<a href="documents.html?tab=pending&id=${x.learner_docu_id}">Review</a></div>`;
    }).join('') || empty();
  } },
  { title: 'Open alerts by type', link: ['school.html', 'Completeness & Alerts'], render: async () => {
    const [miss, forms, ret] = await Promise.all([
      count('learner_documents', (q) => q.eq('docu_status', S.doc.missing)),
      count('sf_records', (q) => q.eq('sf_status', S.sf.incomplete)),
      count('learner_documents', (q) => q.eq('docu_status', S.doc.returned)),
    ]);
    const max = Math.max(miss, forms, ret, 1);
    return bar('Missing documents', num(miss), (miss / max) * 100, false, true) + bar('Incomplete school forms', num(forms), (forms / max) * 100, false, true) +
      bar('Documents needing correction', num(ret), (ret / max) * 100, false, true);
  } },
  { title: 'Record completeness by grade level', link: ['reports.html', 'Reports'], wide: true, render: async () => (await completeness()).html },
  { title: 'Finance and PEAC', badge: 'View Only', render: async () => {
    const [total, peac] = await Promise.all([
      sb.rpc('collected_since', { since: SY.start ?? daysAgo(365) }),
      count('peac_records', (q) => q.eq('certification_status', S.peac.review)),
    ]);
    const stat = (t, s, v) => `<div class="stat"><div><b>${esc(t)}</b><br><span>${esc(s)}</span></div><strong>${esc(v)}</strong></div>`;
    return stat('Payments', 'Collected this school year', total.error ? '—' : peso(total.data)) + stat('PEAC records', 'Open for review', num(peac)) +
      '<div class="actions"><a class="btn sm" href="reports.html">Open All Reports</a></div>';
  } },
];

async function renderDashboard() {
  $('#content').innerHTML = `<p class="muted dash-sub">Administrative overview · School Year ${esc(SY.label)}</p><section class="kpis" id="kpis"></section><section class="grid dash" id="panels"></section>`;
  $('#kpis').innerHTML = '<div class="card"><span class="muted">Loading…</span></div>';
  try {
    $('#kpis').innerHTML = (await kpis()).map(([l, v, s]) => `<div class="card"><span class="l">${esc(l)}</span><span class="v">${esc(v)}</span><span class="s">${esc(s)}</span></div>`).join('');
  } catch (e) { $('#kpis').innerHTML = `<div class="card err">Could not load the summary numbers: ${esc(e.message)}</div>`; }

  $('#panels').innerHTML = panels.map((p, i) =>
    `<div class="card"><div class="ch"><h2>${esc(p.title)}</h2>${p.link ? `<a href="${p.link[0]}">${esc(p.link[1])}</a>` : ''}${p.badge ? `<span class="badge">${esc(p.badge)}</span>` : ''}</div><div id="p${i}"><span class="muted">Loading…</span></div></div>`).join('');
  await Promise.allSettled(panels.map(async (p, i) => {
    try { $(`#p${i}`).innerHTML = await p.render(); }
    catch (e) { $(`#p${i}`).innerHTML = `<span class="err">Could not load: ${esc(e.message)}</span>`; }
  }));
}

boot(() => renderDashboard(), { refresh: 60_000 });
