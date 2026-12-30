import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createWhatsAppService,
  verifyWebhookSignature,
  handleWebhookVerify,
  redactSecrets,
} from '../server/whatsappService.js';
import {
  createAgentService,
  buildDailyReport,
  evaluateInstantAlerts,
} from '../server/agentService.js';

function makeInboundWebhook({ id, from, name = 'عميل تجريبي', text, timestampSec }) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [{ wa_id: from, profile: { name } }],
              messages: [
                {
                  id,
                  from,
                  timestamp: String(timestampSec),
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

test('1. Webhook signature verification & idempotency (re-send never duplicates)', () => {
  const appSecret = 'test_secret_123';
  const raw = JSON.stringify({ hello: 'world' });
  const validSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(raw, 'utf8').digest('hex');

  assert.equal(verifyWebhookSignature(raw, validSig, appSecret), true);
  assert.equal(verifyWebhookSignature(raw, 'sha256=deadbeef', appSecret), false);
  assert.equal(handleWebhookVerify({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': '999' }, 'vt').body, '999');

  const nowMs = Date.parse('2026-12-30T10:00:00Z');
  const wa = createWhatsAppService({ now: () => nowMs });
  const payload = makeInboundWebhook({
    id: 'wamid.TEST.001',
    from: '201001112233',
    text: 'السلام عليكم، عايز أعرف سعر الشاشة',
    timestampSec: Math.floor(nowMs / 1000),
  });

  const first = wa.ingestWebhook(payload);
  assert.equal(first.ingestedMessages, 1);
  assert.equal(first.duplicateMessages, 0);

  const retry = wa.ingestWebhook(payload);
  assert.equal(retry.ingestedMessages, 0);
  assert.equal(retry.duplicateMessages, 1);

  const convs = wa.getConversations();
  assert.equal(convs.length, 1);
  assert.equal(convs[0].messages.length, 1);
});

test('2. 24-hour window gate: free text blocked outside 24h, allowed inside 24h, template allowed outside 24h', () => {
  const baseMs = Date.parse('2026-12-30T12:00:00Z');
  let clock = baseMs;
  const wa = createWhatsAppService({ now: () => clock, dryRun: true });

  // No prior inbound => outside 24h window
  const blocked = wa.sendMessage({ to: '201009998877', text: 'مرحباً', approved: true });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'OUTSIDE_24H_WINDOW');

  // Approved pre-approved template works outside 24h window in dry-run
  const tpl = wa.sendMessage({
    to: '201009998877',
    templateKey: 'repair_ready',
    templateParams: ['R-100', 'iPhone 13'],
  });
  assert.equal(tpl.ok, true);
  assert.equal(tpl.dryRun, true);
  assert.equal(tpl.mode, 'template');

  // Customer replies now => opens 24h window
  wa.ingestWebhook(
    makeInboundWebhook({
      id: 'wamid.IN.002',
      from: '201009998877',
      text: 'تمام هاجي استلمه',
      timestampSec: Math.floor(clock / 1000),
    })
  );

  // Inside 24h window: free text succeeds (with explicit approval)
  const freeIn = wa.sendMessage({
    to: '201009998877',
    text: 'نورنا في أي وقت!',
    approved: true,
    actor: 'owner',
  });
  assert.equal(freeIn.ok, true);
  assert.equal(freeIn.mode, 'free_text');

  // Advance clock by 25 hours => window expired again
  clock = baseMs + 25 * 60 * 60 * 1000;
  const freeOut = wa.sendMessage({
    to: '201009998877',
    text: 'متابعة',
    approved: true,
    actor: 'owner',
  });
  assert.equal(freeOut.ok, false);
  assert.equal(freeOut.code, 'OUTSIDE_24H_WINDOW');
});

test('3. Daily report matches invoices, wallets, debts, returns, inventory, and anomalies digit-for-digit', () => {
  const dataset = {
    sales: [
      {
        invoiceNo: 'INV-1',
        createdAt: '2026-12-30T09:00:00Z', // Cairo 11:00
        status: 'completed',
        subtotal: 1000,
        discount: 200, // 20% -> large discount alert
        total: 800,
        costTotal: 500,
        profit: 300,
        paidAmount: 500,
        walletName: 'خزينة المحل',
      },
      {
        invoiceNo: 'INV-2',
        createdAt: '2026-12-30T10:00:00Z',
        status: 'completed',
        subtotal: 200,
        discount: 0,
        total: 200,
        costTotal: 120,
        profit: 80,
        paidAmount: 200,
        walletName: 'فودافون كاش',
      },
      {
        invoiceNo: 'INV-PREV',
        createdAt: '2026-12-29T10:00:00Z',
        status: 'completed',
        subtotal: 600,
        discount: 0,
        total: 600,
        costTotal: 400,
        profit: 200,
        paidAmount: 600,
        walletName: 'خزينة المحل',
      },
    ],
    transactions: [
      { refNo: 'PUR-1', type: 'purchase', direction: 'out', amount: 150, invoiceTotal: 400, walletName: 'خزينة المحل', createdAt: '2026-12-30T11:00:00Z' },
      { refNo: 'SRET-1', type: 'sale', direction: 'out', amount: 100, invoiceTotal: 100, walletName: 'خزينة المحل', createdAt: '2026-12-30T12:00:00Z' },
      { refNo: 'PAY-1', type: 'debt_payment', direction: 'in', amount: 250, walletName: 'فودافون كاش', createdAt: '2026-12-30T12:30:00Z' },
      { refNo: 'EXP-1', type: 'expense', direction: 'out', amount: 75, walletName: 'خزينة المحل', createdAt: '2026-12-30T13:00:00Z' },
    ],
    customers: [
      { id: 'c1', balance: 300 },
      { id: 'c2', balance: 150 },
      { id: 's1', balance: -500 },
    ],
    products: [
      { sku: 'P1', name: 'شاشة', qty: 1, minQty: 2, retailPrice: 500, isService: false, inactive: false },
      { sku: 'P2', name: 'كابل', qty: 10, minQty: 2, retailPrice: 0, isService: false, inactive: false },
    ],
    repairs: [{ ticketNo: 'R-1', deviceModel: 'A54', status: 'ready', overdue: true }],
    installments: [
      { contractNo: 'INS-1', status: 'active', nextDueDate: '2026-12-30', monthlyAmount: 500 },
      { contractNo: 'INS-2', status: 'overdue', nextDueDate: '2026-12-20', monthlyAmount: 400 },
    ],
    cashCounts: [{ refNo: 'CC-1', walletName: 'خزينة المحل', expected: 1000, actual: 900 }],
    unansweredWhatsApp: [],
  };

  const report = buildDailyReport(dataset, {
    dateKey: '2026-12-30',
    reportType: 'evening',
    includeCostsProfit: true,
    largeDiscountThresholdPct: 15,
  });

  assert.equal(report.sales.count, 2);
  assert.equal(report.sales.total, 1000);
  assert.equal(report.sales.averageInvoice, 500);
  assert.equal(report.sales.cash, 700);
  assert.equal(report.sales.credit, 300);
  assert.equal(report.sales.byWallet['خزينة المحل'], 500);
  assert.equal(report.sales.byWallet['فودافون كاش'], 200);
  assert.equal(report.sales.costTotal, 620);
  assert.equal(report.sales.profit, 380);
  assert.equal(report.comparison.previousDaySales, 600);
  assert.equal(report.comparison.deltaVsPreviousDay, 400);
  assert.equal(report.purchases.total, 400);
  assert.equal(report.returns.salesReturnsTotal, 100);
  assert.equal(report.debts.paidToday, 250);
  assert.equal(report.debts.totalOutstandingCustomerDebt, 450);
  assert.equal(report.treasury.expensesTotal, 75);
  assert.equal(report.inventory.lowStockCount, 1);
  assert.equal(report.inventory.zeroPriceCount, 1);
  assert.equal(report.repairs.readyCount, 1);
  assert.equal(report.repairs.overdueCount, 1);
  assert.equal(report.installments.dueTodayCount, 1);
  assert.equal(report.installments.overdueCount, 1);
  assert.equal(report.anomalies.largeDiscounts.length, 1);
  assert.equal(report.anomalies.cashVariances[0].variance, -100);
});

test('4. Agent cannot write/send without approval, scopes gate costs_profit, and key revoke stops access immediately', () => {
  const ag = createAgentService();
  const { agent, apiKey } = ag.registerAgent({ name: 'وكيل التقارير', scopes: ['sales', 'inventory'] });

  // Sensitive scope NOT granted => costTotal/profit omitted
  const readRes = ag.readDailyReport(apiKey, { sales: [{ invoiceNo: 'INV-1', createdAt: '2026-12-30T10:00:00Z', status: 'completed', total: 500, costTotal: 300, profit: 200, paidAmount: 500 }] }, { dateKey: '2026-12-30' });
  assert.equal(readRes.ok, true);
  assert.equal('costTotal' in readRes.report.sales, false);
  assert.equal('profit' in readRes.report.sales, false);

  // Direct write without approval is blocked
  const blocked = ag.executeWithApproval(apiKey, '', () => ({ ok: true }));
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 403);

  // Request approval, approve explicitly, then execute succeeds
  const req = ag.requestApproval(apiKey, {
    actionType: 'draft_whatsapp_reply',
    previewText: 'تم حجز الشاشة لحضرتك.',
    impactSummary: 'إرسال رد واحد للعميل',
  });
  assert.equal(req.ok, true);
  assert.equal(req.approval.status, 'pending');

  const dec = ag.decideApproval(req.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  assert.equal(dec.ok, true);
  assert.equal(dec.approval.status, 'approved');

  const exec = ag.executeWithApproval(apiKey, req.approval.id, () => ({ ok: true }));
  assert.equal(exec.ok, true);

  // Revoke key => immediate denial
  const rev = ag.revokeAgentKey(agent.id, 'ahmed');
  assert.equal(rev.ok, true);
  const afterRevoke = ag.authenticate(apiKey, 'sales');
  assert.equal(afterRevoke.ok, false);
  assert.equal(afterRevoke.status, 401);
});

test('5. No WhatsApp token or agent API key ever appears in responses, reports, or audit logs', () => {
  const ag = createAgentService();
  const fakeMetaToken = 'EAAxxxxxxxxxxxxxxxx1234567890';
  const { apiKey } = ag.registerAgent({ name: 'وكيل', scopes: ['sales'] });

  const req = ag.requestApproval(apiKey, {
    actionType: 'test',
    previewText: `Token leak test: Bearer ${fakeMetaToken} and ${apiKey}`,
    impactSummary: 'اختبار إخفاء الأسرار',
  });
  assert.equal(req.approval.previewText.includes(fakeMetaToken), false);
  assert.equal(req.approval.previewText.includes(apiKey), false);

  const auditJson = JSON.stringify(ag.getAuditLog());
  assert.equal(auditJson.includes(fakeMetaToken), false);
  assert.equal(auditJson.includes(apiKey), false);

  assert.equal(redactSecrets(`Bearer ${fakeMetaToken}`).includes(fakeMetaToken), false);
});

test('6. Unanswered WhatsApp message appears in report & instant alerts fire above owner thresholds', () => {
  const startMs = Date.parse('2026-12-30T10:00:00Z');
  const wa = createWhatsAppService({
    now: () => startMs + 45 * 60 * 1000, // 45 minutes later
    unansweredMinutesThreshold: 30,
    urgentKeywords: ['عاجل', 'شكوى'],
  });

  wa.ingestWebhook(
    makeInboundWebhook({
      id: 'wamid.URG.1',
      from: '201055556666',
      name: 'عميل مستعجل',
      text: 'عاجل جهازي فيه مشكلة في الشاشة',
      timestampSec: Math.floor(startMs / 1000),
    })
  );

  const unanswered = wa.getUnansweredConversations();
  assert.equal(unanswered.length, 1);
  assert.equal(unanswered[0].urgent, true);
  assert.equal(unanswered[0].waitMinutes, 45);

  const report = buildDailyReport(
    {
      unansweredWhatsApp: unanswered,
      cashCounts: [{ refNo: 'CC-1', walletName: 'خزينة المحل', expected: 1000, actual: 850 }],
      sales: [
        { invoiceNo: 'INV-BIG', createdAt: '2026-12-30T10:00:00Z', status: 'completed', subtotal: 1000, discount: 250, total: 750, paidAmount: 750 },
      ],
    },
    { dateKey: '2026-12-30', largeDiscountThresholdPct: 15 }
  );

  assert.equal(report.whatsapp.unansweredCount, 1);
  const alerts = evaluateInstantAlerts(report, { maxCashVariance: 50, maxDiscountPct: 20 });
  assert.equal(alerts.some((a) => a.type === 'urgent_whatsapp'), true);
  assert.equal(alerts.some((a) => a.type === 'cash_variance'), true);
  assert.equal(alerts.some((a) => a.type === 'large_discount'), true);

  // Simulate owner report send failure => fallback saved in ownerFallbackReports
  const fail = wa.sendMessage({
    to: '201080130059',
    templateKey: 'owner_evening_report',
    templateParams: ['2026-12-30', '750'],
    isOwnerReport: true,
    simulateFailure: true,
  });
  assert.equal(fail.ok, false);
  assert.equal(fail.fallbackSaved, true);
  assert.equal(wa.getOwnerFallbackReports().length, 1);
});
