import assert from 'node:assert/strict';
import test from 'node:test';

import {
  findCustomFieldUsage,
  validateCustomFieldsConfigChange,
} from '../src/utils/customFieldPolicy.js';
import {
  findCustomerLinks,
  getCustomerArchiveAction,
} from '../src/utils/customerArchivePolicy.js';
import {
  getNextPosTabKey,
  getPosDraftStorageKey,
  getPosTabLabel,
  insertNextPosTab,
  isPosTabKey,
} from '../src/utils/posTabs.js';
import {
  ADHKAR_GROUPS,
  DEFAULT_ADHKAR_CONFIG,
  clampDisplaySeconds,
  clampIntervalMinutes,
  normalizeAdhkarConfig,
  pickNextDhikr,
  toggleAdhkarGroup,
  toggleDhikrItem,
} from '../src/utils/adhkar.js';

test('customFieldPolicy: detects product field usage across products, sales, purchases, repairs, and stocktakes', () => {
  const usage = findCustomFieldUsage('product', 'الماركة', {
    products: [{ customFields: { الماركة: 'Samsung' } }],
    sales: [{ items: [{ customFields: { الماركة: 'Apple' } }] }],
    purchases: [{ items: [{ customFields: { الماركة: 'Xiaomi' } }] }],
    repairs: [{ partsLog: [{ customFields: { الماركة: 'OEM' } }] }],
    stocktakes: [{ lines: [{ customFields: { الماركة: 'Original' } }] }],
  });

  assert.equal(usage.blocked, true);
  assert.equal(usage.count, 5);
  assert.deepEqual(
    usage.sources.map((s) => s.source),
    ['products', 'salesItems', 'purchasesItems', 'repairs', 'stocktakes']
  );
});

test('customFieldPolicy: ignores empty or whitespace-only values', () => {
  const usage = findCustomFieldUsage('product', 'الموديل', {
    products: [{ customFields: { الموديل: '   ' } }],
    sales: [{ items: [{ customFields: { الموديل: '' } }] }],
  });
  assert.equal(usage.blocked, false);
  assert.equal(usage.count, 0);
});

test('customFieldPolicy: blocks deleting or renaming fields with historical data and allows unused ones', () => {
  const data = {
    products: [{ customFields: { بدائل: 'A54' } }],
    customers: [{ customFields: { المدينة: 'القاهرة' } }],
    sales: [{ customFields: { المستلم: 'محمود' }, items: [{ customFields: { اللون: 'أسود' } }] }],
  };

  // Rename blocked
  const renameRes = validateCustomFieldsConfigChange(
    { productFields: ['بدائل'] },
    { productFields: ['بدائل جديدة'] },
    data
  );
  assert.equal(renameRes.allowed, false);
  assert.equal(renameRes.label, 'بدائل');

  // Customer field delete blocked
  const custRes = validateCustomFieldsConfigChange(
    { customerFields: ['المدينة'] },
    { customerFields: [] },
    data
  );
  assert.equal(custRes.allowed, false);

  // Invoice field delete blocked
  const invRes = validateCustomFieldsConfigChange(
    { invoiceFields: ['المستلم'] },
    { invoiceFields: [] },
    data
  );
  assert.equal(invRes.allowed, false);

  // Invoice item field delete blocked
  const itemRes = validateCustomFieldsConfigChange(
    { invoiceItemFields: ['اللون'] },
    { invoiceItemFields: [] },
    data
  );
  assert.equal(itemRes.allowed, false);

  // Unused field removal allowed
  const okRes = validateCustomFieldsConfigChange(
    { productFields: ['بدائل', 'حقل فارغ'] },
    { productFields: ['بدائل'] },
    data
  );
  assert.equal(okRes.allowed, true);
});

test('customerArchivePolicy: archives customers with balance or linked records and deletes only clean records', () => {
  const clean = { id: 'c-clean', name: 'عميل جديد', balance: 0 };
  assert.equal(getCustomerArchiveAction(clean, {}).mode, 'delete');

  const withBalance = { id: 'c-bal', name: 'عميل عليه رصيد', balance: 250 };
  assert.equal(getCustomerArchiveAction(withBalance, {}).mode, 'archive');

  const withRepair = { id: 'c-rep', name: 'أحمد حسن', balance: 0 };
  const repairLinks = findCustomerLinks(withRepair, {
    repairs: [{ customerName: ' أحمد حسن ' }],
  });
  assert.equal(repairLinks.linkedRepairs, 1);
  assert.equal(repairLinks.shouldArchive, true);

  const withTxById = { id: 'c-tx', name: 'سيد', balance: 0 };
  const txLinks = findCustomerLinks(withTxById, {
    transactions: [{ partyId: 'c-tx', partyName: 'اسم قديم' }],
  });
  assert.equal(txLinks.linkedTransactions, 1);
  assert.equal(getCustomerArchiveAction(withTxById, { transactions: [{ partyId: 'c-tx' }] }).mode, 'archive');

  const withSale = { id: 'c-sale', name: 'محل النور', balance: 0 };
  assert.equal(
    getCustomerArchiveAction(withSale, { sales: [{ customerId: 'c-sale' }] }).mode,
    'archive'
  );

  const withInstallment = { id: 'c-inst', name: 'عميل قسط', balance: 0 };
  assert.equal(
    getCustomerArchiveAction(withInstallment, { installments: [{ customerId: 'c-inst' }] }).mode,
    'archive'
  );
});

test('posTabs: manages independent tab keys, draft storage isolation, labels, and insertion order', () => {
  assert.equal(isPosTabKey('pos'), true);
  assert.equal(isPosTabKey('pos:2'), true);
  assert.equal(isPosTabKey('pos:15'), true);
  assert.equal(isPosTabKey('sales'), false);
  assert.equal(isPosTabKey('pos2'), false);

  assert.equal(getPosDraftStorageKey('owner1', 'pos'), 'osama_pos_open_draft_v1_owner1');
  assert.equal(getPosDraftStorageKey('owner1', 'pos:2'), 'osama_pos_open_draft_v1_owner1_pos:2');
  assert.notEqual(getPosDraftStorageKey('owner1', 'pos'), getPosDraftStorageKey('owner1', 'pos:2'));
  assert.notEqual(getPosDraftStorageKey('owner1', 'pos:2'), getPosDraftStorageKey('owner1', 'pos:3'));

  assert.equal(getNextPosTabKey(['dashboard']), 'pos');
  assert.equal(getNextPosTabKey(['dashboard', 'pos']), 'pos:2');
  assert.equal(getNextPosTabKey(['dashboard', 'pos', 'pos:2', 'pos:4']), 'pos:3');

  assert.equal(getPosTabLabel('pos', { customerName: '' }, 1), 'بيع');
  assert.equal(getPosTabLabel('pos', { customerName: '' }, 2), 'فاتورة بيع 1');
  assert.equal(getPosTabLabel('pos:2', { customerName: '' }, 2), 'فاتورة بيع 2');
  assert.equal(getPosTabLabel('pos:2', { customerName: 'عميل الموبايل' }, 2), 'عميل الموبايل');

  assert.deepEqual(insertNextPosTab(['dashboard', 'pos', 'customers'], 'pos:2'), [
    'dashboard',
    'pos',
    'pos:2',
    'customers',
  ]);
});

test('adhkar: preserves exact approved texts, defaults to 5m interval and 5s display duration, and supports 3s/5s', () => {
  assert.equal(ADHKAR_GROUPS.length, 2);
  assert.equal(ADHKAR_GROUPS[0].items.length, 8);
  assert.equal(ADHKAR_GROUPS[1].items.length, 4);
  assert.equal(DEFAULT_ADHKAR_CONFIG.enabled, true);
  assert.equal(DEFAULT_ADHKAR_CONFIG.intervalMinutes, 5);
  assert.equal(DEFAULT_ADHKAR_CONFIG.displayDurationSeconds, 5);
  assert.equal(DEFAULT_ADHKAR_CONFIG.enabledIds.length, 12);

  assert.equal(clampIntervalMinutes(0), 1);
  assert.equal(clampIntervalMinutes(999), 240);
  assert.equal(clampDisplaySeconds(3), 3);
  assert.equal(clampDisplaySeconds(5), 5);
  assert.equal(clampDisplaySeconds(1), 3);

  const normalized = normalizeAdhkarConfig({
    enabled: true,
    intervalMinutes: 10,
    displayDurationSeconds: 3,
    enabledIds: ['gen-1', 'invalid-id', 'sal-1'],
  });
  assert.equal(normalized.intervalMinutes, 10);
  assert.equal(normalized.displayDurationSeconds, 3);
  assert.deepEqual(normalized.enabledIds, ['gen-1', 'sal-1']);
});

test('adhkar: toggles individual items and entire groups cleanly', () => {
  const withoutOne = toggleDhikrItem(DEFAULT_ADHKAR_CONFIG, 'gen-1');
  assert.equal(withoutOne.enabledIds.includes('gen-1'), false);
  assert.equal(withoutOne.enabledIds.length, 11);

  const withoutSalawat = toggleAdhkarGroup(DEFAULT_ADHKAR_CONFIG, 'salawat', false);
  assert.equal(withoutSalawat.enabledIds.length, 8);

  const withSalawatAgain = toggleAdhkarGroup(withoutSalawat, 'salawat', true);
  assert.equal(withSalawatAgain.enabledIds.length, 12);
});

test('adhkar: avoids repeating the same dhikr twice in a row when multiple are enabled', () => {
  const twoOnly = {
    enabled: true,
    intervalMinutes: 5,
    displayDurationSeconds: 5,
    enabledIds: ['gen-1', 'sal-1'],
  };
  const pickAfterGen1 = pickNextDhikr(twoOnly, 'gen-1', () => 0);
  assert.equal(pickAfterGen1?.id, 'sal-1');

  const pickAfterSal1 = pickNextDhikr(twoOnly, 'sal-1', () => 0);
  assert.equal(pickAfterSal1?.id, 'gen-1');

  const singleOnly = {
    enabled: true,
    intervalMinutes: 5,
    displayDurationSeconds: 5,
    enabledIds: ['gen-1'],
  };
  assert.equal(pickNextDhikr(singleOnly, 'gen-1')?.id, 'gen-1');

  const noneEnabled = {
    enabled: true,
    intervalMinutes: 5,
    displayDurationSeconds: 5,
    enabledIds: [],
  };
  assert.equal(pickNextDhikr(noneEnabled, 'gen-1'), null);
});
