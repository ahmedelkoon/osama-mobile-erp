import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rulesTestingPath = process.env.RULES_UNIT_TESTING_MODULE || '@firebase/rules-unit-testing';
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require(rulesTestingPath);

const OWNER_ID = 'owner-google-1';
const CASHIER_UID = 'cashier-basic-1';
const DATE_STAFF_UID = 'cashier-date-1';
const COST_STAFF_UID = 'staff-cost-1';
const MANAGER_UID = 'manager-1';
const EDIT_COST_MGR_UID = 'manager-cost-edit-1';

let testEnv;

function makeSaleDoc(ownerId, createdAt, overrides = {}) {
  return {
    ownerId,
    invoiceNo: `INV-${Math.floor(Math.random() * 1e6)}`,
    customerId: 'walk-in',
    customerName: 'عميل نقدي',
    pricingTier: 'retail',
    itemsCount: 1,
    itemsSummary: 'كابل',
    subtotal: 100,
    discount: 0,
    deliveryFee: 0,
    tradeInCredit: 0,
    tradeInDevice: '',
    total: 100,
    paidAmount: 100,
    paymentMethod: 'cash',
    walletName: 'خزينة المحل',
    status: 'completed',
    note: '',
    createdAt,
    ...overrides,
  };
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'osama-rules-test',
    firestore: {
      rules: fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: Number(process.env.FIRESTORE_EMULATOR_PORT) || 8080,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection('appUsers').doc(CASHIER_UID).set({
      ownerId: OWNER_ID,
      username: 'cashier1',
      displayName: 'كاشير 1',
      role: 'cashier',
      active: true,
      allowedTabs: ['pos', 'sales'],
      canEditDateTime: false,
      canViewCosts: false,
      maxDiscountAmount: 100,
      maxDiscountPercent: 20,
      canAllowCreditSale: true,
      canSellBelowCost: false,
    });
    await db.collection('appUsers').doc(DATE_STAFF_UID).set({
      ownerId: OWNER_ID,
      username: 'date_staff',
      displayName: 'موظف تواريخ',
      role: 'cashier',
      active: true,
      allowedTabs: ['pos', 'sales'],
      canEditDateTime: true,
      canViewCosts: false,
      maxDiscountAmount: 100,
      maxDiscountPercent: 20,
      canAllowCreditSale: true,
      canSellBelowCost: false,
    });
    await db.collection('appUsers').doc(COST_STAFF_UID).set({
      ownerId: OWNER_ID,
      username: 'cost_staff',
      displayName: 'موظف تكلفة',
      role: 'cashier',
      active: true,
      allowedTabs: ['pos', 'sales', 'inventory'],
      canEditDateTime: false,
      canViewCosts: true,
    });
    await db.collection('appUsers').doc(MANAGER_UID).set({
      ownerId: OWNER_ID,
      username: 'mgr1',
      displayName: 'مدير 1',
      role: 'manager',
      active: true,
      allowedTabs: ['dashboard', 'pos', 'sales', 'inventory', 'repairs', 'reports'],
      canEditDateTime: true,
      canViewCosts: true,
      canEditCosts: false,
    });
    await db.collection('appUsers').doc(EDIT_COST_MGR_UID).set({
      ownerId: OWNER_ID,
      username: 'mgr_edit_cost',
      displayName: 'مدير تعديل تكلفة',
      role: 'manager',
      active: true,
      allowedTabs: ['dashboard', 'pos', 'sales', 'inventory', 'repairs', 'reports'],
      canEditDateTime: true,
      canViewCosts: true,
      canEditCosts: true,
    });

    await db.collection('productFinancials').doc('p1').set({ ownerId: OWNER_ID, costPrice: 60 });
    await db.collection('saleFinancials').doc('s1').set({ ownerId: OWNER_ID, costTotal: 60, profit: 40, lineCosts: [60] });
    await db.collection('repairFinancials').doc('r1').set({ ownerId: OWNER_ID, partsCost: 150, lineCosts: [150] });
    await db.collection('transactionFinancials').doc('t1').set({ ownerId: OWNER_ID, costTotal: 500, purchaseUnitCosts: [50], priorCostPrices: [45] });
    await db.collection('salePrivateNotes').doc('s1').set({ ownerId: OWNER_ID, internalNote: 'سري للمدير فقط' });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

test('1. Basic cashier (no canEditDateTime): stripped sale within [-20m,+10m] ALLOW, outside window DENY', async () => {
  const db = testEnv.authenticatedContext(CASHIER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const now = Date.now();

  await assertSucceeds(db.collection('sales').doc('s_ok').set(makeSaleDoc(OWNER_ID, new Date(now - 5 * 60_000).toISOString())));
  await assertFails(db.collection('sales').doc('s_old').set(makeSaleDoc(OWNER_ID, new Date(now - 2 * 3600_000).toISOString())));
  await assertFails(db.collection('sales').doc('s_fut').set(makeSaleDoc(OWNER_ID, new Date(now + 2 * 3600_000).toISOString())));
});

test('2. Staff with canEditDateTime=true: within [-365d,+1d] ALLOW, outside range DENY', async () => {
  const db = testEnv.authenticatedContext(DATE_STAFF_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const now = Date.now();

  await assertSucceeds(db.collection('sales').doc('s_30d').set(makeSaleDoc(OWNER_ID, new Date(now - 30 * 86400_000).toISOString())));
  await assertFails(db.collection('sales').doc('s_400d').set(makeSaleDoc(OWNER_ID, new Date(now - 400 * 86400_000).toISOString())));
  await assertFails(db.collection('sales').doc('s_5d_fut').set(makeSaleDoc(OWNER_ID, new Date(now + 5 * 86400_000).toISOString())));
});

test('3. Invalid createdAt strings and impossible calendar dates are DENIED even for manager', async () => {
  const db = testEnv.authenticatedContext(MANAGER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();

  for (const badDate of [
    'not-a-date',
    '2026-13-01T10:00:00Z',
    '2026-02-30T10:00:00Z',
    '2026-12-30T10:00:00',
    '2026-12-30 10:00:00Z',
  ]) {
    await assertFails(db.collection('sales').doc(`bad_${Math.floor(Math.random() * 1e6)}`).set(makeSaleDoc(OWNER_ID, badDate)));
  }
});

test('4. Restricted financial & private-note collections (incl. transactionFinancials) enforce read/write RBAC and schema allowlists', async () => {
  const cashierDb = testEnv.authenticatedContext(CASHIER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const costDb = testEnv.authenticatedContext(COST_STAFF_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const mgrDb = testEnv.authenticatedContext(MANAGER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const editCostMgrDb = testEnv.authenticatedContext(EDIT_COST_MGR_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const ownerDb = testEnv.authenticatedContext(OWNER_ID, {
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  }).firestore();

  // Unauthorized cashier DENIED read AND write on all 5 collections
  await assertFails(cashierDb.collection('productFinancials').doc('p1').get());
  await assertFails(cashierDb.collection('saleFinancials').doc('s1').get());
  await assertFails(cashierDb.collection('repairFinancials').doc('r1').get());
  await assertFails(cashierDb.collection('transactionFinancials').doc('t1').get());
  await assertFails(cashierDb.collection('salePrivateNotes').doc('s1').get());
  await assertFails(cashierDb.collection('productFinancials').doc('p2').set({ ownerId: OWNER_ID, costPrice: 10 }));
  await assertFails(cashierDb.collection('saleFinancials').doc('s2').set({ ownerId: OWNER_ID, costTotal: 10, profit: 5 }));
  await assertFails(cashierDb.collection('transactionFinancials').doc('t2').set({ ownerId: OWNER_ID, costTotal: 100 }));
  await assertFails(cashierDb.collection('salePrivateNotes').doc('s2').set({ ownerId: OWNER_ID, internalNote: 'no' }));

  // Cost-authorized staff ALLOWED on 4 cost collections (READ-ONLY!), DENIED write & DENIED salePrivateNotes
  await assertSucceeds(costDb.collection('productFinancials').doc('p1').get());
  await assertSucceeds(costDb.collection('saleFinancials').doc('s1').get());
  await assertSucceeds(costDb.collection('repairFinancials').doc('r1').get());
  await assertSucceeds(costDb.collection('transactionFinancials').doc('t1').get());
  await assertFails(costDb.collection('productFinancials').doc('p_ro').set({ ownerId: OWNER_ID, costPrice: 10 }));
  await assertFails(costDb.collection('transactionFinancials').doc('t_ro').set({ ownerId: OWNER_ID, costTotal: 10 }));
  await assertFails(costDb.collection('salePrivateNotes').doc('s1').get());

  // Manager WITHOUT canEditCosts: ALLOWED read on all 5, DENIED write on cost collections
  await assertSucceeds(mgrDb.collection('productFinancials').doc('p1').get());
  await assertSucceeds(mgrDb.collection('saleFinancials').doc('s1').get());
  await assertSucceeds(mgrDb.collection('repairFinancials').doc('r1').get());
  await assertSucceeds(mgrDb.collection('transactionFinancials').doc('t1').get());
  await assertSucceeds(mgrDb.collection('salePrivateNotes').doc('s1').get());
  await assertFails(mgrDb.collection('productFinancials').doc('p_mgr_ro').set({ ownerId: OWNER_ID, costPrice: 50 }));
  await assertFails(mgrDb.collection('productFinancials').doc('p1').update({ costPrice: 70 }));
  await assertFails(mgrDb.collection('transactionFinancials').doc('t_mgr_ro').set({ ownerId: OWNER_ID, costTotal: 50 }));
  await assertFails(mgrDb.collection('transactionFinancials').doc('t1').update({ costTotal: 70 }));

  // Manager WITH canEditCosts=true: ALLOWED create/update valid schema, DENIED extra keys, ownerId change, and delete
  await assertSucceeds(editCostMgrDb.collection('productFinancials').doc('p_ec').set({ ownerId: OWNER_ID, costPrice: 50 }));
  await assertSucceeds(editCostMgrDb.collection('productFinancials').doc('p_ec').update({ costPrice: 55 }));
  await assertSucceeds(editCostMgrDb.collection('transactionFinancials').doc('t_ec').set({ ownerId: OWNER_ID, costTotal: 100 }));
  await assertSucceeds(editCostMgrDb.collection('transactionFinancials').doc('t_ec').update({ costTotal: 120 }));
  await assertFails(editCostMgrDb.collection('productFinancials').doc('p_bad').set({ ownerId: OWNER_ID, costPrice: 50, evil: true }));
  await assertFails(editCostMgrDb.collection('transactionFinancials').doc('t_bad').set({ ownerId: OWNER_ID, costTotal: 50, evil: true }));
  await assertFails(editCostMgrDb.collection('transactionFinancials').doc('t1').update({ ownerId: 'other-owner' }));
  await assertFails(editCostMgrDb.collection('salePrivateNotes').doc('s1').update({ ownerId: 'other-owner' }));
  await assertFails(editCostMgrDb.collection('productFinancials').doc('p_ec').delete());
  await assertFails(editCostMgrDb.collection('transactionFinancials').doc('t_ec').delete());

  // Owner ALLOWED read, write, update, AND delete
  await assertSucceeds(ownerDb.collection('saleFinancials').doc('s1').get());
  await assertSucceeds(ownerDb.collection('transactionFinancials').doc('t1').get());
  await assertSucceeds(ownerDb.collection('salePrivateNotes').doc('s1').get());
  await assertSucceeds(ownerDb.collection('productFinancials').doc('p_own').set({ ownerId: OWNER_ID, costPrice: 90 }));
  await assertSucceeds(ownerDb.collection('productFinancials').doc('p_own').update({ costPrice: 95 }));
  await assertSucceeds(ownerDb.collection('productFinancials').doc('p_own').delete());
});

test('5. Sales create & update (stripped doc) work cleanly for manager and cashier with ZERO 1000-expr errors', async () => {
  const nowIso = new Date().toISOString();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection('sales').doc('s_up').set(makeSaleDoc(OWNER_ID, nowIso));
  });
  const cashierDb = testEnv.authenticatedContext(CASHIER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const mgrDb = testEnv.authenticatedContext(MANAGER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();

  await assertSucceeds(cashierDb.collection('sales').doc('s_up').update({ status: 'partial_returned' }));
  await assertFails(cashierDb.collection('sales').doc('s_up').update({ createdAt: '2025-01-01T00:00:00Z' }));
  await assertSucceeds(mgrDb.collection('sales').doc('s_up').update({ status: 'returned' }));
});

test('6. Public docs: legacy sensitive fields unreadable to unauthorized and unwritable by anyone', async () => {
  const nowIso = new Date().toISOString();
  const product = {
    ownerId: OWNER_ID, sku: 'SKU-1', name: 'صنف', warehouse: 'parts', category: 'قطع', brand: '', imei: '',
    condition: '', qty: 5, minQty: 1, retailPrice: 100, wholesalePrice: 90, showInStore: false,
    storePrice: 100, notes: '', updatedAt: nowIso,
  };
  const repair = {
    ownerId: OWNER_ID, ticketNo: 'R-1', customerName: 'عميل', customerPhone: '', deviceBrand: 'X',
    deviceModel: 'Y', imei: '', issue: 'عطل', technician: '', status: 'received', deposit: 0,
    estimatedCost: 200, finalCost: 0, warrantyDays: 14, notes: '', createdAt: nowIso, updatedAt: nowIso,
  };
  const tx = {
    ownerId: OWNER_ID, refNo: 'PUR-1', type: 'purchase', direction: 'out', walletName: 'خزينة المحل',
    amount: 500, fee: 0, partyName: 'مورد', category: 'شراء', note: 'فاتورة شراء', createdAt: nowIso,
  };
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection('products').doc('p_legacy').set({ ...product, costPrice: 60 });
    await db.collection('products').doc('p_clean').set(product);
    await db.collection('sales').doc('s_legacy').set(makeSaleDoc(OWNER_ID, nowIso, { costTotal: 60, profit: 40, internalNote: 'سري' }));
    await db.collection('repairs').doc('r_legacy').set({ ...repair, partsCost: 150 });
    await db.collection('transactions').doc('t_legacy').set({ ...tx, costTotal: 500, profit: 0 });
  });
  const cashierDb = testEnv.authenticatedContext(CASHIER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const costDb = testEnv.authenticatedContext(COST_STAFF_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const mgrDb = testEnv.authenticatedContext(MANAGER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const ownerDb = testEnv.authenticatedContext(OWNER_ID, { email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();

  // Legacy docs: unauthorized cashier cannot read them at all (no field redaction in Firestore).
  await assertFails(cashierDb.collection('sales').doc('s_legacy').get());
  await assertFails(cashierDb.collection('products').doc('p_legacy').get());
  // Clean public doc remains readable; cost-authorized/manager can read legacy during migration window.
  await assertSucceeds(cashierDb.collection('products').doc('p_clean').get());
  await assertSucceeds(costDb.collection('sales').doc('s_legacy').get());
  await assertSucceeds(mgrDb.collection('sales').doc('s_legacy').get());

  // Nobody may write sensitive fields back onto public docs — not cashier,
  // not manager without canEditCosts, not even owner (isolated collections only).
  await assertFails(cashierDb.collection('sales').doc('s_bad1').set(makeSaleDoc(OWNER_ID, nowIso, { costTotal: 60 })));
  await assertFails(mgrDb.collection('sales').doc('s_bad2').set(makeSaleDoc(OWNER_ID, nowIso, { profit: 40 })));
  await assertFails(ownerDb.collection('sales').doc('s_bad3').set(makeSaleDoc(OWNER_ID, nowIso, { internalNote: 'سري' })));
  await assertFails(costDb.collection('products').doc('p_bad').set({ ...product, sku: 'SKU-2', costPrice: 60 }));
  await assertFails(mgrDb.collection('repairs').doc('r_bad').set({ ...repair, ticketNo: 'R-2', partsCost: 150 }));
  await assertFails(mgrDb.collection('transactions').doc('t_bad').set({ ...tx, refNo: 'PUR-2', costTotal: 500 }));
  await assertFails(mgrDb.collection('transactions').doc('t_bad_note').set({ ...tx, refNo: 'PUR-3', note: 'شراء ×10 @ 50' }));

  // Clean writes still work, and a legacy doc can be cleaned by rewriting it
  // without the sensitive fields (deleteField transition equivalent).
  await assertSucceeds(costDb.collection('products').doc('p_new').set({ ...product, sku: 'SKU-3' }));
  await assertFails(mgrDb.collection('products').doc('p_legacy').update({ qty: 4 }));
  await assertSucceeds(mgrDb.collection('products').doc('p_legacy').set({ ...product, qty: 4 }));
  await assertSucceeds(cashierDb.collection('products').doc('p_legacy').get());
  // The workspace owner can clean a legacy sale while preserving immutable identity fields.
  // Reuse the original invoiceNo/createdAt; changing either is correctly rejected by the rules.
  const legacySaleSnap = await ownerDb.collection('sales').doc('s_legacy').get();
  const { costTotal, profit, internalNote, ...cleanLegacySale } = legacySaleSnap.data();
  await assertSucceeds(ownerDb.collection('sales').doc('s_legacy').set(cleanLegacySale));
});

test('7. v2.48 legacy write payloads are DENIED; stripped v2.49 payloads remain ALLOWED', async () => {
  const ownerDb = testEnv.authenticatedContext(OWNER_ID, {
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  }).firestore();
  const nowIso = new Date().toISOString();

  const product = {
    ownerId: OWNER_ID, sku: 'COMPAT-1', name: 'صنف توافق', warehouse: 'parts',
    category: 'قطع', brand: '', imei: '', condition: '', qty: 5, minQty: 1,
    retailPrice: 100, wholesalePrice: 90, showInStore: false, storePrice: 100,
    notes: '', updatedAt: nowIso,
  };
  const repair = {
    ownerId: OWNER_ID, ticketNo: 'COMPAT-R1', customerName: 'عميل',
    customerPhone: '', deviceBrand: 'X', deviceModel: 'Y', imei: '',
    issue: 'عطل', technician: '', status: 'received', deposit: 0,
    estimatedCost: 200, finalCost: 0, warrantyDays: 14, notes: '',
    createdAt: nowIso, updatedAt: nowIso,
  };
  const transaction = {
    ownerId: OWNER_ID, refNo: 'COMPAT-T1', type: 'purchase',
    direction: 'out', walletName: 'خزينة المحل', amount: 500, fee: 0,
    partyName: 'مورد', category: 'شراء', note: 'فاتورة شراء',
    createdAt: nowIso,
  };

  // The v2.48 schema writes financial cost fields into public ERP documents.
  // These writes must remain blocked: Firestore cannot redact individual fields
  // from a document returned to a client.
  await assertFails(ownerDb.collection('products').doc('compat_old_product').set({
    ...product, costPrice: 60,
  }));
  await assertFails(ownerDb.collection('sales').doc('compat_old_sale').set(
    makeSaleDoc(OWNER_ID, nowIso, { costTotal: 60, profit: 40 }),
  ));
  await assertFails(ownerDb.collection('repairs').doc('compat_old_repair').set({
    ...repair, partsCost: 150,
  }));
  await assertFails(ownerDb.collection('transactions').doc('compat_old_transaction').set({
    ...transaction, costTotal: 500, profit: 0,
  }));

  // The stripped schema used by the new client is accepted for the same
  // document families, so the safe path is a coordinated client/rules cutover.
  await assertSucceeds(ownerDb.collection('products').doc('compat_clean_product').set(product));
  await assertSucceeds(ownerDb.collection('sales').doc('compat_clean_sale').set(
    makeSaleDoc(OWNER_ID, nowIso),
  ));
  await assertSucceeds(ownerDb.collection('repairs').doc('compat_clean_repair').set(repair));
  await assertSucceeds(ownerDb.collection('transactions').doc('compat_clean_transaction').set(transaction));
});


test('8. Isolated financial line identity arrays are accepted with bounded size', async () => {
  const ownerDb = testEnv.authenticatedContext(OWNER_ID, {
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  }).firestore();
  await assertSucceeds(ownerDb.collection('saleFinancials').doc('sf_line_ids').set({
    ownerId: OWNER_ID, costTotal: 40, profit: 60,
    lineCosts: [40, 0], lineProductIds: ['p1', 'p2'],
  }));
  await assertSucceeds(ownerDb.collection('repairFinancials').doc('rf_line_ids').set({
    ownerId: OWNER_ID, partsCost: 40,
    lineCosts: [40], lineProductIds: ['p1'],
  }));
});

test('9. Nested sensitive fields denied; accounting deletes are owner-reset only', async () => {
  const nowIso = new Date().toISOString();
  const ownerDb = testEnv.authenticatedContext(OWNER_ID, {
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  }).firestore();
  const mgrDb = testEnv.authenticatedContext(MANAGER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const product = {
    ownerId: OWNER_ID, sku: 'NEST-1', name: 'صنف', warehouse: 'parts', category: 'قطع', brand: '', imei: '',
    condition: '', qty: 0, minQty: 1, retailPrice: 100, wholesalePrice: 90, showInStore: false,
    storePrice: 100, notes: '', updatedAt: nowIso,
  };
  const repair = {
    ownerId: OWNER_ID, ticketNo: 'NEST-R1', customerName: 'عميل', customerPhone: '', deviceBrand: 'X',
    deviceModel: 'Y', imei: '', issue: 'عطل', technician: '', status: 'received', deposit: 0,
    estimatedCost: 200, finalCost: 0, warrantyDays: 14, notes: '', createdAt: nowIso, updatedAt: nowIso,
  };
  const transaction = {
    ownerId: OWNER_ID, refNo: 'NEST-T1', type: 'purchase', direction: 'out', walletName: 'خزينة المحل',
    amount: 500, fee: 0, partyName: 'مورد', category: 'شراء', note: 'فاتورة شراء', createdAt: nowIso,
  };

  await assertFails(ownerDb.collection('sales').doc('s_nested_cost').set(makeSaleDoc(OWNER_ID, nowIso, {
    items: [{ productId: 'p1', sku: '1', name: 'صنف', qty: 1, unitPrice: 100, costPrice: 40 }],
  })));
  await assertFails(ownerDb.collection('sales').doc('s_nested_custom').set(makeSaleDoc(OWNER_ID, nowIso, {
    customFields: { costPrice: '40' },
  })));
  await assertFails(ownerDb.collection('products').doc('p_nested_custom').set({ ...product, customFields: { cost: '40' } }));
  await assertFails(ownerDb.collection('repairs').doc('r_nested_cost').set({
    ...repair, partsLog: [{ productId: 'p1', name: 'قطعة', qty: 1, cost: 25, at: nowIso }],
  }));
  await assertFails(ownerDb.collection('transactions').doc('t_nested_cost').set({
    ...transaction, items: [{ productId: 'p1', sku: '1', name: 'صنف', qty: 1, unitPrice: 0, priorCostPrice: 35 }],
  }));

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection('products').doc('p_delete').set(product);
    await db.collection('sales').doc('s_delete').set(makeSaleDoc(OWNER_ID, nowIso));
    await db.collection('repairs').doc('r_delete_paid').set({ ...repair, ticketNo: 'DEL-R1', deposit: 50, paidAmount: 50 });
    await db.collection('repairs').doc('r_delete_empty').set({ ...repair, ticketNo: 'DEL-R2' });
    await db.collection('installments').doc('i_delete').set({
      ownerId: OWNER_ID, contractNo: 'INS-DEL', customerId: 'c1', customerName: 'عميل', customerPhone: '',
      deviceName: 'هاتف', imei: '', devicePrice: 1000, discount: 0, downPayment: 100, months: 10,
      annualRate: 0, adminFee: 0, lateFeePerDay: 0, monthlyAmount: 90, totalPayable: 1000,
      paidMonths: 0, nextDueDate: '2027-02-01', status: 'active', createdAt: nowIso,
    });
  });
  await assertFails(mgrDb.collection('products').doc('p_delete').delete());
  await assertSucceeds(ownerDb.collection('products').doc('p_delete').delete());
  await assertFails(mgrDb.collection('sales').doc('s_delete').delete());
  await assertSucceeds(ownerDb.collection('sales').doc('s_delete').delete());
  await assertFails(mgrDb.collection('repairs').doc('r_delete_paid').delete());
  await assertSucceeds(mgrDb.collection('repairs').doc('r_delete_empty').delete());
  await assertFails(mgrDb.collection('installments').doc('i_delete').delete());
  await assertSucceeds(ownerDb.collection('installments').doc('i_delete').delete());
});


test('10. Stocktake documents and data archive manifests are permissioned and immutable', async () => {
  const nowIso = new Date().toISOString();
  const ownerDb = testEnv.authenticatedContext(OWNER_ID, {
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  }).firestore();
  const mgrDb = testEnv.authenticatedContext(MANAGER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const cashierDb = testEnv.authenticatedContext(CASHIER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const stocktake = {
    ownerId: OWNER_ID,
    stocktakeNo: 'STK-TEST-1',
    status: 'draft',
    warehouse: 'parts',
    category: 'الكل',
    reason: 'جرد دوري',
    blindCount: true,
    lines: [{ productId: 'p1', sku: '1', name: 'صنف', warehouse: 'parts', category: 'قطع', systemQty: 10, countedQty: 7, diffQty: -3 }],
    lineCount: 1,
    varianceLineCount: 1,
    shortageQty: 3,
    surplusQty: 0,
    netDiffQty: -3,
    createdByName: 'مدير 1',
    createdByUid: MANAGER_UID,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await assertFails(cashierDb.collection('stocktakes').doc('stk_cashier').set(stocktake));
  await assertSucceeds(mgrDb.collection('stocktakes').doc('stk_1').set(stocktake));
  await assertSucceeds(mgrDb.collection('stocktakes').doc('stk_1').update({
    status: 'approved', approvedAt: nowIso, updatedAt: nowIso,
  }));
  await assertFails(mgrDb.collection('stocktakes').doc('stk_1').delete());

  const archive = {
    ownerId: OWNER_ID,
    scope: 'goods',
    status: 'started',
    reason: 'بدء تشغيل فعلي',
    backupFileName: 'osama-erp-backup.json',
    backupChecksum: 'a'.repeat(64),
    countsBefore: { products: 2 },
    countsAffected: {},
    preservedCollections: ['settings', 'appUsers', 'auditLogs', 'dataArchives'],
    actorName: 'المالك',
    actorUid: OWNER_ID,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await assertFails(mgrDb.collection('dataArchives').doc('arc_mgr').set(archive));
  await assertSucceeds(ownerDb.collection('dataArchives').doc('arc_1').set(archive));
  await assertSucceeds(ownerDb.collection('dataArchives').doc('arc_1').update({
    status: 'completed', countsAffected: { productsZeroed: 2 }, completedAt: nowIso, updatedAt: nowIso,
  }));
  await assertFails(ownerDb.collection('dataArchives').doc('arc_1').delete());
});

test('11. Staff movements ledger is manager-only append-only; salary tx carries staffId/paymentMethod', async () => {
  const nowIso = new Date().toISOString();
  const ownerDb = testEnv.authenticatedContext(OWNER_ID, {
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  }).firestore();
  const mgrDb = testEnv.authenticatedContext(MANAGER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const cashierDb = testEnv.authenticatedContext(CASHIER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const movement = {
    ownerId: OWNER_ID,
    staffId: 'staff-1',
    staffName: 'موظف',
    kind: 'advance',
    amount: 500,
    note: 'سلفة',
    createdByName: 'مدير 1',
    createdByUid: MANAGER_UID,
    createdAt: nowIso,
  };
  await assertFails(cashierDb.collection('staffMovements').doc('mv_cashier').set(movement));
  await assertSucceeds(mgrDb.collection('staffMovements').doc('mv_1').set(movement));
  await assertFails(mgrDb.collection('staffMovements').doc('mv_1').update({ amount: 1 }));
  await assertFails(mgrDb.collection('staffMovements').doc('mv_1').delete());
  await assertFails(mgrDb.collection('staffMovements').doc('mv_bad').set({ ...movement, kind: 'bonus' }));
  await assertSucceeds(ownerDb.collection('staffMovements').doc('mv_1').delete());

  const salaryTx = {
    ownerId: OWNER_ID,
    refNo: 'SAL-TEST-1',
    type: 'salary',
    direction: 'out',
    walletName: 'خزينة المحل',
    amount: 5000,
    fee: 0,
    partyName: 'موظف',
    category: 'رواتب وعمولات',
    note: 'صرف راتب',
    staffId: 'staff-1',
    paymentMethod: 'نقدي',
    createdByName: 'مدير 1',
    createdByUid: MANAGER_UID,
    createdAt: nowIso,
  };
  await assertSucceeds(mgrDb.collection('transactions').doc('sal_1').set(salaryTx));
});
