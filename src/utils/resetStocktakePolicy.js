/**
 * Owner data-reset and stocktake-document policy.
 *
 * A reset is never a silent delete button: the owner must first download a
 * full backup, record its SHA-256 checksum in an immutable archive manifest,
 * write the exact confirmation phrase, and give a reason. Goods-only reset
 * zeroes quantities and unpublishes store items while preserving product
 * cards/costs/history. All-business-data reset deletes operational records
 * but always preserves settings, login users, owner secrets, audit logs and
 * archive manifests.
 */

export const DATA_RESET_CONFIRMATIONS = {
  goods: 'تصفير البضاعة',
  all: 'تصفير كل البيانات',
};

export const DATA_RESET_DELETE_COLLECTIONS = {
  goods: ['publicStoreItems'],
  all: [
    'publicStoreItems',
    'salePrivateNotes',
    'saleFinancials',
    'repairFinancials',
    'transactionFinancials',
    'productFinancials',
    'sales',
    'repairs',
    'installments',
    'transactions',
    'customers',
    'staff',
    'staffMovements',
    'shifts',
    'stocktakes',
    'products',
  ],
};

export const DATA_RESET_PRESERVED_COLLECTIONS = [
  'settings',
  'appUsers',
  'ownerSecrets',
  'auditLogs',
  'dataArchives',
  'userPreferences',
  'publicStoreInfo',
];

export function validateDataResetRequest({
  isOwner,
  scope,
  confirmation,
  reason,
  backupFileName,
  backupChecksum,
  backupSaved,
} = {}) {
  if (!isOwner) return { ok: false, error: 'تصفير البيانات مقتصر على المالك فقط.' };
  if (!Object.prototype.hasOwnProperty.call(DATA_RESET_CONFIRMATIONS, scope)) {
    return { ok: false, error: 'اختر نطاق التصفير: البضاعة فقط أو كل بيانات الشغل.' };
  }
  if (!backupSaved || !String(backupFileName || '').trim()) {
    return { ok: false, error: 'حمّل النسخة الاحتياطية الإجبارية واحفظها أولاً.' };
  }
  if (!/^[a-f0-9]{64}$/i.test(String(backupChecksum || ''))) {
    return { ok: false, error: 'بصمة النسخة الاحتياطية غير صالحة — أعد تحميل النسخة.' };
  }
  if (String(reason || '').trim().length < 5) {
    return { ok: false, error: 'اكتب سبب التصفير بوضوح (5 أحرف على الأقل).' };
  }
  if (String(confirmation || '').trim() !== DATA_RESET_CONFIRMATIONS[scope]) {
    return {
      ok: false,
      error: `اكتب عبارة التأكيد حرفياً: ${DATA_RESET_CONFIRMATIONS[scope]}`,
    };
  }
  return { ok: true, error: '' };
}

export function summarizeStocktakeLines(lines = []) {
  const clean = (Array.isArray(lines) ? lines : []).map((line) => {
    const systemQty = Math.max(0, Math.round(Number(line?.systemQty) || 0));
    const countedQty = Math.max(0, Math.round(Number(line?.countedQty) || 0));
    return { ...line, systemQty, countedQty, diffQty: countedQty - systemQty };
  });
  return {
    lines: clean,
    lineCount: clean.length,
    varianceLineCount: clean.filter((line) => line.diffQty !== 0).length,
    shortageQty: clean.reduce((sum, line) => sum + Math.max(0, -line.diffQty), 0),
    surplusQty: clean.reduce((sum, line) => sum + Math.max(0, line.diffQty), 0),
    netDiffQty: clean.reduce((sum, line) => sum + line.diffQty, 0),
  };
}

export function canApproveStocktake({ isOwner, role, perms } = {}) {
  return Boolean(
    isOwner ||
      role === 'manager' ||
      perms?.stocktake_add === true ||
      perms?.stocktake_edit === true
  );
}
