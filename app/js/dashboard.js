import { sb, $, esc, ROLE_KEY, ROLE_NAME, PRIORITY, SY, boot } from './common.js';

// ===== STATUS WORDS: change these to match what is stored in your tables =====
const S = {
  doc:    { missing: 'Missing', pending: 'Pending Review', resubmitted: 'Resubmitted', returned: 'Returned' }, // learner_documents.docu_status
  enroll: { enrolled: 'Enrolled', pending: 'Pending', waiting: 'Waiting for Documents', out: 'Transferred Out' }, // enrollments.enrollment_status
  queue:  { waiting: 'Waiting', called: 'Called' },   // payment_queue.queue_status
  txn:    { partial: 'Partial' },                     // payment_transactions.transaction_status
  sf:     { incomplete: 'Incomplete' },               // sf_records.sf_status
  peac:   { review: 'Submitted' },                    // peac_records.certification_status
  access: { edit: 'Edit' },                           // peac_access_grants.access_level
};

// ===== helpers =====
const peso = (n) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 }).format(n || 0);
const num = (n) => Number(n || 0).toLocaleString('en-PH');
const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const daysAhead = (n) => new Date(Date.now() + n * 864e5).toISOString();
const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso), t = new Date(), y = new Date();
  y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : '#');
const name = (p) => (p ? `${p.fname} ${p.lname}` : 'Unknown learner');
const klass = (p) => (p ? [p.grade_lvl_name, p.section_name].filter(Boolean).join(' · ') : '');

async function count(table, build = (q) => q) {
  const { count, error } = await build(sb.from(table).select('*', { count: 'exact', head: true }));
  if (error) throw error;
  return count ?? 0;
}
async function rows(table, cols, build = (q) => q) {
  const { data, error } = await build(sb.from(table).select(cols));
  if (error) throw error;
  return data ?? [];
}
// look up related rows by id (no foreign-key embeds needed)
async function byId(ids, source, idCol) {
  const u = [...new Set(ids.filter((x) => x != null))];
  if (!u.length) return {};
  const d = await rows(source, '*', (q) => q.in(idCol, u));
  return Object.fromEntries(d.map((r) => [r[idCol], r]));
}
const enrollPeople = (ids) => byId(ids, 'enrollment_basic', 'enrollment_id');
const learnerPeople = (ids) => byId(ids, 'learner_basic', 'learner_id');
async function viaTxn(ids) {   // transaction_id -> person
  const tx = await byId(ids, 'payment_transactions', 'transaction_id');
  const pe = await enrollPeople(Object.values(tx).map((t) => t.enrollment_id));
  return Object.fromEntries(Object.entries(tx).map(([id, t]) => [id, pe[t.enrollment_id]]));
}
const activeGrant = (q) => q.is('revoked_at', null).or(`expires_at.is.null,expires_at.gte.${new Date().toISOString()}`);

const chip = (text, tone = 'gray') => `<span class="chip ${tone}">${esc(text)}</span>`;
const item = (title, sub, right) =>
  `<div class="item"><div><b>${esc(title)}</b>${sub ? `<br><span>${esc(sub)}</span>` : ''}</div><i>${right ?? ''}</i></div>`;
const stat = (title, sub, value) =>
  `<div class="stat"><div><b>${esc(title)}</b><br><span>${esc(sub)}</span></div><strong>${value}</strong></div>`;
const pesoK = (n) => {
  n = Number(n || 0);
  return n >= 1e6 ? `₱ ${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : `₱ ${Math.round(n).toLocaleString('en-PH')}`;
};
const bar = (label, text, pct, warn, stack) =>
  `<div class="bar${stack ? ' stack' : String(label).length > 10 ? ' wide' : ''}"><span class="lab">${esc(label)}</span><div class="track"><div class="fill ${warn ? 'warn' : ''}" style="width:${Math.max(0, Math.min(100, pct))}%"></div></div><span class="n">${esc(text)}</span></div>`;
const empty = (t = 'Nothing to show yet.') => `<span class="muted">${t}</span>`;
const docChip = (s) => ({ [S.doc.pending]: chip('Pending Review', 'blue'), [S.doc.resubmitted]: chip('Resubmitted', 'green'), [S.doc.returned]: chip('Need correction', 'amber') }[s] ?? chip(s));
const openDocs = (q) => q.in('docu_status', [S.doc.missing, S.doc.returned]);

// ===== roles =====
// ===== shared fetchers =====
const completeness = async () => {
  const d = await rows('grade_completeness', 'grade_lvl_name,sort_order,pct', (q) => q.order('sort_order'));
  return {
    avg: d.length ? Math.round(d.reduce((a, g) => a + Number(g.pct), 0) / d.length) : 0,
    html: d.length
      ? d.map((g) => bar(g.grade_lvl_name, g.pct + '%', g.pct, g.pct < 85)).join('')
      : empty(),
  };
};

// ===== dashboards =====
const panel = (title, link, render) => ({ title, link, render });

const DASH = {
  super_admin: {
    sub: () => `School-wide overview · School Year ${SY.label}`,
    kpis: async () => {
      const SHOW_TOP_NUMBERS = true;
      let top = [['Total learners', '—', 'All grade levels'], ['Enrolled this school year', '—', 'Still pending'],
        ['Records complete', '—', 'School-wide average']];
      if (SHOW_TOP_NUMBERS) {
        const [total, enrolled, pending, comp] = await Promise.all([
          count('learners'),
          count('enrollments', (q) => q.eq('sy_id', SY.id).eq('enrollment_status', S.enroll.enrolled)),
          count('enrollments', (q) => q.eq('sy_id', SY.id).eq('enrollment_status', S.enroll.pending)),
          completeness(),
        ]);
        top = [['Total learners', num(total), 'All grade levels'], ['Enrolled this school year', num(enrolled), `${num(pending)} still pending`],
          ['Records complete', comp.avg + '%', 'School-wide average']];
      }
      const [alerts, holds] = await Promise.all([
        count('learner_documents', openDocs).catch(() => null),
        count('payment_holds', (q) => q.is('released_at', null)).catch(() => null),
      ]);
      return [...top, ['Open alerts', alerts == null ? '—' : num(alerts), holds == null ? 'Active financial holds' : `${num(holds)} active financial holds`]];
    },
    panels: () => [
      panel('Record completeness by grade level', ['school.html', 'Completeness & Alerts'], async () => (await completeness()).html),
      panel('Users by role', ['security.html', 'Users & Roles'], async () => {
        const [ur, roles] = await Promise.all([rows('user_roles', 'role_id'), rows('roles', 'role_id,assigned_role')]);
        const label = Object.fromEntries(roles.map((r) => [r.role_id, r.assigned_role]));
        const c = ur.reduce((m, r) => { const k = ROLE_KEY[label[r.role_id]]; m[k] = (m[k] || 0) + 1; return m; }, {});
        return '<div class="flat">' + ['super_admin', 'admin', 'academic_staff', 'registrar', 'cashier'].map((k) => item(ROLE_NAME[k], '', num(c[k]))).join('') + '</div>';
      }),
      panel('Recent audit log', ['security.html', 'Audit Logs'], async () => {
        const d = await rows('audit_logs', 'user_id,action,table_affected,created_at', (q) => q.order('created_at', { ascending: false }).limit(5));
        const ids = [...new Set(d.map((x) => x.user_id).filter(Boolean))];
        const [pr, ur, roles] = ids.length ? await Promise.all([
          byId(ids, 'profiles', 'user_id'),
          rows('user_roles', 'user_id,role_id', (q) => q.in('user_id', ids)),
          rows('roles', 'role_id,assigned_role'),
        ]) : [{}, [], []];
        const label = Object.fromEntries(roles.map((r) => [r.role_id, r.assigned_role]));
        const roleOf = (uid) => {
          const keys = ur.filter((r) => r.user_id === uid).map((r) => ROLE_KEY[label[r.role_id]]);
          const k = PRIORITY.find((p) => keys.includes(p));
          return k ? ROLE_NAME[k] : (pr[uid]?.full_name ?? 'Unknown');
        };
        const say = (t) => { const x = String(t).replace(/_/g, ' '); return x.charAt(0).toUpperCase() + x.slice(1); };
        return d.map((a) => `<div class="log"><span class="tm">${esc(when(a.created_at))}</span>` +
          `<span class="us" title="${esc(pr[a.user_id]?.full_name ?? '')}">${esc(a.user_id ? roleOf(a.user_id) : 'System')}</span>` +
          `<span class="ac" title="${esc(a.table_affected ?? '')}">${esc(say(a.action))}</span></div>`).join('') || empty();
      }),
      panel('PEAC and finance snapshot', null, async () => {
        const [peac, grants] = await Promise.all([
          count('peac_records', (q) => q.eq('certification_status', S.peac.review)),
          count('peac_access_grants', activeGrant),
        ]);
        return stat('PEAC records', 'Open for review', num(peac)) + stat('Access grants', 'Cashier and Academic Staff', num(grants)) +
          '<div class="actions"><a class="btn solid sm" href="finance.html">Manage Fee Plans</a><a class="btn sm" href="peac-access.html">PEAC Access</a></div>';
      }),
    ],
  },

  admin: {
    sub: () => `Administrative overview · School Year ${SY.label}`,
    kpis: async () => {
      const [review, resub, comp, alerts, enrolled] = await Promise.all([
        count('learner_documents', (q) => q.in('docu_status', [S.doc.pending, S.doc.resubmitted])),
        count('docu_ver', (q) => q.gte('uploaded_at', startOfDay()).gt('version_no', 1)),   // a new version of an existing document = resubmitted
        completeness(),
        count('learner_documents', openDocs),
        count('enrollments', (q) => q.eq('sy_id', SY.id).eq('enrollment_status', S.enroll.enrolled)),
      ]);
      return [['Documents to review', num(review), `${num(resub)} resubmitted today`], ['Records complete', comp.avg + '%', 'School-wide average'],
        ['Open alerts', num(alerts), 'Across all grade levels'], ['Enrolled learners', num(enrolled), 'View only']];
    },
    panels: () => [
      panel('Documents awaiting review', ['documents.html?tab=pending', 'Open Documents'], async () => {
        const d = await rows('learner_documents', 'learner_docu_id,learner_id,docutype_id,docu_status',
          (q) => q.in('docu_status', [S.doc.pending, S.doc.resubmitted, S.doc.returned]).order('learner_docu_id', { ascending: false }).limit(6));
        const ids = d.map((x) => x.learner_docu_id);
        const [pe, ty, ver] = await Promise.all([
          learnerPeople(d.map((x) => x.learner_id)),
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
      }),
      panel('Open alerts by type', ['school.html', 'Completeness & Alerts'], async () => {
        const [miss, forms, ret] = await Promise.all([
          count('learner_documents', (q) => q.eq('docu_status', S.doc.missing)),
          count('sf_records', (q) => q.eq('sf_status', S.sf.incomplete)),
          count('learner_documents', (q) => q.eq('docu_status', S.doc.returned)),
        ]);
        const max = Math.max(miss, forms, ret, 1);
        return bar('Missing documents', num(miss), (miss / max) * 100, false, true) + bar('Incomplete school forms', num(forms), (forms / max) * 100, false, true) +
          bar('Documents needing correction', num(ret), (ret / max) * 100, false, true);
      }),
      panel('Record completeness by grade level', ['reports.html', 'Reports'], async () => (await completeness()).html),
      panel('Finance and PEAC', null, async () => {
        const [total, peac] = await Promise.all([
          sb.rpc('collected_since', { since: SY.start ?? daysAgo(365) }),
          count('peac_records', (q) => q.eq('certification_status', S.peac.review)),
        ]);
        return stat('Payments', 'Collected this school year', total.error ? '—' : pesoK(total.data)) + stat('PEAC records', 'Open for review', num(peac)) +
          '<div class="actions"><a class="btn sm" href="reports.html">Open All Reports</a></div>';
      }),
    ],
  },

  registrar: {
    sub: () => `Registrar worklist · School Year ${SY.label}`,
    kpis: async () => {
      const [week, pending, incomplete, missing, expiring] = await Promise.all([
        count('enrollments', (q) => q.gte('enrolled_at', daysAgo(7))),
        count('enrollments', (q) => q.eq('enrollment_status', S.enroll.pending)),
        count('learner_worklist'),
        count('learner_documents', (q) => q.eq('docu_status', S.doc.missing)),
        count('peac_access_grants', (q) => q.is('revoked_at', null).gte('expires_at', new Date().toISOString()).lte('expires_at', daysAhead(30))),
      ]);
      return [['New enrollments this week', num(week), `${num(pending)} still pending overall`], ['Incomplete learner files', num(incomplete), 'On your worklist'],
        ['Missing documents', num(missing), 'Across all grade levels'], ['PEAC grants expiring', num(expiring), 'Within 30 days']];
    },
    panels: () => [
      panel('Completeness worklist', ['school.html', 'Completeness & Alerts'], async () => {
        const d = await rows('learner_worklist', '*', (q) => q.order('missing_count', { ascending: false }).limit(6));
        return d.map((w) => item(name(w), `${klass(w)} · ${(w.missing || []).join(', ')}`, chip(`${w.missing_count} open`, w.missing_count > 1 ? 'red' : 'amber'))).join('') || empty();
      }),
      panel('Enrollment status', ['enrollment.html', 'Enrollment'], async () => {
        const keys = [['enrolled', 'Enrolled'], ['pending', 'Pending'], ['waiting', 'Waiting for documents'], ['out', 'Transferred out']];
        const c = await Promise.all(keys.map(([k]) => count('enrollments', (q) => q.eq('sy_id', SY.id).eq('enrollment_status', S.enroll[k]))));
        const total = Math.max(c.reduce((a, b) => a + b, 0), 1);
        return keys.map(([, l], i) => bar(l, num(c[i]), (c[i] / total) * 100)).join('');
      }),
      panel('Missing documents report', ['reports.html', 'Reports'], async () => {
        const d = await rows('missing_by_type', 'docu_name,total', (q) => q.order('total', { ascending: false }).limit(5));
        const max = Math.max(...d.map((x) => x.total), 1);
        return d.map((x) => bar(x.docu_name, num(x.total), (x.total / max) * 100)).join('') || empty();
      }),
      panel('PEAC access grants', ['peac-access.html', 'PEAC Access'], async () => {
        const g = await rows('peac_access_grants', 'user_id,access_level,expires_at', (q) => activeGrant(q).order('granted_at', { ascending: false }).limit(6));
        const pr = await byId(g.map((x) => x.user_id), 'profiles', 'user_id');
        return g.map((x) => item(pr[x.user_id]?.full_name ?? 'User', x.expires_at ? `Expires ${new Date(x.expires_at).toLocaleDateString()}` : 'No expiry', chip(x.access_level, 'green'))).join('') || empty();
      }),
    ],
  },

  academic_staff: {
    sub: () => 'Learner profiles and your PEAC access',
    kpis: async (me, ctx) => {
      const n = (v) => (v == null ? '—' : num(v));
      const viewed = await count('audit_logs', (q) => q.eq('user_id', me.id).eq('action', 'view_profile').gte('created_at', daysAgo(7))).catch(() => null);
      const out = [['Profiles viewed this week', n(viewed), 'View only']];
      if (ctx.grant) {
        const [open, added] = await Promise.all([
          count('peac_records').catch(() => null),
          count('peac_entries', (q) => q.gte('added_at', daysAgo(7))).catch(() => null),
        ]);
        out.push(['PEAC records you can open', n(open), 'Through your access grant'], ['PEAC entries added', n(added), 'This week']);
      }
      return out;
    },
    panels: (ctx) => [
      panel('Find a learner', null, async () => '<input id="finder" type="search" placeholder="Search by name or LRN" style="width:100%"><div id="finderOut" class="muted">Type at least 2 characters.</div>'),
      panel('Recently viewed profiles', null, async () => {
        const d = await rows('audit_logs', 'record_id,created_at',
          (q) => q.eq('user_id', ctx.me.id).eq('action', 'view_profile').order('created_at', { ascending: false }).limit(6));
        const pe = await learnerPeople(d.map((x) => Number(x.record_id)));
        return d.map((r) => item(name(pe[r.record_id]), klass(pe[r.record_id]), when(r.created_at))).join('') || empty('No profiles viewed yet.');
      }),
      ...(ctx.grant ? [panel(`PEAC entries · ${ctx.canEditPeac ? 'View & Edit' : 'View only'}`, ['peac.html', 'PEAC Records'], async () => {
        const d = await rows('peac_entries', 'entry_title,summary,drive_url,added_at', (q) => q.order('added_at', { ascending: false }).limit(5));
        return d.map((e) => item(e.entry_title, e.summary || when(e.added_at), `<a href="${esc(safeUrl(e.drive_url))}" target="_blank" rel="noopener">Open</a>`)).join('') || empty();
      })] : []),
    ],
  },

  cashier: {
    sub: () => `Payment activity${SY.label ? ' · School Year ' + SY.label : ''}`,
    kpis: async () => {
      const today = new Date().toISOString().slice(0, 10);
      const [queue, late, collected, txToday, holds, partial] = await Promise.all([
        count('payment_queue', (q) => q.in('queue_status', [S.queue.waiting, S.queue.called])),
        count('payment_queue', (q) => q.eq('queue_status', S.queue.waiting).lt('queue_date', today)),
        sb.rpc('collected_since', { since: startOfDay() }),
        count('payment_transactions', (q) => q.gte('created_at', startOfDay())),
        count('payment_holds', (q) => q.is('released_at', null)),
        count('payment_transactions', (q) => q.eq('transaction_status', S.txn.partial)),
      ]);
      return [['In payment queue', num(queue), `${num(late)} waiting since an earlier day`], ['Collected today', peso(collected.data), `${num(txToday)} transactions posted`],
        ['Active financial holds', num(holds), 'Manage in Financial Holds'], ['Partial payments', num(partial), 'Balance still open']];
    },
    panels: () => [
      panel('Payment queue', ['finance.html', 'Open queue'], async () => {
        const d = await rows('payment_queue', 'queue_number,queue_status,enrollment_id',
          (q) => q.in('queue_status', [S.queue.waiting, S.queue.called]).order('queue_date').order('queue_number').limit(6));
        const pe = await enrollPeople(d.map((x) => x.enrollment_id));
        return d.map((x) => item(`#${x.queue_number} ${name(pe[x.enrollment_id])}`, klass(pe[x.enrollment_id]), chip(x.queue_status, x.queue_status === S.queue.called ? 'blue' : 'amber'))).join('') || empty();
      }),
      panel('Financial holds', ['finance.html', 'Manage'], async () => {
        const h = await rows('payment_holds', 'reason,transaction_id', (q) => q.is('released_at', null).order('placed_at', { ascending: false }).limit(4));
        const pe = await viaTxn(h.map((x) => x.transaction_id));
        return h.map((x) => item(name(pe[x.transaction_id]), x.reason, '')).join('') || empty();
      }),
      panel('Recent transactions', ['finance.html', 'All transactions'], async () => {
        const t = await rows('payment_transactions', 'enrollment_id,amount,payment_mode,created_at', (q) => q.order('created_at', { ascending: false }).limit(5));
        const pe = await enrollPeople(t.map((x) => x.enrollment_id));
        return t.map((x) => item(name(pe[x.enrollment_id]), `${when(x.created_at)} · ${x.payment_mode}`, peso(x.amount))).join('') || empty();
      }),
      panel('Withdrawals', ['finance.html', 'Withdrawal payments'], async () => {
        const w = await rows('payment_withdrawals', 'transaction_id,reason,refund_amount', (q) => q.order('created_at', { ascending: false }).limit(4));
        const pe = await viaTxn(w.map((x) => x.transaction_id));
        return w.map((x) => item(name(pe[x.transaction_id]), x.reason, peso(x.refund_amount))).join('') || empty();
      }),
    ],
  },
};

// ===== welcome banner (same on every role's dashboard; styles come from faculty.css) =====
if (!document.getElementById('heroCss')) {
  const l = document.createElement('link');
  l.id = 'heroCss'; l.rel = 'stylesheet'; l.href = './css/faculty.css';
  document.head.appendChild(l);
}
const HIC = {
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z"/><path d="M9.5 12.2l1.8 1.8 3.6-3.8"/></svg>',
};
const peacPill = (ctx) => (ctx.grant ? (ctx.canEditPeac ? 'PEAC: View & Edit' : 'PEAC: View Only') : 'PEAC: Standard');
const HERO_PILLS = {
  super_admin: () => ['Learners: View & Edit', 'PEAC: Full Access'],
  admin: () => ['Learners: View Only', 'PEAC: View & Edit'],
  registrar: () => ['Learners: View & Edit', 'PEAC: Records & Access'],
  academic_staff: (ctx) => ['Profile View Only', peacPill(ctx)],
  cashier: (ctx) => ['Learners: Limited View', ctx.grant ? peacPill(ctx) : 'Finance Access'],
};
const hero = (me, ctx) => {
  const [a, b] = HERO_PILLS[me.role](ctx);
  const first = (me.full_name || '').split(' ')[0] || ROLE_NAME[me.role];
  return `<section class="fac-hero"><div><h1>Welcome back, ${esc(first)}</h1>` +
    `<p>${esc(ROLE_NAME[me.role])} workspace · ${SY.label ? 'School Year ' + esc(SY.label) : 'Current School Year'}</p></div>` +
    `<div class="fac-badges"><span class="fac-pill">${HIC.eye} ${esc(a)}</span>` +
    `<span class="fac-pill ${b === 'PEAC: Standard' ? '' : 'accent'}">${HIC.shield} ${esc(b)}</span></div></section>`;
};

// ===== render =====

async function renderDashboard(me, ctx) {
  const def = DASH[me.role];
  const isAdmin = me.role === 'admin';
  $('#content').innerHTML = hero(me, ctx) +
    `<section class="kpis" id="kpis"></section><section class="grid${isAdmin ? ' dash' : ''}" id="panels"></section>`;

  $('#kpis').innerHTML = '<div class="card"><span class="muted">Loading…</span></div>';
  try {
    const k = await def.kpis(me, ctx);
    $('#kpis').innerHTML = k.map(([l, v, s]) => `<div class="card"><span class="l">${esc(l)}</span><span class="v">${esc(v)}</span><span class="s">${esc(s)}</span></div>`).join('');
  } catch (e) { $('#kpis').innerHTML = `<div class="card err">Could not load the summary numbers: ${esc(e.message)}</div>`; }

  const list = def.panels(ctx);
  $('#panels').innerHTML = list.map((p, i) => `<div class="card"><div class="ch"><h2>${esc(p.title)}</h2>${p.link ? `<a href="${p.link[0]}">${esc(p.link[1])}</a>` : ''}${isAdmin && p.title === 'Finance and PEAC' ? '<span class="badge">View Only</span>' : ''}</div><div id="p${i}"><span class="muted">Loading…</span></div></div>`).join('');
  await Promise.allSettled(list.map(async (p, i) => {
    try { $(`#p${i}`).innerHTML = await p.render(); }
    catch (e) { $(`#p${i}`).innerHTML = `<span class="err">Could not load: ${esc(e.message)}</span>`; }
  }));
  if (me.role === 'academic_staff') wireFinder(me);
}

// Academic Staff learner finder (view only, logs each profile open)
function wireFinder(me) {
  const input = $('#finder'); if (!input) return;
  let t;
  input.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const q = input.value.trim().replace(/[%,()]/g, '');
      const out = $('#finderOut');
      if (q.length < 2) { out.innerHTML = 'Type at least 2 characters.'; return; }
      const { data, error } = await sb.from('learner_basic').select('learner_id,lrn,fname,lname,grade_lvl_name,section_name')
        .or(`lrn.ilike.%${q}%,fname.ilike.%${q}%,lname.ilike.%${q}%`).limit(6);
      if (error) { out.innerHTML = `<span class="err">${esc(error.message)}</span>`; return; }
      out.innerHTML = data.map((l) => `<div class="item"><div><b>${esc(name(l))}</b><br><span>${esc(klass(l))} · LRN ${esc(l.lrn)}</span></div>
        <i><a href="learner-search.html?id=${l.learner_id}" data-id="${l.learner_id}">Open</a></i></div>`).join('') || 'No learner found.';
      out.querySelectorAll('a[data-id]').forEach((a) => a.addEventListener('click', () =>
        sb.from('audit_logs').insert({ user_id: me.id, action: 'view_profile', table_affected: 'learners', record_id: String(a.dataset.id) })));
    }, 250);
  });
}

// ===== boot (sign-in, sidebar and top bar come from common.js) =====
boot((me, ctx) => renderDashboard(me, ctx), { refresh: 60_000 });