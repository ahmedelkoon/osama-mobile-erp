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

function hashKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey || ''), 'utf8').digest('hex');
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
 * Uses a catch-up window (`>= scheduledTime` on that day) rather than exact minute equality,
 * so a delayed/restarted process never silently misses a scheduled report.
 */
export function getDueScheduledReport(
  now = new Date(),
  schedule = { morningTime: '09:00', eveningTime: '23:30' },
  alreadySentFn = () => false
) {
  const curMin = toMinutes(getCairoTimeHM(now));
  const todayKey = toCairoDateKey(now);
  const yesterdayKey = addDays(todayKey, -1);

  const eveningKey = `evening:${todayKey}`;
  if (curMin >= toMinutes(schedule.eveningTime) && !alreadySentFn(eveningKey)) {
    return { reportType: 'evening', dateKey: todayKey, dedupKey: eveningKey };
  }
  const morningKey = `morning:${yesterdayKey}`;
  if (curMin >= toMinutes(schedule.morningTime) && !alreadySentFn(morningKey)) {
    return { reportType: 'morning', dateKey: yesterdayKey, dedupKey: morningKey };
  }
  return null;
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

  return {
    reportType,
    dateKey: reportDateKey,
    dataAsOf: new Date(options.now || Date.now()).toISOString(),
    timeZone: 'Africa/Cairo',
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

  let backing = store
    ? store.getState().agent
    : { agents: {}, approvals: {}, auditLog: [] };

  let agents = backing.agents || {};
  let approvals = backing.approvals || {};
  let auditLog = backing.auditLog || [];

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
    rebuildKeyIndex();
  };

  const flush = () => {
    if (!store) return;
    backing.agents = agents;
    backing.approvals = approvals;
    backing.auditLog = auditLog;
    store.save();
  };

  const recordAudit = (entry) => {
    auditLog.push({
      id: `ag_audit_${auditLog.length + 1}`,
      at: new Date(nowFn()).toISOString(),
      ...entry,
      detail: redactSecrets(entry.detail || '', Array.from(knownRawSecrets)),
    });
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
    agents[cleanId] = agent;
    keyIndex.set(keyHash, cleanId);
    recordAudit({ agentId: cleanId, action: 'agent_registered', detail: `scopes:${agent.scopes.join(',')}` });
    flush();

    return {
      agent: { id: agent.id, name: agent.name, role: agent.role, scopes: agent.scopes, active: agent.active },
      apiKey: rawKey,
    };
  };

  const revokeAgentKey = (agentId, actor = 'owner') => {
    const agent = agents[agentId];
    if (!agent) return { ok: false, error: 'الوكيل غير موجود' };
    agent.active = false;
    agent.revokedAt = new Date(nowFn()).toISOString();
    keyIndex.delete(agent.keyHash);
    recordAudit({ agentId, action: 'key_revoked', actor, detail: 'immediate revocation' });
    flush();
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

  const readDailyReport = (rawKey, dataset, opts = {}) => {
    const auth = authenticate(rawKey);
    if (!auth.ok) return auth;
    const includeCostsProfit = auth.agent.scopes.includes('costs_profit');
    const includeCustomerPii = auth.agent.scopes.includes('customer_pii');
    const full = buildDailyReport(dataset, { ...opts, includeCostsProfit, includeCustomerPii });
    const scoped = filterReportByScopes(full, auth.agent.scopes);
    recordAudit({
      agentId: auth.agent.id,
      action: 'read_daily_report',
      detail: `date:${full.dateKey} scopes:${auth.agent.scopes.join(',')} costs:${includeCostsProfit} pii:${includeCustomerPii}`,
    });
    flush();
    return { ok: true, report: scoped };
  };

  const requestApproval = (rawKey, payload = {}) => {
    const auth = authenticate(rawKey);
    if (!auth.ok) return auth;
    const actionType = String(payload.actionType || 'unknown').trim();
    const targetPhone = String(payload.targetPhone || payload.payload?.to || '').replace(/\D+/g, '');
    const templateKey = String(payload.templateKey || payload.payload?.templateKey || '').trim();
    const rawContent = String(
      payload.contentToApprove ??
        payload.payload?.text ??
        (Array.isArray(payload.payload?.templateParams) ? payload.payload.templateParams.join('|') : '')
    ).trim();

    // Strict binding at creation: WhatsApp send approvals MUST include phone + content (+ templateKey for templates)
    if (['send_template', 'send_text', 'send_whatsapp', 'draft_whatsapp_reply'].includes(actionType)) {
      if (!targetPhone) {
        return { ok: false, status: 400, error: 'رقم المستلم (targetPhone) إجباري لطلب موافقة الإرسال.' };
      }
      if (actionType === 'send_template' && !templateKey) {
        return { ok: false, status: 400, error: 'اسم القالب (templateKey) إجباري لطلب موافقة إرسال قالب.' };
      }
      if (!rawContent) {
        return { ok: false, status: 400, error: 'المحتوى المراد اعتماده (contentToApprove) إجباري ولا يقبل فارغاً.' };
      }
    }

    const id = `apr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      id,
      requestedByAgentId: auth.agent.id,
      requestedByName: auth.agent.name,
      actionType,
      targetPhone,
      templateKey,
      contentHash: rawContent ? hashKey(rawContent) : '',
      previewText: redactSecrets(String(payload.previewText || rawContent), Array.from(knownRawSecrets)),
      impactSummary: String(payload.impactSummary || ''),
      payload: payload.payload || {},
      status: 'pending',
      requestedAt: new Date(nowFn()).toISOString(),
      decidedBy: '',
      decidedAt: '',
      decisionNote: '',
      consumedAt: '',
      consumedMessageId: '',
      executionResult: '',
    };
    approvals[id] = record;
    recordAudit({ agentId: auth.agent.id, action: 'approval_requested', detail: `${id}:${record.actionType}` });
    flush();
    return { ok: true, approval: record };
  };

  const decideApproval = (approvalId, { decision, decidedBy = 'owner', note = '' }, executor) => {
    const record = approvals[approvalId];
    if (!record) return { ok: false, status: 404, error: 'طلب الموافقة غير موجود' };
    if (record.status !== 'pending') {
      return { ok: false, status: 409, error: 'تم البت في هذا الطلب مسبقاً' };
    }
    record.decidedBy = String(decidedBy);
    record.decidedAt = new Date(nowFn()).toISOString();
    record.decisionNote = String(note || '');

    if (decision === 'reject') {
      record.status = 'rejected';
      recordAudit({ agentId: record.requestedByAgentId, action: 'approval_rejected', actor: decidedBy, detail: approvalId });
      flush();
      return { ok: true, approval: record };
    }

    if (decision === 'approve') {
      record.status = 'approved';
      if (typeof executor === 'function') {
        const res = executor(record);
        record.status = res?.ok === false ? 'approved' : 'executed';
        record.executionResult = res?.ok === false ? String(res.error || 'failed') : 'ok';
      }
      recordAudit({
        agentId: record.requestedByAgentId,
        action: 'approval_approved',
        actor: decidedBy,
        detail: `${approvalId}:${record.executionResult || 'recorded'}`,
      });
      flush();
      return { ok: true, approval: record };
    }

    return { ok: false, status: 400, error: 'قرار غير صالح' };
  };

  /**
   * STRICT verification: refuses empty targetPhone, empty contentHash, or mismatched templateKey.
   */
  const verifyApprovalRecord = (approvalId, ctx = null) => {
    const record = approvalId ? approvals[approvalId] : null;
    if (!record || record.status !== 'approved' || !record.decidedBy || record.consumedAt) {
      return false;
    }
    if (ctx) {
      const reqPhone = String(ctx.phone || '').replace(/\D+/g, '');
      const reqTemplate = String(ctx.templateKey || '').trim();
      const reqContent = String(ctx.content ?? '').trim();

      if (!record.targetPhone || !reqPhone || record.targetPhone !== reqPhone) return false;
      if (record.templateKey !== reqTemplate) return false;
      if (!record.contentHash || !reqContent) return false;
      if (record.contentHash !== hashKey(reqContent)) return false;
    }
    return true;
  };

  /**
   * Consumes an approval record immediately upon successful execution so it can NEVER be replayed.
   */
  const consumeApprovalRecord = (approvalId, messageId = '') => {
    const record = approvalId ? approvals[approvalId] : null;
    if (!record || record.status !== 'approved' || record.consumedAt) return false;
    record.status = 'executed';
    record.consumedAt = new Date(nowFn()).toISOString();
    record.consumedMessageId = String(messageId || '');
    record.executionResult = 'ok';
    recordAudit({
      agentId: record.requestedByAgentId,
      action: 'approval_consumed',
      detail: `${approvalId}:${messageId || 'executed'}`,
    });
    flush();
    return true;
  };

  const executeWithApproval = (rawKey, approvalId, executor) => {
    const auth = authenticate(rawKey);
    if (!auth.ok) return auth;
    const record = approvalId ? approvals[approvalId] : null;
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
        error: 'مرفوض: لا يستطيع الوكيل تعديل أو حذف أو إرسال أي شيء دون موافقة صريحة مسجلة وغير مستهلكة من المالك.',
      };
    }
    const res = typeof executor === 'function' ? executor(record) : { ok: true };
    record.status = 'executed';
    record.consumedAt = new Date(nowFn()).toISOString();
    record.executionResult = res?.ok === false ? String(res.error || 'failed') : 'ok';
    recordAudit({ agentId: auth.agent.id, action: 'write_executed_approved', detail: approvalId });
    flush();
    return { ok: true, result: res };
  };

  return {
    reload,
    registerAgent,
    revokeAgentKey,
    authenticate,
    readDailyReport,
    requestApproval,
    decideApproval,
    verifyApprovalRecord,
    consumeApprovalRecord,
    executeWithApproval,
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
    getApprovals: () => Object.values(approvals),
    getAuditLog: () => [...auditLog],
  };
}
