// faculty.js: dedicated Faculty (academic_staff) dashboard with learner directory,
// grade distribution, recently viewed history, PEAC access summary, and read-only profile modal.
import { sb, $, esc, SY, SEARCH_SVG, boot } from './common.js';

const PAGE_SIZE = 12;
const state = { q: '', grade: '', section: '', page: 0, total: 0, rows: [] };
let currentUser = null;
let currentCtx = null;

// ===== icons =====
const IC = {
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17.5" cy="9" r="2.4"/><path d="M16.5 14.2c2.6.3 4.5 2.4 4.5 5"/></svg>',
  layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 4.5-9 4.5-9-4.5L12 3z"/><path d="M3 12l9 4.5 9-4.5"/><path d="M3 16.5l9 4.5 9-4.5"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z"/><path d="M9.5 12.2l1.8 1.8 3.6-3.8"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

// ===== helpers =====
const num = (n) => Number(n || 0).toLocaleString('en-PH');
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : '#');
const fullName = (p) => (p ? `${p.fname ?? ''} ${p.lname ?? ''}`.trim() || 'Unknown learner' : 'Unknown learner');
const initials = (p) => `${p?.fname?.[0] ?? ''}${p?.lname?.[0] ?? ''}`.toUpperCase() || 'LR';
const klass = (p) => (p ? [p.grade_lvl_name, p.section_name].filter(Boolean).join(' · ') : 'Unassigned');

const when = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso), t = new Date(), y = new Date();
  y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
};

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const chip = (text, tone = 'gray') => `<span class="chip ${tone}">${esc(text)}</span>`;
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

async function safeCount(table, build = (q) => q) {
  const { count, error } = await build(sb.from(table).select('*', { count: 'exact', head: true }));
  if (error) return null;
  return count ?? 0;
}

async function safeRows(table, cols, build = (q) => q) {
  const { data, error } = await build(sb.from(table).select(cols));
  if (error) return [];
  return data ?? [];
}

// ===== KPI cards =====
async function renderKpis(me, ctx) {
  const [viewedWeek, totalLearners, sections, peacRecords] = await Promise.all([
    safeCount('audit_logs', (q) => q.eq('user_id', me.id).eq('action', 'view_profile').gte('created_at', daysAgo(7))),
    safeCount('learner_basic'),
    safeRows('learner_basic', 'grade_lvl_name,section_name'),
    ctx.grant ? safeCount('peac_records') : Promise.resolve(null),
  ]);

  const distinctSections = new Set(sections.map((r) => `${r.grade_lvl_name || ''}|${r.section_name || ''}`).filter((k) => k !== '|')).size;
  const peacLabel = ctx.grant ? (ctx.canEditPeac ? 'View & Edit' : 'View Only') : 'Not Granted';
  const peacSub = ctx.grant
    ? `${peacRecords != null ? num(peacRecords) + ' PEAC records accessible' : 'Active grant'}`
    : 'Request via Registrar';

  const items = [
    { ic: IC.eye, l: 'Profiles Viewed (7 Days)', v: viewedWeek == null ? '—' : num(viewedWeek), s: 'Logged to activity history' },
    { ic: IC.users, l: 'Visible Learners', v: totalLearners == null ? '—' : num(totalLearners), s: SY.label ? `School Year ${SY.label}` : 'Current directory' },
    { ic: IC.layers, l: 'Active Sections', v: num(distinctSections), s: 'Across grade levels' },
    { ic: IC.shield, l: 'PEAC Access', v: peacLabel, s: peacSub },
  ];

  $('#facKpis').innerHTML = items.map((k) => `
    <div class="fac-kpi">
      <div class="fac-kpi-top">
        <span class="l">${esc(k.l)}</span>
        <span class="fac-kpi-ic">${k.ic}</span>
      </div>
      <span class="v">${esc(k.v)}</span>
      <span class="s">${esc(k.s)}</span>
    </div>`).join('');
}

// ===== Grade & Section filters + distribution =====
async function renderGradeBreakdown() {
  const all = await safeRows('learner_basic', 'grade_lvl_name,section_name');
  const grades = [...new Set(all.map((r) => r.grade_lvl_name).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const sections = [...new Set(all.map((r) => r.section_name).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const gSel = $('#facGrade');
  const sSel = $('#facSection');
  if (gSel) gSel.innerHTML = '<option value="">All Grade Levels</option>' + grades.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
  if (sSel) sSel.innerHTML = '<option value="">All Sections</option>' + sections.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');

  const box = $('#facGrades');
  if (!all.length) {
    box.innerHTML = '<p class="fac-empty">No learner enrollment distribution available yet.</p>';
    return;
  }

  const counts = {};
  all.forEach((r) => {
    const key = r.grade_lvl_name || 'Unassigned';
    counts[key] = (counts[key] || 0) + 1;
  });
  const sorted = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  const max = Math.max(...sorted.map(([, c]) => c), 1);

  box.innerHTML = sorted.map(([grade, count]) => `
    <div class="bar wide">
      <span class="lab">${esc(grade)}</span>
      <div class="track"><div class="fill" style="width:${Math.round((count / max) * 100)}%"></div></div>
      <span class="n fac-num">${num(count)}</span>
    </div>`).join('');
}

// ===== Learner Directory Table =====
async function loadDirectory() {
  const tbody = $('#facRows');
  const meta = $('#facMeta');
  tbody.innerHTML = '<tr><td colspan="4" class="fac-empty">Loading learner directory…</td></tr>';

  let q = sb.from('learner_basic')
    .select('learner_id,lrn,fname,lname,grade_lvl_name,section_name', { count: 'exact' });

  const clean = state.q.trim().replace(/[%,()*\\]/g, '');
  if (clean) {
    q = q.or(`lrn.ilike.%${clean}%,fname.ilike.%${clean}%,lname.ilike.%${clean}%`);
  }
  if (state.grade) q = q.eq('grade_lvl_name', state.grade);
  if (state.section) q = q.eq('section_name', state.section);

  const from = state.page * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;
  const { data, count, error } = await q.order('lname').order('fname').range(from, to);

  if (error) {
    tbody.innerHTML = `<tr><td colspan="4" class="err" style="padding:18px">Could not load learners: ${esc(error.message)}</td></tr>`;
    return;
  }

  state.rows = data ?? [];
  state.total = count ?? state.rows.length;

  if (!state.rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="fac-empty">No learners match your search or filters.</td></tr>';
  } else {
    tbody.innerHTML = state.rows.map((l) => `
      <tr>
        <td>
          <span class="fac-learner">
            <span class="ini sm">${esc(initials(l))}</span>
            <span><b>${esc(fullName(l))}</b></span>
          </span>
        </td>
        <td class="fac-lrn">${esc(l.lrn || '—')}</td>
        <td>${esc(klass(l))}</td>
        <td class="fac-num">
          <button class="btn sm view" type="button" data-open-learner="${l.learner_id}">View Profile</button>
        </td>
      </tr>`).join('');
  }

  const pages = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
  meta.textContent = state.total
    ? `Showing ${from + 1}–${Math.min(state.total, from + state.rows.length)} of ${num(state.total)} learners`
    : '0 learners';
  $('#facPg').textContent = `Page ${state.page + 1} of ${pages}`;
  $('#facPrev').disabled = state.page <= 0;
  $('#facNext').disabled = state.page + 1 >= pages;
}

// ===== Recently Viewed Learners =====
async function renderRecent(me) {
  const box = $('#facRecent');
  const logs = await safeRows('audit_logs', 'record_id,created_at', (q) =>
    q.eq('user_id', me.id).eq('action', 'view_profile').order('created_at', { ascending: false }).limit(12)
  );

  // Deduplicate by learner_id keeping the most recent view
  const seen = new Set();
  const unique = logs.filter((r) => {
    const id = String(r.record_id);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  }).slice(0, 6);

  if (!unique.length) {
    box.innerHTML = '<p class="fac-empty">No learner profiles viewed yet. Select any learner from the directory to begin.</p>';
    return;
  }

  const ids = unique.map((r) => Number(r.record_id)).filter((n) => !Number.isNaN(n));
  const people = ids.length ? await safeRows('learner_basic', '*', (q) => q.in('learner_id', ids)) : [];
  const byId = Object.fromEntries(people.map((p) => [String(p.learner_id), p]));

  box.innerHTML = unique.map((r) => {
    const p = byId[String(r.record_id)];
    return `
      <div class="fac-row">
        <div class="fac-row-main">
          <b>${esc(fullName(p))}</b>
          <span>${esc(klass(p))}${p?.lrn ? ` · LRN ${esc(p.lrn)}` : ''}</span>
        </div>
        <div class="fac-row-right">
          <span class="fac-time">${esc(when(r.created_at))}</span>
          ${p ? `<button class="btn sm view" type="button" data-open-learner="${p.learner_id}">Open</button>` : ''}
        </div>
      </div>`;
  }).join('');
}

// ===== PEAC Access & Recent Entries =====
async function renderPeac(me, ctx) {
  const box = $('#facPeac');
  if (!ctx.grant) {
    box.innerHTML = `
      <div class="fac-peac-box">
        <div>
          <b>No Active PEAC Grant</b>
          <span>Ask the Registrar or Super Admin to grant View or Edit access when PEAC accreditation review is underway.</span>
        </div>
        ${chip('Restricted', 'gray')}
      </div>`;
    return;
  }

  const [grantDetail, entries] = await Promise.all([
    sb.from('peac_access_grants')
      .select('access_level,expires_at')
      .eq('user_id', me.id)
      .is('revoked_at', null)
      .order('granted_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    safeRows('peac_entries', 'entry_title,summary,drive_url,added_at', (q) =>
      q.order('added_at', { ascending: false }).limit(5)
    ),
  ]);

  const expiry = grantDetail?.data?.expires_at ? `Expires ${fmtDate(grantDetail.data.expires_at)}` : 'No expiry set';
  const header = `
    <div class="fac-peac-box">
      <div>
        <b>${ctx.canEditPeac ? 'View & Edit Access Active' : 'View-Only Access Active'}</b>
        <span>${esc(expiry)}</span>
      </div>
      ${chip(ctx.canEditPeac ? 'Edit' : 'View', 'green')}
    </div>`;

  const list = entries.length
    ? entries.map((e) => `
        <div class="fac-row">
          <div class="fac-row-main">
            <b>${esc(e.entry_title)}</b>
            <span>${esc(e.summary || `Added ${when(e.added_at)}`)}</span>
          </div>
          <div class="fac-row-right">
            <a class="btn sm" href="${esc(safeUrl(e.drive_url))}" target="_blank" rel="noopener">Open File</a>
          </div>
        </div>`).join('')
    : '<p class="fac-empty">No PEAC entries uploaded yet.</p>';

  box.innerHTML = header + list;
}

// ===== Read-only Learner Profile Modal =====
async function openLearnerModal(learnerId) {
  const dlg = $('#facModal');
  const body = $('#facModalBody');
  body.innerHTML = '<p class="fac-empty">Loading learner profile…</p>';
  dlg.showModal();

  // Log profile view to audit_logs (non-blocking)
  sb.from('audit_logs').insert({
    user_id: currentUser.id,
    action: 'view_profile',
    table_affected: 'learners',
    record_id: String(learnerId),
  }).then(() => renderRecent(currentUser)).catch(() => {});

  const { data: basic, error } = await sb.from('learner_basic')
    .select('*')
    .eq('learner_id', learnerId)
    .maybeSingle();

  if (error || !basic) {
    body.innerHTML = `<p class="err">${esc(error?.message || 'Learner profile could not be loaded.')}</p>`;
    return;
  }

  // Optional extended details if RLS permits faculty read on learners/guardians
  const [extra, guardian] = await Promise.all([
    sb.from('learners').select('mname,suffix,sex,birthdate,learner_status').eq('learner_id', learnerId).maybeSingle().catch(() => ({ data: null })),
    sb.from('stud_guardian').select('full_name,relationship,contact_num').eq('learner_id', learnerId).order('is_primary', { ascending: false }).limit(1).maybeSingle().catch(() => ({ data: null })),
  ]);

  const l = extra?.data ?? {};
  const g = guardian?.data ?? null;
  const displayName = [basic.fname, l.mname ? `${l.mname[0]}.` : '', basic.lname, l.suffix].filter(Boolean).join(' ');

  body.innerHTML = `
    <div class="fac-profile-top">
      <span class="ini big">${esc(initials(basic))}</span>
      <div>
        <h3 style="margin:0;font:800 20px Archivo,sans-serif;color:var(--navy)">${esc(displayName)}</h3>
        <div class="muted" style="margin-top:2px">LRN ${esc(basic.lrn || '—')} · ${esc(klass(basic))}</div>
      </div>
    </div>
    <dl class="fac-profile-grid">
      <div><dt>LRN</dt><dd>${esc(basic.lrn || '—')}</dd></div>
      <div><dt>Grade &amp; Section</dt><dd>${esc(klass(basic))}</dd></div>
      <div><dt>Sex</dt><dd>${esc(l.sex || 'Not disclosed')}</dd></div>
      <div><dt>Birthdate</dt><dd>${esc(l.birthdate ? fmtDate(l.birthdate) : 'Not disclosed')}</dd></div>
      <div><dt>Guardian</dt><dd>${esc(g ? `${g.full_name}${g.relationship ? ` (${g.relationship})` : ''}` : 'Restricted / Not listed')}</dd></div>
      <div><dt>Emergency Contact</dt><dd>${esc(g?.contact_num || 'Restricted / Not listed')}</dd></div>
    </dl>`;
}

// ===== Main Render =====
async function renderFaculty(me, ctx) {
  // If a multi-role user switches away from academic_staff on this page, send them to dashboard.html
  if (me.role !== 'academic_staff') {
    return location.replace('dashboard.html');
  }

  currentUser = me;
  currentCtx = ctx;

  const firstName = me.full_name.split(' ')[0] || 'Faculty';
  $('#content').innerHTML = `
    <section class="fac-hero">
      <div>
        <h1>Welcome back, ${esc(firstName)}</h1>
        <p>Faculty workspace · ${SY.label ? `School Year ${esc(SY.label)}` : 'Current School Year'}</p>
      </div>
      <div class="fac-badges">
        <span class="fac-pill">${IC.eye} Profile View Only</span>
        <span class="fac-pill ${ctx.grant ? 'accent' : ''}">${IC.shield} ${ctx.grant ? (ctx.canEditPeac ? 'PEAC: View & Edit' : 'PEAC: View Only') : 'PEAC: Standard'}</span>
      </div>
    </section>

    <section class="fac-kpis" id="facKpis">
      <div class="fac-kpi"><span class="muted">Loading summary…</span></div>
    </section>

    <section class="fac-bento">
      <div class="fac-col">
        <div class="card">
          <div class="ch">
            <h2>Learner Directory</h2>
            <span class="muted">Read-only lookup</span>
          </div>
          <div class="fac-controls">
            <label class="fac-search-wrap">
              ${SEARCH_SVG}
              <input id="facSearch" type="search" placeholder="Search learner by full name or 12-digit LRN" aria-label="Search learner by name or LRN">
            </label>
            <select id="facGrade" class="fld" aria-label="Filter by grade level">
              <option value="">All Grade Levels</option>
            </select>
            <select id="facSection" class="fld" aria-label="Filter by section">
              <option value="">All Sections</option>
            </select>
          </div>
          <div class="fac-tbl-wrap">
            <table class="fac-tbl">
              <thead>
                <tr>
                  <th>Learner</th>
                  <th>LRN</th>
                  <th>Grade &amp; Section</th>
                  <th class="fac-num">Action</th>
                </tr>
              </thead>
              <tbody id="facRows"></tbody>
            </table>
          </div>
          <div class="meta">
            <span id="facMeta"></span>
            <div class="pager">
              <button class="btn sm" id="facPrev" type="button">Previous</button>
              <span id="facPg">Page 1 of 1</span>
              <button class="btn sm" id="facNext" type="button">Next</button>
            </div>
          </div>
        </div>
      </div>

      <div class="fac-col">
        <div class="card">
          <div class="ch">
            <h2>Recently Viewed Profiles</h2>
            <span class="muted">Last 6</span>
          </div>
          <div id="facRecent"><p class="fac-empty">Loading…</p></div>
        </div>

        <div class="card">
          <div class="ch">
            <h2>PEAC Access &amp; Recent Files</h2>
            ${ctx.grant ? '<a href="peac.html">Open PEAC Records</a>' : ''}
          </div>
          <div id="facPeac"><p class="fac-empty">Loading…</p></div>
        </div>

        <div class="card">
          <div class="ch">
            <h2>Learners by Grade Level</h2>
            <span class="muted">${SY.label ? `SY ${esc(SY.label)}` : ''}</span>
          </div>
          <div id="facGrades"><p class="fac-empty">Loading…</p></div>
        </div>
      </div>
    </section>

    <dialog class="fac-modal" id="facModal" aria-labelledby="facModalTitle">
      <div class="fac-modal-head">
        <h2 id="facModalTitle">Learner Profile</h2>
        <button class="fac-modal-close" id="facModalClose" type="button" aria-label="Close profile">${IC.close}</button>
      </div>
      <div class="fac-modal-body" id="facModalBody"></div>
      <div class="fac-modal-foot">
        <span class="muted">Read-only view · Logged to activity history</span>
        <button class="btn sm solid" id="facModalDone" type="button">Close</button>
      </div>
    </dialog>`;

  // Wire controls
  const resetAndLoad = () => { state.page = 0; loadDirectory(); };
  $('#facSearch').addEventListener('input', debounce((e) => { state.q = e.target.value; resetAndLoad(); }));
  $('#facGrade').addEventListener('change', (e) => { state.grade = e.target.value; resetAndLoad(); });
  $('#facSection').addEventListener('change', (e) => { state.section = e.target.value; resetAndLoad(); });
  $('#facPrev').addEventListener('click', () => { if (state.page > 0) { state.page--; loadDirectory(); } });
  $('#facNext').addEventListener('click', () => { state.page++; loadDirectory(); });

  $('#content').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-learner]');
    if (btn) openLearnerModal(btn.dataset.openLearner);
  });

  const dlg = $('#facModal');
  $('#facModalClose').addEventListener('click', () => dlg.close());
  $('#facModalDone').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  await Promise.allSettled([
    renderKpis(me, ctx),
    renderGradeBreakdown(),
    loadDirectory(),
    renderRecent(me),
    renderPeac(me, ctx),
  ]);
}

boot((me, ctx) => renderFaculty(me, ctx), { search: false });