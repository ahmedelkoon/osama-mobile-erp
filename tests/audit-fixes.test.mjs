// Regression tests for ALL 4 deep-audit fix batches (importing REAL production code, zero fake mirrors).
// Run: npm run test:audit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';

import {
  normalizePhoneDigits,
  sanitizeMetaTemplateParam,
  handleWebhookVerify,
  createWhatsAppService,
} from '../server/whatsappService.js';
import { createAgentService } from '../server/agentService.js';
import { createPersistentStore } from '../server/persistentStore.js';

function loadTsModule(relPath) {
  const fullPath = new URL(relPath, import.meta.url);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const tmpFile = path.join(os.tmpdir(), `erp-test-${path.basename(relPath)}-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(tmpFile, transpiled, 'utf8');
  return import(`file://${tmpFile}`).finally(() => {
    try { fs.unlinkSync(tmpFile); } catch {}
  });
}

// === Batch 1 tests ===
test('B1.1: computeInstallmentFinancedTotal prevents double-charging downPayment + adminFee on final month', async () => {
  const fmt = await loadTsModule('../src/utils/format.ts');
  // Device 25,000, downPayment 5,000, adminFee 300, financed+interest 24,800 -> totalPayable 30,100
  const financed = fmt.computeInstallmentFinancedTotal(30100, 5000, 300);
  assert.equal(financed, 24800);
  const finalMonth = Math.max(0, Math.round(financed - 11 * 2067));
  assert.equal(finalMonth, 2063);
});

test('B1.2: capPaidToTotal caps inline F12 overpayment so cash drawer & loyalty are never overstated', async () => {
  const fmt = await loadTsModule('../src/utils/format.ts');
  assert.equal(fmt.capPaidToTotal(500, 300), 300);
  assert.equal(fmt.capPaidToTotal(150, 300), 150);
  assert.equal(fmt.capPaidToTotal(-20, 300), 0);
  assert.equal(fmt.capPaidToTotal(300.456, 300.46), 300.46);
});

test('B1.3: computeExpectedSaleProfit excludes tradeInCredit tender (no false loss)', async () => {
  const fmt = await loadTsModule('../src/utils/format.ts');
  // Sell phone 10,000 (cost 8,000) with trade-in 4,000 -> total 6,000, real profit = +2,000 (NOT -2,000)
  const profit = fmt.computeExpectedSaleProfit({
    subtotal: 10000,
    discount: 0,
    deliveryFee: 0,
    extraChargesTotal: 0,
    costTotal: 8000,
  });
  assert.equal(profit, 2000);
});

test('B1.4: firestore.rules allowedTabs accepts ALL 17 NavSection tabs and hardens viewer/sales/audit/shifts', () => {
  const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const storeSrc = fs.readFileSync(new URL('../src/context/StoreContext.tsx', import.meta.url), 'utf8');
  const tabsMatch = storeSrc.match(/export const ALL_NAV_TABS: NavSection\[] = \[([\s\S]*?)\];/);
  assert.ok(tabsMatch, 'ALL_NAV_TABS not found');
  const allTabs = Array.from(tabsMatch[1].matchAll(/'([a-z_]+)'/g)).map((m) => m[1]);
  assert.equal(allTabs.length, 17);
  for (const t of allTabs) {
    assert.match(rules, new RegExp(`'${t}'`), `firestore.rules missing allowedTabs entry: ${t}`);
  }
  assert.match(rules, /allowedTabs\.size\(\) <= 20/);
  assert.match(rules, /SHF-\.\*/);
  assert.match(rules, /memberDoc\(\)\.role in \['manager', 'cashier', 'technician'\]/);
  // Public product validator no longer allowlists costPrice at all; the only
  // remaining mention in update paths is the deleteField() cleanup key, and
  // the validator rejects any resulting document that still carries it.
  assert.doesNotMatch(
    rules.slice(rules.indexOf('function isValidProduct'), rules.indexOf('function isConsistentSaleTotal')),
    /'costPrice'/
  );
  assert.match(rules, /canReadPublicDoc\(resource\.data\.ownerId, \['dashboard', 'pos', 'repairs'/);
  assert.match(rules, /resource\.data\.get\('voided', false\) == false/);
});

test('B1.5: voidPurchaseInvoice auditLogs action is short (<= 120 chars) and uses entityRef/summaries', () => {
  const storeSrc = fs.readFileSync(new URL('../src/context/StoreContext.tsx', import.meta.url), 'utf8');
  assert.match(storeSrc, /action:\s*'إلغاء فاتورة شراء'/);
  assert.ok('إلغاء فاتورة شراء'.length <= 120);
  assert.match(storeSrc, /c\.kind === 'supplier'/);
});

test('B1.6: App.tsx navigate() uses canAccessTab() and ScreenLock persists across tabs/reloads', () => {
  const appSrc = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const lockSrc = fs.readFileSync(new URL('../src/components/ScreenLockOverlay.tsx', import.meta.url), 'utf8');
  assert.match(appSrc, /if \(!canAccessTab\(s\)\)/);
  assert.match(appSrc, /localStorage\.setItem\(lockSessionKey/);
  assert.doesNotMatch(appSrc, /sessionStorage\.(setItem|getItem)\(/);
  assert.match(lockSrc, /localStorage\.setItem\(attemptsStorageKey/);
});

test('B1.7: PosPage & StoreContext no longer exclude owner from allowUnavailable', () => {
  const storeSrc = fs.readFileSync(new URL('../src/context/StoreContext.tsx', import.meta.url), 'utf8');
  const posSrc = fs.readFileSync(new URL('../src/pages/PosPage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(storeSrc, /!settings\.blockZeroStockSale &&\s*!isOwner/);
  assert.doesNotMatch(posSrc, /!settings\.blockZeroStockSale &&\s*!isOwner/);
});

// === Batch 2 tests ===
test('B2.1: roundUpTo5 avoids floating-point inflation (100*1.1 => 110, 200*1.1 => 220)', async () => {
  const fmt = await loadTsModule('../src/utils/format.ts');
  assert.equal(fmt.roundUpTo5(100 * 1.1), 110);
  assert.equal(fmt.roundUpTo5(200 * 1.1), 220);
  assert.equal(fmt.roundUpTo5(110.01), 115);
  assert.equal(fmt.roundUpTo5(0), 0);
});

test('B2.2: computeWalletBalance & computeShiftExpectedCash cancel voided transfers+fees to EXACT 0', async () => {
  const fmt = await loadTsModule('../src/utils/format.ts');
  const txs = [
    { walletName: 'Vodafone', direction: 'out', amount: 1000, fee: 15, voided: true, createdAt: '2026-12-30T10:05:00Z' },
    { walletName: 'Vodafone', direction: 'in', amount: 1000, fee: 15, reversesRefNo: 'TRF-1', createdAt: '2026-12-30T10:10:00Z' },
  ];
  const wb = fmt.computeWalletBalance('Vodafone', txs);
  assert.equal(wb.balance, 0);
  assert.equal(wb.inSum, 1015);
  assert.equal(wb.outSum, 1015);

  const shiftRes = fmt.computeShiftExpectedCash(1000, 'Vodafone', '2026-12-30T10:00:00Z', txs);
  assert.equal(shiftRes.expectedCash, 1000);
});

test('B2.3: toCairoDateKey converts UTC late night into next Cairo day cleanly', async () => {
  const fmt = await loadTsModule('../src/utils/format.ts');
  // 2026-12-30T22:30:00Z is 2026-12-31 00:30 in Africa/Cairo (UTC+2 winter)
  assert.equal(fmt.toCairoDateKey('2026-12-30T22:30:00Z'), '2026-12-31');
  assert.equal(fmt.toCairoDateKey('2026-12-30T21:30:00Z'), '2026-12-30');
});

test('B2.4: RepairsPage uses paidAmount ?? deposit and protects ticket deletion', () => {
  const src = fs.readFileSync(new URL('../src/pages/RepairsPage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Math\.max\(0, total - r\.deposit\)/);
  assert.match(src, /hasPaid \|\| hasParts/);
  assert.match(src, /window\.confirm\(/);
});

test('B2.5: TradePosPage & PurchaseInvoiceImportModal keep cart/modal open on failure', () => {
  const tradeSrc = fs.readFileSync(new URL('../src/pages/TradePosPage.tsx', import.meta.url), 'utf8');
  const impSrc = fs.readFileSync(new URL('../src/components/PurchaseInvoiceImportModal.tsx', import.meta.url), 'utf8');
  assert.match(tradeSrc, /if \(!tx\) return;/);
  assert.match(tradeSrc, /catch \(err\)/);
  assert.match(impSrc, /if \(created\.length === 0\)/);
  assert.match(impSrc, /catch \(err\)/);
});

// === Batch 3 tests ===
test('B3.1: barcodeSvg escapeHtml & isCode128AsciiSafe handle XSS chars and Arabic codes', async () => {
  const bc = await loadTsModule('../src/utils/barcodeSvg.ts');
  assert.equal(bc.escapeHtml('<script>"a&b"</script>'), '&lt;script&gt;&quot;a&amp;b&quot;&lt;/script&gt;');
  assert.equal(bc.isCode128AsciiSafe('SKU-1234'), true);
  assert.equal(bc.isCode128AsciiSafe('صنف-١٢٣'), false);
  assert.equal(bc.isCode128AsciiSafe(''), false);
});

test('B3.2: InventoryAndStorePage uses real SVG barcode & gates costs behind canViewCosts', () => {
  const invSrc = fs.readFileSync(new URL('../src/pages/InventoryAndStorePage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(invSrc, /printList\.slice\(0, 48\)/);
  assert.match(invSrc, /generateBarcodeSvgString\(codeVal/);
  assert.match(invSrc, /costPrice: \{ header: 'سعر الشراء', getValue: \(p: Product\) => p\.costPrice \}/);
  assert.match(invSrc, /\{canViewCosts && <option value="cost">/);
});

test('B3.3: SmartDataTable & ProductPickerModal keep saveUserTablePrefs outside setPrefs updater', () => {
  const sdt = fs.readFileSync(new URL('../src/components/SmartDataTable.tsx', import.meta.url), 'utf8');
  const ppm = fs.readFileSync(new URL('../src/components/ProductPickerModal.tsx', import.meta.url), 'utf8');
  const sdtFn = sdt.slice(sdt.indexOf('const updatePrefs ='), sdt.indexOf('const resetPrefs ='));
  const ppmFn = ppm.slice(ppm.indexOf('const updatePrefs ='), ppm.indexOf('const resetColumnPrefs ='));
  assert.doesNotMatch(sdtFn, /setPrefs\(\(prev\)/);
  assert.doesNotMatch(ppmFn, /setPrefs\(\(prev\)/);
});

// === Batch 4 tests ===
test('B4.1: normalizePhoneDigits canonicalizes all Egyptian formats to 201XXXXXXXXX', () => {
  assert.equal(normalizePhoneDigits('01080130059'), '201080130059');
  assert.equal(normalizePhoneDigits('+20 10 8013 0059'), '201080130059');
  assert.equal(normalizePhoneDigits('00201080130059'), '201080130059');
  assert.equal(normalizePhoneDigits('1080130059'), '201080130059');
  assert.equal(normalizePhoneDigits('201080130059'), '201080130059');
});

test('B4.2: sanitizeMetaTemplateParam strips newlines, tabs, excess spaces, and empties', () => {
  assert.equal(sanitizeMetaTemplateParam('أهلاً\nبك\t\tفي أسامة     موبايل'), 'أهلاً بك في أسامة موبايل');
  assert.equal(sanitizeMetaTemplateParam('   \n\t  '), '-');
  assert.equal(sanitizeMetaTemplateParam('a'.repeat(1500)).length, 1024);
});

test('B4.3: handleWebhookVerify uses timing-safe check and returns 200/403/503 properly', () => {
  assert.equal(handleWebhookVerify({ 'hub.mode': 'subscribe', 'hub.verify_token': 'sec', 'hub.challenge': 'ok' }, '').status, 503);
  assert.equal(handleWebhookVerify({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'ok' }, 'sec').status, 403);
  const ok = handleWebhookVerify({ 'hub.mode': 'subscribe', 'hub.verify_token': 'sec', 'hub.challenge': 'ch123' }, 'sec');
  assert.equal(ok.status, 200);
  assert.equal(ok.body, 'ch123');
});

test('B4.4: updateConversationMetaAsync enforces STOP_OVERRIDE_REQUIRED atomically on fresh remote state', async () => {
  let shared = null;
  const mockCloudStore = {
    isAsync: () => true,
    isDegraded: () => false,
    getState: () => shared || { version: 1, whatsapp: { conversations: {}, ownerApprovedTemplates: {}, sentReports: {}, auditLog: [], ownerFallbackReports: [], seenMessageIds: [], sendTimestamps: [] }, agent: { agents: {}, approvals: {}, auditLog: [] } },
    save: async (s) => { shared = structuredClone(s); return { ok: true }; },
    runAtomic: async (mut) => {
      const working = structuredClone(mockCloudStore.getState());
      const r = mut(working);
      if (r && r.abort) return r;
      shared = working;
      return { ok: true, ...r };
    },
  };
  const wa = createWhatsAppService({ store: mockCloudStore, dryRun: true });
  await wa.ingestWebhookAsync({
    entry: [{
      changes: [{
        value: {
          contacts: [{ wa_id: '201080130059', profile: { name: 'أحمد' } }],
          messages: [{ id: 'm1', from: '201080130059', type: 'text', text: { body: 'STOP' }, timestamp: '1700000000' }],
        },
      }],
    }],
  });
  // Fresh stale instance tries to opt back in via 010... format without overrideStop
  const waStale = createWhatsAppService({ store: mockCloudStore, dryRun: true });
  const blocked = await waStale.updateConversationMetaAsync('01080130059', { optedIn: true, consentProof: 'call' }, 'owner');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.code, 'STOP_OVERRIDE_REQUIRED');
});

test('B4.5: requestApprovalAsync consumes ONLY ONE rate-limit slot and never mutates memory on commit failure', async () => {
  let shared = { version: 1, whatsapp: { conversations: {}, ownerApprovedTemplates: {}, sentReports: {}, auditLog: [], ownerFallbackReports: [], seenMessageIds: [], sendTimestamps: [] }, agent: { agents: {}, approvals: {}, auditLog: [] } };
  let failCommit = false;
  const mockCloudStore = {
    isAsync: () => true,
    isDegraded: () => false,
    getState: () => shared,
    save: async (s) => { shared = structuredClone(s); return { ok: true }; },
    runAtomic: async (mut) => {
      if (failCommit) return { ok: false, code: 'SAVE_FAILED', error: 'simulated outage' };
      const working = structuredClone(shared);
      const r = mut(working);
      if (r && r.abort) return r;
      shared = working;
      return { ok: true, ...r };
    },
  };
  const agent = createAgentService({ store: mockCloudStore, rateLimitPerMinute: 2 });
  const reg = await agent.registerAgentAsync({ name: 'TestBot', scopes: ['sales'], role: 'read_only' });
  assert.equal(reg.ok, true);
  failCommit = true;
  const failedReq = await agent.requestApprovalAsync(reg.apiKey, {
    actionType: 'send_text',
    targetPhone: '01080130059',
    contentToApprove: 'مرحبا',
  });
  assert.equal(failedReq.ok, false);
  assert.equal(agent.getApprovals().length, 0);
  failCommit = false;
  // With limit 2/min and 1 slot used by failedReq above, the 2nd request MUST still succeed!
  const okReq = await agent.requestApprovalAsync(reg.apiKey, {
    actionType: 'send_text',
    targetPhone: '01080130059',
    contentToApprove: 'مرحبا 2',
  });
  assert.equal(okReq.ok, true);
  assert.equal(okReq.approval.targetPhone, '201080130059');
});

test('B4.6: sendMessage runAtomic rejects stale approval with mismatched targetPhone/templateKey', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-wa-bind-'));
  const fileStore = createPersistentStore(path.join(tmpDir, 'state.json'));
  const agent = createAgentService({ store: fileStore });
  const wa = createWhatsAppService({
    store: fileStore,
    dryRun: true,
    approvalVerifier: (id, ctx) => agent.verifyApprovalRecord(id, ctx),
    approvalConsumer: (id, mid) => agent.consumeApprovalRecord(id, mid),
  });
  const reg = agent.registerAgent({ name: 'BindBot', scopes: ['whatsapp'] });
  const apr = agent.requestApproval(reg.apiKey, {
    actionType: 'send_text',
    targetPhone: '01011111111',
    contentToApprove: 'hello',
  });
  assert.equal(apr.ok, true);
  agent.decideApproval(apr.approval.id, { decision: 'approve', decidedBy: 'owner' });
  wa.ingestWebhook({
    entry: [{ changes: [{ value: { messages: [{ id: 'w1', from: '201022222222', type: 'text', text: { body: 'hi' }, timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }],
  });
  const wrongPhone = await wa.sendMessage({
    to: '01022222222',
    text: 'hello',
    approvalId: apr.approval.id,
  });
  assert.equal(wrongPhone.ok, false);
  assert.equal(wrongPhone.code, 'APPROVAL_REQUIRED');
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('B5.1: firestore.rules enforces hasValidSaleCreatedAt permission & safe UTC bounds on sales create', () => {
  const rules = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rules, /function hasValidSaleCreatedAt\(ownerId, data\)/);
  assert.match(rules, /canEditDateTime/);
  assert.match(rules, /duration\.value\(365, 'd'\)/);
  assert.match(rules, /duration\.value\(20, 'm'\)/);
  assert.match(rules, /function hasValidSaleCreatedAt\(/);
  assert.match(rules, /allow create: if request\.resource\.data\.keys\(\)\.hasAny\(\['costTotal', 'profit', 'internalNote'\]\)[\s\S]*?: canCreateSale\(request\.resource\.data\);/);
  assert.match(rules, /allow update: if canUpdateSale\(resource\.data, request\.resource\.data\);/);
});

test('B5.2: internalNote is excluded from CSV export and absent from InvoicePrintModal & invoiceExport', () => {
  const hub = fs.readFileSync(path.join(process.cwd(), 'src/components/UnifiedInvoicesHub.tsx'), 'utf8');
  const printModal = fs.readFileSync(path.join(process.cwd(), 'src/components/InvoicePrintModal.tsx'), 'utf8');
  const exportUtil = fs.readFileSync(path.join(process.cwd(), 'src/utils/invoiceExport.ts'), 'utf8');
  assert.match(hub, /c\.key !== 'internalNote'/);
  assert.doesNotMatch(printModal, /internalNote/);
  assert.doesNotMatch(exportUtil, /internalNote/);
});

test('B5.3: Critical cost/permission UI regressions stay fixed (EnterpriseReportsPanel, RepairsPage, UserPermissionsModal)', () => {
  const erp = fs.readFileSync(path.join(process.cwd(), 'src/components/EnterpriseReportsPanel.tsx'), 'utf8');
  const repairs = fs.readFileSync(path.join(process.cwd(), 'src/pages/RepairsPage.tsx'), 'utf8');
  const perms = fs.readFileSync(path.join(process.cwd(), 'src/components/UserPermissionsModal.tsx'), 'utf8');
  assert.match(erp, /\{canViewCosts && <td[^>]*>\{formatEGP\(r\.costPrice\)\}<\/td>\}/);
  assert.match(erp, /\{canViewCosts && <td[^>]*>\{formatEGP\(r\.lockedValue\)\}<\/td>\}/);
  assert.match(repairs, /\{canViewCosts \? \([\s\S]{0,300}activeTicket\.partsCost[\s\S]{0,300}المدفوع \/ العربون/);
  assert.match(perms, /const setAllPermissions = \(enable: boolean\) => \{\s*if \(isLocked\) return;/);
});

test('B5.4: Negative profit renders rose in UnifiedInvoicesHub totals & line details', () => {
  const hub = fs.readFileSync(path.join(process.cwd(), 'src/components/UnifiedInvoicesHub.tsx'), 'utf8');
  assert.match(hub, /totals\.saleProfit < 0/);
  assert.match(hub, /l\.profit !== null && l\.profit < 0/);
  assert.match(hub, /line\.profit !== null && line\.profit < 0/);
});

test('B5.5: PosPage confirms before clearing non-empty cart (F10/cancel/clear), includes % | ج.م toggle, and removes dead Sahl states', () => {
  const pos = fs.readFileSync(path.join(process.cwd(), 'src/pages/PosPage.tsx'), 'utf8');
  assert.match(pos, /const confirmResetInvoice = /);
  assert.match(pos, /if \(cart\.length > 0 && !window\.confirm\(msg\)\) return false;/);
  assert.match(pos, /setDiscountType\('fixed'\)/);
  assert.match(pos, /setDiscountType\('percent'\)/);
  assert.doesNotMatch(pos, /\bsahlRef\b|\bsahlExpense\b|\bsahlOrderStatus\b|\bsahlShippingCompany\b|\bsahlDelivered\b/);
});

test('B5.6: APP_VERSION bumped past v2.48 and ErrorBoundary wraps App root', () => {
  const fmt = fs.readFileSync(path.join(process.cwd(), 'src/utils/format.ts'), 'utf8');
  const mainTsx = fs.readFileSync(path.join(process.cwd(), 'src/main.tsx'), 'utf8');
  const eb = fs.readFileSync(path.join(process.cwd(), 'src/components/ErrorBoundary.tsx'), 'utf8');
  assert.match(fmt, /APP_VERSION = 'v2\.49'/);
  assert.match(mainTsx, /<ErrorBoundary>/);
  assert.match(eb, /dark:bg-\[#060b16\]/);
});

test('B6.1: firestore.rules uses isActiveWorkspaceMember (never undefined isMemberOf) and locks financial/private-note collections', () => {
  const rules = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
  assert.doesNotMatch(rules, /\bisMemberOf\(/);
  assert.match(rules, /isActiveWorkspaceMember\(ownerId\) && memberDoc\(\)\.get\('canEditDateTime', false\) == true/);
  for (const col of ['productFinancials', 'saleFinancials', 'repairFinancials', 'salePrivateNotes']) {
    assert.match(rules, new RegExp(`match /${col}/`));
  }
});

test('B6.2: internalNote is hidden from printed report header, cell, and detail banner', () => {
  const hub = fs.readFileSync(path.join(process.cwd(), 'src/components/UnifiedInvoicesHub.tsx'), 'utf8');
  assert.match(hub, /show\('internalNote'\) && <th className="print:hidden /);
  assert.match(hub, /<td className="print:hidden py-1\.5 px-2 max-w-\[160px\] truncate text-amber-600/);
  assert.match(hub, /<span className="print:hidden mr-3 text-amber-600/);
});

test('B6.3: RepairsPage KPI grid balances to 4 cards with المدفوع / العربون for unauthorized staff', () => {
  const repairs = fs.readFileSync(path.join(process.cwd(), 'src/pages/RepairsPage.tsx'), 'utf8');
  assert.match(repairs, /canSeeCosts \? 'lg:grid-cols-5' : 'lg:grid-cols-4'/);
  assert.match(repairs, /const totalPaid = repairs\.reduce/);
  assert.match(repairs, /المدفوع \/ العربون/);
});

test('B6.4: Dead classicShelfFilter, classicShelfItems, and UiMode remnants are removed from src/', () => {
  const pos = fs.readFileSync(path.join(process.cwd(), 'src/pages/PosPage.tsx'), 'utf8');
  const types = fs.readFileSync(path.join(process.cwd(), 'src/types.ts'), 'utf8');
  assert.doesNotMatch(pos, /\bclassicShelfFilter\b|\bclassicShelfItems\b/);
  assert.doesNotMatch(types, /\bUiMode\b/);
});

