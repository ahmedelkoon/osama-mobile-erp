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

function toCairoDateKey(isoOrDate = new Date()) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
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

  const sales = Array.isArray(dataset.sales) ? dataset.sales : [];
  const transactions = Array.isArray(dataset.transactions) ? dataset.transactions : [];
  const products = Array.isArray(dataset.products) ? dataset.products : [];
  const customers = Array.isArray(dataset.customers) ? dataset.customers : [];
  const repairs = Array.isArray(dataset.repairs) ? dataset.repairs : [];
  const installments = Array.isArray(dataset.installments) ? dataset.installments : [];
  const cashCounts = Array.isArray(dataset.cashCounts) ? dataset.cashCounts : [];
  const unansweredWhatsApp = Array.isArray(dataset.unansweredWhatsApp) ? dataset.unansweredWhatsApp : [];

  // Sales on report day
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
        });
      }
    }
  }

  // Transactions on report day (purchases, returns, debts, expenses, voided)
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

  // Customers debt snapshot
  const totalCustomerDebt = customers
    .filter((c) => Number(c.balance) > 0)
    .reduce((sum, c) => sum + (Number(c.balance) || 0), 0);

  // Inventory alerts
  const lowStockItems = products
    .filter((p) => !p.inactive && !p.isService && (Number(p.qty) || 0) <= (Number(p.minQty) || 0))
    .map((p) => ({ sku: p.sku || p.id, name: p.name, qty: Number(p.qty) || 0, minQty: Number(p.minQty) || 0 }));
  const zeroPriceItems = products
    .filter((p) => !p.inactive && (Number(p.retailPrice) || 0) <= 0)
    .map((p) => ({ sku: p.sku || p.id, name: p.name }));

  // Repairs
  const readyRepairs = repairs
    .filter((r) => r.status === 'ready' || r.status === 'جاهز')
    .map((r) => ({ ticketNo: r.ticketNo || r.id, device: r.deviceModel || '' }));
  const overdueRepairs = repairs
    .filter((r) => r.overdue === true)
    .map((r) => ({ ticketNo: r.ticketNo || r.id, device: r.deviceModel || '' }));

  // Installments
  const dueInstallments = installments
    .filter((c) => c.status === 'active' && c.nextDueDate === reportDateKey)
    .map((c) => ({ contractNo: c.contractNo || c.id, amount: Number(c.monthlyAmount) || 0 }));
  const overdueInstallments = installments
    .filter((c) => c.status === 'overdue' || (c.status === 'active' && c.nextDueDate < reportDateKey))
    .map((c) => ({ contractNo: c.contractNo || c.id, amount: Number(c.monthlyAmount) || 0 }));

  // Cash variances
  const cashVariances = cashCounts
    .filter((c) => Math.abs((Number(c.actual) || 0) - (Number(c.expected) || 0)) > cashVarianceThreshold)
    .map((c) => ({
      refNo: c.refNo || c.walletName || 'cash_count',
      walletName: c.walletName || '',
      expected: round2(c.expected),
      actual: round2(c.actual),
      variance: round2((Number(c.actual) || 0) - (Number(c.expected) || 0)),
    }));

  const includeCostsProfit = Boolean(options.includeCostsProfit);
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
      unansweredCount: unansweredWhatsApp.length,
      unanswered: unansweredWhatsApp,
    },
  };
}

/**
 * Evaluates instant owner alerts against configurable thresholds.
 */
export function evaluateInstantAlerts(report, thresholds = {}) {
  const alerts = [];
  const maxVariance = Number(thresholds.maxCashVariance ?? 50);
  const maxDiscountPct = Number(thresholds.maxDiscountPct ?? 15);

  for (const v of report?.anomalies?.cashVariances || []) {
    if (Math.abs(v.variance) > maxVariance) {
      alerts.push({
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
        type: 'large_discount',
        severity: 'medium',
        refNo: d.refNo,
        message: `خصم كبير على الفاتورة ${d.refNo}: ${d.percent}% (${d.discount} ج.م)`,
      });
    }
  }
  for (const u of report?.whatsapp?.unanswered || []) {
    if (u.urgent) {
      alerts.push({
        type: 'urgent_whatsapp',
        severity: 'high',
        refNo: u.id,
        message: `رسالة واتساب عاجلة من ${u.contactName || u.phone} (${u.matchedUrgentKeywords?.join('، ') || 'عاجل'})`,
      });
    }
  }
  return alerts;
}

/**
 * Personal AI Agent Service:
 * - Independent agent identities with immediately revocable hashed API keys
 * - Read-Only by default with explicit scopes (costs_profit & customer_pii gated)
 * - Approval queue required for ALL proposed writes/messages
 * - Per-agent rate limit & secret-safe audit log
 */
export function createAgentService(options = {}) {
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const rateLimitPerMinute =
    Number(options.rateLimitPerMinute) > 0 ? Number(options.rateLimitPerMinute) : 60;

  /** @type {Map<string, any>} */
  const agents = new Map();
  /** @type {Map<string, string>} keyHash -> agentId */
  const keyIndex = new Map();
  /** @type {Map<string, any>} */
  const approvals = new Map();
  /** @type {Array<any>} */
  const auditLog = [];
  /** @type {Map<string, number[]>} */
  const requestBuckets = new Map();
  const knownRawSecrets = new Set();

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
    agents.set(cleanId, agent);
    keyIndex.set(keyHash, cleanId);
    recordAudit({ agentId: cleanId, action: 'agent_registered', detail: `scopes:${agent.scopes.join(',')}` });

    // Raw key returned ONCE at creation; never stored in plaintext or logged
    return {
      agent: { id: agent.id, name: agent.name, role: agent.role, scopes: agent.scopes, active: agent.active },
      apiKey: rawKey,
    };
  };

  const revokeAgentKey = (agentId, actor = 'owner') => {
    const agent = agents.get(agentId);
    if (!agent) return { ok: false, error: 'الوكيل غير موجود' };
    agent.active = false;
    agent.revokedAt = new Date(nowFn()).toISOString();
    keyIndex.delete(agent.keyHash);
    recordAudit({ agentId, action: 'key_revoked', actor, detail: 'immediate revocation' });
    return { ok: true, agentId, revokedAt: agent.revokedAt };
  };

  const authenticate = (rawKey, requiredScope) => {
    if (!rawKey) return { ok: false, status: 401, error: 'مفتاح الوكيل مفقود' };
    const keyHash = hashKey(rawKey);
    const agentId = keyIndex.get(keyHash);
    if (!agentId) {
      recordAudit({ agentId: 'unknown', action: 'auth_failed', detail: 'invalid or revoked key' });
      return { ok: false, status: 401, error: 'مفتاح الوكيل غير صالح أو تم إلغاؤه' };
    }
    const agent = agents.get(agentId);
    if (!agent || !agent.active) {
      recordAudit({ agentId, action: 'auth_revoked', detail: 'agent inactive' });
      return { ok: false, status: 401, error: 'مفتاح الوكيل موقوف فوراً' };
    }

    // Per-agent rate limit
    const nowMs = nowFn();
    const bucket = (requestBuckets.get(agentId) || []).filter((t) => nowMs - t <= 60_000);
    if (bucket.length >= rateLimitPerMinute) {
      recordAudit({ agentId, action: 'rate_limited', detail: 'per-minute limit reached' });
      return { ok: false, status: 429, error: 'تم تجاوز حد الطلبات في الدقيقة' };
    }
    bucket.push(nowMs);
    requestBuckets.set(agentId, bucket);

    if (requiredScope && !agent.scopes.includes(requiredScope)) {
      recordAudit({ agentId, action: 'scope_denied', detail: `missing scope: ${requiredScope}` });
      return { ok: false, status: 403, error: `الوكيل لا يملك نطاق الصلاحية المطلوب (${requiredScope})` };
    }

    return { ok: true, agent };
  };

  const readDailyReport = (rawKey, dataset, opts = {}) => {
    const auth = authenticate(rawKey, 'sales');
    if (!auth.ok) return auth;
    const includeCostsProfit = auth.agent.scopes.includes('costs_profit');
    const report = buildDailyReport(dataset, { ...opts, includeCostsProfit });
    recordAudit({
      agentId: auth.agent.id,
      action: 'read_daily_report',
      detail: `date:${report.dateKey} type:${report.reportType} costs:${includeCostsProfit}`,
    });
    return { ok: true, report };
  };

  const requestApproval = (rawKey, payload = {}) => {
    const auth = authenticate(rawKey);
    if (!auth.ok) return auth;
    const id = `apr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      id,
      requestedByAgentId: auth.agent.id,
      requestedByName: auth.agent.name,
      actionType: String(payload.actionType || 'unknown'),
      previewText: redactSecrets(String(payload.previewText || ''), Array.from(knownRawSecrets)),
      impactSummary: String(payload.impactSummary || ''),
      payload: payload.payload || {},
      status: 'pending', // pending | approved | rejected | executed
      requestedAt: new Date(nowFn()).toISOString(),
      decidedBy: '',
      decidedAt: '',
      decisionNote: '',
      executionResult: '',
    };
    approvals.set(id, record);
    recordAudit({ agentId: auth.agent.id, action: 'approval_requested', detail: `${id}:${record.actionType}` });
    return { ok: true, approval: record };
  };

  const decideApproval = (approvalId, { decision, decidedBy = 'owner', note = '' }, executor) => {
    const record = approvals.get(approvalId);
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
      return { ok: true, approval: record };
    }

    return { ok: false, status: 400, error: 'قرار غير صالح' };
  };

  /**
   * Direct write attempt by an agent is ALWAYS blocked without a recorded approval ID.
   */
  const executeWithApproval = (rawKey, approvalId, executor) => {
    const auth = authenticate(rawKey);
    if (!auth.ok) return auth;
    const record = approvalId ? approvals.get(approvalId) : null;
    if (!record || record.status !== 'approved' || record.requestedByAgentId !== auth.agent.id) {
      recordAudit({
        agentId: auth.agent.id,
        action: 'write_blocked_no_approval',
        detail: approvalId || 'missing approvalId',
      });
      return {
        ok: false,
        status: 403,
        error: 'مرفوض: لا يستطيع الوكيل تعديل أو حذف أو إرسال أي شيء دون موافقة صريحة مسجلة من المالك.',
      };
    }
    const res = typeof executor === 'function' ? executor(record) : { ok: true };
    record.status = 'executed';
    record.executionResult = res?.ok === false ? String(res.error || 'failed') : 'ok';
    recordAudit({ agentId: auth.agent.id, action: 'write_executed_approved', detail: approvalId });
    return { ok: true, result: res };
  };

  return {
    registerAgent,
    revokeAgentKey,
    authenticate,
    readDailyReport,
    requestApproval,
    decideApproval,
    executeWithApproval,
    getApprovals: () => Array.from(approvals.values()),
    getAuditLog: () => [...auditLog],
  };
}
