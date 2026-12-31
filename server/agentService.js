import crypto from 'node:crypto';
import { redactSecrets } from './whatsappService.js';

export const ALL_AGENT_SCOPES = Object.freeze([
  'sales',
  'purchases',
  'returns',
  'treasury',
  'debts',
  'inventory',
  'repairs',
  'installments',
  'whatsapp',
  'activity_log',
  // Sensitive scopes — NEVER granted by default
  'costs_profit',
  'customer_pii',
]);

// Strict case-sensitive allowlist of Phase 1 approval action types
export const ALLOWED_APPROVAL_ACTION_TYPES = Object.freeze([
  'send_template',
  'send_text',
  'draft_whatsapp_reply',
  'update_price',
  'create_draft_purchase',
  'create_internal_task',
  'update_conversation_meta',
]);

export const SEND_APPROVAL_ACTION_TYPES = Object.freeze([
  'send_template',
  'send_text',
  'draft_whatsapp_reply',
]);

// Explicitly banned Phase 1 operations (rejected even if proposed by an authenticated agent)
export const BANNED_APPROVAL_ACTION_TYPES = Object.freeze([
  'delete_record',
  'delete_product',
  'delete_customer',
  'delete_invoice',
  'void_invoice',
  'void_return',
  'void_voucher',
  'adjust_balance',
  'adjust_treasury',
  'change_permissions',
  'change_password',
  'change_security',
  'bulk_campaign',
  'bulk_send',
  'update_cost',
  'approve_purchase',
  'post_financial',
  'raw_code',
  'raw_sql',
  'execute_command',
]);

const ALLOWED_ACTION_SET = new Set(ALLOWED_APPROVAL_ACTION_TYPES);
const SEND_ACTION_SET = new Set(SEND_APPROVAL_ACTION_TYPES);
const BANNED_ACTION_SET = new Set(BANNED_APPROVAL_ACTION_TYPES);

const ALLOWED_PROPOSAL_TOP_KEYS = new Set([
  'actionType',
  'targetType',
  'targetId',
  'targetPhone',
  'templateKey',
  'templateParams',
  'contentToApprove',
  'previewText',
  'impactSummary',
  'impact',
  'beforeValues',
  'afterValues',
  'reason',
  'dataSource',
  'expiresAt',
  'expiresInMinutes',
  'idempotencyKey',
  'payload',
]);

const ALLOWED_ACTION_PAYLOAD_KEYS = Object.freeze({
  send_template: new Set(['to', 'templateKey', 'templateParams', 'languageCode']),
  send_text: new Set(['to', 'text']),
  draft_whatsapp_reply: new Set(['to', 'text', 'conversationId']),
  update_price: new Set(['productId', 'sku', 'productName', 'oldPrice', 'newPrice', 'items', 'note']),
  create_draft_purchase: new Set(['supplierId', 'supplierName', 'items', 'expectedTotal', 'notes', 'warehouse']),
  create_internal_task: new Set(['title', 'description', 'dueAt', 'priority', 'assignedTo', 'customerId', 'docRef', 'repairTicketId']),
  update_conversation_meta: new Set(['phone', 'status', 'assignedTo', 'needsReply', 'linkedCustomerId']),
});

const ALLOWED_PRICE_ITEM_KEYS = new Set(['productId', 'sku', 'productName', 'oldPrice', 'newPrice']);
const ALLOWED_DRAFT_PO_ITEM_KEYS = new Set(['productId', 'sku', 'name', 'qty', 'unitPrice']);
const ALLOWED_CONV_META_STATUSES = new Set(['open', 'pending', 'handoff', 'closed']);

export const ACTION_REQUIREMENTS = Object.freeze({
  send_template: { requiredRole: 'propose_only', requiredScope: 'whatsapp' },
  send_text: { requiredRole: 'propose_only', requiredScope: 'whatsapp' },
  draft_whatsapp_reply: { requiredRole: 'propose_only', requiredScope: 'whatsapp' },
  update_conversation_meta: { requiredRole: 'propose_only', requiredScope: 'whatsapp' },
  update_price: { requiredRole: 'propose_only', requiredScope: 'inventory' },
  create_draft_purchase: { requiredRole: 'propose_only', requiredScope: 'purchases' },
  create_internal_task: { requiredRole: 'propose_only', requiredScope: null },
});

const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
const MIN_APPROVAL_TTL_MS = 60 * 1000;
const MAX_APPROVAL_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * Deterministic canonical JSON stringify (sorted object keys recursively)
 * so proposal fingerprints NEVER depend on property insertion order.
 */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/**
 * Unambiguous canonical encoding for approval content so parameter count and boundaries
 * can NEVER collide (e.g. ['a|b'] !== ['a', 'b'], text 'hi' !== template ['hi']).
 */
export function canonicalizeApprovalContent({ isTemplate = false, text = '', templateParams = [] } = {}) {
  if (isTemplate) {
    const params = Array.isArray(templateParams) ? templateParams.map((p) => String(p)) : [];
    return JSON.stringify({ kind: 'template', count: params.length, params });
  }
  return JSON.stringify({ kind: 'text', text: String(text ?? '') });
}

function hashKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey || ''), 'utf8').digest('hex');
}

/**
 * Full unambiguous SHA-256 fingerprint binding EVERY decision-relevant proposal field.
 */
export function computeProposalFingerprint(record = {}) {
  const envelope = {
    actionType: String(record.actionType || ''),
    targetType: String(record.targetType || ''),
    targetId: String(record.targetId || ''),
    targetPhone: String(record.targetPhone || ''),
    templateKey: String(record.templateKey || ''),
    contentHash: String(record.contentHash || ''),
    previewText: String(record.previewText || ''),
    impactSummary: String(record.impactSummary || ''),
    beforeValues: record.beforeValues ?? null,
    afterValues: record.afterValues ?? null,
    impact: record.impact ?? null,
    reason: String(record.reason || ''),
    dataSource: String(record.dataSource || ''),
    expiresAt: String(record.expiresAt || ''),
    payload: record.payload && typeof record.payload === 'object' ? record.payload : {},
  };
  return hashKey(stableStringify(envelope));
}

function findUnknownKeys(obj, allowedSet) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  return Object.keys(obj).filter((k) => !allowedSet.has(k));
}

export function toCairoDateKey(isoOrDate = new Date()) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function getCairoTimeHM(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const h = parts.find((p) => p.type === 'hour')?.value || '00';
  const m = parts.find((p) => p.type === 'minute')?.value || '00';
  return `${h}:${m}`;
}

function addDays(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function toMinutes(hm) {
  const [h, m] = String(hm || '00:00').split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Computes whether a morning or evening scheduled report is due in Africa/Cairo timezone.
 * - Uses catch-up window (`>= scheduledTime` on that day) rather than exact minute equality.
 * - Also catches up a MISSED previous-day evening report after midnight (before morningTime), ONCE.
 */
export const DEFAULT_CATCHUP_MAX_DAYS = 3;

/**
 * Returns ALL due scheduled reports in Africa/Cairo timezone with a bounded multi-day
 * catch-up window (default 3 days) in strict chronological order, so an outage or late
 * evening tick never drops a missed morning or previous day's report.
 */
export function getDueScheduledReports(
  now = new Date(),
  schedule = { morningTime: '09:00', eveningTime: '23:30' },
  alreadySentFn = () => false,
  options = {}
) {
  const maxDays = Math.max(1, Math.min(14, Number(options.maxDays) || DEFAULT_CATCHUP_MAX_DAYS));
  const curMin = toMinutes(getCairoTimeHM(now));
  const morningMin = toMinutes(schedule.morningTime);
  const eveningMin = toMinutes(schedule.eveningTime);
  const todayKey = toCairoDateKey(now);
  const due = [];

  // Walk chronologically from oldest catch-up day up to today
  for (let offset = maxDays - 1; offset >= 1; offset -= 1) {
    const dayKey = addDays(todayKey, -offset);
    const prevDayKey = addDays(dayKey, -1);

    // Morning report summarizing prevDayKey (sent on dayKey)
    const morningKey = `morning:${prevDayKey}`;
    if (!alreadySentFn(morningKey)) {
      due.push({ reportType: 'morning', dateKey: prevDayKey, dedupKey: morningKey });
    }
    // Evening report summarizing dayKey
    const eveningKey = `evening:${dayKey}`;
    if (!alreadySentFn(eveningKey)) {
      due.push({ reportType: 'evening', dateKey: dayKey, dedupKey: eveningKey });
    }
  }

  // Today's reports based on current Cairo clock
  const yesterdayKey = addDays(todayKey, -1);
  if (maxDays === 1 && curMin < morningMin) {
    const prevEveningKey = `evening:${yesterdayKey}`;
    if (!alreadySentFn(prevEveningKey)) {
      due.push({ reportType: 'evening', dateKey: yesterdayKey, dedupKey: prevEveningKey });
    }
  }
  const todayMorningKey = `morning:${yesterdayKey}`;
  if (curMin >= morningMin && !alreadySentFn(todayMorningKey)) {
    due.push({ reportType: 'morning', dateKey: yesterdayKey, dedupKey: todayMorningKey });
  }
  const todayEveningKey = `evening:${todayKey}`;
  if (curMin >= eveningMin && !alreadySentFn(todayEveningKey)) {
    due.push({ reportType: 'evening', dateKey: todayKey, dedupKey: todayEveningKey });
  }

  // Deduplicate defensively preserving chronological order
  const seen = new Set();
  return due.filter((item) => {
    if (seen.has(item.dedupKey)) return false;
    seen.add(item.dedupKey);
    return true;
  });
}

/**
 * Formats a concise single-line Arabic report summary from real computed metrics
 * (bounded to <= 950 chars to stay safely inside Meta template body parameter limits).
 */
export function buildScheduledReportSummary(report) {
  const label = report?.reportType === 'morning' ? 'صباحي' : 'مسائي';
  const parts = [
    `تقرير ${label} (${report?.dateKey || ''})`,
    `مبيعات: ${report?.sales?.total ?? 0} ج.م (${report?.sales?.count ?? 0} فاتورة)`,
    `مشتريات: ${report?.purchases?.total ?? 0} ج.م`,
    `مديونيات العملاء: ${report?.debts?.totalOutstandingCustomerDebt ?? 0} ج.م`,
    `نواقص مخزون: ${report?.inventory?.lowStockCount ?? 0}`,
    `واتساب بانتظار رد: ${report?.whatsapp?.unansweredCount ?? 0}`,
  ];
  if (report?.sales && Object.prototype.hasOwnProperty.call(report.sales, 'profit')) {
    parts.splice(2, 0, `صافي ربح: ${report.sales.profit} ج.م`);
  }
  if (Array.isArray(report?.dataWarnings) && report.dataWarnings.length > 0) {
    parts.push(`⚠️ تحذير نقص بيانات: ${report.dataWarnings.join('؛ ')}`);
  }
  const text = parts.join(' | ');
  return text.length > 950 ? `${text.slice(0, 940)}…` : text;
}

/**
 * Single-report convenience wrapper preserving evening priority at/after eveningTime.
 */
export function getDueScheduledReport(
  now = new Date(),
  schedule = { morningTime: '09:00', eveningTime: '23:30' },
  alreadySentFn = () => false,
  options = {}
) {
  const list = getDueScheduledReports(now, schedule, alreadySentFn, options);
  if (list.length === 0) return null;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].reportType === 'evening') return list[i];
  }
  return list[list.length - 1];
}

/**
 * Computes an exact digit-for-digit daily ERP report in Africa/Cairo timezone,
 * with document references for anomalies, previous-day comparison, and 7-day average.
 */
export function buildDailyReport(dataset = {}, options = {}) {
  const reportDateKey = options.dateKey || toCairoDateKey(options.now ? new Date(options.now) : new Date());
  const reportType = options.reportType === 'morning' ? 'morning' : 'evening';
  const prevDateKey = addDays(reportDateKey, -1);
  const last7Keys = new Set(Array.from({ length: 7 }, (_, i) => addDays(reportDateKey, -(i + 1))));

  const largeDiscountThresholdPct =
    Number(options.largeDiscountThresholdPct) > 0 ? Number(options.largeDiscountThresholdPct) : 15;
  const cashVarianceThreshold =
    Number(options.cashVarianceThreshold) >= 0 ? Number(options.cashVarianceThreshold) : 0;
  const includeCostsProfit = Boolean(options.includeCostsProfit);
  const includeCustomerPii = Boolean(options.includeCustomerPii);

  const sales = Array.isArray(dataset.sales) ? dataset.sales : [];
  const transactions = Array.isArray(dataset.transactions) ? dataset.transactions : [];
  const products = Array.isArray(dataset.products) ? dataset.products : [];
  const customers = Array.isArray(dataset.customers) ? dataset.customers : [];
  const repairs = Array.isArray(dataset.repairs) ? dataset.repairs : [];
  const installments = Array.isArray(dataset.installments) ? dataset.installments : [];
  const cashCounts = Array.isArray(dataset.cashCounts) ? dataset.cashCounts : [];
  const unansweredWhatsApp = Array.isArray(dataset.unansweredWhatsApp) ? dataset.unansweredWhatsApp : [];

  let salesTotal = 0;
  let salesCount = 0;
  let cashSales = 0;
  let creditSales = 0;
  let salesCost = 0;
  let salesProfit = 0;
  const voidedInvoices = [];
  const largeDiscounts = [];
  const salesByWallet = {};

  let prevDaySales = 0;
  let last7SalesTotal = 0;

  for (const s of sales) {
    const dk = toCairoDateKey(s.createdAt);
    const total = Number(s.total) || 0;
    const paid = Number(s.paidAmount) || 0;
    const credit = Math.max(0, total - paid);
    const isCompleted = s.status === 'completed' || s.status === 'partial_returned';

    if (dk === prevDateKey && isCompleted) prevDaySales += total;
    if (last7Keys.has(dk) && isCompleted) last7SalesTotal += total;
    if (dk !== reportDateKey) continue;

    if (s.status === 'voided') {
      voidedInvoices.push({ refNo: s.invoiceNo || s.id, amount: total, reason: s.note || '' });
      continue;
    }
    if (!isCompleted && s.status !== 'returned') continue;

    if (s.status === 'completed' || s.status === 'partial_returned') {
      salesCount += 1;
      salesTotal += total;
      cashSales += paid;
      creditSales += credit;
      salesCost += Number(s.costTotal) || 0;
      salesProfit += Number(s.profit) || 0;
      const wName = paid > 0 ? s.walletName || 'خزينة المحل' : 'آجل';
      salesByWallet[wName] = round2((salesByWallet[wName] || 0) + paid);

      const subtotal = Number(s.subtotal) || total;
      const disc = Number(s.discount) || 0;
      if (subtotal > 0 && (disc / subtotal) * 100 >= largeDiscountThresholdPct) {
        largeDiscounts.push({
          refNo: s.invoiceNo || s.id,
          discount: round2(disc),
          percent: round2((disc / subtotal) * 100),
          ...(includeCustomerPii && s.customerName ? { customerName: s.customerName } : {}),
        });
      }
    }
  }

  let purchasesTotal = 0;
  let purchasesCount = 0;
  let salesReturnsTotal = 0;
  let purchaseReturnsTotal = 0;
  let debtsPaidTotal = 0;
  let expensesTotal = 0;
  const walletBalances = {};

  for (const tx of transactions) {
    if (tx.voided) {
      if (toCairoDateKey(tx.createdAt) === reportDateKey) {
        voidedInvoices.push({
          refNo: tx.refNo || tx.id,
          amount: Number(tx.invoiceTotal ?? tx.amount) || 0,
          reason: tx.voidReason || '',
        });
      }
      continue;
    }
    const amt = Number(tx.amount) || 0;
    const invTotal = Number(tx.invoiceTotal ?? tx.amount) || 0;
    const w = tx.walletName || 'خزينة المحل';
    walletBalances[w] = round2((walletBalances[w] || 0) + (tx.direction === 'in' ? amt : -amt));

    if (toCairoDateKey(tx.createdAt) !== reportDateKey) continue;
    if (tx.reversesRefNo || String(tx.refNo || '').startsWith('VOID-')) continue;

    if (tx.type === 'purchase' && tx.direction === 'out') {
      purchasesCount += 1;
      purchasesTotal += invTotal;
    } else if (tx.type === 'purchase' && tx.direction === 'in') {
      purchaseReturnsTotal += invTotal;
    } else if (tx.type === 'sale' && tx.direction === 'out') {
      salesReturnsTotal += invTotal;
    } else if (tx.type === 'debt_payment' && tx.direction === 'in') {
      debtsPaidTotal += amt;
    } else if (tx.type === 'expense' && tx.direction === 'out') {
      expensesTotal += amt;
    }
  }

  const totalCustomerDebt = customers
    .filter((c) => Number(c.balance) > 0)
    .reduce((sum, c) => sum + (Number(c.balance) || 0), 0);

  const lowStockItems = products
    .filter((p) => !p.inactive && !p.isService && (Number(p.qty) || 0) <= (Number(p.minQty) || 0))
    .map((p) => ({ sku: p.sku || p.id, name: p.name, qty: Number(p.qty) || 0, minQty: Number(p.minQty) || 0 }));
  const zeroPriceItems = products
    .filter((p) => !p.inactive && (Number(p.retailPrice) || 0) <= 0)
    .map((p) => ({ sku: p.sku || p.id, name: p.name }));

  const readyRepairs = repairs
    .filter((r) => r.status === 'ready' || r.status === 'جاهز')
    .map((r) => ({ ticketNo: r.ticketNo || r.id, device: r.deviceModel || '' }));
  const overdueRepairs = repairs
    .filter((r) => r.overdue === true)
    .map((r) => ({ ticketNo: r.ticketNo || r.id, device: r.deviceModel || '' }));

  const dueInstallments = installments
    .filter((c) => c.status === 'active' && c.nextDueDate === reportDateKey)
    .map((c) => ({ contractNo: c.contractNo || c.id, amount: Number(c.monthlyAmount) || 0 }));
  const overdueInstallments = installments
    .filter((c) => c.status === 'overdue' || (c.status === 'active' && c.nextDueDate < reportDateKey))
    .map((c) => ({ contractNo: c.contractNo || c.id, amount: Number(c.monthlyAmount) || 0 }));

  const cashVariances = cashCounts
    .filter((c) => Math.abs((Number(c.actual) || 0) - (Number(c.expected) || 0)) > cashVarianceThreshold)
    .map((c) => ({
      refNo: c.refNo || c.walletName || 'cash_count',
      walletName: c.walletName || '',
      expected: round2(c.expected),
      actual: round2(c.actual),
      variance: round2((Number(c.actual) || 0) - (Number(c.expected) || 0)),
    }));

  const safeUnanswered = unansweredWhatsApp.map((u) => ({
    id: u.id,
    waitMinutes: u.waitMinutes,
    urgent: Boolean(u.urgent),
    matchedUrgentKeywords: u.matchedUrgentKeywords || [],
    ...(includeCustomerPii ? { phone: u.phone, contactName: u.contactName } : { contactName: 'عميل (محمي)' }),
  }));

  const avgInvoice = salesCount > 0 ? round2(salesTotal / salesCount) : 0;
  const avg7DaySales = round2(last7SalesTotal / 7);

  const truncatedCollections = Array.isArray(dataset?._meta?.truncatedCollections)
    ? dataset._meta.truncatedCollections
    : [];
  const dataWarnings = truncatedCollections.map(
    (col) => `تحذير: تم بلوغ سقف الجلب الخادمي للمجموعة (${col}) — قد يكون التقرير ناقصاً.`
  );

  return {
    reportType,
    dateKey: reportDateKey,
    dataAsOf: new Date(options.now || Date.now()).toISOString(),
    timeZone: 'Africa/Cairo',
    ...(dataWarnings.length > 0 ? { dataWarnings } : {}),
    sales: {
      total: round2(salesTotal),
      count: salesCount,
      averageInvoice: avgInvoice,
      cash: round2(cashSales),
      credit: round2(creditSales),
      byWallet: salesByWallet,
      ...(includeCostsProfit ? { costTotal: round2(salesCost), profit: round2(salesProfit) } : {}),
    },
    comparison: {
      previousDaySales: round2(prevDaySales),
      deltaVsPreviousDay: round2(salesTotal - prevDaySales),
      averageLast7DaysSales: avg7DaySales,
      deltaVs7DayAvg: round2(salesTotal - avg7DaySales),
    },
    purchases: {
      count: purchasesCount,
      total: round2(purchasesTotal),
      returns: round2(purchaseReturnsTotal),
    },
    returns: {
      salesReturnsTotal: round2(salesReturnsTotal),
      purchaseReturnsTotal: round2(purchaseReturnsTotal),
    },
    treasury: {
      walletBalances,
      expensesTotal: round2(expensesTotal),
      cashVariances,
    },
    debts: {
      newCreditToday: round2(creditSales),
      paidToday: round2(debtsPaidTotal),
      totalOutstandingCustomerDebt: round2(totalCustomerDebt),
    },
    installments: {
      dueTodayCount: dueInstallments.length,
      dueToday: dueInstallments,
      overdueCount: overdueInstallments.length,
      overdue: overdueInstallments,
    },
    repairs: {
      readyCount: readyRepairs.length,
      ready: readyRepairs,
      overdueCount: overdueRepairs.length,
      overdue: overdueRepairs,
    },
    inventory: {
      lowStockCount: lowStockItems.length,
      lowStockItems,
      zeroPriceCount: zeroPriceItems.length,
      zeroPriceItems,
    },
    anomalies: {
      voidedInvoices,
      largeDiscounts,
      cashVariances,
    },
    whatsapp: {
      unansweredCount: safeUnanswered.length,
      unanswered: safeUnanswered,
    },
    activityLog: (Array.isArray(dataset.activityLog) ? dataset.activityLog : []).slice(-100),
  };
}

/**
 * Filters a full report strictly down to the scopes granted to the calling agent.
 */
export function filterReportByScopes(fullReport, scopes = []) {
  const scopeSet = new Set(scopes);
  const out = {
    reportType: fullReport.reportType,
    dateKey: fullReport.dateKey,
    dataAsOf: fullReport.dataAsOf,
    timeZone: fullReport.timeZone,
    grantedScopes: scopes,
    ...(Array.isArray(fullReport.dataWarnings) && fullReport.dataWarnings.length > 0
      ? { dataWarnings: fullReport.dataWarnings }
      : {}),
  };
  if (scopeSet.has('sales')) {
    out.sales = fullReport.sales;
    out.comparison = fullReport.comparison;
  }
  if (scopeSet.has('purchases')) out.purchases = fullReport.purchases;
  if (scopeSet.has('returns')) out.returns = fullReport.returns;
  if (scopeSet.has('treasury')) out.treasury = fullReport.treasury;
  if (scopeSet.has('debts')) out.debts = fullReport.debts;
  if (scopeSet.has('inventory')) out.inventory = fullReport.inventory;
  if (scopeSet.has('repairs')) out.repairs = fullReport.repairs;
  if (scopeSet.has('installments')) out.installments = fullReport.installments;
  if (scopeSet.has('whatsapp')) out.whatsapp = fullReport.whatsapp;
  if (scopeSet.has('activity_log')) out.activityLog = fullReport.activityLog || [];
  if (scopeSet.has('sales') || scopeSet.has('treasury')) {
    out.anomalies = {
      ...(scopeSet.has('sales') ? { voidedInvoices: fullReport.anomalies.voidedInvoices, largeDiscounts: fullReport.anomalies.largeDiscounts } : {}),
      ...(scopeSet.has('treasury') ? { cashVariances: fullReport.anomalies.cashVariances } : {}),
    };
  }
  return out;
}

/**
 * Evaluates instant owner alerts against configurable thresholds (respecting customer_pii gating).
 */
export function evaluateInstantAlerts(report, thresholds = {}, options = {}) {
  const includeCustomerPii = Boolean(options.includeCustomerPii);
  const alerts = [];
  const maxVariance = Number(thresholds.maxCashVariance ?? 50);
  const maxDiscountPct = Number(thresholds.maxDiscountPct ?? 15);

  for (const v of report?.anomalies?.cashVariances || []) {
    if (Math.abs(v.variance) > maxVariance) {
      alerts.push({
        dedupKey: `cash_variance:${report.dateKey}:${v.refNo}:${v.variance}`,
        type: 'cash_variance',
        severity: 'high',
        refNo: v.refNo,
        message: `فرق خزينة في ${v.walletName || v.refNo}: ${v.variance} ج.م (الحد: ${maxVariance})`,
      });
    }
  }
  for (const d of report?.anomalies?.largeDiscounts || []) {
    if (d.percent >= maxDiscountPct) {
      alerts.push({
        dedupKey: `large_discount:${report.dateKey}:${d.refNo}`,
        type: 'large_discount',
        severity: 'medium',
        refNo: d.refNo,
        message: `خصم كبير على الفاتورة ${d.refNo}: ${d.percent}% (${d.discount} ج.م)`,
      });
    }
  }
  for (const u of report?.whatsapp?.unanswered || []) {
    if (u.urgent) {
      const who = includeCustomerPii ? u.contactName || u.phone : 'عميل (محمي)';
      alerts.push({
        dedupKey: `urgent_whatsapp:${u.id}`,
        type: 'urgent_whatsapp',
        severity: 'high',
        refNo: u.id,
        message: `رسالة واتساب عاجلة من ${who} (${(u.matchedUrgentKeywords || []).join('، ') || 'عاجل'})`,
      });
    }
  }
  return alerts;
}

/**
 * Personal AI Agent Service with persistent storage, strict scopes, rate limiting,
 * immediate key revocation, and verifiable owner approval records.
 */
export function createAgentService(options = {}) {
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const rateLimitPerMinute =
    Number(options.rateLimitPerMinute) > 0 ? Number(options.rateLimitPerMinute) : 60;
  const store = options.store || null;
  const referenceResolver = typeof options.referenceResolver === 'function' ? options.referenceResolver : null;
  const workspaceOwnerId = String(options.workspaceOwnerId || '').trim();

  let backing = store
    ? store.getState().agent
    : {
        agents: {},
        approvals: {},
        auditLog: [],
        draftPurchases: {},
        tasks: {},
        priceChangeLog: [],
        notifications: [],
        idempotencyKeys: {},
      };

  let agents = backing.agents || {};
  let approvals = backing.approvals || {};
  let auditLog = backing.auditLog || [];
  let draftPurchases = backing.draftPurchases || {};
  let tasks = backing.tasks || {};
  let priceChangeLog = backing.priceChangeLog || [];
  let notifications = backing.notifications || [];
  let idempotencyKeys = backing.idempotencyKeys || {};

  // Rebuild keyHash -> agentId index from persisted agents
  let keyIndex = new Map();
  const rebuildKeyIndex = () => {
    keyIndex = new Map();
    for (const a of Object.values(agents)) {
      if (a?.active && a?.keyHash) keyIndex.set(a.keyHash, a.id);
    }
  };
  rebuildKeyIndex();
  const requestBuckets = new Map();
  const knownRawSecrets = new Set();

  const reload = () => {
    if (!store) return;
    backing = store.getState().agent;
    agents = backing.agents || {};
    approvals = backing.approvals || {};
    auditLog = backing.auditLog || [];
    draftPurchases = backing.draftPurchases || {};
    tasks = backing.tasks || {};
    priceChangeLog = backing.priceChangeLog || [];
    notifications = backing.notifications || [];
    idempotencyKeys = backing.idempotencyKeys || {};
    rebuildKeyIndex();
  };

  const isAsyncStore = Boolean(store && typeof store.runAtomic === 'function');

  const flush = () => {
    if (!store) return { ok: true };
    if (isAsyncStore) {
      return {
        ok: false,
        code: 'ASYNC_STORE_REQUIRES_AWAIT',
        error: 'المخزن السحابي غير متزامن — يجب استخدام الدوال غير المتزامنة (runAtomic) وانتظار الالتزام.',
      };
    }
    backing.agents = agents;
    backing.approvals = approvals;
    backing.auditLog = auditLog;
    backing.draftPurchases = draftPurchases;
    backing.tasks = tasks;
    backing.priceChangeLog = priceChangeLog;
    backing.notifications = notifications;
    backing.idempotencyKeys = idempotencyKeys;
    const res = store.save();
    if (!res || typeof res.then === 'function') {
      console.error('[AGENT_STORE_SAVE_FAILED]', 'Unexpected async store.save() inside sync flush()');
      return {
        ok: false,
        code: 'ASYNC_STORE_REQUIRES_AWAIT',
        error: 'المخزن السحابي غير متزامن — تعذر التأكد من الحفظ متزامناً.',
      };
    }
    if (!res.ok) {
      console.error('[AGENT_STORE_SAVE_FAILED]', res.error);
    }
    return res;
  };

  const recordAudit = (entry) => {
    const cleanDetail = redactSecrets(entry.detail || '', Array.from(knownRawSecrets));
    auditLog.push({
      id: `ag_audit_${auditLog.length + 1}`,
      at: new Date(nowFn()).toISOString(),
      ...entry,
      detail: cleanDetail.length > 2000 ? `${cleanDetail.slice(0, 1990)}…` : cleanDetail,
    });
  };

  const pushNotification = (list, { type, severity = 'info', title, message, approvalId = '', docRef = '' }) => {
    const cleanMsg = redactSecrets(String(message || ''), Array.from(knownRawSecrets)).slice(0, 500);
    list.push({
      id: `ag_ntf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      at: new Date(nowFn()).toISOString(),
      type: String(type || 'info'),
      severity,
      title: String(title || '').slice(0, 160),
      message: cleanMsg,
      approvalId: String(approvalId || ''),
      docRef: String(docRef || ''),
      read: false,
    });
    if (list.length > 200) list.splice(0, list.length - 200);
  };

  const isExpiredRecord = (rec) => {
    if (!rec?.expiresAt) return false;
    const expMs = Date.parse(rec.expiresAt);
    return Number.isFinite(expMs) && nowFn() > expMs;
  };

  const isFingerprintValid = (rec) => {
    if (!rec?.proposalFingerprint || typeof rec.proposalFingerprint !== 'string') return false;
    return rec.proposalFingerprint === computeProposalFingerprint(rec);
  };

  const registerAgent = ({ id, name, scopes = ['sales', 'inventory'], role = 'read_only' }) => {
    const cleanId = id || `agent_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const rawKey = `oma_${crypto.randomBytes(24).toString('base64url')}`;
    const keyHash = hashKey(rawKey);
    knownRawSecrets.add(rawKey);

    const agent = {
      id: cleanId,
      name: String(name || cleanId),
      role: role === 'read_only' ? 'read_only' : 'propose_only',
      scopes: scopes.filter((s) => ALL_AGENT_SCOPES.includes(s)),
      keyHash,
      active: true,
      createdAt: new Date(nowFn()).toISOString(),
      revokedAt: '',
    };
    const prevAuditLen = auditLog.length;
    agents[cleanId] = agent;
    keyIndex.set(keyHash, cleanId);
    recordAudit({ agentId: cleanId, action: 'agent_registered', detail: `scopes:${agent.scopes.join(',')}` });
    const regSave = flush();
    if (!regSave?.ok && !isAsyncStore) {
      delete agents[cleanId];
      keyIndex.delete(keyHash);
      auditLog.splice(prevAuditLen);
      return { ok: false, status: 503, code: 'SAVE_FAILED', error: 'تعذر حفظ هوية الوكيل — لم يُسجَّل المفتاح.' };
    }

    return {
      ok: true,
      agent: { id: agent.id, name: agent.name, role: agent.role, scopes: agent.scopes, active: agent.active },
      apiKey: rawKey,
    };
  };

  const revokeAgentKey = (agentId, actor = 'owner') => {
    const agent = agents[agentId];
    if (!agent) return { ok: false, error: 'الوكيل غير موجود' };
    const prevActive = agent.active;
    const prevRevokedAt = agent.revokedAt;
    const prevAuditLen = auditLog.length;
    agent.active = false;
    agent.revokedAt = new Date(nowFn()).toISOString();
    keyIndex.delete(agent.keyHash);
    recordAudit({ agentId, action: 'key_revoked', actor, detail: 'immediate revocation' });
    const revSave = flush();
    if (!revSave?.ok && !isAsyncStore) {
      agent.active = prevActive;
      agent.revokedAt = prevRevokedAt;
      if (prevActive && agent.keyHash) keyIndex.set(agent.keyHash, agent.id);
      auditLog.splice(prevAuditLen);
      return { ok: false, status: 503, code: 'SAVE_FAILED', error: 'تعذر حفظ إلغاء المفتاح — أعد المحاولة.' };
    }
    return { ok: true, agentId, revokedAt: agent.revokedAt };
  };

  const authenticate = (rawKey, requiredScope) => {
    if (!rawKey) return { ok: false, status: 401, error: 'مفتاح الوكيل مفقود' };
    const keyHash = hashKey(rawKey);
    const agentId = keyIndex.get(keyHash);
    if (!agentId) {
      recordAudit({ agentId: 'unknown', action: 'auth_failed', detail: 'invalid or revoked key' });
      flush();
      return { ok: false, status: 401, error: 'مفتاح الوكيل غير صالح أو تم إلغاؤه' };
    }
    const agent = agents[agentId];
    if (!agent || !agent.active) {
      recordAudit({ agentId, action: 'auth_revoked', detail: 'agent inactive' });
      flush();
      return { ok: false, status: 401, error: 'مفتاح الوكيل موقوف فوراً' };
    }

    const nowMs = nowFn();
    const bucket = (requestBuckets.get(agentId) || []).filter((t) => nowMs - t <= 60_000);
    if (bucket.length >= rateLimitPerMinute) {
      recordAudit({ agentId, action: 'rate_limited', detail: 'per-minute limit reached' });
      flush();
      return { ok: false, status: 429, error: 'تم تجاوز حد الطلبات في الدقيقة' };
    }
    bucket.push(nowMs);
    requestBuckets.set(agentId, bucket);

    if (requiredScope && !agent.scopes.includes(requiredScope)) {
      recordAudit({ agentId, action: 'scope_denied', detail: `missing scope: ${requiredScope}` });
      flush();
      return { ok: false, status: 403, error: `الوكيل لا يملك نطاق الصلاحية المطلوب (${requiredScope})` };
    }

    return { ok: true, agent };
  };

  const authenticateAsync = async (rawKey, requiredScope) => {
    if (isAsyncStore && typeof store.load === 'function') {
      await store.load();
      reload();
    }
    return authenticate(rawKey, requiredScope);
  };

  const readDailyReport = (rawKey, dataset, opts = {}) => {
    const auth = authenticate(rawKey);
    if (!auth.ok) return auth;
    const includeCostsProfit = auth.agent.scopes.includes('costs_profit');
    const includeCustomerPii = auth.agent.scopes.includes('customer_pii');
    const full = buildDailyReport(
      {
        ...dataset,
        ...(auth.agent.scopes.includes('activity_log') ? { activityLog: auditLog.slice(-100) } : {}),
      },
      { ...opts, includeCostsProfit, includeCustomerPii }
    );
    const scoped = filterReportByScopes(full, auth.agent.scopes);
    recordAudit({
      agentId: auth.agent.id,
      action: 'read_daily_report',
      detail: `date:${full.dateKey} scopes:${auth.agent.scopes.join(',')} costs:${includeCostsProfit} pii:${includeCustomerPii}`,
    });
    const saveRes = flush();
    if (!saveRes?.ok && !isAsyncStore) {
      return { ok: false, status: 503, code: 'SAVE_FAILED', error: 'تعذر حفظ سجل التدقيق — أُوقفت القراءة التزاماً بمبدأ الفشل الآمن.' };
    }
    return { ok: true, report: scoped };
  };

  const readDailyReportAsync = async (rawKey, dataset, opts = {}) => {
    if (!isAsyncStore) return readDailyReport(rawKey, dataset, opts);
    const auth = await authenticateAsync(rawKey);
    if (!auth.ok) return auth;
    const includeCostsProfit = auth.agent.scopes.includes('costs_profit');
    const includeCustomerPii = auth.agent.scopes.includes('customer_pii');
    const full = buildDailyReport(
      {
        ...dataset,
        ...(auth.agent.scopes.includes('activity_log') ? { activityLog: auditLog.slice(-100) } : {}),
      },
      { ...opts, includeCostsProfit, includeCustomerPii }
    );
    const scoped = filterReportByScopes(full, auth.agent.scopes);
    const auditRes = await store.runAtomic((working) => {
      working.agent.auditLog = working.agent.auditLog || [];
      working.agent.auditLog.push({
        id: `ag_audit_${working.agent.auditLog.length + 1}`,
        at: new Date(nowFn()).toISOString(),
        agentId: auth.agent.id,
        action: 'read_daily_report',
        detail: `date:${full.dateKey} scopes:${auth.agent.scopes.join(',')} costs:${includeCostsProfit} pii:${includeCustomerPii}`,
      });
      return { ok: true };
    });
    if (!auditRes?.ok) {
      return {
        ok: false,
        status: 503,
        code: 'SAVE_FAILED',
        error: 'تعذر حفظ سجل الوصول والتدقيق — أُوقفت القراءة التزاماً بمبدأ الفشل الآمن.',
      };
    }
    reload();
    return { ok: true, report: scoped };
  };

  const buildProposalFromValidated = (auth, payload = {}) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, status: 400, code: 'INVALID_PAYLOAD', error: 'جسم طلب الموافقة يجب أن يكون كائناً صالحاً.' };
    }
    const extraTop = findUnknownKeys(payload, ALLOWED_PROPOSAL_TOP_KEYS);
    if (extraTop.length > 0) {
      return {
        ok: false,
        status: 400,
        code: 'EXTRA_FIELDS_NOT_ALLOWED',
        error: `حقول زائدة غير معرفة مرفوضة: ${extraTop.join(', ')}`,
      };
    }
    const rawAction = typeof payload.actionType === 'string' ? payload.actionType : '';
    if (BANNED_ACTION_SET.has(rawAction)) {
      return {
        ok: false,
        status: 403,
        code: 'BANNED_ACTION_TYPE',
        banned: true,
        rawAction,
        error: `عملية ممنوعة على الوكيل في المرحلة الأولى (${rawAction}).`,
      };
    }
    // Exact case-sensitive allowlist: reject empty, unknown, whitespace-padded, or wrong-case types
    if (!ALLOWED_ACTION_SET.has(rawAction)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_ACTION_TYPE',
        rawAction,
        error: `نوع الإجراء غير مسموح به (${rawAction || 'فارغ'}). الأنواع المسموحة فقط: ${ALLOWED_APPROVAL_ACTION_TYPES.join(', ')}`,
      };
    }

    const actionType = rawAction;
    const actionPayload = payload.payload && typeof payload.payload === 'object' && !Array.isArray(payload.payload)
      ? payload.payload
      : {};
    const extraPayloadKeys = findUnknownKeys(actionPayload, ALLOWED_ACTION_PAYLOAD_KEYS[actionType]);
    if (extraPayloadKeys.length > 0) {
      return {
        ok: false,
        status: 400,
        code: 'EXTRA_FIELDS_NOT_ALLOWED',
        error: `حقول زائدة غير مسموحة داخل تفاصيل العملية (${actionType}): ${extraPayloadKeys.join(', ')}`,
      };
    }
    // Strict proposal role & scope check per action type
    const reqPolicy = ACTION_REQUIREMENTS[actionType];
    if (auth.agent.role !== reqPolicy.requiredRole) {
      return {
        ok: false,
        status: 403,
        code: 'ROLE_CANNOT_PROPOSE',
        rawAction,
        error: `وكيل القراءة فقط (${auth.agent.role}) لا يستطيع اقتراح أي عملية كتابة أو إرسال.`,
      };
    }
    if (reqPolicy.requiredScope && !auth.agent.scopes.includes(reqPolicy.requiredScope)) {
      return {
        ok: false,
        status: 403,
        code: 'SCOPE_DENIED',
        rawAction,
        error: `الوكيل لا يملك النطاق المطلوب لاقتراح هذه العملية (${reqPolicy.requiredScope}).`,
      };
    }

    // Reject free-form display objects (payload.impact is never accepted verbatim from agent!)
    if (payload.impact !== undefined) {
      return {
        ok: false,
        status: 400,
        code: 'FREE_DISPLAY_OBJECT_NOT_ALLOWED',
        error: 'كائن العرض الحر (impact) غير مسموح به — يُولّد ملخص الأثر خادمياً من البيانات الموثقة فقط.',
      };
    }
    if (actionType !== 'update_price' && (payload.beforeValues !== undefined || payload.afterValues !== undefined)) {
      return {
        ok: false,
        status: 400,
        code: 'FREE_DISPLAY_OBJECT_NOT_ALLOWED',
        error: 'حقول العرض الحرة (beforeValues/afterValues) غير مسموح بها لهذا النوع من العمليات.',
      };
    }

    // Helper: generate server-canonical previewText and impactSummary for any actionType
    let serverPreview = '';
    let serverImpact = '';
    let canonicalBefore = null;
    let canonicalAfter = null;

    // Deep nested validation per action type (reject extra fields & costPrice anywhere nested!)
    if (actionType === 'update_price') {
      if ('costPrice' in actionPayload || 'cost' in actionPayload) {
        return { ok: false, status: 403, code: 'BANNED_ACTION_TYPE', error: 'تغيير سعر التكلفة ممنوع على الوكيل في المرحلة الأولى.' };
      }
      if (actionPayload.items !== undefined) {
        if (!Array.isArray(actionPayload.items) || actionPayload.items.length === 0 || actionPayload.items.length > 100) {
          return { ok: false, status: 400, code: 'INVALID_PRICE_ITEMS', error: 'قائمة الأصناف لتعديل السعر غير صالحة.' };
        }
        const batchBefore = {};
        const batchAfter = {};
        const summaryParts = [];
        for (const it of actionPayload.items) {
          if (!it || typeof it !== 'object' || Array.isArray(it)) {
            return { ok: false, status: 400, code: 'INVALID_PRICE_ITEMS', error: 'عنصر تعديل السعر غير صالح.' };
          }
          if ('costPrice' in it || 'cost' in it) {
            return { ok: false, status: 403, code: 'BANNED_ACTION_TYPE', error: 'تغيير سعر التكلفة ممنوع داخل عناصر تعديل السعر.' };
          }
          const extraItemKeys = findUnknownKeys(it, ALLOWED_PRICE_ITEM_KEYS);
          if (extraItemKeys.length > 0) {
            return { ok: false, status: 400, code: 'EXTRA_FIELDS_NOT_ALLOWED', error: `حقول زائدة غير مسموحة داخل عنصر السعر: ${extraItemKeys.join(', ')}` };
          }
          const itemKey = String(it.productId || it.sku || '').trim();
          if (!itemKey) {
            return { ok: false, status: 400, code: 'INVALID_PRICE_ITEMS', error: 'كل عنصر في تعديل السعر يتطلب productId أو sku.' };
          }
          if (!Number.isFinite(Number(it.newPrice)) || Number(it.newPrice) <= 0) {
            return { ok: false, status: 400, code: 'INVALID_SELLING_PRICE', error: 'سعر البيع الجديد يجب أن يكون أكبر من صفر.' };
          }
          if (it.oldPrice !== undefined && (!Number.isFinite(Number(it.oldPrice)) || Number(it.oldPrice) < 0)) {
            return { ok: false, status: 400, code: 'INVALID_SELLING_PRICE', error: 'السعر السابق في عنصر التعديل غير صالح.' };
          }
          if (it.oldPrice !== undefined) batchBefore[itemKey] = Number(it.oldPrice);
          batchAfter[itemKey] = Number(it.newPrice);
          summaryParts.push(`${itemKey}:${it.oldPrice !== undefined ? Number(it.oldPrice) : '?'}→${Number(it.newPrice)}`);
        }
        // Validate optional beforeValues / afterValues strictly match batch items (zero extra keys!)
        if (payload.beforeValues !== undefined && payload.beforeValues !== null) {
          if (typeof payload.beforeValues !== 'object' || Array.isArray(payload.beforeValues)) {
            return { ok: false, status: 400, code: 'FREE_DISPLAY_OBJECT_NOT_ALLOWED', error: 'قيمة beforeValues غير صالحة.' };
          }
          const allowedBKeys = new Set(Object.keys(batchBefore));
          const extraB = findUnknownKeys(payload.beforeValues, allowedBKeys);
          if (extraB.length > 0) {
            return { ok: false, status: 400, code: 'DISPLAY_PAYLOAD_MISMATCH', error: `مفاتيح غير مطابقة في beforeValues: ${extraB.join(', ')}` };
          }
          for (const [k, v] of Object.entries(batchBefore)) {
            if (payload.beforeValues[k] !== undefined && Number(payload.beforeValues[k]) !== v) {
              return { ok: false, status: 400, code: 'DISPLAY_PAYLOAD_MISMATCH', error: `قيمة beforeValues.${k} لا تطابق payload.` };
            }
          }
        }
        if (payload.afterValues !== undefined && payload.afterValues !== null) {
          if (typeof payload.afterValues !== 'object' || Array.isArray(payload.afterValues)) {
            return { ok: false, status: 400, code: 'FREE_DISPLAY_OBJECT_NOT_ALLOWED', error: 'قيمة afterValues غير صالحة.' };
          }
          const allowedAKeys = new Set(Object.keys(batchAfter));
          const extraA = findUnknownKeys(payload.afterValues, allowedAKeys);
          if (extraA.length > 0) {
            return { ok: false, status: 400, code: 'DISPLAY_PAYLOAD_MISMATCH', error: `مفاتيح غير مطابقة في afterValues: ${extraA.join(', ')}` };
          }
          for (const [k, v] of Object.entries(batchAfter)) {
            if (payload.afterValues[k] !== undefined && Number(payload.afterValues[k]) !== v) {
              return { ok: false, status: 400, code: 'DISPLAY_PAYLOAD_MISMATCH', error: `قيمة afterValues.${k} لا تطابق payload.` };
            }
          }
        }
        canonicalBefore = Object.keys(batchBefore).length > 0 ? batchBefore : null;
        canonicalAfter = batchAfter;
        serverPreview = `تعديل سعر البيع (${actionPayload.items.length} صنف): ${summaryParts.slice(0, 5).join('، ')}`;
        serverImpact = `تعديل سعر بيع ${actionPayload.items.length} صنف (دون تغيير التكلفة)`;
      } else {
        if (actionPayload.newPrice !== undefined && (!Number.isFinite(Number(actionPayload.newPrice)) || Number(actionPayload.newPrice) <= 0)) {
          return { ok: false, status: 400, code: 'INVALID_SELLING_PRICE', error: 'سعر البيع الجديد يجب أن يكون أكبر من صفر.' };
        }
        // Validate strict beforeValues/afterValues single-item keys (ONLY retailPrice allowed!)
        if (payload.beforeValues !== undefined && payload.beforeValues !== null) {
          if (typeof payload.beforeValues !== 'object' || Array.isArray(payload.beforeValues)) {
            return { ok: false, status: 400, code: 'FREE_DISPLAY_OBJECT_NOT_ALLOWED', error: 'قيمة beforeValues غير صالحة.' };
          }
          const extraB = findUnknownKeys(payload.beforeValues, new Set(['retailPrice']));
          if (extraB.length > 0) {
            return { ok: false, status: 400, code: 'FREE_DISPLAY_OBJECT_NOT_ALLOWED', error: `حقول عرض حرة غير مسموحة في beforeValues: ${extraB.join(', ')}` };
          }
          if (actionPayload.oldPrice !== undefined && payload.beforeValues.retailPrice !== undefined && Number(payload.beforeValues.retailPrice) !== Number(actionPayload.oldPrice)) {
            return { ok: false, status: 400, code: 'DISPLAY_PAYLOAD_MISMATCH', error: 'السعر المعروض قبل التعديل لا يطابق قيمة payload.oldPrice.' };
          }
        }
        if (payload.afterValues !== undefined && payload.afterValues !== null) {
          if (typeof payload.afterValues !== 'object' || Array.isArray(payload.afterValues)) {
            return { ok: false, status: 400, code: 'FREE_DISPLAY_OBJECT_NOT_ALLOWED', error: 'قيمة afterValues غير صالحة.' };
          }
          const extraA = findUnknownKeys(payload.afterValues, new Set(['retailPrice']));
          if (extraA.length > 0) {
            return { ok: false, status: 400, code: 'FREE_DISPLAY_OBJECT_NOT_ALLOWED', error: `حقول عرض حرة غير مسموحة في afterValues: ${extraA.join(', ')}` };
          }
          if (actionPayload.newPrice !== undefined && payload.afterValues.retailPrice !== undefined && Number(payload.afterValues.retailPrice) !== Number(actionPayload.newPrice)) {
            return { ok: false, status: 400, code: 'DISPLAY_PAYLOAD_MISMATCH', error: 'السعر المعروض بعد التعديل لا يطابق قيمة payload.newPrice.' };
          }
        }
        const pid = String(actionPayload.productId || actionPayload.sku || payload.targetId || '').trim();
        const oldVal = actionPayload.oldPrice !== undefined ? Number(actionPayload.oldPrice) : payload.beforeValues?.retailPrice !== undefined ? Number(payload.beforeValues.retailPrice) : undefined;
        const newVal = actionPayload.newPrice !== undefined ? Number(actionPayload.newPrice) : payload.afterValues?.retailPrice !== undefined ? Number(payload.afterValues.retailPrice) : undefined;
        if (oldVal !== undefined) canonicalBefore = { retailPrice: oldVal };
        if (newVal !== undefined) canonicalAfter = { retailPrice: newVal };
        if (pid || newVal !== undefined) {
          serverPreview = `تعديل سعر البيع (${pid || 'صنف'}): ${oldVal !== undefined ? oldVal : '?'} → ${newVal !== undefined ? newVal : '?'}`;
          serverImpact =
            oldVal !== undefined && newVal !== undefined
              ? `فرق سعر البيع: ${round2(newVal - oldVal)} ج.م (دون تغيير التكلفة)`
              : 'تعديل سعر البيع فقط (دون تغيير التكلفة)';
        }
      }
    }

    if (actionType === 'create_draft_purchase') {
      if (!Array.isArray(actionPayload.items) || actionPayload.items.length === 0 || actionPayload.items.length > 200) {
        return { ok: false, status: 400, code: 'INVALID_PURCHASE_ITEMS', error: 'مسودة الشراء تتطلب بنداً واحداً على الأقل.' };
      }
      let calcTotal = 0;
      for (const it of actionPayload.items) {
        if (!it || typeof it !== 'object' || Array.isArray(it)) {
          return { ok: false, status: 400, code: 'INVALID_PURCHASE_ITEMS', error: 'بند مسودة الشراء غير صالح.' };
        }
        const extraItemKeys = findUnknownKeys(it, ALLOWED_DRAFT_PO_ITEM_KEYS);
        if (extraItemKeys.length > 0) {
          return { ok: false, status: 400, code: 'EXTRA_FIELDS_NOT_ALLOWED', error: `حقول زائدة داخل بند مسودة الشراء: ${extraItemKeys.join(', ')}` };
        }
        const qty = Number(it.qty);
        const unitPrice = Number(it.unitPrice);
        if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
          return { ok: false, status: 400, code: 'INVALID_PURCHASE_ITEMS', error: 'الكمية يجب أن تكون > 0 وسعر الوحدة >= 0.' };
        }
        calcTotal += qty * unitPrice;
      }
      calcTotal = round2(calcTotal);
      if (actionPayload.expectedTotal !== undefined && Math.abs(Number(actionPayload.expectedTotal) - calcTotal) > 0.05) {
        return { ok: false, status: 400, code: 'DISPLAY_PAYLOAD_MISMATCH', error: 'الإجمالي المتوقع في مسودة الشراء لا يطابق مجموع البنود.' };
      }
      const supLabel = String(actionPayload.supplierName || actionPayload.supplierId || 'مورد').trim();
      serverPreview = `مسودة شراء (${supLabel}) — ${actionPayload.items.length} بند بإجمالي ${calcTotal} ج.م`;
      serverImpact = `مسودة معزولة بإجمالي ${calcTotal} ج.م — لا أثر على المخزون أو المورد أو الخزينة قبل الاعتماد`;
    }

    if (actionType === 'update_conversation_meta') {
      if (actionPayload.status !== undefined && !ALLOWED_CONV_META_STATUSES.has(String(actionPayload.status))) {
        return { ok: false, status: 400, code: 'INVALID_CONV_STATUS', error: 'حالة متابعة المحادثة غير مسموح بها.' };
      }
      if (actionPayload.needsReply !== undefined && typeof actionPayload.needsReply !== 'boolean') {
        return { ok: false, status: 400, code: 'INVALID_PAYLOAD', error: 'قيمة needsReply يجب أن تكون منطقية.' };
      }
      serverPreview = `تحديث بيانات محادثة (${String(actionPayload.phone || payload.targetPhone || '')}): حالة=${actionPayload.status || '-'}`;
      serverImpact = 'تحديث بيانات متابعة غير مالية فقط (لا تجاوز للموافقة/الإيقاف)';
    }

    if (actionType === 'create_internal_task') {
      serverPreview = `مهمة داخلية: ${String(actionPayload.title || payload.contentToApprove || '').trim()}`;
      serverImpact = 'مهمة متابعة داخلية — لا أثر مالي أو مخزني';
    }

    const targetPhone = String(payload.targetPhone || payload.payload?.to || '').replace(/\D+/g, '');
    const templateKey = typeof (payload.templateKey ?? payload.payload?.templateKey) === 'string'
      ? String(payload.templateKey ?? payload.payload?.templateKey)
      : '';
    const isTemplate = actionType === 'send_template';

    let canonicalContent = '';
    let previewFallback = '';
    if (isTemplate) {
      let paramsArr = [];
      const topParams = Array.isArray(payload.templateParams) ? payload.templateParams.map((p) => String(p)) : null;
      const innerParams = Array.isArray(payload.payload?.templateParams)
        ? payload.payload.templateParams.map((p) => String(p))
        : null;
      if (topParams && innerParams && JSON.stringify(topParams) !== JSON.stringify(innerParams)) {
        return {
          ok: false,
          status: 400,
          code: 'DISPLAY_PAYLOAD_MISMATCH',
          error: 'معاملات القالب في المستوى الأعلى لا تطابق payload.templateParams.',
        };
      }
      if (topParams) {
        paramsArr = topParams;
      } else if (innerParams) {
        paramsArr = innerParams;
      } else if (payload.contentToApprove !== undefined) {
        paramsArr = Array.isArray(payload.contentToApprove)
          ? payload.contentToApprove.map((p) => String(p))
          : [String(payload.contentToApprove)];
      }
      if (!targetPhone) {
        return { ok: false, status: 400, error: 'رقم المستلم (targetPhone) إجباري لطلب موافقة الإرسال.' };
      }
      if (!templateKey || templateKey.trim() !== templateKey) {
        return { ok: false, status: 400, error: 'اسم القالب (templateKey) إجباري وصالح لطلب موافقة إرسال قالب.' };
      }
      if (paramsArr.length === 0 || paramsArr.every((p) => p.trim() === '')) {
        return { ok: false, status: 400, error: 'معاملات القالب (templateParams) إجبارية ولا تقبل فارغة.' };
      }
      // Persist canonical templateParams inside fingerprinted payload so executors send EXACTLY what owner approved
      actionPayload.templateParams = paramsArr;
      canonicalContent = canonicalizeApprovalContent({ isTemplate: true, templateParams: paramsArr });
      previewFallback = paramsArr.join(' | ');
      serverPreview = `إرسال قالب ${templateKey} إلى ${targetPhone}: ${previewFallback}`;
      serverImpact = `إرسال رسالة قالب واتساب معتمد إلى ${targetPhone}`;
    } else if (SEND_ACTION_SET.has(actionType)) {
      const textContent = String(payload.contentToApprove ?? payload.payload?.text ?? '');
      if (!targetPhone) {
        return { ok: false, status: 400, error: 'رقم المستلم (targetPhone) إجباري لطلب موافقة الإرسال.' };
      }
      if (textContent.trim().length === 0) {
        return { ok: false, status: 400, error: 'المحتوى المراد اعتماده (contentToApprove) إجباري ولا يقبل فارغاً.' };
      }
      canonicalContent = canonicalizeApprovalContent({ isTemplate: false, text: textContent });
      previewFallback = textContent;
      serverPreview = textContent;
      serverImpact = `إرسال رسالة نصية واتساب إلى ${targetPhone}`;
    } else {
      const textContent =
        payload.contentToApprove !== undefined
          ? String(payload.contentToApprove)
          : payload.payload && Object.keys(payload.payload).length > 0
          ? JSON.stringify(payload.payload)
          : '';
      if (textContent.trim().length === 0) {
        return { ok: false, status: 400, error: 'تفاصيل الإجراء المقترح إجبارية ولا تقبل فارغة.' };
      }
      canonicalContent = canonicalizeApprovalContent({ isTemplate: false, text: textContent });
      previewFallback = textContent;
      if (!serverPreview) serverPreview = textContent;
    }

    // Strict server-side display consistency: if caller supplies previewText or impactSummary, reject any mismatch!
    const finalPreview = redactSecrets(String(serverPreview || previewFallback), Array.from(knownRawSecrets)).slice(0, 5000);
    const finalImpact = String(serverImpact || '').slice(0, 1000);
    if (payload.previewText !== undefined && String(payload.previewText).trim() !== '' && String(payload.previewText).trim() !== finalPreview.trim()) {
      return {
        ok: false,
        status: 400,
        code: 'DISPLAY_PAYLOAD_MISMATCH',
        error: 'نص المعاينة (previewText) لا يطابق النص المولّد خادمياً من البيانات الموثقة.',
      };
    }
    if (payload.impactSummary !== undefined && String(payload.impactSummary).trim() !== '' && String(payload.impactSummary).trim() !== finalImpact.trim()) {
      return {
        ok: false,
        status: 400,
        code: 'DISPLAY_PAYLOAD_MISMATCH',
        error: 'ملخص الأثر (impactSummary) لا يطابق الملخص المولّد خادمياً من البيانات الموثقة.',
      };
    }

    // Compute bounded expiry time
    const nowMs = nowFn();
    let expMs = nowMs + DEFAULT_APPROVAL_TTL_MS;
    if (payload.expiresAt) {
      const parsedExp = Date.parse(String(payload.expiresAt));
      if (!Number.isFinite(parsedExp)) {
        return { ok: false, status: 400, code: 'INVALID_EXPIRES_AT', error: 'صيغة وقت انتهاء الطلب غير صالحة.' };
      }
      expMs = parsedExp;
    } else if (payload.expiresInMinutes !== undefined) {
      const mins = Number(payload.expiresInMinutes);
      if (!Number.isFinite(mins) || mins < 1 || mins > 72 * 60) {
        return { ok: false, status: 400, code: 'INVALID_EXPIRES_AT', error: 'مدة صلاحية الطلب يجب أن تكون بين 1 دقيقة و72 ساعة.' };
      }
      expMs = nowMs + mins * 60_000;
    }
    if (expMs < nowMs + MIN_APPROVAL_TTL_MS && !payload.expiresAt) {
      expMs = nowMs + MIN_APPROVAL_TTL_MS;
    }
    if (expMs > nowMs + MAX_APPROVAL_TTL_MS) {
      return { ok: false, status: 400, code: 'INVALID_EXPIRES_AT', error: 'الحد الأقصى لصلاحية الطلب 72 ساعة.' };
    }

    const id = `apr_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      id,
      requestedByAgentId: auth.agent.id,
      requestedByName: auth.agent.name,
      actionType,
      targetType: String(payload.targetType || '').slice(0, 64),
      targetId: String(payload.targetId || actionPayload.productId || actionPayload.sku || actionPayload.supplierId || targetPhone || '').slice(0, 160),
      targetPhone,
      templateKey: isTemplate ? templateKey : '',
      contentHash: hashKey(canonicalContent),
      proposalFingerprint: '',
      previewText: finalPreview,
      impactSummary: finalImpact,
      beforeValues: canonicalBefore,
      afterValues: canonicalAfter,
      reason: redactSecrets(String(payload.reason || ''), Array.from(knownRawSecrets)).slice(0, 1000),
      dataSource: String(payload.dataSource || 'server_erp_readonly').slice(0, 200),
      expiresAt: new Date(expMs).toISOString(),
      idempotencyKey: String(payload.idempotencyKey || `${id}:exec`).slice(0, 160),
      payload: actionPayload,
      status: 'pending',
      requestedAt: new Date(nowMs).toISOString(),
      decidedBy: '',
      decidedAt: '',
      decisionNote: '',
      consumedAt: '',
      consumedMessageId: '',
      executionResult: '',
      resultDocRef: '',
    };
    record.proposalFingerprint = computeProposalFingerprint(record);
    return { ok: true, approval: record };
  };

  const requestApproval = (rawKey, payload = {}) => {
    const auth = authenticate(rawKey);
    if (!auth.ok) return auth;
    const built = buildProposalFromValidated(auth, payload);
    if (!built.ok) {
      recordAudit({
        agentId: auth.agent.id,
        action: built.banned ? 'approval_rejected_banned_type' : 'approval_rejected_invalid_type',
        detail: `${built.code || 'ERROR'}:${built.rawAction || ''}`,
      });
      flush();
      return { ok: false, status: built.status, code: built.code, error: built.error };
    }
    const record = built.approval;
    const prevAuditLen = auditLog.length;
    const prevNotifLen = notifications.length;
    approvals[record.id] = record;
    recordAudit({
      agentId: auth.agent.id,
      action: 'approval_requested',
      detail: `${record.id}:${record.actionType}:fp=${record.proposalFingerprint.slice(0, 12)}`,
    });
    pushNotification(notifications, {
      type: 'proposal_created',
      severity: 'info',
      title: `طلب موافقة جديد (${record.actionType})`,
      message: `${record.previewText || record.actionType}`.slice(0, 240),
      approvalId: record.id,
    });
    const saveRes = flush();
    if (!saveRes?.ok && !isAsyncStore) {
      delete approvals[record.id];
      auditLog.splice(prevAuditLen);
      notifications.splice(prevNotifLen);
      return { ok: false, status: 503, code: 'SAVE_FAILED', error: 'تعذر حفظ طلب الموافقة — لم يُقبل الطلب.' };
    }
    return { ok: true, approval: record };
  };

  const decideApproval = (approvalId, { decision, decidedBy = 'owner', note = '' }, executor) => {
    const record = approvals[approvalId];
    if (!record) return { ok: false, status: 404, error: 'طلب الموافقة غير موجود' };
    if (!ALLOWED_ACTION_SET.has(record.actionType)) {
      return { ok: false, status: 400, code: 'INVALID_ACTION_TYPE', error: 'نوع إجراء الموافقة غير مسموح به' };
    }
    if (record.status !== 'pending') {
      return { ok: false, status: 409, error: 'تم البت في هذا الطلب مسبقاً' };
    }
    if (isExpiredRecord(record)) {
      record.status = 'expired';
      recordAudit({ agentId: record.requestedByAgentId, action: 'approval_expired', actor: decidedBy, detail: approvalId });
      pushNotification(notifications, {
        type: 'proposal_expired',
        severity: 'warning',
        title: 'انتهت صلاحية طلب موافقة',
        message: `انتهى الطلب ${approvalId} (${record.actionType}) قبل القرار.`,
        approvalId,
      });
      flush();
      return { ok: false, status: 409, code: 'APPROVAL_EXPIRED', error: 'انتهت صلاحية هذا الطلب — يلزم طلب موافقة جديد.' };
    }
    if (!isFingerprintValid(record)) {
      recordAudit({ agentId: record.requestedByAgentId, action: 'approval_fingerprint_mismatch', actor: decidedBy, detail: approvalId });
      flush();
      return { ok: false, status: 409, code: 'FINGERPRINT_MISMATCH', error: 'تغيّر محتوى الطلب بعد إنشائه — تم رفض الموافقة ويلزم طلب جديد.' };
    }
    // Validate decision BEFORE mutating any record field so invalid decisions never pollute state
    if (decision !== 'approve' && decision !== 'reject') {
      return { ok: false, status: 400, code: 'INVALID_DECISION', error: 'قرار غير صالح' };
    }

    const prevRecSnap = {
      status: record.status,
      decidedBy: record.decidedBy,
      decidedAt: record.decidedAt,
      decisionNote: record.decisionNote,
      executionResult: record.executionResult,
    };
    const prevAuditLen = auditLog.length;

    record.decidedBy = String(decidedBy).slice(0, 120);
    record.decidedAt = new Date(nowFn()).toISOString();
    record.decisionNote = String(note || '').slice(0, 1000);

    if (decision === 'reject') {
      record.status = 'rejected';
      recordAudit({ agentId: record.requestedByAgentId, action: 'approval_rejected', actor: decidedBy, detail: approvalId });
      const rejSave = flush();
      if (!rejSave?.ok && !isAsyncStore) {
        Object.assign(record, prevRecSnap);
        auditLog.splice(prevAuditLen);
        return { ok: false, status: 503, code: 'SAVE_FAILED', error: 'تعذر حفظ قرار الرفض — أعد المحاولة.' };
      }
      return { ok: true, approval: record };
    }

    record.status = 'approved';
    if (typeof executor === 'function') {
      const res = executor(record);
      record.status = res?.ok === false ? 'approved' : 'executed';
      record.executionResult = (res?.ok === false ? String(res.error || 'failed') : 'ok').slice(0, 500);
    }
    recordAudit({
      agentId: record.requestedByAgentId,
      action: 'approval_approved',
      actor: decidedBy,
      detail: `${approvalId}:${record.executionResult || 'recorded'}`,
    });
    const appSave = flush();
    if (!appSave?.ok && !isAsyncStore) {
      Object.assign(record, prevRecSnap);
      auditLog.splice(prevAuditLen);
      return { ok: false, status: 503, code: 'SAVE_FAILED', error: 'تعذر حفظ قرار الموافقة — أعد المحاولة.' };
    }
    return { ok: true, approval: record };
  };

  /**
   * STRICT verification: checks allowlisted actionType, exact targetPhone, exact templateKey,
   * and unambiguous canonical contentHash.
   */
  const verifyApprovalRecord = (approvalId, ctx = null) => {
    const record = approvalId ? approvals[approvalId] : null;
    if (!record || record.status !== 'approved' || !record.decidedBy || record.consumedAt) {
      return false;
    }
    if (isExpiredRecord(record)) return false;
    if (!isFingerprintValid(record)) return false;
    const reqAgent = agents[record.requestedByAgentId];
    if (!reqAgent || !reqAgent.active) return false;
    if (!ALLOWED_ACTION_SET.has(record.actionType)) return false;
    if (!record.contentHash) return false;

    if (ctx) {
      if (typeof ctx.actionType !== 'string' || record.actionType !== ctx.actionType) return false;

      if (SEND_ACTION_SET.has(record.actionType)) {
        const reqPhone = String(ctx.phone || '').replace(/\D+/g, '');
        const reqTemplate = typeof ctx.templateKey === 'string' ? ctx.templateKey : '';
        if (!record.targetPhone || !reqPhone || record.targetPhone !== reqPhone) return false;
        if (record.templateKey !== reqTemplate) return false;
      }

      if (ctx.canonicalContent !== undefined) {
        if (record.contentHash !== hashKey(String(ctx.canonicalContent))) return false;
      } else if (ctx.isTemplate) {
        const canonical = canonicalizeApprovalContent({
          isTemplate: true,
          templateParams: ctx.templateParams || [],
        });
        if (record.contentHash !== hashKey(canonical)) return false;
      } else if (ctx.content !== undefined) {
        const canonical = canonicalizeApprovalContent({
          isTemplate: false,
          text: String(ctx.content),
        });
        if (record.contentHash !== hashKey(canonical)) return false;
      } else {
        return false;
      }
    }
    return true;
  };

  /**
   * Consumes an approval record immediately upon successful execution so it can NEVER be replayed.
   */
  const consumeApprovalRecord = (approvalId, messageId = '') => {
    if (isAsyncStore) return false;
    const record = approvalId ? approvals[approvalId] : null;
    if (!record || record.status !== 'approved' || record.consumedAt) return false;
    if (!ALLOWED_ACTION_SET.has(record.actionType)) return false;
    const prevSnap = {
      status: record.status,
      consumedAt: record.consumedAt,
      consumedMessageId: record.consumedMessageId,
      executionResult: record.executionResult,
    };
    const prevAuditLen = auditLog.length;
    record.status = 'executed';
    record.consumedAt = new Date(nowFn()).toISOString();
    record.consumedMessageId = String(messageId || '');
    record.executionResult = 'ok';
    recordAudit({
      agentId: record.requestedByAgentId,
      action: 'approval_consumed',
      detail: `${approvalId}:${messageId || 'executed'}`,
    });
    const saveRes = flush();
    if (!saveRes?.ok) {
      Object.assign(record, prevSnap);
      auditLog.splice(prevAuditLen);
      return false;
    }
    return true;
  };

  const executeWithApproval = (rawKey, approvalId, executor, ctx = null) => {
    if (isAsyncStore) {
      return {
        ok: false,
        status: 503,
        code: 'ASYNC_STORE_REQUIRES_AWAIT',
        retryable: true,
        error: 'المخزن السحابي يتطلب استدعاء executeWithApprovalAsync لانتظار الحفظ قبل التنفيذ.',
      };
    }
    if (store && typeof store.isDegraded === 'function' && store.isDegraded()) {
      return {
        ok: false,
        status: 503,
        code: 'STORE_DEGRADED',
        retryable: true,
        error: 'تم إيقاف تنفيذ الموافقات مؤقتاً بسبب تدهور أو فشل حفظ الحالة — أعد المحاولة بعد التعافي.',
      };
    }
    const auth = authenticate(rawKey);
    if (!auth.ok) return auth;
    const record = approvalId ? approvals[approvalId] : null;
    if (record && isExpiredRecord(record)) {
      record.status = 'expired';
      recordAudit({ agentId: auth.agent.id, action: 'write_blocked_expired', detail: approvalId });
      flush();
      return { ok: false, status: 403, code: 'APPROVAL_EXPIRED', error: 'مرفوض: انتهت صلاحية طلب الموافقة.' };
    }
    if (record && !isFingerprintValid(record)) {
      recordAudit({ agentId: auth.agent.id, action: 'write_blocked_fingerprint_mismatch', detail: approvalId });
      flush();
      return { ok: false, status: 403, code: 'FINGERPRINT_MISMATCH', error: 'مرفوض: تم تعديل محتوى الطلب بعد موافقة المالك.' };
    }
    if (!record || record.status !== 'approved' || record.requestedByAgentId !== auth.agent.id || record.consumedAt) {
      recordAudit({
        agentId: auth.agent.id,
        action: 'write_blocked_no_approval',
        detail: approvalId || 'missing approvalId',
      });
      flush();
      return {
        ok: false,
        status: 403,
        code: 'APPROVAL_REQUIRED',
        error: 'مرفوض: لا يستطيع الوكيل تعديل أو حذف أو إرسال أي شيء دون موافقة صريحة مسجلة وغير مستهلكة من المالك.',
      };
    }
    if (!ALLOWED_ACTION_SET.has(record.actionType)) {
      recordAudit({
        agentId: auth.agent.id,
        action: 'write_blocked_invalid_action_type',
        detail: `${approvalId}:${record.actionType}`,
      });
      flush();
      return {
        ok: false,
        status: 400,
        code: 'INVALID_ACTION_TYPE',
        error: `نوع الإجراء غير مسموح به للتنفيذ (${record.actionType}).`,
      };
    }
    if (record.idempotencyKey && idempotencyKeys[record.idempotencyKey]) {
      return { ok: false, status: 409, code: 'IDEMPOTENCY_DUPLICATE', error: 'مرفوض: تم تنفيذ هذه العملية مسبقاً بنفس مفتاح منع التكرار.' };
    }
    // Enforce exact binding verification during execution too (ctx is mandatory — never skip binding check!)
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx) || !verifyApprovalRecord(approvalId, ctx)) {
      recordAudit({
        agentId: auth.agent.id,
        action: 'write_blocked_binding_mismatch',
        detail: approvalId,
      });
      flush();
      return {
        ok: false,
        status: 403,
        code: 'APPROVAL_BINDING_MISMATCH',
        error: 'مرفوض: تفاصيل التنفيذ لا تطابق سجل الموافقة المعتمد.',
      };
    }
    // Write-ahead reservation: persist consumption BEFORE invoking executor so crash/save_failed never double-executes
    const prevSnapshot = {
      status: record.status,
      consumedAt: record.consumedAt,
      executionResult: record.executionResult,
    };
    record.status = 'executed';
    record.consumedAt = new Date(nowFn()).toISOString();
    record.executionResult = 'reserved';
    if (record.idempotencyKey) idempotencyKeys[record.idempotencyKey] = record.id;
    const preSave = flush();
    if (!preSave || preSave.ok !== true) {
      record.status = prevSnapshot.status;
      record.consumedAt = prevSnapshot.consumedAt;
      record.executionResult = prevSnapshot.executionResult;
      if (record.idempotencyKey) delete idempotencyKeys[record.idempotencyKey];
      return {
        ok: false,
        status: 503,
        code: 'SAVE_FAILED',
        retryable: true,
        error: 'فشل حفظ استهلاك الموافقة قبل التنفيذ — لم يُنفذ الإجراء لمنع التكرار.',
      };
    }

    const res = typeof executor === 'function' ? executor(record) : { ok: true };
    record.executionResult = (res?.ok === false ? String(res.error || 'failed') : 'ok').slice(0, 500);
    recordAudit({ agentId: auth.agent.id, action: 'write_executed_approved', detail: approvalId });
    const finalSave = flush();
    if (!finalSave || finalSave.ok !== true) {
      console.error('[AGENT_FINAL_SAVE_FAILED]', finalSave?.error || 'unknown');
      return {
        ok: false,
        status: 503,
        code: 'EXECUTED_SAVE_FAILED',
        executed: true,
        persisted: false,
        retryable: false,
        result: res,
        error: 'تم تنفيذ الإجراء بالفعل، لكن فشل حفظ نتيجته وتدقيقه — لا تُعد التنفيذ؛ استهلاك الموافقة محفوظ مسبقاً.',
      };
    }
    return { ok: true, result: res };
  };

  /**
   * Async write-ahead approval executor safe for both sync file stores and async Firestore cloud stores.
   * GUARANTEES the executor is NEVER called unless consumption is durably committed first.
   */
  const executeWithApprovalAsync = async (rawKey, approvalId, executor, ctx = null) => {
    if (!isAsyncStore) {
      return executeWithApproval(rawKey, approvalId, executor, ctx);
    }
    if (store && typeof store.isDegraded === 'function' && store.isDegraded()) {
      return {
        ok: false,
        status: 503,
        code: 'STORE_DEGRADED',
        retryable: true,
        error: 'تم إيقاف تنفيذ الموافقات مؤقتاً بسبب تدهور أو فشل حفظ الحالة — أعد المحاولة بعد التعافي.',
      };
    }
    const auth = await authenticateAsync(rawKey);
    if (!auth.ok) return auth;
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      return {
        ok: false,
        status: 403,
        code: 'APPROVAL_BINDING_MISMATCH',
        error: 'مرفوض: سياق التحقق (ctx) إلزامي عند التنفيذ.',
      };
    }

    let reservedRecord = null;
    const reserveRes = await store.runAtomic((working) => {
      const ag = working.agent;
      const rec = approvalId ? ag.approvals?.[approvalId] : null;
      if (rec && isExpiredRecord(rec)) {
        rec.status = 'expired';
        return { abort: false, ok: false, status: 403, code: 'APPROVAL_EXPIRED', error: 'مرفوض: انتهت صلاحية طلب الموافقة.' };
      }
      if (rec && !isFingerprintValid(rec)) {
        return { abort: true, ok: false, status: 403, code: 'FINGERPRINT_MISMATCH', error: 'مرفوض: تم تعديل محتوى الطلب بعد موافقة المالك.' };
      }
      if (!rec || rec.status !== 'approved' || !rec.decidedBy || rec.requestedByAgentId !== auth.agent.id || rec.consumedAt) {
        return { abort: true, ok: false, status: 403, code: 'APPROVAL_REQUIRED', error: 'مرفوض: الموافقة غير صالحة أو مستهلكة مسبقاً.' };
      }
      ag.idempotencyKeys = ag.idempotencyKeys || {};
      if (rec.idempotencyKey && ag.idempotencyKeys[rec.idempotencyKey]) {
        return { abort: true, ok: false, status: 409, code: 'IDEMPOTENCY_DUPLICATE', error: 'مرفوض: تم تنفيذ هذه العملية مسبقاً بنفس مفتاح منع التكرار.' };
      }
      if (!ALLOWED_ACTION_SET.has(rec.actionType)) {
        return { abort: true, ok: false, status: 400, code: 'INVALID_ACTION_TYPE', error: 'نوع الإجراء غير مسموح به للتنفيذ.' };
      }
      if (typeof ctx.actionType !== 'string' || rec.actionType !== ctx.actionType) {
        return { abort: true, ok: false, status: 403, code: 'APPROVAL_BINDING_MISMATCH', error: 'نوع الإجراء لا يطابق الموافقة.' };
      }
      if (SEND_ACTION_SET.has(rec.actionType)) {
        const reqPhone = String(ctx.phone || '').replace(/\D+/g, '');
        const reqTemplate = typeof ctx.templateKey === 'string' ? ctx.templateKey : '';
        if (!rec.targetPhone || !reqPhone || rec.targetPhone !== reqPhone || rec.templateKey !== reqTemplate) {
          return { abort: true, ok: false, status: 403, code: 'APPROVAL_BINDING_MISMATCH', error: 'تفاصيل الإرسال لا تطابق الموافقة.' };
        }
      }
      let expectedCanonical = null;
      if (ctx.canonicalContent !== undefined) expectedCanonical = String(ctx.canonicalContent);
      else if (ctx.isTemplate) expectedCanonical = canonicalizeApprovalContent({ isTemplate: true, templateParams: ctx.templateParams || [] });
      else if (ctx.content !== undefined) expectedCanonical = canonicalizeApprovalContent({ isTemplate: false, text: String(ctx.content) });
      if (!expectedCanonical || rec.contentHash !== hashKey(expectedCanonical)) {
        return { abort: true, ok: false, status: 403, code: 'APPROVAL_BINDING_MISMATCH', error: 'المحتوى لا يطابق بصمة الموافقة.' };
      }
      rec.status = 'executed';
      rec.consumedAt = new Date(nowFn()).toISOString();
      rec.executionResult = 'reserved';
      if (rec.idempotencyKey) ag.idempotencyKeys[rec.idempotencyKey] = rec.id;
      reservedRecord = { ...rec };
      return { ok: true };
    });

    if (!reserveRes || reserveRes.ok !== true) {
      return {
        ok: false,
        status: reserveRes?.status || 503,
        code: reserveRes?.code || 'SAVE_FAILED',
        retryable: reserveRes?.code !== 'APPROVAL_REQUIRED' && reserveRes?.code !== 'APPROVAL_BINDING_MISMATCH' && reserveRes?.code !== 'INVALID_ACTION_TYPE',
        error: reserveRes?.error || 'فشل حفظ استهلاك الموافقة سحابياً — لم يُنفذ الإجراء.',
      };
    }
    reload();

    const execOut = typeof executor === 'function' ? await executor(reservedRecord) : { ok: true };
    const resultStr = (execOut?.ok === false ? String(execOut.error || 'failed') : 'ok').slice(0, 500);
    const finalRes = await store.runAtomic((working) => {
      const ag = working.agent;
      if (ag.approvals?.[approvalId]) {
        ag.approvals[approvalId].executionResult = resultStr;
      }
      ag.auditLog = ag.auditLog || [];
      ag.auditLog.push({
        id: `ag_audit_${ag.auditLog.length + 1}`,
        at: new Date(nowFn()).toISOString(),
        agentId: auth.agent.id,
        action: 'write_executed_approved',
        detail: String(approvalId).slice(0, 2000),
      });
      return { ok: true };
    });
    if (!finalRes || finalRes.ok !== true) {
      console.error('[AGENT_FINAL_SAVE_FAILED]', finalRes?.error || 'unknown');
      return {
        ok: false,
        status: 503,
        code: 'EXECUTED_SAVE_FAILED',
        executed: true,
        persisted: false,
        retryable: false,
        result: execOut,
        error: 'تم تنفيذ الإجراء بالفعل، لكن فشل حفظ نتيجته وتدقيقه — لا تُعد التنفيذ؛ استهلاك الموافقة محفوظ مسبقاً.',
      };
    }
    reload();
    return { ok: true, result: execOut };
  };

  /**
   * Releases an approval reservation ONLY when an external dispatch was unambiguously rejected (e.g. 401/429).
   */
  const releaseApprovalReservation = (approvalId, reason = '') => {
    if (isAsyncStore) return false;
    const record = approvalId ? approvals[approvalId] : null;
    if (!record || !record.consumedAt || record.consumedMessageId) return false;
    const prevSnap = {
      status: record.status,
      consumedAt: record.consumedAt,
      executionResult: record.executionResult,
    };
    const prevAuditLen = auditLog.length;
    record.status = 'approved';
    record.consumedAt = '';
    record.executionResult = String(reason || '').slice(0, 500);
    recordAudit({
      agentId: record.requestedByAgentId,
      action: 'approval_reservation_released',
      detail: `${approvalId}:${String(reason || 'rejected').slice(0, 120)}`,
    });
    const saveRes = flush();
    if (!saveRes?.ok) {
      Object.assign(record, prevSnap);
      auditLog.splice(prevAuditLen);
      return false;
    }
    return true;
  };

  const releaseApprovalReservationAsync = async (approvalId, reason = '') => {
    if (!isAsyncStore) return releaseApprovalReservation(approvalId, reason);
    const res = await store.runAtomic((working) => {
      const ag = working.agent;
      const rec = approvalId ? ag.approvals?.[approvalId] : null;
      if (!rec || !rec.consumedAt || rec.consumedMessageId) return { abort: true, ok: false };
      rec.status = 'approved';
      rec.consumedAt = '';
      rec.executionResult = String(reason || '').slice(0, 500);
      ag.auditLog = ag.auditLog || [];
      ag.auditLog.push({
        id: `ag_audit_${ag.auditLog.length + 1}`,
        at: new Date(nowFn()).toISOString(),
        agentId: rec.requestedByAgentId,
        action: 'approval_reservation_released',
        detail: `${approvalId}:${String(reason || 'rejected').slice(0, 120)}`,
      });
      return { ok: true };
    });
    if (res?.ok) reload();
    return Boolean(res?.ok);
  };

  const registerAgentAsync = async (params) => {
    if (!isAsyncStore) {
      const created = registerAgent(params);
      return { ok: true, ...created };
    }
    const cleanId = params.id || `agent_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const rawKey = `oma_${crypto.randomBytes(24).toString('base64url')}`;
    const keyHash = hashKey(rawKey);
    knownRawSecrets.add(rawKey);
    const agent = {
      id: cleanId,
      name: String(params.name || cleanId).slice(0, 200),
      role: params.role === 'read_only' ? 'read_only' : 'propose_only',
      scopes: (Array.isArray(params.scopes) ? params.scopes : ['sales', 'inventory']).filter((s) => ALL_AGENT_SCOPES.includes(s)),
      keyHash,
      active: true,
      createdAt: new Date(nowFn()).toISOString(),
      revokedAt: '',
    };
    const commitRes = await store.runAtomic((working) => {
      working.agent.agents[cleanId] = agent;
      working.agent.auditLog = working.agent.auditLog || [];
      working.agent.auditLog.push({
        id: `ag_audit_${working.agent.auditLog.length + 1}`,
        at: agent.createdAt,
        agentId: cleanId,
        action: 'agent_registered',
        detail: `scopes:${agent.scopes.join(',')}`,
      });
      return { ok: true };
    });
    if (!commitRes?.ok) return { ok: false, status: 503, code: commitRes?.code || 'SAVE_FAILED', error: commitRes?.error || 'تعذر حفظ الوكيل سحابياً.' };
    reload();
    return {
      ok: true,
      agent: { id: agent.id, name: agent.name, role: agent.role, scopes: agent.scopes, active: agent.active },
      apiKey: rawKey,
    };
  };

  const revokeAgentKeyAsync = async (agentId, actor = 'owner') => {
    if (!isAsyncStore) return revokeAgentKey(agentId, actor);
    const revokedAt = new Date(nowFn()).toISOString();
    const res = await store.runAtomic((working) => {
      const a = working.agent.agents?.[agentId];
      if (!a) return { abort: true, ok: false, status: 404, error: 'الوكيل غير موجود' };
      a.active = false;
      a.revokedAt = revokedAt;
      working.agent.auditLog = working.agent.auditLog || [];
      working.agent.auditLog.push({
        id: `ag_audit_${working.agent.auditLog.length + 1}`,
        at: revokedAt,
        agentId,
        actor: String(actor).slice(0, 120),
        action: 'key_revoked',
        detail: 'immediate revocation',
      });
      return { ok: true };
    });
    if (!res?.ok) return { ok: false, status: res?.status || 503, error: res?.error || 'تعذر إيقاف الوكيل سحابياً.' };
    reload();
    return { ok: true, agentId, revokedAt };
  };

  const verifyEntityDoc = (doc, label, expectedCollection) => {
    if (!doc || typeof doc !== 'object') {
      return { ok: false, status: 404, code: 'REFERENCE_NOT_FOUND', error: `الكيان المرجعي غير موجود (${label}).` };
    }
    if (workspaceOwnerId && doc.ownerId && String(doc.ownerId) !== workspaceOwnerId) {
      return { ok: false, status: 403, code: 'WORKSPACE_MISMATCH', error: `الكيان المرجعي (${label}) لا يخص مساحة عمل هذا المحل.` };
    }
    if (doc.deleted === true || doc.active === false || doc.inactive === true) {
      return { ok: false, status: 409, code: 'REFERENCE_INACTIVE', error: `الكيان المرجعي غير نشط أو محذوف (${label}).` };
    }
    if (expectedCollection === 'suppliers' && doc.kind && doc.kind !== 'supplier') {
      return { ok: false, status: 400, code: 'INVALID_REFERENCE_KIND', error: `الحساب (${label}) ليس مورداً.` };
    }
    return { ok: true, doc };
  };

  const verifyReferences = async (actionType, actionPayload = {}, opts = {}) => {
    const enforceRef = Boolean(opts.requireReferences ?? options.requireReferences);
    const needsRef =
      actionType === 'update_price' ||
      actionType === 'create_draft_purchase' ||
      (actionType === 'create_internal_task' && Boolean(actionPayload.customerId || actionPayload.assignedTo || actionPayload.repairTicketId)) ||
      (actionType === 'update_conversation_meta' && Boolean(actionPayload.assignedTo || actionPayload.linkedCustomerId));
    if (!referenceResolver) {
      if (enforceRef && needsRef) {
        return {
          ok: false,
          status: 503,
          code: 'REFERENCE_RESOLVER_REQUIRED',
          error: 'خدمة التحقق المرجعي الحي من بيانات ERP غير متاحة — تم رفض الاقتراح أو التنفيذ التزاماً بمبدأ الفشل الآمن.',
        };
      }
      return { ok: true };
    }
    const safeResolve = async (collection, id) => {
      try {
        return await referenceResolver(collection, String(id).trim());
      } catch {
        return { __lookupError: true };
      }
    };
    const checkOne = async (collection, id, label, expectedKind = collection) => {
      if (!id) return { ok: false, status: 400, code: 'MISSING_REFERENCE_ID', error: `معرف ثابت إجباري (${label}) — لا يُقبل الاسم أو SKU وحده.` };
      const doc = await safeResolve(collection, id);
      if (doc?.__lookupError) {
        return { ok: false, status: 503, code: 'REFERENCE_LOOKUP_FAILED', error: `تعذر التحقق المرجعي الحي من (${label}).` };
      }
      return verifyEntityDoc(doc, label, expectedKind);
    };

    if (actionType === 'update_price') {
      const items = Array.isArray(actionPayload.items)
        ? actionPayload.items
        : [
            {
              productId: actionPayload.productId,
              sku: actionPayload.sku,
              productName: actionPayload.productName,
              oldPrice: actionPayload.oldPrice,
            },
          ];
      for (const it of items) {
        if (!it?.productId || !String(it.productId).trim()) {
          return { ok: false, status: 400, code: 'MISSING_REFERENCE_ID', error: 'تعديل السعر يتطلب معرف الصنف الثابت (productId) — لا يُقبل SKU أو الاسم وحده.' };
        }
        const r = await checkOne('products', it.productId, `product:${it.productId}`);
        if (!r.ok) return r;
        if (it.sku && r.doc.sku && String(it.sku).trim() !== String(r.doc.sku).trim()) {
          return { ok: false, status: 409, code: 'REFERENCE_MISMATCH', error: `الرمز (sku) لا يطابق الصنف المرجعي (${it.productId}).` };
        }
        if (it.productName && r.doc.name && String(it.productName).trim() !== String(r.doc.name).trim()) {
          return { ok: false, status: 409, code: 'REFERENCE_MISMATCH', error: `اسم الصنف المعروض لا يطابق الاسم الفعلي للصنف (${it.productId}).` };
        }
        const livePrice = Number(r.doc.retailPrice ?? r.doc.salePrice ?? r.doc.price);
        if (it.oldPrice !== undefined && Number.isFinite(livePrice) && Math.abs(livePrice - Number(it.oldPrice)) > 0.001) {
          return {
            ok: false,
            status: 409,
            code: 'STALE_REFERENCE_DATA',
            error: `تغيّر سعر الصنف (${it.productId}) في النظام بعد الاقتراح (الحالي ${livePrice} بدلاً من ${it.oldPrice}).`,
          };
        }
      }
    } else if (actionType === 'create_draft_purchase') {
      if (!actionPayload.supplierId || !String(actionPayload.supplierId).trim()) {
        return { ok: false, status: 400, code: 'MISSING_REFERENCE_ID', error: 'مسودة الشراء تتطلب معرف المورد الثابت (supplierId) — لا يُقبل الاسم وحده.' };
      }
      const sr = await checkOne('customers', actionPayload.supplierId, `supplier:${actionPayload.supplierId}`, 'suppliers');
      if (!sr.ok) return sr;
      if (actionPayload.supplierName && sr.doc.name && String(actionPayload.supplierName).trim() !== String(sr.doc.name).trim()) {
        return { ok: false, status: 409, code: 'REFERENCE_MISMATCH', error: `اسم المورد المعروض لا يطابق السجل المرجعي (${actionPayload.supplierId}).` };
      }
      for (const it of actionPayload.items || []) {
        if (!it?.productId || !String(it.productId).trim()) {
          return { ok: false, status: 400, code: 'MISSING_REFERENCE_ID', error: 'كل بند في مسودة الشراء يتطلب معرف الصنف الثابت (productId).' };
        }
        const pr = await checkOne('products', it.productId, `product:${it.productId}`);
        if (!pr.ok) return pr;
        if (it.sku && pr.doc.sku && String(it.sku).trim() !== String(pr.doc.sku).trim()) {
          return { ok: false, status: 409, code: 'REFERENCE_MISMATCH', error: `الرمز (sku) في بند مسودة الشراء لا يطابق الصنف (${it.productId}).` };
        }
        if (it.name && pr.doc.name && String(it.name).trim() !== String(pr.doc.name).trim()) {
          return { ok: false, status: 409, code: 'REFERENCE_MISMATCH', error: `اسم الصنف في بند مسودة الشراء لا يطابق الصنف (${it.productId}).` };
        }
      }
    } else if (actionType === 'create_internal_task') {
      if (actionPayload.customerId) {
        const cr = await checkOne('customers', actionPayload.customerId, `customer:${actionPayload.customerId}`);
        if (!cr.ok) return cr;
      }
      if (actionPayload.assignedTo) {
        const ar = await checkOne('appUsers', actionPayload.assignedTo, `user:${actionPayload.assignedTo}`);
        if (!ar.ok) return ar;
      }
      if (actionPayload.repairTicketId) {
        const rr = await checkOne('repairs', actionPayload.repairTicketId, `repair:${actionPayload.repairTicketId}`);
        if (!rr.ok) return rr;
      }
    } else if (actionType === 'update_conversation_meta') {
      if (actionPayload.assignedTo) {
        const ar = await checkOne('appUsers', actionPayload.assignedTo, `user:${actionPayload.assignedTo}`);
        if (!ar.ok) return ar;
      }
      if (actionPayload.linkedCustomerId) {
        const cr = await checkOne('customers', actionPayload.linkedCustomerId, `customer:${actionPayload.linkedCustomerId}`);
        if (!cr.ok) return cr;
      }
    }
    return { ok: true };
  };

  const requestApprovalAsync = async (rawKey, payload = {}) => {
    if (!isAsyncStore && !referenceResolver && !options.requireReferences) return requestApproval(rawKey, payload);
    const auth = isAsyncStore ? await authenticateAsync(rawKey) : authenticate(rawKey);
    if (!auth.ok) return auth;
    const built = buildProposalFromValidated(auth, payload);
    if (!built.ok) {
      if (isAsyncStore) {
        await store.runAtomic((working) => {
          working.agent.auditLog = working.agent.auditLog || [];
          working.agent.auditLog.push({
            id: `ag_audit_${working.agent.auditLog.length + 1}`,
            at: new Date(nowFn()).toISOString(),
            agentId: auth.agent.id,
            action: built.banned ? 'approval_rejected_banned_type' : 'approval_rejected_invalid_type',
            detail: `${built.code || 'ERROR'}:${built.rawAction || ''}`,
          });
          return { ok: true };
        });
      } else {
        recordAudit({
          agentId: auth.agent.id,
          action: built.banned ? 'approval_rejected_banned_type' : 'approval_rejected_invalid_type',
          detail: `${built.code || 'ERROR'}:${built.rawAction || ''}`,
        });
        flush();
      }
      return { ok: false, status: built.status, code: built.code, error: built.error };
    }
    const refCheck = await verifyReferences(built.approval.actionType, built.approval.payload);
    if (!refCheck.ok) {
      if (isAsyncStore) {
        await store.runAtomic((working) => {
          working.agent.auditLog = working.agent.auditLog || [];
          working.agent.auditLog.push({
            id: `ag_audit_${working.agent.auditLog.length + 1}`,
            at: new Date(nowFn()).toISOString(),
            agentId: auth.agent.id,
            action: 'approval_rejected_reference',
            detail: `${refCheck.code}:${built.approval.actionType}`,
          });
          return { ok: true };
        });
      } else {
        recordAudit({ agentId: auth.agent.id, action: 'approval_rejected_reference', detail: `${refCheck.code}:${built.approval.actionType}` });
        flush();
      }
      return refCheck;
    }
    if (!isAsyncStore) {
      return requestApproval(rawKey, payload);
    }
    const rec = built.approval;
    const commitRes = await store.runAtomic((working) => {
      working.agent.approvals[rec.id] = rec;
      working.agent.auditLog = working.agent.auditLog || [];
      working.agent.auditLog.push({
        id: `ag_audit_${working.agent.auditLog.length + 1}`,
        at: rec.requestedAt,
        agentId: auth.agent.id,
        action: 'approval_requested',
        detail: `${rec.id}:${rec.actionType}:fp=${rec.proposalFingerprint.slice(0, 12)}`,
      });
      working.agent.notifications = working.agent.notifications || [];
      pushNotification(working.agent.notifications, {
        type: 'proposal_created',
        severity: 'info',
        title: `طلب موافقة جديد (${rec.actionType})`,
        message: `${rec.previewText || rec.actionType}`.slice(0, 240),
        approvalId: rec.id,
      });
      return { ok: true };
    });
    if (!commitRes?.ok) return { ok: false, status: 503, code: commitRes?.code || 'SAVE_FAILED', error: commitRes?.error || 'تعذر حفظ طلب الموافقة سحابياً.' };
    reload();
    return { ok: true, approval: rec };
  };

  const decideApprovalAsync = async (approvalId, { decision, decidedBy = 'owner', note = '' }) => {
    if (!isAsyncStore) return decideApproval(approvalId, { decision, decidedBy, note });
    if (decision !== 'approve' && decision !== 'reject') {
      return { ok: false, status: 400, code: 'INVALID_DECISION', error: 'قرار غير صالح' };
    }
    let updated = null;
    const res = await store.runAtomic((working) => {
      const rec = working.agent.approvals?.[approvalId];
      if (!rec) return { abort: true, ok: false, status: 404, error: 'طلب الموافقة غير موجود' };
      if (!ALLOWED_ACTION_SET.has(rec.actionType)) {
        return { abort: true, ok: false, status: 400, code: 'INVALID_ACTION_TYPE', error: 'نوع إجراء الموافقة غير مسموح به' };
      }
      if (rec.status !== 'pending') {
        return { abort: true, ok: false, status: 409, error: 'تم البت في هذا الطلب مسبقاً' };
      }
      if (isExpiredRecord(rec)) {
        rec.status = 'expired';
        working.agent.auditLog = working.agent.auditLog || [];
        working.agent.auditLog.push({
          id: `ag_audit_${working.agent.auditLog.length + 1}`,
          at: new Date(nowFn()).toISOString(),
          agentId: rec.requestedByAgentId,
          action: 'approval_expired',
          actor: String(decidedBy).slice(0, 120),
          detail: approvalId,
        });
        return { abort: false, ok: false, status: 409, code: 'APPROVAL_EXPIRED', error: 'انتهت صلاحية هذا الطلب — يلزم طلب موافقة جديد.' };
      }
      if (!isFingerprintValid(rec)) {
        return { abort: true, ok: false, status: 409, code: 'FINGERPRINT_MISMATCH', error: 'تغيّر محتوى الطلب بعد إنشائه — تم رفض القرار.' };
      }
      rec.decidedBy = String(decidedBy).slice(0, 120);
      rec.decidedAt = new Date(nowFn()).toISOString();
      rec.decisionNote = String(note || '').slice(0, 1000);
      rec.status = decision === 'approve' ? 'approved' : 'rejected';
      working.agent.auditLog = working.agent.auditLog || [];
      working.agent.auditLog.push({
        id: `ag_audit_${working.agent.auditLog.length + 1}`,
        at: rec.decidedAt,
        agentId: rec.requestedByAgentId,
        action: decision === 'approve' ? 'approval_approved' : 'approval_rejected',
        actor: rec.decidedBy,
        detail: `${approvalId}:${rec.status}`,
      });
      updated = { ...rec };
      return { ok: true };
    });
    if (!res?.ok) return { ok: false, status: res?.status || 503, code: res?.code || 'SAVE_FAILED', error: res?.error || 'تعذر حفظ القرار سحابياً.' };
    reload();
    return { ok: true, approval: updated };
  };

  /**
   * Owner-approved atomic Phase 1 executor for ALL 7 allowed action types.
   * Re-checks status, expiry, full proposalFingerprint, agent status, live references, and idempotencyKey
   * fresh from store BEFORE executing any write or outbound send.
   */
  const executeApprovedByOwnerAsync = async (approvalId, { actor = 'owner', executor }) => {
    const reserve = async (working) => {
      const ag = working.agent;
      const rec = approvalId ? ag.approvals?.[approvalId] : null;
      if (!rec) return { abort: true, ok: false, status: 404, code: 'NOT_FOUND', error: 'طلب الموافقة غير موجود.' };
      if (rec.status === 'rejected') return { abort: true, ok: false, status: 403, code: 'APPROVAL_REJECTED', error: 'مرفوض: هذا الطلب تم رفضه مسبقاً.' };
      if (rec.status === 'executed' || rec.consumedAt) return { abort: true, ok: false, status: 409, code: 'IDEMPOTENCY_DUPLICATE', error: 'مرفوض: تم تنفيذ هذا الطلب مسبقاً.' };
      if (isExpiredRecord(rec)) {
        rec.status = 'expired';
        return { abort: false, ok: false, status: 403, code: 'APPROVAL_EXPIRED', error: 'مرفوض: انتهت صلاحية هذا الطلب.' };
      }
      if (rec.status !== 'approved' || !rec.decidedBy) {
        return { abort: true, ok: false, status: 403, code: 'APPROVAL_REQUIRED', error: 'مرفوض: يجب تأكيد المالك للطلب أولاً.' };
      }
      if (!ALLOWED_ACTION_SET.has(rec.actionType)) {
        return { abort: true, ok: false, status: 400, code: 'INVALID_ACTION_TYPE', error: 'نوع العملية غير مسموح به.' };
      }
      if (!isFingerprintValid(rec)) {
        return { abort: true, ok: false, status: 403, code: 'FINGERPRINT_MISMATCH', error: 'مرفوض: تغيرت بيانات الطلب أو تنقصه بصمة محتوى كاملة.' };
      }
      const reqAgent = ag.agents?.[rec.requestedByAgentId];
      if (!reqAgent || !reqAgent.active) {
        return { abort: true, ok: false, status: 403, code: 'AGENT_KEY_REVOKED', error: 'مرفوض: مفتاح الوكيل الطالب موقوف أو مُلغى — يُمنع تنفيذ الطلبات المعلقة.' };
      }
      // Re-verify live references right before execution so changed/deleted entities are NEVER executed on!
      const refRecheck = await verifyReferences(rec.actionType, rec.payload);
      if (!refRecheck.ok) {
        rec.status = 'failed';
        rec.executionResult = `${refRecheck.code}:${refRecheck.error}`.slice(0, 500);
        ag.auditLog = ag.auditLog || [];
        ag.auditLog.push({
          id: `ag_audit_${ag.auditLog.length + 1}`,
          at: new Date(nowFn()).toISOString(),
          agentId: rec.requestedByAgentId,
          actor: String(actor).slice(0, 120),
          action: 'phase1_blocked_stale_reference',
          detail: `${approvalId}:${refRecheck.code}`,
        });
        ag.notifications = ag.notifications || [];
        pushNotification(ag.notifications, {
          type: 'execution_failed',
          severity: 'error',
          title: `أُوقف تنفيذ ${rec.actionType} لتغير البيانات`,
          message: refRecheck.error,
          approvalId,
        });
        return { abort: false, ok: false, status: refRecheck.status, code: refRecheck.code, error: refRecheck.error };
      }
      ag.idempotencyKeys = ag.idempotencyKeys || {};
      if (rec.idempotencyKey && ag.idempotencyKeys[rec.idempotencyKey]) {
        return { abort: true, ok: false, status: 409, code: 'IDEMPOTENCY_DUPLICATE', error: 'مرفوض: تم تنفيذ العملية مسبقاً بنفس مفتاح منع التكرار.' };
      }
      if (!SEND_ACTION_SET.has(rec.actionType)) {
        rec.status = 'executed';
        rec.consumedAt = new Date(nowFn()).toISOString();
        rec.executionResult = 'reserved';
        if (rec.idempotencyKey) ag.idempotencyKeys[rec.idempotencyKey] = rec.id;
      }
      return { ok: true, reserved: { ...rec } };
    };

    let reservedRecord = null;
    if (isAsyncStore) {
      const r = await store.runAtomic(reserve);
      if (!r?.ok) {
        return { ok: false, status: r?.status || 503, code: r?.code || 'SAVE_FAILED', error: r?.error || 'فشل حجز التنفيذ سحابياً.' };
      }
      reservedRecord = r.reserved;
      reload();
    } else {
      const targetRec = approvalId ? backing.approvals?.[approvalId] : null;
      const prevSnap = targetRec
        ? { status: targetRec.status, consumedAt: targetRec.consumedAt, executionResult: targetRec.executionResult }
        : null;
      const prevIdemKey = targetRec?.idempotencyKey || '';
      const hadIdem = Boolean(prevIdemKey && backing.idempotencyKeys?.[prevIdemKey]);

      const r = await reserve({ agent: backing });
      if (!r?.ok) {
        flush();
        return { ok: false, status: r?.status || 400, code: r?.code || 'ERROR', error: r?.error };
      }
      reservedRecord = r.reserved;
      const preSave = flush();
      if (!preSave?.ok) {
        // Roll back in-memory reservation so memory is NEVER polluted and retry works cleanly!
        if (targetRec && prevSnap) Object.assign(targetRec, prevSnap);
        if (prevIdemKey && !hadIdem && backing.idempotencyKeys) delete backing.idempotencyKeys[prevIdemKey];
        return { ok: false, status: 503, code: 'SAVE_FAILED', error: 'فشل حفظ استهلاك الموافقة قبل التنفيذ — لم يُنفذ الإجراء.' };
      }
    }

    let execOut;
    try {
      execOut = typeof executor === 'function' ? await executor(reservedRecord) : { ok: true, docRef: '' };
    } catch (err) {
      const safeErr = redactSecrets(err instanceof Error ? err.message : 'executor_exception', Array.from(knownRawSecrets));
      execOut = {
        ok: false,
        status: 500,
        code: 'EXECUTOR_EXCEPTION',
        error: safeErr || 'حدث استثناء غير متوقع أثناء تنفيذ العملية.',
      };
    }
    const okExec = execOut?.ok !== false;
    const resultStr = (okExec ? 'ok' : String(execOut?.error || 'failed')).slice(0, 500);
    const docRef = String(execOut?.docRef || execOut?.messageId || '').slice(0, 160);

    const finalize = (working) => {
      const ag = working.agent;
      const rec = ag.approvals?.[approvalId];
      if (rec) {
        rec.executionResult = resultStr;
        rec.resultDocRef = docRef;
        if (!okExec) rec.status = 'failed';
      }
      ag.auditLog = ag.auditLog || [];
      ag.auditLog.push({
        id: `ag_audit_${ag.auditLog.length + 1}`,
        at: new Date(nowFn()).toISOString(),
        agentId: reservedRecord.requestedByAgentId,
        actor: String(actor).slice(0, 120),
        action: okExec ? 'phase1_executed_ok' : 'phase1_executed_failed',
        detail: redactSecrets(
          JSON.stringify({
            approvalId,
            actionType: reservedRecord.actionType,
            requestedByAgentId: reservedRecord.requestedByAgentId,
            decidedBy: reservedRecord.decidedBy,
            decidedAt: reservedRecord.decidedAt,
            fp: String(reservedRecord.proposalFingerprint || '').slice(0, 16),
            before: reservedRecord.beforeValues ?? null,
            after: reservedRecord.afterValues ?? null,
            result: resultStr,
            docRef,
          }),
          Array.from(knownRawSecrets)
        ).slice(0, 1990),
      });
      ag.notifications = ag.notifications || [];
      pushNotification(ag.notifications, {
        type: okExec ? 'execution_succeeded' : 'execution_failed',
        severity: okExec ? 'success' : 'error',
        title: okExec ? `نجح تنفيذ ${reservedRecord.actionType}` : `فشل تنفيذ ${reservedRecord.actionType}`,
        message: okExec ? (docRef ? `المرجع: ${docRef}` : 'تم التنفيذ وحفظ السجل بنجاح.') : resultStr,
        approvalId,
        docRef,
      });
      return { ok: true };
    };

    if (isAsyncStore) {
      const f = await store.runAtomic(finalize);
      if (!f?.ok) {
        return {
          ok: false,
          status: 503,
          code: 'EXECUTED_SAVE_FAILED',
          executed: true,
          persisted: false,
          retryable: false,
          result: execOut,
          error: 'تم تنفيذ العملية، لكن تعذر حفظ النتيجة النهائية والتدقيق — لا تُعد التنفيذ تلقائياً.',
        };
      }
      reload();
    } else {
      finalize({ agent: backing });
      const f = flush();
      if (!f?.ok) {
        return {
          ok: false,
          status: 503,
          code: 'EXECUTED_SAVE_FAILED',
          executed: true,
          persisted: false,
          retryable: false,
          result: execOut,
          error: 'تم تنفيذ العملية، لكن تعذر حفظ النتيجة النهائية والتدقيق — لا تُعد التنفيذ تلقائياً.',
        };
      }
    }

    return {
      ok: okExec,
      status: okExec ? 200 : Number(execOut?.status) || 400,
      ...(okExec ? {} : { code: execOut?.code || 'EXECUTION_FAILED', error: execOut?.error || 'فشل التنفيذ' }),
      approval: approvals[approvalId] || reservedRecord,
      result: execOut,
    };
  };

  return {
    reload,
    registerAgent,
    registerAgentAsync,
    revokeAgentKey,
    revokeAgentKeyAsync,
    authenticate,
    authenticateAsync,
    readDailyReport,
    readDailyReportAsync,
    requestApproval,
    requestApprovalAsync,
    decideApproval,
    decideApprovalAsync,
    verifyApprovalRecord,
    consumeApprovalRecord,
    releaseApprovalReservation,
    releaseApprovalReservationAsync,
    executeWithApproval,
    executeWithApprovalAsync,
    executeApprovedByOwnerAsync,
    getAgents: () =>
      Object.values(agents).map((a) => ({
        id: a.id,
        name: a.name,
        role: a.role,
        scopes: a.scopes,
        active: a.active,
        createdAt: a.createdAt,
        revokedAt: a.revokedAt,
      })),
    getApprovals: () => Object.values(approvals).map((a) => ({ ...a })),
    getAuditLog: () => [...auditLog],
    getNotifications: () => [...notifications].reverse(),
    getDraftPurchases: () => Object.values(draftPurchases),
    getTasks: () => Object.values(tasks),
    getPriceChangeLog: () => [...priceChangeLog].reverse(),
  };
}
