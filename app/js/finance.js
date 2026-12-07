// finance.js: Finance pages (Transactions, Fee Plans, Financial Holds). READ ONLY.
// Super Admin, Registrar and Cashier see all three pages. Admin sees Transactions and Fee Plans only (no holds). All views are read only.
// One script drives all three pages;
// each HTML file sets <body data-page="transactions | fee-plans | holds">.
import { boot, $, esc, sb } from './common.js';
import { kpis, card, table, pager, wire, fetchAll, deny, fail, searchOr, PAGE } from './schoolui.js';

// ===== things to confirm with your database (values are NOT in the schema file) =====
// Tables and columns come from database/finance.sql (run it once in Supabase).
const FEE = { table: 'fee_plans', id: 'fee_plan_id', code: 'plan_code', name: 'plan_name', grade: 'applies_to', total: 'total_amount', installments: 'installments', active: 'is_active' };
const HOLD_EFFECT = ['hold_effect'];                          // payment_holds.hold_effect: "Blocks document release" or "Warning only" (added by finance.sql)
const BALANCE_RPC = 'outstanding_balance';                    // optional rpc returning one row { total, learners }. The schema has no per-learner balances yet, so the card shows "-" until you add it
const MODE = { 'Bank transfer': 'Bank transfer' };            // optional display names for payment_transactions.payment_mode

const PAGE_ID = document.body.dataset.page;                   // 'transactions' | 'fee-plans' | 'holds'
const S = { q: '', page: 0 };
let me;
const SUPER = () => me.role === 'super_admin';
const HOLDS = () => ['super_admin', 'registrar', 'cashier'].includes(me.role);   // roles that may see Financial Holds
const WHO = () => ({ super_admin: 'Super Admin', admin: 'Admin', registrar: 'Registrar', cashier: 'Cashier' }[me.role]);
const NOTE = () => `Financial records are read only for ${WHO()}.`;
const FOOT = () => '<p class="muted">Read only. Recording payments and managing holds are not available on this page yet.</p>';

// ===== helpers =====
const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const startOfMonth = () => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const money = (n) => Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pesoKpi = (n) => (n >= 1e6 ? `P ${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : `P ${Math.round(n).toLocaleString('en-PH')}`);
const shortDate = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) : '-');
const longDate = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' }) : '');
const txCode = (id) => 'TX-' + (/^\d+$/.test(String(id)) ? id : String(id).slice(0, 6).toUpperCase());
const tone = (s) => {
  const t = String(s ?? '').toLowerCase();
  if (/return|reject|bounce|fail|void|block/.test(t)) return 'red';
  if (/check|pending|partial|review|warn|hold/.test(t)) return 'amber';
  if (/verif|paid|complete|posted|confirm|active/.test(t)) return 'green';
  return 'gray';
};
const chip = (text, t = tone(text)) => `<span class="chip ${t}">${esc(text || '-')}</span>`;
const searchInput = (ph) => `<input class="fld" id="q" type="search" placeholder="${esc(ph)}" aria-label="${esc(ph)}" value="${esc(S.q)}">`;
const num = (v) => (v == null ? '-' : Number(v).toLocaleString('en-PH'));

async function count(table, build = (q) => q) {
  const { count: c, error } = await build(sb.from(table).select('*', { count: 'exact', head: true }));
  if (error) throw error;
  return c ?? 0;
}
async function byId(ids, source, idCol) {   // rows keyed by id (no foreign-key embeds needed)
  const u = [...new Set(ids.filter((x) => x != null))];
  if (!u.length) return {};
  const { data, error } = await sb.from(source).select('*').in(idCol, u);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((r) => [r[idCol], r]));
}
const person = (p) => (p ? `${p.fname} ${p.lname}` : 'Unknown learner');
const klass = (p) => (p ? [p.grade_lvl_name, p.section_name].filter(Boolean).join(' ') : '-');

// LRN or learner name -> enrollment ids
async function enrollmentIdsFor(text) {
  const { data: l, error } = await sb.from('learners').select('learner_id').or(searchOr(text)).limit(200);
  if (error) throw error;
  const lids = (l ?? []).map((x) => x.learner_id);
  if (!lids.length) return [];
  const { data: e, error: e2 } = await sb.from('enrollments').select('enrollment_id').in('learner_id', lids);
  if (e2) throw e2;
  return (e ?? []).map((x) => x.enrollment_id);
}

// ===== KPI cards (cached for 30 s so typing in the search box does not re-query them) =====
let kpiCache = { at: 0, v: null };
async function topKpis() {
  if (kpiCache.v && kpiCache.role === me.role && Date.now() - kpiCache.at < 30000) return kpiCache.v;
  const safe = (p) => p.catch(() => null);
  const [collected, today, checking, holds, bal] = await Promise.all([
    sb.rpc('collected_since', { since: startOfMonth() }),
    safe(count('payment_transactions', (q) => q.gte('created_at', startOfDay()))),
    safe(count('payment_transactions', (q) => q.ilike('transaction_status', '%check%'))),
    HOLDS() ? safe(count('payment_holds', (q) => q.is('released_at', null))) : Promise.resolve(null),
    sb.rpc(BALANCE_RPC),
  ]);
  const b = Array.isArray(bal.data) ? bal.data[0] : bal.data;
  const total = b && typeof b === 'object' ? b.total : b;
  const v = kpis([
    { l: 'Collected this month', v: collected.error ? '-' : pesoKpi(Number(collected.data || 0)), s: 'Verified payments' },
    { l: 'Transactions today', v: num(today), s: checking == null ? '' : `${num(checking)} for checking` },
    { l: 'Outstanding balance', v: bal.error || total == null ? '-' : pesoKpi(Number(total)), s: bal.error || total == null ? 'Not available yet' : `Across ${num(b.learners)} learners` },
    ...(HOLDS() ? [{ l: 'Active holds', v: num(holds), s: 'Flags only' }] : []),
  ]);
  kpiCache = { at: Date.now(), v, role: me.role };
  return v;
}

// ===== pages =====
const PAGES = {
  async transactions() {
    let q = sb.from('payment_transactions').select('*', { count: 'exact' }).order('created_at', { ascending: false });
    if (S.q.trim()) {
      const ids = await enrollmentIdsFor(S.q);
      q = ids.length ? q.in('enrollment_id', ids) : q.in('enrollment_id', [-1]);
    }
    const { data, count: total, error } = await q.range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    const pe = await byId(rows.map((r) => r.enrollment_id), 'enrollment_basic', 'enrollment_id');
    return (await topKpis()) + card('Payments & Transactions', 'View payment records and the status of each transaction', searchInput('Search by LRN or learner'),
      table([
        ['Transaction', (r) => `<b>${esc(txCode(r.transaction_id))}</b>`],
        ['Learner', (r) => `<b>${esc(person(pe[r.enrollment_id]))}</b>`],
        ['Grade and section', (r) => esc(klass(pe[r.enrollment_id]))],
        ['Amount (PHP)', (r) => esc(money(r.amount))],
        ['Mode', (r) => esc(MODE[r.payment_mode] ?? r.payment_mode ?? '-')],
        ['Status', (r) => chip(r.transaction_status)],
        ['Date', (r) => `<span title="${esc(longDate(r.created_at))}">${esc(shortDate(r.created_at))}</span>`],
      ], rows, S.q.trim() ? 'No transactions match that search.' : 'No transactions have been recorded yet.') + pager(S.page, total ?? 0) + FOOT());
  },

  async 'fee-plans'() {
    const { data, error } = await sb.from(FEE.table).select('*');
    if (error) throw error;
    const g = await byId((data ?? []).map((r) => r[FEE.grade]).filter((x) => typeof x === 'number'), 'grade_levels', 'grade_id');
    const label = (r) => { const v = r[FEE.grade]; return v == null ? 'All grades' : g[v]?.grade_lvl_name ?? String(v); };
    const code = (r) => r[FEE.code] ?? `FP-${r[FEE.id]}`;
    const needle = S.q.trim().toLowerCase();
    const rows = (data ?? [])
      .filter((r) => !needle || [code(r), r[FEE.name], label(r)].join(' ').toLowerCase().includes(needle))
      .sort((a, b) => String(code(a)).localeCompare(String(code(b)), undefined, { numeric: true }));
    const on = (r) => { const v = r[FEE.active]; return typeof v === 'boolean' ? v : /^active$/i.test(String(v)); };
    return (await topKpis()) + card('Fee Plans', 'Fee-plan information for review', searchInput('Search plan or grade'),
      table([
        ['Plan', (r) => `<b>${esc(code(r))}</b>`],
        ['Name', (r) => `<b>${esc(r[FEE.name])}</b>`],
        ['Applies to', (r) => esc(label(r))],
        ['Total (PHP)', (r) => esc(money(r[FEE.total]))],
        ['Installments', (r) => esc(r[FEE.installments] ?? '-')],
        ['Status', (r) => chip(on(r) ? 'Active' : 'Inactive', on(r) ? 'green' : 'gray')],
      ], rows, needle ? 'No fee plans match that search.' : 'No fee plans have been set up yet.') + FOOT());
  },

  async holds() {
    const holds = await fetchAll(() => sb.from('payment_holds').select('*').is('released_at', null).order('placed_at', { ascending: false }));
    const tx = await byId(holds.map((h) => h.transaction_id), 'payment_transactions', 'transaction_id');
    const pe = await byId(Object.values(tx).map((t) => t.enrollment_id), 'enrollment_basic', 'enrollment_id');
    const effectOf = (h) => HOLD_EFFECT.map((k) => h[k]).find(Boolean) ?? '';
    let all = holds.map((h) => ({ ...h, eid: tx[h.transaction_id]?.enrollment_id, effect: effectOf(h) }));
    const blocks = all.filter((h) => /block/i.test(h.effect)).length;
    const warns = all.filter((h) => /warn/i.test(h.effect)).length;
    if (S.q.trim()) { const ids = new Set(await enrollmentIdsFor(S.q)); all = all.filter((h) => ids.has(h.eid)); }
    const rows = all.slice(S.page * PAGE, S.page * PAGE + PAGE);
    const head = kpis([
      { l: 'Active holds', v: num(holds.length), s: `${rows.length} shown` },
      { l: 'Block documents release', v: num(blocks), s: 'Visible to Registrar' },
      { l: 'Warning only', v: num(warns), s: 'No restriction' },
    ]);
    return head + card('Financial Holds', 'Financial hold flags and their effect', searchInput('Search by LRN or learner'),
      table([
        ['Learner', (r) => `<b>${esc(person(pe[r.eid]))}</b>`],
        ['Grade and section', (r) => esc(klass(pe[r.eid]))],
        ['Hold flag', (r) => chip('On hold', /warn/i.test(r.effect) ? 'amber' : 'red')],
        ['Reason', (r) => esc(r.reason || '-')],
        ['Since', (r) => `<span title="${esc(longDate(r.placed_at))}">${esc(shortDate(r.placed_at))}</span>`],
        ['Effect', (r) => esc(r.effect || '-')],
      ], rows, S.q.trim() ? 'No holds match that search.' : 'There are no active financial holds.') + pager(S.page, all.length) + FOOT());
  },
};

async function draw() {
  try { $('#content').innerHTML = `<div class="fnote">${esc(NOTE())}</div>` + await PAGES[PAGE_ID](); }
  catch (e) { $('#content').innerHTML = fail(e); }
  wire({ page: (p) => { S.page = p; draw(); }, q: (v) => { S.q = v; S.page = 0; return draw(); } });
}

boot(async (user) => {
  me = user;
  // Super Admin, Registrar, Cashier: all three pages. Admin: Transactions and Fee Plans only.
  const ok = HOLDS() || (me.role === 'admin' && PAGE_ID !== 'holds');
  if (!ok || !PAGES[PAGE_ID]) return deny();
  await draw();
});
