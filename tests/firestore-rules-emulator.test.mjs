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
    costTotal: 60,
    profit: 40,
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
    });

    // Seed restricted financial & private-note docs
    await db.collection('productFinancials').doc('p1').set({ ownerId: OWNER_ID, costPrice: 60 });
    await db.collection('saleFinancials').doc('s1').set({ ownerId: OWNER_ID, costTotal: 60, profit: 40 });
    await db.collection('repairFinancials').doc('r1').set({ ownerId: OWNER_ID, partsCost: 150, netProfit: 200 });
    await db.collection('salePrivateNotes').doc('s1').set({ ownerId: OWNER_ID, internalNote: 'سري للمدير فقط' });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

test('1. Basic cashier (no canEditDateTime): within [-20m,+10m] ALLOW, outside window DENY', async () => {
  const ctx = testEnv.authenticatedContext(CASHIER_UID, {
    firebase: { sign_in_provider: 'password' },
  });
  const db = ctx.firestore();
  const now = Date.now();

  await assertSucceeds(db.collection('sales').doc('s_ok').set(makeSaleDoc(OWNER_ID, new Date(now - 5 * 60_000).toISOString())));
  await assertFails(db.collection('sales').doc('s_old').set(makeSaleDoc(OWNER_ID, new Date(now - 2 * 3600_000).toISOString())));
  await assertFails(db.collection('sales').doc('s_fut').set(makeSaleDoc(OWNER_ID, new Date(now + 2 * 3600_000).toISOString())));
});

test('2. Staff with canEditDateTime=true: within [-365d,+1d] ALLOW, outside range DENY', async () => {
  const ctx = testEnv.authenticatedContext(DATE_STAFF_UID, {
    firebase: { sign_in_provider: 'password' },
  });
  const db = ctx.firestore();
  const now = Date.now();

  await assertSucceeds(db.collection('sales').doc('s_30d').set(makeSaleDoc(OWNER_ID, new Date(now - 30 * 86400_000).toISOString())));
  await assertFails(db.collection('sales').doc('s_400d').set(makeSaleDoc(OWNER_ID, new Date(now - 400 * 86400_000).toISOString())));
  await assertFails(db.collection('sales').doc('s_5d_fut').set(makeSaleDoc(OWNER_ID, new Date(now + 5 * 86400_000).toISOString())));
});

test('3. Invalid createdAt strings and impossible calendar dates are DENIED even for manager', async () => {
  const ctx = testEnv.authenticatedContext(MANAGER_UID, {
    firebase: { sign_in_provider: 'password' },
  });
  const db = ctx.firestore();

  for (const badDate of [
    'not-a-date',
    '2026-13-01T10:00:00Z',
    '2026-02-30T10:00:00Z',
    '2026-12-30T10:00:00', // missing Z
    '2026-12-30 10:00:00Z',
  ]) {
    await assertFails(db.collection('sales').doc(`bad_${Math.floor(Math.random() * 1e6)}`).set(makeSaleDoc(OWNER_ID, badDate)));
  }
});

test('4. Restricted financial & private-note collections block unauthorized cashier and allow authorized roles', async () => {
  const cashierDb = testEnv.authenticatedContext(CASHIER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const costDb = testEnv.authenticatedContext(COST_STAFF_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const mgrDb = testEnv.authenticatedContext(MANAGER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const ownerDb = testEnv.authenticatedContext(OWNER_ID, {
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  }).firestore();

  // Unauthorized cashier DENIED on all 4 collections
  await assertFails(cashierDb.collection('productFinancials').doc('p1').get());
  await assertFails(cashierDb.collection('saleFinancials').doc('s1').get());
  await assertFails(cashierDb.collection('repairFinancials').doc('r1').get());
  await assertFails(cashierDb.collection('salePrivateNotes').doc('s1').get());

  // Cost-authorized staff ALLOWED on cost collections, DENIED on salePrivateNotes
  await assertSucceeds(costDb.collection('productFinancials').doc('p1').get());
  await assertSucceeds(costDb.collection('saleFinancials').doc('s1').get());
  await assertSucceeds(costDb.collection('repairFinancials').doc('r1').get());
  await assertFails(costDb.collection('salePrivateNotes').doc('s1').get());

  // Manager & Owner ALLOWED on all 4
  await assertSucceeds(mgrDb.collection('productFinancials').doc('p1').get());
  await assertSucceeds(mgrDb.collection('salePrivateNotes').doc('s1').get());
  await assertSucceeds(ownerDb.collection('saleFinancials').doc('s1').get());
  await assertSucceeds(ownerDb.collection('salePrivateNotes').doc('s1').get());
});

test('5. Sales update evaluates cleanly under 1000-expression limit for manager & cashier transitions', async () => {
  const nowIso = new Date().toISOString();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection('sales').doc('s_up').set(makeSaleDoc(OWNER_ID, nowIso));
  });
  const cashierDb = testEnv.authenticatedContext(CASHIER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
  const mgrDb = testEnv.authenticatedContext(MANAGER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();

  // Cashier can mark partial_returned with only allowed transition keys
  await assertSucceeds(cashierDb.collection('sales').doc('s_up').update({ status: 'partial_returned' }));
  // Cashier CANNOT tamper createdAt or total
  await assertFails(cashierDb.collection('sales').doc('s_up').update({ createdAt: '2025-01-01T00:00:00Z' }));
  // Manager can update status to returned
  await assertSucceeds(mgrDb.collection('sales').doc('s_up').update({ status: 'returned' }));
});

