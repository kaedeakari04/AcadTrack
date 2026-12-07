// cashier.js: Cashier modules (Payment Queue, Payments & Transactions, Transaction Checking, Financial Holds, Withdrawal Payments).
// Cashier: read + write. Super Admin / Admin / Registrar keep using finance.js (read only).
// One script drives all pages; each HTML file sets <body data-page="queue | payments | checking | holds | withdrawals">.
import { boot, $, esc, SY, sb } from './common.js';
import { STATUS, PAGE, kpis, card, table, pager, wire, fetchAll, fmtDate, audit, deny, fail, searchOr } from './schoolui.js';
import { modal, opts, tag } from './modal.js';

// ===== things to confirm with your database (NOT in the schema files I saw) =====
const TX = { REVIEW: 'For checking', OK: 'Verified', BAD: 'Returned', VOID: 'Voided' };   // payment_transactions.transaction_status
const TYPE = { pay: 'Payment', wd: 'Withdrawal' };      // payment_transactions.transaction_type (new column, default 'Payment')
const MODES = ['Cash', 'GCash', 'Bank transfer', 'Check'];   // payment_transactions.payment_mode
const WITHDRAWN = 'Withdrawn';                          // enrollments.enrollment_status set by the Registrar
const EFFECTS = ['Blocks document release', 'Warning only'];   // payment_holds.hold_effect
const FEE_COL = 'fee_plan_id';                          // enrollments.fee_plan_id, set by the Registrar at enrollment

const PAGE_ID = document.body.dataset.page;
const S = { q: '', page: 0 };
let me;

// ===== helpers =====
const money = (n) => Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const shortDate = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) : '-');
const txCode = (id) => 'TX-' + (/^\d+$/.test(String(id)) ? id : String(id).slice(0, 6).toUpperCase());
const tone = (s) => { const t = String(s ?? '').toLowerCase(); return /return|void|block/.test(t) ? 'red' : /check|pending|warn/.test(t) ? 'amber' : /verif|paid|complete/.test(t) ? 'green' : 'gray'; };
const chip = (s) => tag(s || '-', tone(s));
const searchInput = (ph) => `<input class="fld" id="q" type="search" placeholder="${esc(ph)}" aria-label="${esc(ph)}" value="${esc(S.q)}">`;
const person = (p) => (p ? `${p.fname} ${p.lname}` : 'Unknown learner');
const klass = (p) => (p ? [p.grade_lvl_name, p.section_name].filter(Boolean).join(' ') : '-');
const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };

async function count(table, build = (q) => q) {
  const { count: c, error } = await build(sb.from(table).select('*', { count: 'exact', head: true }));
  if (error) throw error;
  return c ?? 0;
}
async function byId(ids, source, idCol) {
  const u = [...new Set(ids.filter((x) => x != null))];
  if (!u.length) return {};
  const { data, error } = await sb.from(source).select('*').in(idCol, u);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((r) => [r[idCol], r]));
}
async function enrollmentIdsFor(text) {   // LRN or name -> enrollment ids
  const { data: l, error } = await sb.from('learners').select('learner_id').or(searchOr(text)).limit(200);
  if (error) throw error;
  const ids = (l ?? []).map((x) => x.learner_id);
  if (!ids.length) return [];
  const { data: e } = await sb.from('enrollments').select('enrollment_id').in('learner_id', ids);
  return (e ?? []).map((x) => x.enrollment_id);
}
// LRN -> current-year enrollment { enrollment_id, learner }
async function findEnrollment(lrn) {
  const { data: l } = await sb.from('learners').select('learner_id,fname,lname').eq('lrn', lrn.trim()).maybeSingle();
  if (!l) throw new Error('No learner has that LRN.');
  const { data: e } = await sb.from('enrollments').select('enrollment_id,enrollment_status').eq('learner_id', l.learner_id).eq('sy_id', SY.id).maybeSingle();
  if (!e) throw new Error(`${l.fname} ${l.lname} is not enrolled for ${SY.label}.`);
  return { ...e, learner: l };
}

// ===== record a payment (also used for withdrawal settlements) =====
function paymentDialog({ enrollmentId = null, lrn = '', name = '', type = TYPE.pay } = {}) {
  const wd = type === TYPE.wd;
  modal(wd ? 'Record withdrawal payment' : 'Record payment',
    `${name ? `<p class="muted">${esc(name)}</p>` : ''}
     <label>LRN<input class="fld" name="lrn" required inputmode="numeric" value="${esc(lrn)}" ${enrollmentId ? 'readonly' : ''}></label>
     <label>Amount (PHP)<input class="fld" name="amt" type="number" min="0.01" step="0.01" required></label>
     <label>Payment mode<select class="fld" name="mode">${opts(MODES.map((m) => [m, m]), MODES[0])}</select></label>
     <label>Reference no. (optional)<input class="fld" name="ref" autocomplete="off"></label>`,
    async (f) => {
      const e = f.elements, amount = Number(e.amt.value);
      if (!(amount > 0)) throw new Error('Enter an amount greater than zero.');
      const eid = enrollmentId ?? (await findEnrollment(e.lrn.value)).enrollment_id;
      const row = { enrollment_id: eid, amount, payment_mode: e.mode.value, reference_no: e.ref.value.trim() || null,
        transaction_status: TX.REVIEW, transaction_type: type, recorded_by: me.id, created_at: new Date().toISOString() };
      const { data, error } = await sb.from('payment_transactions').insert(row).select('transaction_id').single();
      if (error) throw error;
      await audit(me, wd ? 'RECORD_WITHDRAWAL_PAYMENT' : 'RECORD_PAYMENT', 'payment_transactions', data.transaction_id, null, row);
      await draw();
    }, 'Save payment');
}

// ===== KPI strip =====
async function topKpis() {
  const safe = (p) => p.catch(() => null);
  const [today, checking, holds, queue] = await Promise.all([
    safe(count('payment_transactions', (q) => q.gte('created_at', startOfDay()))),
    safe(count('payment_transactions', (q) => q.eq('transaction_status', TX.REVIEW))),
    safe(count('payment_holds', (q) => q.is('released_at', null))),
    safe(queueRows().then((r) => r.length)),
  ]);
  const n = (v) => (v == null ? '-' : v.toLocaleString());
  return kpis([{ l: 'In payment queue', v: n(queue), s: 'Enrolled with a fee plan, no payment yet' },
    { l: 'Transactions today', v: n(today), s: 'Since midnight' },
    { l: 'For checking', v: n(checking), s: 'Waiting to be verified' },
    { l: 'Active holds', v: n(holds), s: 'Set by the Cashier' }]);
}

// ===== Payment Queue: current-year, pending enrollments with a fee plan and no transaction yet =====
async function queueRows() {
  const enr = await fetchAll(() => sb.from('enrollments').select(`enrollment_id,${FEE_COL}`).eq('sy_id', SY.id).eq('enrollment_status', STATUS.pending).not(FEE_COL, 'is', null).order('enrollment_id'));
  if (!enr.length) return [];
  const ids = enr.map((e) => e.enrollment_id), paid = new Set();
  for (let i = 0; i < ids.length; i += 500) {
    const { data, error } = await sb.from('payment_transactions').select('enrollment_id').in('enrollment_id', ids.slice(i, i + 500));
    if (error) throw error;
    (data ?? []).forEach((t) => paid.add(t.enrollment_id));
  }
  return enr.filter((e) => !paid.has(e.enrollment_id));
}

const PAGES = {
  async queue() {
    let rows = await queueRows();
    const pe = await byId(rows.map((r) => r.enrollment_id), 'enrollment_basic', 'enrollment_id');
    const plans = await byId(rows.map((r) => r[FEE_COL]), 'fee_plans', 'fee_plan_id');
    const s = S.q.trim().toLowerCase();
    if (s) rows = rows.filter((r) => `${person(pe[r.enrollment_id])} ${pe[r.enrollment_id]?.lrn ?? ''}`.toLowerCase().includes(s));
    const page = rows.slice(S.page * PAGE, S.page * PAGE + PAGE);
    return (await topKpis()) + card('Payment Queue', 'Learners waiting for a first payment after enrollment and fee-plan assignment', searchInput('Search by LRN or learner'),
      table([['Learner', (r) => `<b>${esc(person(pe[r.enrollment_id]))}</b>`], ['LRN', (r) => esc(pe[r.enrollment_id]?.lrn ?? '-')],
        ['Grade and section', (r) => esc(klass(pe[r.enrollment_id]))], ['Fee plan', (r) => esc(plans[r[FEE_COL]]?.plan_name ?? '-')],
        ['Total (PHP)', (r) => esc(money(plans[r[FEE_COL]]?.total_amount))],
        ['Action', (r) => `<button class="act" type="button" data-act="pay" data-id="${r.enrollment_id}">Record payment</button>`]],
        page, 'The payment queue is empty.') + pager(S.page, rows.length));
  },

  async payments() {
    let q = sb.from('payment_transactions').select('*', { count: 'exact' }).order('created_at', { ascending: false });
    if (S.q.trim()) { const ids = await enrollmentIdsFor(S.q); q = q.in('enrollment_id', ids.length ? ids : [-1]); }
    const { data, count: total, error } = await q.range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [], pe = await byId(rows.map((r) => r.enrollment_id), 'enrollment_basic', 'enrollment_id');
    return (await topKpis()) + card('Payments & Transactions', 'Record payments and review every transaction', searchInput('Search by LRN or learner') + '<button class="btn solid sm" type="button" data-act="newpay">+ Record payment</button>',
      table([['Transaction', (r) => `<b>${esc(txCode(r.transaction_id))}</b>`], ['Learner', (r) => `<b>${esc(person(pe[r.enrollment_id]))}</b>`],
        ['Type', (r) => esc(r.transaction_type ?? TYPE.pay)], ['Amount (PHP)', (r) => esc(money(r.amount))], ['Mode', (r) => esc(r.payment_mode ?? '-')],
        ['Reference', (r) => esc(r.reference_no ?? '-')], ['Status', (r) => chip(r.transaction_status)], ['Date', (r) => shortDate(r.created_at)]],
        rows, S.q.trim() ? 'No transactions match that search.' : 'No transactions have been recorded yet.') + pager(S.page, total ?? 0));
  },

  async checking() {
    const { data, count: total, error } = await sb.from('payment_transactions').select('*', { count: 'exact' }).eq('transaction_status', TX.REVIEW)
      .order('created_at', { ascending: true }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [], pe = await byId(rows.map((r) => r.enrollment_id), 'enrollment_basic', 'enrollment_id');
    return (await topKpis()) + card('Transaction Checking', 'Check each transaction, then verify it or return it', '',
      table([['Transaction', (r) => `<b>${esc(txCode(r.transaction_id))}</b>`], ['Learner', (r) => `<b>${esc(person(pe[r.enrollment_id]))}</b>`],
        ['Amount (PHP)', (r) => esc(money(r.amount))], ['Mode', (r) => esc(r.payment_mode ?? '-')], ['Reference', (r) => esc(r.reference_no ?? '-')], ['Date', (r) => shortDate(r.created_at)],
        ['Action', (r) => `<span class="acts"><button class="act" type="button" data-act="verify" data-id="${r.transaction_id}">Verify</button>` +
          `<button class="pbtn danger" type="button" data-act="return" data-id="${r.transaction_id}">Return</button></span>`]],
        rows, 'No transactions are waiting to be checked.') + pager(S.page, total ?? 0));
  },

  async holds() {
    const holds = await fetchAll(() => sb.from('payment_holds').select('*').is('released_at', null).order('placed_at', { ascending: false }));
    const tx = await byId(holds.map((h) => h.transaction_id), 'payment_transactions', 'transaction_id');
    const pe = await byId(Object.values(tx).map((t) => t.enrollment_id), 'enrollment_basic', 'enrollment_id');
    let all = holds.map((h) => ({ ...h, eid: tx[h.transaction_id]?.enrollment_id }));
    if (S.q.trim()) { const ids = new Set(await enrollmentIdsFor(S.q)); all = all.filter((h) => ids.has(h.eid)); }
    const rows = all.slice(S.page * PAGE, S.page * PAGE + PAGE);
    return (await topKpis()) + card('Financial Holds', 'Set and release holds. The Registrar sees the flag and held documents are blocked', searchInput('Search by LRN or learner') + '<button class="btn solid sm" type="button" data-act="newhold">+ Place hold</button>',
      table([['Learner', (r) => `<b>${esc(person(pe[r.eid]))}</b>`], ['Grade and section', (r) => esc(klass(pe[r.eid]))], ['Reason', (r) => esc(r.reason || '-')],
        ['Effect', (r) => chip(r.hold_effect)], ['Since', (r) => fmtDate(r.placed_at)],
        ['Action', (r) => `<button class="pbtn danger" type="button" data-act="release" data-id="${r.hold_id}">Release</button>`]],
        rows, S.q.trim() ? 'No holds match that search.' : 'There are no active financial holds.') + pager(S.page, all.length));
  },

  async withdrawals() {
    const { data, count: total, error } = await sb.from('enrollments').select('enrollment_id,enrolled_at', { count: 'exact' }).eq('sy_id', SY.id).eq('enrollment_status', WITHDRAWN)
      .order('enrolled_at', { ascending: false }).range(S.page * PAGE, S.page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [], pe = await byId(rows.map((r) => r.enrollment_id), 'enrollment_basic', 'enrollment_id');
    const settled = new Set();
    if (rows.length) {
      const { data: t } = await sb.from('payment_transactions').select('enrollment_id').eq('transaction_type', TYPE.wd).in('enrollment_id', rows.map((r) => r.enrollment_id));
      (t ?? []).forEach((x) => settled.add(x.enrollment_id));
    }
    return (await topKpis()) + card('Withdrawal Payments', 'Learners marked Withdrawn by the Registrar. Record any refund or final settlement here', '',
      table([['Learner', (r) => `<b>${esc(person(pe[r.enrollment_id]))}</b>`], ['LRN', (r) => esc(pe[r.enrollment_id]?.lrn ?? '-')], ['Grade and section', (r) => esc(klass(pe[r.enrollment_id]))],
        ['Settlement', (r) => (settled.has(r.enrollment_id) ? chip('Recorded') : chip('Pending'))],
        ['Action', (r) => `<button class="act" type="button" data-act="wd" data-id="${r.enrollment_id}">Record withdrawal payment</button>`]],
        rows, 'No withdrawn learners for this school year.') + pager(S.page, total ?? 0));
  },
};

// ===== actions =====
async function setStatus(id, status, reason) {
  const { data: old } = await sb.from('payment_transactions').select('transaction_status').eq('transaction_id', id).single();
  const vals = { transaction_status: status, checked_by: me.id, checked_at: new Date().toISOString(), ...(reason ? { remarks: reason } : {}) };
  const { error } = await sb.from('payment_transactions').update(vals).eq('transaction_id', id);
  if (error) return alert(error.message);
  await audit(me, status === TX.OK ? 'VERIFY_TRANSACTION' : 'RETURN_TRANSACTION', 'payment_transactions', id, { transaction_status: old?.transaction_status }, vals);
  draw();
}

function holdDialog() {
  modal('Place financial hold',
    `<label>LRN<input class="fld" name="lrn" required inputmode="numeric" autocomplete="off"></label>
     <label>Reason<input class="fld" name="why" required></label>
     <label>Effect<select class="fld" name="fx">${opts(EFFECTS.map((x) => [x, x]), EFFECTS[0])}</select></label>`,
    async (f) => {
      const e = f.elements, en = await findEnrollment(e.lrn.value);
      // holds hang off a transaction in the current schema, so the learner's latest transaction is used
      const { data: t } = await sb.from('payment_transactions').select('transaction_id').eq('enrollment_id', en.enrollment_id).order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!t) throw new Error('This learner has no transaction yet. Record a payment first, or link holds to enrollments in the database.');
      const row = { transaction_id: t.transaction_id, reason: e.why.value.trim(), hold_effect: e.fx.value, placed_by: me.id, placed_at: new Date().toISOString() };
      const { data, error } = await sb.from('payment_holds').insert(row).select('hold_id').single();
      if (error) throw error;
      await audit(me, 'PLACE_FINANCIAL_HOLD', 'payment_holds', data.hold_id, null, row);
      await draw();
    }, 'Place hold');
}

async function release(id) {
  if (!confirm('Release this financial hold?')) return;
  const at = new Date().toISOString();
  const { error } = await sb.from('payment_holds').update({ released_at: at, released_by: me.id }).eq('hold_id', id);
  if (error) return alert(error.message);
  await audit(me, 'RELEASE_FINANCIAL_HOLD', 'payment_holds', id, { released_at: null }, { released_at: at });
  draw();
}

async function withName(eid) { const p = (await byId([eid], 'enrollment_basic', 'enrollment_id'))[eid]; return { name: person(p), lrn: p?.lrn ?? '' }; }

async function draw() {
  try { $('#content').innerHTML = await PAGES[PAGE_ID](); } catch (e) { $('#content').innerHTML = fail(e); }
  wire({
    page: (p) => { S.page = p; draw(); }, q: (v) => { S.q = v; S.page = 0; return draw(); },
    act: async (a, d) => {
      if (a === 'pay') paymentDialog({ enrollmentId: +d.id, ...(await withName(+d.id)) });
      if (a === 'wd') paymentDialog({ enrollmentId: +d.id, type: TYPE.wd, ...(await withName(+d.id)) });
      if (a === 'newpay') paymentDialog();
      if (a === 'verify') setStatus(+d.id, TX.OK);
      if (a === 'return') { const r = prompt('Reason for returning this transaction:'); if (r?.trim()) setStatus(+d.id, TX.BAD, r.trim()); }
      if (a === 'newhold') holdDialog();
      if (a === 'release') release(+d.id);
    },
  });
}

boot(async (user) => {
  me = user;
  if (me.role !== 'cashier' || !PAGES[PAGE_ID]) return deny();
  await draw();
}, { search: false });
