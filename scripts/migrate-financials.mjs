import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  decodeFirestoreDoc,
  encodeFirestoreValue,
  createGoogleAccessTokenProvider,
} from '../server/erpDataProvider.js';

/**
 * One-time, reversible, resumable migration engine isolating sensitive fields out of
 * `products`, `sales`, `repairs`, AND `transactions` into restricted collections:
 *   - productFinancials/{id}:     { ownerId, costPrice, updatedAt }
 *   - saleFinancials/{id}:        { ownerId, costTotal, profit, lineCosts?, lineProductIds?, updatedAt }
 *   - repairFinancials/{id}:      { ownerId, partsCost, lineCosts?, lineProductIds?, updatedAt }
 *   - salePrivateNotes/{id}:      { ownerId, internalNote, updatedAt }
 *   - transactionFinancials/{id}: { ownerId, costTotal?, profit?, priorCostPrices?, purchaseUnitCosts?, updatedAt }
 *
 * SAFETY:
 *   - Defaults to `--dry-run` (zero writes).
 *   - `--apply` enforces `confirmOwner` INSIDE `runFinancialMigration()` itself (NOT only CLI!).
 *   - Refuses to overwrite an existing backup file unless `--resume` with matching `resumeStatePath` is used.
 *   - Verifies EVERY copied value including `lineCosts`, `priorCostPrices`, and `purchaseUnitCosts`
 *     before stripping ANY legacy inline field.
 *   - Tracks auditable resume state (`copiedKeys`, `strippedKeys`) across interruptions.
 *   - Schema-2 backups bind the exact plan, source fields, expected stripped
 *     fields, and pre-existing isolated documents. Resume and rollback abort
 *     instead of overwriting later edits or unrelated isolated fields.
 *   - Existing isolated documents are merged field-by-field after a full
 *     preflight; they are never silently replaced as whole documents.
 */

const SENSITIVE_NESTED_KEYS = new Set([
  'costPrice', 'lastPurchasePrice', 'costTotal', 'profit', 'internalNote',
  'partsCost', 'priorCostPrice', 'lineCosts', 'priorCostPrices',
  'purchaseUnitCosts', 'unitCost', 'supplierPrice',
]);

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((value, index) => deepEqual(value, b[index]));
  }
  if (typeof a === 'object') {
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();
    return deepEqual(aKeys, bKeys) && aKeys.every((key) => deepEqual(a[key], b[key]));
  }
  return false;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function checksumJson(value) {
  return crypto.createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

/**
 * Recursively removes known sensitive keys from nested maps/arrays.
 * Repair part costs keep their public shape as zero; purchase item unit
 * prices are zeroed only in purchase documents. Returns [clean, changed].
 */
function sanitizeNestedSensitive(value, { purchaseDoc = false, parentKey = '' } = {}) {
  if (Array.isArray(value)) {
    let changed = false;
    const clean = value.map((entry) => {
      const [next, entryChanged] = sanitizeNestedSensitive(entry, { purchaseDoc, parentKey });
      changed ||= entryChanged;
      return next;
    });
    return [clean, changed];
  }
  if (!value || typeof value !== 'object') return [value, false];
  let changed = false;
  const clean = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_NESTED_KEYS.has(key)) {
      changed = true;
      continue;
    }
    if (key === 'cost' && parentKey === 'partsLog') {
      clean[key] = 0;
      changed ||= entry !== 0;
      continue;
    }
    if (key === 'cost' && ['items', 'partsLog'].includes(parentKey)) {
      changed = true;
      continue;
    }
    if (purchaseDoc && parentKey === 'items' && key === 'unitPrice') {
      clean[key] = 0;
      changed ||= entry !== 0;
      continue;
    }
    const [next, entryChanged] = sanitizeNestedSensitive(entry, { purchaseDoc, parentKey: key });
    clean[key] = next;
    changed ||= entryChanged;
  }
  return [clean, changed];
}

function hasNestedSensitive(value, options = {}) {
  return sanitizeNestedSensitive(value, options)[1];
}

function isValidCostValue(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function isValidSignedValue(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function buildFinancialMigrationPlan({
  products = [],
  sales = [],
  repairs = [],
  transactions = [],
  nowIso = new Date().toISOString(),
}) {
  const writes = [];
  const strips = [];
  const validationErrors = [];
  const ownerIds = [...new Set([...products, ...sales, ...repairs, ...transactions].map((d) => d?.ownerId).filter(Boolean))];
  const backup = {
    schemaVersion: 2,
    runId: checksumJson({ nowIso, ownerIds, ids: [...products, ...sales, ...repairs, ...transactions].map((d) => d?.id).filter(Boolean).sort() }).slice(0, 32),
    ownerId: ownerIds.length === 1 ? ownerIds[0] : '',
    createdAt: nowIso,
    products: {},
    sales: {},
    repairs: {},
    transactions: {},
    documents: { products: {}, sales: {}, repairs: {}, transactions: {} },
    isolatedBefore: {},
    plan: null,
  };
  const stripByKey = new Map();
  const addStrip = (strip) => {
    const key = `${strip.collection}:${strip.id}`;
    const existing = stripByKey.get(key);
    if (!existing) {
      const next = { ...strip, deleteFields: [...new Set(strip.deleteFields || [])], setFields: { ...(strip.setFields || {}) } };
      stripByKey.set(key, next);
      strips.push(next);
      return next;
    }
    existing.deleteFields = [...new Set([...existing.deleteFields, ...(strip.deleteFields || [])])];
    existing.setFields = { ...existing.setFields, ...(strip.setFields || {}) };
    return existing;
  };

  for (const p of products) {
    if (!p?.id || !p.ownerId || (p.costPrice === undefined && p.lastPurchasePrice === undefined)) continue;
    if (p.costPrice !== undefined && !isValidCostValue(p.costPrice)) validationErrors.push({ collection: 'products', id: p.id, field: 'costPrice', reason: 'invalid_or_negative_cost' });
    if (p.lastPurchasePrice !== undefined && !isValidCostValue(p.lastPurchasePrice)) validationErrors.push({ collection: 'products', id: p.id, field: 'lastPurchasePrice', reason: 'invalid_or_negative_cost' });
    backup.products[p.id] = {
      ownerId: p.ownerId,
      ...(p.costPrice !== undefined ? { costPrice: p.costPrice } : {}),
      ...(p.lastPurchasePrice !== undefined ? { lastPurchasePrice: p.lastPurchasePrice } : {}),
    };
    writes.push({
      collection: 'productFinancials',
      id: p.id,
      data: {
        ownerId: p.ownerId,
        ...(p.costPrice !== undefined ? { costPrice: p.costPrice } : {}),
        ...(p.lastPurchasePrice !== undefined ? { lastPurchasePrice: p.lastPurchasePrice } : {}),
        updatedAt: nowIso,
      },
    });
    addStrip({
      collection: 'products',
      id: p.id,
      deleteFields: [...(p.costPrice !== undefined ? ['costPrice'] : []), ...(p.lastPurchasePrice !== undefined ? ['lastPurchasePrice'] : [])],
    });
  }

  for (const s of sales) {
    if (!s?.id || !s.ownerId) continue;
    const hasCost = s.costTotal !== undefined;
    const hasProfit = s.profit !== undefined;
    const hasNote = s.internalNote !== undefined && String(s.internalNote).trim().length > 0;
    const hasLineCosts = Array.isArray(s.items) && s.items.some((li) => li && li.costPrice !== undefined);
    if (!hasCost && !hasProfit && !hasNote && !hasLineCosts) continue;
    if (hasCost && !isValidCostValue(s.costTotal)) validationErrors.push({ collection: 'sales', id: s.id, field: 'costTotal', reason: 'invalid_or_negative_cost' });
    if (hasProfit && !isValidSignedValue(s.profit)) validationErrors.push({ collection: 'sales', id: s.id, field: 'profit', reason: 'invalid_number' });
    if (s.internalNote !== undefined && (typeof s.internalNote !== 'string' || s.internalNote.length > 500)) validationErrors.push({ collection: 'sales', id: s.id, field: 'internalNote', reason: 'invalid_or_too_long_note' });
    if (Array.isArray(s.items)) s.items.forEach((li, index) => {
      if (li?.costPrice !== undefined && li.costPrice !== null && !isValidCostValue(li.costPrice)) validationErrors.push({ collection: 'sales', id: s.id, field: `items[${index}].costPrice`, reason: 'invalid_or_negative_cost' });
    });

    backup.sales[s.id] = {
      ownerId: s.ownerId,
      ...(hasCost ? { costTotal: s.costTotal } : {}),
      ...(hasProfit ? { profit: s.profit } : {}),
      ...(s.internalNote !== undefined ? { internalNote: s.internalNote } : {}),
      ...(hasLineCosts ? { items: structuredClone(s.items) } : {}),
    };

    if (hasCost || hasProfit || hasLineCosts) {
      // Preserve unknown line costs as null; never fabricate a zero historical cost.
      const lineCosts = Array.isArray(s.items) ? s.items.map((li) => recordedCostOrNull(li?.costPrice)) : undefined;
      writes.push({
        collection: 'saleFinancials',
        id: s.id,
        data: {
          ownerId: s.ownerId,
          ...(hasCost ? { costTotal: s.costTotal } : {}),
          ...(hasProfit ? { profit: s.profit } : {}),
          ...(lineCosts ? { lineCosts, lineProductIds: s.items.map((li) => String(li?.productId ?? '').trim()) } : {}),
          updatedAt: nowIso,
        },
      });
    }
    if (hasNote) {
      writes.push({
        collection: 'salePrivateNotes',
        id: s.id,
        data: {
          ownerId: s.ownerId,
          internalNote: s.internalNote,
          updatedAt: nowIso,
        },
      });
    }
    const deleteFields = [];
    if (hasCost) deleteFields.push('costTotal');
    if (hasProfit) deleteFields.push('profit');
    if (s.internalNote !== undefined) deleteFields.push('internalNote');
    const cleanItems = hasLineCosts
      ? s.items.map((li) => {
          const { costPrice: _lc, ...rest } = li || {};
          return rest;
        })
      : undefined;
    addStrip({
      collection: 'sales',
      id: s.id,
      deleteFields,
      ...(cleanItems ? { setFields: { items: cleanItems } } : {}),
    });
  }

  for (const r of repairs) {
    if (!r?.id || !r.ownerId) continue;
    const hasPartsCost = r.partsCost !== undefined;
    const hasLogCosts = Array.isArray(r.partsLog) && r.partsLog.some((pl) => pl && pl.cost !== undefined && pl.cost !== 0);
    if (!hasPartsCost && !hasLogCosts) continue;
    if (hasPartsCost && !isValidCostValue(r.partsCost)) validationErrors.push({ collection: 'repairs', id: r.id, field: 'partsCost', reason: 'invalid_or_negative_cost' });
    if (Array.isArray(r.partsLog)) r.partsLog.forEach((pl, index) => {
      if (pl?.cost !== undefined && pl.cost !== null && !isValidCostValue(pl.cost)) validationErrors.push({ collection: 'repairs', id: r.id, field: `partsLog[${index}].cost`, reason: 'invalid_or_negative_cost' });
    });
    backup.repairs[r.id] = {
      ownerId: r.ownerId,
      ...(hasPartsCost ? { partsCost: r.partsCost } : {}),
      ...(Array.isArray(r.partsLog) ? { partsLog: structuredClone(r.partsLog) } : {}),
    };
    // Preserve unknown per-part costs as null; zero is a valid recorded cost.
    const lineCosts = Array.isArray(r.partsLog) ? r.partsLog.map((pl) => recordedCostOrNull(pl?.cost)) : undefined;
    writes.push({
      collection: 'repairFinancials',
      id: r.id,
      data: {
        ownerId: r.ownerId,
        ...(hasPartsCost ? { partsCost: r.partsCost } : {}),
        ...(lineCosts ? { lineCosts, lineProductIds: r.partsLog.map((pl) => String(pl?.productId ?? '').trim()) } : {}),
        updatedAt: nowIso,
      },
    });
    const cleanLog = hasLogCosts ? r.partsLog.map((pl) => ({ ...pl, cost: 0 })) : undefined;
    addStrip({
      collection: 'repairs',
      id: r.id,
      deleteFields: hasPartsCost ? ['partsCost'] : [],
      ...(cleanLog ? { setFields: { partsLog: cleanLog } } : {}),
    });
  }

  for (const t of transactions) {
    if (!t?.id || !t.ownerId) continue;
    const isPurchaseDoc =
      t.type === 'purchase' ||
      t.type === 'purchase_return' ||
      String(t.category || '').includes('شراء');
    const hasCost = t.costTotal !== undefined;
    const hasProfit = t.profit !== undefined;
    const hasPriorCosts = Array.isArray(t.items) && t.items.some((li) => li && li.priorCostPrice !== undefined);
    const hasPurchaseUnitCosts = isPurchaseDoc && Array.isArray(t.items) && t.items.some((li) => li && Number(li.unitPrice) > 0);
    const rawNote = typeof t.note === 'string' ? t.note : '';
    const sanitizedNote = isPurchaseDoc
      ? rawNote
          .replace(/\s*@\s*[0-9]+(?:[.,][0-9]+)?/g, '')
          .replace(/بسعر\s+[0-9]+(?:[.,][0-9]+)?(?:\s*[^\s|=،]+)?/g, 'بسعر [محجوب]')
          .trim()
      : rawNote;
    const hasSensitiveNote = isPurchaseDoc && rawNote && sanitizedNote !== rawNote;

    if (!hasCost && !hasProfit && !hasPriorCosts && !hasPurchaseUnitCosts && !hasSensitiveNote) continue;
    if (hasCost && !isValidSignedValue(t.costTotal)) validationErrors.push({ collection: 'transactions', id: t.id, field: 'costTotal', reason: 'invalid_number' });
    if (hasProfit && !isValidSignedValue(t.profit)) validationErrors.push({ collection: 'transactions', id: t.id, field: 'profit', reason: 'invalid_number' });
    if (Array.isArray(t.items)) t.items.forEach((li, index) => {
      if (li?.priorCostPrice !== undefined && li.priorCostPrice !== null && !isValidCostValue(li.priorCostPrice)) validationErrors.push({ collection: 'transactions', id: t.id, field: `items[${index}].priorCostPrice`, reason: 'invalid_or_negative_cost' });
      if (isPurchaseDoc && li?.unitPrice !== undefined && li.unitPrice !== null && !isValidCostValue(li.unitPrice)) validationErrors.push({ collection: 'transactions', id: t.id, field: `items[${index}].unitPrice`, reason: 'invalid_or_negative_cost' });
    });

    backup.transactions[t.id] = {
      ownerId: t.ownerId,
      ...(hasCost ? { costTotal: t.costTotal } : {}),
      ...(hasProfit ? { profit: t.profit } : {}),
      ...(hasSensitiveNote ? { note: rawNote } : {}),
      ...(Array.isArray(t.items) ? { items: structuredClone(t.items) } : {}),
      ...(hasPurchaseUnitCosts ? { _financialMigration: { purchaseUnitCosts: true } } : {}),
    };

    if (hasCost || hasProfit || hasPriorCosts || hasPurchaseUnitCosts) {
      const finData = { ownerId: t.ownerId, updatedAt: nowIso };
      if (hasCost) finData.costTotal = t.costTotal;
      if (hasProfit) finData.profit = t.profit;
      if (hasPriorCosts) finData.priorCostPrices = t.items.map((li) => recordedCostOrNull(li?.priorCostPrice));
      if (hasPurchaseUnitCosts) finData.purchaseUnitCosts = t.items.map((li) => recordedCostOrNull(li?.unitPrice));
      if (hasPriorCosts || hasPurchaseUnitCosts) finData.lineProductIds = t.items.map((li) => String(li?.productId ?? '').trim());

      writes.push({
        collection: 'transactionFinancials',
        id: t.id,
        data: finData,
      });
    }

    const deleteFields = [];
    if (hasCost) deleteFields.push('costTotal');
    if (hasProfit) deleteFields.push('profit');
    const setFields = {};
    if (hasPriorCosts || hasPurchaseUnitCosts) {
      setFields.items = t.items.map((li) => {
        const { priorCostPrice: _pc, ...rest } = li || {};
        return isPurchaseDoc ? { ...rest, unitPrice: 0 } : rest;
      });
    }
    if (hasSensitiveNote) {
      setFields.note = sanitizedNote;
    }
    addStrip({
      collection: 'transactions',
      id: t.id,
      deleteFields,
      ...(Object.keys(setFields).length > 0 ? { setFields } : {}),
    });
  }

  // Final recursive sweep: arbitrary nested maps/arrays must not retain a
  // known sensitive key merely because it was outside items/partsLog.
  const publicCollections = [
    ['products', products, false],
    ['sales', sales, false],
    ['repairs', repairs, false],
    ['transactions', transactions, null],
  ];
  for (const [collection, docs, purchaseFlag] of publicCollections) {
    for (const doc of docs) {
      if (!doc?.id || !doc.ownerId) continue;
      const purchaseDoc = purchaseFlag === null
        ? doc.type === 'purchase' || doc.type === 'purchase_return' || String(doc.category || '').includes('شراء')
        : purchaseFlag;
      const setFields = {};
      for (const [field, value] of Object.entries(doc)) {
        if (['id', 'ownerId'].includes(field)) continue;
        const [clean, changed] = sanitizeNestedSensitive(value, { purchaseDoc, parentKey: field });
        if (changed && !SENSITIVE_NESTED_KEYS.has(field)) setFields[field] = clean;
      }
      if (Object.keys(setFields).length > 0) {
        if (!backup[collection][doc.id]) backup[collection][doc.id] = { ownerId: doc.ownerId };
        addStrip({ collection, id: doc.id, deleteFields: [], setFields });
      }
    }
  }

  const sourceByCollection = { products, sales, repairs, transactions };
  for (const strip of strips) {
    if (!Object.keys(strip.setFields || {}).length) delete strip.setFields;
    const source = sourceByCollection[strip.collection].find((doc) => doc?.id === strip.id) || {};
    const originalFields = {};
    const expectedFields = {};
    for (const field of strip.deleteFields || []) {
      if (field in source) originalFields[field] = structuredClone(source[field]);
    }
    for (const [field, value] of Object.entries(strip.setFields || {})) {
      if (field in source) originalFields[field] = structuredClone(source[field]);
      expectedFields[field] = structuredClone(value);
    }
    backup.documents[strip.collection][strip.id] = {
      ownerId: source.ownerId || backup.ownerId,
      deleteFields: [...(strip.deleteFields || [])],
      originalFields,
      expectedFields,
    };
    if (!backup[strip.collection][strip.id]) {
      backup[strip.collection][strip.id] = { ownerId: source.ownerId || backup.ownerId };
    }
  }
  backup.plan = structuredClone({ writes, strips });
  backup.planChecksum = checksumJson(backup.plan);
  return { writes, strips, backup, validationErrors };
}

function recordedCostOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function arraysEqualNum(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === null || a[i] === undefined || b[i] === null || b[i] === undefined) {
      if (a[i] !== b[i]) return false;
      continue;
    }
    const av = Number(a[i]);
    const bv = Number(b[i]);
    if (!Number.isFinite(av) || !Number.isFinite(bv) || av !== bv) return false;
  }
  return true;
}


function splitDocMetadata(doc) {
  if (!doc) return { data: null, updateTime: '' };
  const { _updateTime, _documentName, ...data } = doc;
  return { data, updateTime: _updateTime || '' };
}

function isolatedConflict(existing, expected) {
  if (!existing) return false;
  if (existing.ownerId !== expected.ownerId) return true;
  return Object.entries(expected).some(([field, value]) =>
    field !== 'updatedAt' && field in existing && !deepEqual(existing[field], value));
}

function isolatedMatchesExpected(existing, expected) {
  return Boolean(existing) && Object.entries(expected).every(([field, value]) =>
    field === 'updatedAt' || deepEqual(existing[field], value));
}

export async function runFinancialMigration(
  adapter,
  {
    mode = 'dry-run',
    confirmOwner = '',
    backupPath = '',
    resume = false,
    resumeStatePath = '',
    nowIso = new Date().toISOString(),
  } = {}
) {
  if (mode === 'rollback') {
    if (!String(confirmOwner || '').trim()) {
      return {
        ok: false,
        code: 'CONFIRM_OWNER_REQUIRED',
        error: 'يلزم تمرير confirmOwner مطابق لمالك مساحة العمل قبل أي رجوع.',
      };
    }
    if (!backupPath) return { ok: false, code: 'ROLLBACK_BACKUP_REQUIRED', error: 'مسار النسخة الاحتياطية مطلوب للرجوع.' };
    const bk =
      typeof adapter.loadBackup === 'function'
        ? await adapter.loadBackup(backupPath)
        : JSON.parse(fs.readFileSync(backupPath, 'utf8'));

    const checkOwners = [
      ...Object.values(bk.products || {}),
      ...Object.values(bk.sales || {}),
      ...Object.values(bk.repairs || {}),
      ...Object.values(bk.transactions || {}),
    ];
    for (const d of checkOwners) {
      if (d?.ownerId && String(d.ownerId) !== String(confirmOwner).trim()) {
        return {
          ok: false,
          code: 'CONFIRM_OWNER_MISMATCH',
          error: `تأكيد المالك (${confirmOwner}) لا يطابق ownerId داخل النسخة الاحتياطية (${d.ownerId}).`,
        };
      }
    }


    if (bk.schemaVersion === 2) {
      if (!bk.plan || bk.planChecksum !== checksumJson(bk.plan) || String(bk.ownerId || '') !== String(confirmOwner).trim()) {
        return { ok: false, code: 'ROLLBACK_BACKUP_PLAN_MISMATCH', error: 'النسخة الاحتياطية لا تطابق خطتها أو مالكها؛ تم إيقاف الرجوع دون كتابة.' };
      }
      const publicBefore = new Map();
      const isolatedBeforeRollback = new Map();
      // Full preflight: rollback must never overwrite edits made after migration.
      for (const [collection, docs] of Object.entries(bk.documents || {})) {
        for (const [id, record] of Object.entries(docs || {})) {
          const current = await adapter.getDoc(collection, id);
          if (!current || String(current.ownerId || '') !== String(confirmOwner).trim()) {
            return { ok: false, code: 'ROLLBACK_PUBLIC_DOC_MISSING_OR_OWNER_MISMATCH', error: `المستند العام ${collection}/${id} مفقود أو تابع لمالك مختلف؛ تم إيقاف الرجوع دون كتابة.` };
          }
          for (const field of record.deleteFields || []) {
            if (field in current && !deepEqual(current[field], record.originalFields?.[field])) {
              return { ok: false, code: 'ROLLBACK_LATER_EDIT_CONFLICT', error: `تغيّر الحقل ${collection}/${id}.${field} بعد الترحيل؛ تم إيقاف الرجوع بدلاً من طمس التعديل اللاحق.`, conflict: { collection, id, field } };
            }
          }
          for (const [field, expected] of Object.entries(record.expectedFields || {})) {
            if (!deepEqual(current[field], expected) && !deepEqual(current[field], record.originalFields?.[field])) {
              return { ok: false, code: 'ROLLBACK_LATER_EDIT_CONFLICT', error: `تغيّر الحقل ${collection}/${id}.${field} بعد الترحيل؛ تم إيقاف الرجوع بدلاً من طمس التعديل اللاحق.`, conflict: { collection, id, field } };
            }
          }
          publicBefore.set(`${collection}:${id}`, current);
        }
      }
      for (const write of bk.plan.writes || []) {
        const key = `${write.collection}:${write.id}`;
        const current = await adapter.getDoc(write.collection, write.id);
        const before = bk.isolatedBefore?.[key] ?? null;
        if (current && String(current.ownerId || '') !== String(confirmOwner).trim()) {
          return { ok: false, code: 'ROLLBACK_ISOLATED_OWNER_MISMATCH', error: `المستند المعزول ${key} تابع لمالك مختلف؛ تم إيقاف الرجوع دون كتابة.` };
        }
        if (!current && before) {
          return { ok: false, code: 'ROLLBACK_LATER_EDIT_CONFLICT', error: `حُذف المستند المعزول ${key} بعد الترحيل؛ تم إيقاف الرجوع دون كتابة.`, conflict: { collection: write.collection, id: write.id } };
        }
        if (current) {
          const allowedKeys = new Set([...Object.keys(before || {}), ...Object.keys(write.data || {})]);
          const extraKeys = Object.keys(current).filter((field) => !allowedKeys.has(field));
          if (extraKeys.length > 0) {
            return { ok: false, code: 'ROLLBACK_LATER_EDIT_CONFLICT', error: `أُضيفت حقول لاحقة إلى ${key} بعد الترحيل؛ تم إيقاف الرجوع بدلاً من حذفها.`, conflict: { collection: write.collection, id: write.id, fields: extraKeys } };
          }
          for (const [field, expected] of Object.entries(write.data || {})) {
            if (field === 'updatedAt') continue;
            const beforeValue = before?.[field];
            if (!deepEqual(current[field], expected) && !deepEqual(current[field], beforeValue)) {
              return { ok: false, code: 'ROLLBACK_LATER_EDIT_CONFLICT', error: `تغيّر المستند المعزول ${key}.${field} بعد الترحيل؛ تم إيقاف الرجوع دون كتابة.`, conflict: { collection: write.collection, id: write.id, field } };
            }
          }
        }
        isolatedBeforeRollback.set(key, current);
      }
      let restored = 0;
      for (const [collection, docs] of Object.entries(bk.documents || {})) {
        for (const [id, record] of Object.entries(docs || {})) {
          if (Object.keys(record.originalFields || {}).length > 0) {
            await adapter.patchDoc(collection, id, structuredClone(record.originalFields));
          }
          restored += 1;
        }
      }
      for (const write of bk.plan.writes || []) {
        const key = `${write.collection}:${write.id}`;
        const before = bk.isolatedBefore?.[key] ?? null;
        const current = await adapter.getDoc(write.collection, write.id);
        if (!current) continue;
        if (!before) {
          if (typeof adapter.deleteDoc !== 'function') throw new Error('ROLLBACK_DELETE_ADAPTER_REQUIRED');
          await adapter.deleteDoc(write.collection, write.id);
        } else {
          const restoreFields = {};
          const deleteFields = [];
          for (const field of Object.keys(write.data || {})) {
            if (field in before) restoreFields[field] = structuredClone(before[field]);
            else deleteFields.push(field);
          }
          if (Object.keys(restoreFields).length > 0) await adapter.patchDoc(write.collection, write.id, restoreFields);
          if (deleteFields.length > 0) await adapter.stripDoc(write.collection, write.id, deleteFields, null);
        }
      }
      return { ok: true, mode: 'rollback', restored, runId: bk.runId };
    }

    // Legacy schema-1 rollback preflight.
    // This prevents a late owner mismatch from leaving a partially rolled-back workspace.
    const isolatedTargets = [
      ...Object.keys(bk.products || {}).map((id) => ['productFinancials', id]),
      ...Object.entries(bk.sales || {}).flatMap(([id, data]) => [
        ...(('costTotal' in data || 'profit' in data || (Array.isArray(data.items) && data.items.some((li) => li?.costPrice !== undefined))) ? [['saleFinancials', id]] : []),
        ...(('internalNote' in data) ? [['salePrivateNotes', id]] : []),
      ]),
      ...Object.entries(bk.repairs || {}).flatMap(([id, data]) =>
        ('partsCost' in data || (Array.isArray(data.partsLog) && data.partsLog.some((pl) => pl?.cost !== undefined)))
          ? [['repairFinancials', id]] : []),
      ...Object.entries(bk.transactions || {}).flatMap(([id, data]) =>
        ('costTotal' in data || 'profit' in data
          || (Array.isArray(data.items) && data.items.some((li) => li?.priorCostPrice !== undefined))
          || data._financialMigration?.purchaseUnitCosts === true)
          ? [['transactionFinancials', id]] : []),
    ];
    for (const [collection, id] of isolatedTargets) {
      const existing = await adapter.getDoc(collection, id);
      if (existing && String(existing.ownerId || '') !== String(confirmOwner).trim()) {
        return {
          ok: false,
          code: 'ROLLBACK_ISOLATED_OWNER_MISMATCH',
          error: `المستند المعزول ${collection}/${id} تابع لمالك مختلف؛ تم إيقاف الرجوع قبل تعديل أي مستند عام.`,
        };
      }
    }

    let restored = 0;
    const removeIsolated = async (collection, id) => {
      if (typeof adapter.deleteDoc !== 'function') {
        throw new Error('ROLLBACK_DELETE_ADAPTER_REQUIRED: adapter.deleteDoc is required to remove isolated records safely.');
      }
      const existing = await adapter.getDoc(collection, id);
      if (!existing) return;
      if (String(existing.ownerId || '') !== String(confirmOwner).trim()) {
        throw new Error(`ROLLBACK_ISOLATED_OWNER_MISMATCH: refusing to delete ${collection}/${id} because its ownerId does not match the confirmed workspace.`);
      }
      await adapter.deleteDoc(collection, id);
    };
    for (const [id, data] of Object.entries(bk.products || {})) {
      await adapter.patchDoc('products', id, { costPrice: data.costPrice });
      await removeIsolated('productFinancials', id);
      restored += 1;
    }
    for (const [id, data] of Object.entries(bk.sales || {})) {
      const patch = {};
      if ('costTotal' in data) patch.costTotal = data.costTotal;
      if ('profit' in data) patch.profit = data.profit;
      if ('internalNote' in data) patch.internalNote = data.internalNote;
      if ('items' in data) patch.items = data.items;
      await adapter.patchDoc('sales', id, patch);
      if ('costTotal' in data || 'profit' in data || (Array.isArray(data.items) && data.items.some((li) => li?.costPrice !== undefined))) {
        await removeIsolated('saleFinancials', id);
      }
      if ('internalNote' in data) await removeIsolated('salePrivateNotes', id);
      restored += 1;
    }
    for (const [id, data] of Object.entries(bk.repairs || {})) {
      const patch = {};
      if ('partsCost' in data) patch.partsCost = data.partsCost;
      if ('partsLog' in data) patch.partsLog = data.partsLog;
      await adapter.patchDoc('repairs', id, patch);
      if ('partsCost' in data || (Array.isArray(data.partsLog) && data.partsLog.some((pl) => pl?.cost !== undefined))) {
        await removeIsolated('repairFinancials', id);
      }
      restored += 1;
    }
    for (const [id, data] of Object.entries(bk.transactions || {})) {
      const patch = {};
      if ('costTotal' in data) patch.costTotal = data.costTotal;
      if ('profit' in data) patch.profit = data.profit;
      if ('note' in data) patch.note = data.note;
      if ('items' in data) patch.items = data.items;
      await adapter.patchDoc('transactions', id, patch);
      if ('costTotal' in data || 'profit' in data
        || (Array.isArray(data.items) && data.items.some((li) => li?.priorCostPrice !== undefined))
        || data._financialMigration?.purchaseUnitCosts === true) {
        await removeIsolated('transactionFinancials', id);
      }
      restored += 1;
    }
    return { ok: true, mode: 'rollback', restored };
  }

  const readTime = new Date().toISOString();
  const [products, sales, repairs, transactions] = await Promise.all([
    adapter.listDocs('products', readTime),
    adapter.listDocs('sales', readTime),
    adapter.listDocs('repairs', readTime),
    adapter.listDocs('transactions', readTime),
  ]);

  const plan = buildFinancialMigrationPlan({ products, sales, repairs, transactions, nowIso });
  const summary = {
    mode,
    resume,
    counts: {
      productsToMigrate: Object.keys(plan.backup.products).length,
      salesToMigrate: Object.keys(plan.backup.sales).length,
      repairsToMigrate: Object.keys(plan.backup.repairs).length,
      transactionsToMigrate: Object.keys(plan.backup.transactions).length,
      isolatedWrites: plan.writes.length,
      inlineStrips: plan.strips.length,
    },
    mismatches: [],
    validationErrors: plan.validationErrors || [],
    applied: false,
  };

  if (mode !== 'apply') {
    return { ok: summary.validationErrors.length === 0, ...(summary.validationErrors.length ? { code: 'MIGRATION_VALIDATION_FAILED' } : {}), ...summary }; // never print cost/note samples
  }
  if (summary.validationErrors.length > 0) {
    return { ok: false, code: 'MIGRATION_VALIDATION_FAILED', error: 'توجد قيم مالية غير صالحة أو سالبة أو ملاحظة أطول من الحد؛ تم إيقاف الترحيل قبل أي كتابة بدلاً من تحويلها إلى صفر أو قصّها.', ...summary };
  }

  // Enforce confirmOwner strictly INSIDE the migration engine (never CLI-only!)
  if (!String(confirmOwner || '').trim()) {
    return { ok: false, code: 'CONFIRM_OWNER_REQUIRED', error: 'يلزم تمرير confirmOwner مطابق لمالك مساحة العمل قبل أي تنفيذ.' };
  }
  const allOwners = new Set([
    ...products.map((d) => d.ownerId).filter(Boolean),
    ...sales.map((d) => d.ownerId).filter(Boolean),
    ...repairs.map((d) => d.ownerId).filter(Boolean),
    ...transactions.map((d) => d.ownerId).filter(Boolean),
  ]);
  for (const ow of allOwners) {
    if (String(ow) !== String(confirmOwner).trim()) {
      return {
        ok: false,
        code: 'CONFIRM_OWNER_MISMATCH',
        error: `تأكيد المالك (${confirmOwner}) لا يطابق ownerId الموجود في البيانات (${ow}).`,
      };
    }
  }

  if (!backupPath) {
    return { ok: false, code: 'BACKUP_PATH_REQUIRED_BEFORE_APPLY', error: 'مسار النسخة الاحتياطية إجباري قبل الترحيل.' };
  }
  if (!resumeStatePath) {
    return { ok: false, code: 'RESUME_STATE_REQUIRED', error: 'مسار ملف حالة الاستئناف إجباري قبل أي ترحيل حتى يمكن الاستكمال بأمان بعد أي توقف.' };
  }
  if (path.resolve(backupPath) === path.resolve(resumeStatePath)) {
    return { ok: false, code: 'BACKUP_AND_RESUME_STATE_MUST_DIFFER', error: 'يجب أن يكون مسار النسخة الاحتياطية مختلفًا عن مسار حالة الاستئناف.' };
  }

  const backupExists =
    typeof adapter.backupExists === 'function'
      ? await adapter.backupExists(backupPath)
      : fs.existsSync(backupPath);

  if (resume && !resumeStatePath) {
    return { ok: false, code: 'RESUME_STATE_REQUIRED', error: 'لا يمكن استكمال الترحيل دون مسار ملف حالة الاستئناف الأصلي.' };
  }
  if (resume && !backupExists) {
    return { ok: false, code: 'RESUME_BACKUP_NOT_FOUND', error: 'لا توجد نسخة احتياطية سابقة بهذا المسار؛ أوقف الاستئناف واختر مساراً جديداً لبدء ترحيل مستقل.' };
  }
  if (backupExists && !resume) {
    return {
      ok: false,
      code: 'BACKUP_ALREADY_EXISTS_REFUSING_OVERWRITE',
      error: 'ملف النسخة الاحتياطية موجود مسبقاً — يُمنع استبداله. استخدم resume:true لاستكمال ترحيل متوقف أو اختر مساراً جديداً.',
    };
  }

  // 1) Bind apply/resume to one immutable schema-2 plan. Resume never
  // rebuilds a plan from changed source data.
  let activePlan = plan;
  let activeBackup = plan.backup;
  if (resume) {
    const savedBackup = typeof adapter.loadBackup === 'function'
      ? await adapter.loadBackup(backupPath)
      : JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    if (!savedBackup || savedBackup.schemaVersion !== 2 || !savedBackup.plan
      || savedBackup.planChecksum !== checksumJson(savedBackup.plan)
      || String(savedBackup.ownerId || '') !== String(confirmOwner).trim()) {
      return { ok: false, code: 'RESUME_BACKUP_PLAN_MISMATCH', error: 'النسخة الاحتياطية الأصلية غير صالحة أو لا تطابق خطتها ومالكها؛ تم إيقاف الاستئناف دون كتابة.' };
    }
    activeBackup = savedBackup;
    activePlan = savedBackup.plan;
    summary.counts = {
      productsToMigrate: Object.keys(savedBackup.products || {}).length,
      salesToMigrate: Object.keys(savedBackup.sales || {}).length,
      repairsToMigrate: Object.keys(savedBackup.repairs || {}).length,
      transactionsToMigrate: Object.keys(savedBackup.transactions || {}).length,
      isolatedWrites: activePlan.writes.length,
      inlineStrips: activePlan.strips.length,
    };
  }
  summary.runId = activeBackup.runId;
  summary.planChecksum = activeBackup.planChecksum;
  summary.backupChecksum = checksumJson(activeBackup);

  const loadedState = resume && resumeStatePath && typeof adapter.loadResumeState === 'function'
    ? await adapter.loadResumeState(resumeStatePath)
    : resume && resumeStatePath && fs.existsSync(resumeStatePath)
      ? JSON.parse(fs.readFileSync(resumeStatePath, 'utf8'))
      : null;
  if (resume && (
    !loadedState
    || loadedState.backupPath !== backupPath
    || loadedState.backupChecksum !== summary.backupChecksum
    || loadedState.runId !== activeBackup.runId
    || loadedState.ownerId !== String(confirmOwner).trim()
    || loadedState.planChecksum !== activeBackup.planChecksum
    || !Array.isArray(loadedState.copiedKeys)
    || !Array.isArray(loadedState.strippedKeys)
  )) {
    return {
      ok: false,
      code: 'RESUME_STATE_MISMATCH',
      error: 'ملف حالة الاستئناف غير موجود أو لا يطابق النسخة والخطة الأصليتين؛ تم إيقاف الاستكمال دون كتابة.',
    };
  }
  const state = loadedState || { copiedKeys: [], strippedKeys: [] };
  const copiedSet = new Set(state.copiedKeys || []);
  const strippedSet = new Set(state.strippedKeys || []);
  const persistState = async () => {
    const next = {
      schemaVersion: 2,
      runId: activeBackup.runId,
      ownerId: String(confirmOwner).trim(),
      planChecksum: activeBackup.planChecksum,
      updatedAt: nowIso,
      backupPath,
      backupChecksum: summary.backupChecksum,
      copiedKeys: Array.from(copiedSet),
      strippedKeys: Array.from(strippedSet),
    };
    if (!resumeStatePath) return;
    if (typeof adapter.saveResumeState === 'function') {
      await adapter.saveResumeState(resumeStatePath, next);
    } else {
      fs.mkdirSync(path.dirname(resumeStatePath), { recursive: true });
      const tempStatePath = `${resumeStatePath}.tmp-${process.pid}`;
      const fd = fs.openSync(tempStatePath, 'w', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(next, null, 2), 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tempStatePath, resumeStatePath);
    }
  };

  if (resume) {
    const currentByCollection = { products, sales, repairs, transactions };
    for (const [collection, docs] of Object.entries(activeBackup.documents || {})) {
      for (const [id, record] of Object.entries(docs || {})) {
        const current = currentByCollection[collection].find((doc) => doc?.id === id);
        if (!current || String(current.ownerId || '') !== String(confirmOwner).trim()) {
          return { ok: false, code: 'RESUME_SOURCE_CHANGED', error: `المستند المصدر ${collection}/${id} مفقود أو تغيّر مالكه؛ تم إيقاف الاستئناف دون كتابة.`, ...summary };
        }
        for (const field of record.deleteFields || []) {
          if (field in current && !deepEqual(current[field], record.originalFields?.[field])) {
            return { ok: false, code: 'RESUME_SOURCE_CHANGED', error: `تغيّر الحقل المصدر ${collection}/${id}.${field} بعد بدء الترحيل؛ تم إيقاف الاستئناف دون كتابة.`, ...summary };
          }
        }
        for (const [field, expected] of Object.entries(record.expectedFields || {})) {
          if (!deepEqual(current[field], expected) && !deepEqual(current[field], record.originalFields?.[field])) {
            return { ok: false, code: 'RESUME_SOURCE_CHANGED', error: `تغيّر الحقل المصدر ${collection}/${id}.${field} بعد بدء الترحيل؛ تم إيقاف الاستئناف دون كتابة.`, ...summary };
          }
        }
      }
    }
    const savedStripKeys = new Set(activePlan.strips.map((strip) => `${strip.collection}:${strip.id}`));
    const newLegacy = plan.strips.filter((strip) => !savedStripKeys.has(`${strip.collection}:${strip.id}`));
    if (newLegacy.length > 0) {
      return { ok: false, code: 'RESUME_NEW_LEGACY_DOCS', error: 'ظهرت مستندات حساسة جديدة بعد بدء الترحيل؛ أكمل الخطة الأصلية أولاً ثم ابدأ ترحيلاً جديداً لها.', newLegacy: newLegacy.map(({ collection, id }) => ({ collection, id })), ...summary };
    }
  }

  // 2) Full isolated preflight before saving a new backup or writing anything.
  // Existing documents are merged, never replaced; unrelated fields survive.
  const existingIsolated = new Map();
  const existingIsolatedUpdateTimes = new Map();
  for (const write of activePlan.writes) {
    const key = `${write.collection}:${write.id}`;
    const rawExisting = await adapter.getDoc(write.collection, write.id);
    const { data: existing, updateTime: existingUpdateTime } = splitDocMetadata(rawExisting);
    existingIsolated.set(key, existing);
    existingIsolatedUpdateTimes.set(key, existingUpdateTime);
    if (resume && copiedSet.has(key) && !isolatedMatchesExpected(existing, write.data)) {
      return { ok: false, code: 'RESUME_COPIED_DOC_CHANGED', error: `تغيّر المستند المعزول المنسوخ ${key} بعد توقف الترحيل؛ تم إيقاف الاستئناف دون كتابة.`, conflict: { collection: write.collection, id: write.id }, ...summary };
    }
    if (!resume && isolatedConflict(existing, write.data)) {
      return { ok: false, code: 'ISOLATED_DOC_CONFLICT_ABORTED', error: `تعارض في المستند المعزول ${key} — تم الإيقاف قبل أي كتابة بدلاً من الكتابة فوق بيانات مختلفة.`, conflict: { collection: write.collection, id: write.id }, ...summary };
    }
    if (resume && !copiedSet.has(key)) {
      const before = activeBackup.isolatedBefore?.[key] ?? null;
      const unchangedBefore = deepEqual(existing, before);
      const alreadyWritten = isolatedMatchesExpected(existing, write.data)
        && Object.keys(existing || {}).every((field) => field in (before || {}) || field in write.data);
      if (!unchangedBefore && !alreadyWritten) {
        return { ok: false, code: 'RESUME_ISOLATED_DOC_CHANGED', error: `تغيّر المستند المعزول ${key} بعد توقف الترحيل؛ تم إيقاف الاستئناف دون كتابة.`, conflict: { collection: write.collection, id: write.id }, ...summary };
      }
    }
  }

  if (!resume) {
    activeBackup.isolatedBefore = Object.fromEntries(
      [...existingIsolated.entries()].filter(([, existing]) => existing).map(([key, existing]) => [key, structuredClone(existing)])
    );
    summary.backupChecksum = checksumJson(activeBackup);
    const serializedBackup = JSON.stringify(activeBackup, null, 2);
    if (typeof adapter.saveBackup === 'function') {
      await adapter.saveBackup(backupPath, activeBackup);
    } else {
      fs.mkdirSync(path.dirname(backupPath), { recursive: true });
      fs.writeFileSync(backupPath, serializedBackup, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      fs.writeFileSync(`${backupPath}.sha256`, `${summary.backupChecksum}  ${path.basename(backupPath)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
    await persistState();
  }

  // 3) Merge only planned fields into isolated collections.
  for (const write of activePlan.writes) {
    const key = `${write.collection}:${write.id}`;
    if (copiedSet.has(key)) continue;
    const existing = existingIsolated.get(key);
    if (!isolatedMatchesExpected(existing, write.data)) {
      if (typeof adapter.patchDoc !== 'function') throw new Error('MIGRATION_PATCH_ADAPTER_REQUIRED');
      await adapter.patchDoc(write.collection, write.id, write.data, existing
        ? { expectedUpdateTime: existingIsolatedUpdateTimes.get(key) }
        : { mustNotExist: true });
    }
    copiedSet.add(key);
    await persistState();
  }

  // 3) Verify EVERY copied document & nested array (lineCosts / priorCostPrices / purchaseUnitCosts) BEFORE stripping!
  for (const w of activePlan.writes) {
    const { data: readBack } = splitDocMetadata(await adapter.getDoc(w.collection, w.id));
    if (!readBack || readBack.ownerId !== w.data.ownerId) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'missing_or_owner_mismatch' });
      continue;
    }
    if (w.collection === 'productFinancials' && ((w.data.costPrice !== undefined && Number(readBack.costPrice) !== Number(w.data.costPrice)) || (w.data.lastPurchasePrice !== undefined && Number(readBack.lastPurchasePrice) !== Number(w.data.lastPurchasePrice)))) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'costPrice_mismatch' });
    }
    if (w.collection === 'saleFinancials') {
      if (
        (w.data.costTotal !== undefined && Number(readBack.costTotal) !== Number(w.data.costTotal)) ||
        (w.data.profit !== undefined && Number(readBack.profit) !== Number(w.data.profit)) ||
        (w.data.lineCosts && !arraysEqualNum(readBack.lineCosts, w.data.lineCosts)) ||
        (w.data.lineProductIds && JSON.stringify(readBack.lineProductIds) !== JSON.stringify(w.data.lineProductIds))
      ) {
        summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'sale_financial_lineCosts_or_productIds_mismatch' });
      }
    }
    if (w.collection === 'repairFinancials') {
      if (
        (w.data.partsCost !== undefined && Number(readBack.partsCost) !== Number(w.data.partsCost)) ||
        (w.data.lineCosts && !arraysEqualNum(readBack.lineCosts, w.data.lineCosts)) ||
        (w.data.lineProductIds && JSON.stringify(readBack.lineProductIds) !== JSON.stringify(w.data.lineProductIds))
      ) {
        summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'repair_financial_lineCosts_or_productIds_mismatch' });
      }
    }
    if (w.collection === 'transactionFinancials') {
      if (
        (w.data.costTotal !== undefined && Number(readBack.costTotal) !== Number(w.data.costTotal)) ||
        (w.data.profit !== undefined && Number(readBack.profit) !== Number(w.data.profit)) ||
        (w.data.priorCostPrices && !arraysEqualNum(readBack.priorCostPrices, w.data.priorCostPrices)) ||
        (w.data.purchaseUnitCosts && !arraysEqualNum(readBack.purchaseUnitCosts, w.data.purchaseUnitCosts))
      ) {
        summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'transaction_financial_mismatch' });
      }
    }
    if (w.collection === 'salePrivateNotes' && String(readBack.internalNote) !== String(w.data.internalNote)) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'internalNote_mismatch' });
    }
  }

  if (summary.mismatches.length > 0) {
    return { ok: false, code: 'VERIFICATION_MISMATCH_ABORTED_BEFORE_STRIP', ...summary };
  }

  // 4) Strip legacy inline fields ONLY after 100% read-back verification (skips already-stripped keys on resume)
  for (const st of activePlan.strips) {
    const key = `${st.collection}:${st.id}`;
    if (strippedSet.has(key)) continue;
    const sourceDoc = ({ products, sales, repairs, transactions })[st.collection]?.find((doc) => doc?.id === st.id);
    await adapter.stripDoc(st.collection, st.id, st.deleteFields, st.setFields || null, {
      expectedUpdateTime: sourceDoc?._updateTime || '',
    });
    strippedSet.add(key);
    await persistState();
  }

  const finalReadTime = new Date().toISOString();
  const [finalProducts, finalSales, finalRepairs, finalTransactions] = await Promise.all([
    adapter.listDocs('products', finalReadTime),
    adapter.listDocs('sales', finalReadTime),
    adapter.listDocs('repairs', finalReadTime),
    adapter.listDocs('transactions', finalReadTime),
  ]);
  const finalPlan = buildFinancialMigrationPlan({
    products: finalProducts, sales: finalSales, repairs: finalRepairs, transactions: finalTransactions, nowIso,
  });
  summary.finalSweep = {
    residualWrites: finalPlan.writes.length,
    residualStrips: finalPlan.strips.length,
    validationErrors: finalPlan.validationErrors.length,
  };
  if (finalPlan.writes.length > 0 || finalPlan.strips.length > 0 || finalPlan.validationErrors.length > 0) {
    return {
      ok: false,
      code: 'FINAL_SENSITIVE_SWEEP_FAILED',
      error: 'المسح الختامي وجد حقولاً حساسة متبقية أو جديدة؛ لم يُعلن نجاح الترحيل. راجع المستندات الجديدة وابدأ ترحيلاً مستقلاً لها بعد تجميد الكتابة.',
      ...summary,
    };
  }
  summary.applied = true;
  return { ok: true, ...summary };
}

/**
 * Reusable Firestore REST Admin adapter factory for authorized one-time execution.
 * (NOT executed automatically on production!)
 */
export function createFirestoreRestMigrationAdapter({
  projectId,
  databaseId = '(default)',
  ownerId,
  getAccessToken,
  fetchImpl = globalThis.fetch,
}) {
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
  const authHeaders = async () => ({
    Authorization: `Bearer ${await getAccessToken()}`,
    'Content-Type': 'application/json',
  });
  const docUrl = (col, id) => `${base}/${col}/${encodeURIComponent(id)}`;

  return {
    async listDocs(col, readTime = '') {
      const headers = await authHeaders();
      const pageSize = 300;
      const docs = [];
      for (let offset = 0; ; offset += pageSize) {
        const resp = await fetchImpl(`${base}:runQuery`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...(readTime ? { readTime } : {}),
            structuredQuery: {
              from: [{ collectionId: col }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'ownerId' },
                  op: 'EQUAL',
                  value: { stringValue: ownerId },
                },
              },
              orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
              limit: pageSize,
              offset,
            },
          }),
        });
        if (!resp.ok) throw new Error(`listDocs(${col}) HTTP ${resp.status}`);
        const rows = await resp.json();
        const page = rows.filter((r) => r.document).map((r) => ({ ...decodeFirestoreDoc(r.document), _updateTime: r.document.updateTime || '', _documentName: r.document.name || '' }));
        docs.push(...page);
        if (page.length < pageSize) return docs;
      }
    },
    async getDoc(col, id) {
      const resp = await fetchImpl(docUrl(col, id), { headers: await authHeaders() });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`getDoc(${col}/${id}) HTTP ${resp.status}`);
      const rawDoc = await resp.json();
      return { ...decodeFirestoreDoc(rawDoc), _updateTime: rawDoc.updateTime || '', _documentName: rawDoc.name || '' };
    },
    async setDoc(col, id, data) {
      const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encodeFirestoreValue(v)]));
      const resp = await fetchImpl(docUrl(col, id), {
        method: 'PATCH',
        headers: await authHeaders(),
        body: JSON.stringify({ fields }),
      });
      if (!resp.ok) throw new Error(`setDoc(${col}/${id}) HTTP ${resp.status}`);
    },
    async patchDoc(col, id, patch, options = {}) {
      const params = Object.keys(patch).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`);
      if (options.mustNotExist) params.push('currentDocument.exists=false');
      if (options.expectedUpdateTime) params.push(`currentDocument.updateTime=${encodeURIComponent(options.expectedUpdateTime)}`);
      const mask = params.join('&');
      const fields = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, encodeFirestoreValue(v)]));
      const resp = await fetchImpl(`${docUrl(col, id)}?${mask}`, {
        method: 'PATCH',
        headers: await authHeaders(),
        body: JSON.stringify({ fields }),
      });
      if (!resp.ok) throw new Error(`patchDoc(${col}/${id}) HTTP ${resp.status}`);
    },
    async deleteDoc(col, id, options = {}) {
      const query = options.expectedUpdateTime
        ? `?currentDocument.updateTime=${encodeURIComponent(options.expectedUpdateTime)}`
        : '';
      const resp = await fetchImpl(`${docUrl(col, id)}${query}`, { method: 'DELETE', headers: await authHeaders() });
      if (!resp.ok && resp.status !== 404) throw new Error(`deleteDoc(${col}/${id}) HTTP ${resp.status}`);
    },
    async stripDoc(col, id, deleteFields = [], setFields = null, options = {}) {
      const maskKeys = [...deleteFields, ...(setFields ? Object.keys(setFields) : [])];
      if (maskKeys.length === 0) return;
      const params = maskKeys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`);
      if (options.expectedUpdateTime) params.push(`currentDocument.updateTime=${encodeURIComponent(options.expectedUpdateTime)}`);
      const mask = params.join('&');
      const fields = setFields
        ? Object.fromEntries(Object.entries(setFields).map(([k, v]) => [k, encodeFirestoreValue(v)]))
        : {};
      const resp = await fetchImpl(`${docUrl(col, id)}?${mask}`, {
        method: 'PATCH',
        headers: await authHeaders(),
        body: JSON.stringify({ fields }),
      });
      if (!resp.ok) throw new Error(`stripDoc(${col}/${id}) HTTP ${resp.status}`);
    },
  };
}

function parseCliArgs(argv) {
  const out = {
    mode: 'dry-run',
    confirmOwner: '',
    backupOut: '',
    rollbackFile: '',
    resume: false,
    resumeState: '',
    projectId: process.env.FIRESTORE_PROJECT_ID || '',
    databaseId: process.env.FIRESTORE_DATABASE_ID || '(default)',
    ownerId: process.env.ERP_WORKSPACE_OWNER_ID || '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--apply') out.mode = 'apply';
    else if (a === '--dry-run') out.mode = 'dry-run';
    else if (a === '--resume') out.resume = true;
    else if (a === '--resume-state') out.resumeState = argv[++i] || '';
    else if (a === '--rollback') {
      out.mode = 'rollback';
      out.rollbackFile = argv[++i] || '';
    } else if (a === '--confirm-owner') out.confirmOwner = argv[++i] || '';
    else if (a === '--backup-out') out.backupOut = argv[++i] || '';
    else if (a === '--project') out.projectId = argv[++i] || '';
    else if (a === '--database') out.databaseId = argv[++i] || '(default)';
    else if (a === '--owner') out.ownerId = argv[++i] || '';
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.mode === 'apply' && (!args.confirmOwner || !args.backupOut || !args.resumeState)) {
    console.error('Refusing --apply without --confirm-owner <ownerId>, --backup-out <path.json>, and --resume-state <path.json>.');
    process.exit(1);
  }
  if (args.mode === 'rollback' && (!args.confirmOwner || !args.rollbackFile)) {
    console.error('Refusing --rollback without BOTH --confirm-owner <ownerId> and --rollback <backup.json>.');
    process.exit(1);
  }

  const staticToken = String(process.env.FIRESTORE_ACCESS_TOKEN || '').trim();
  const hasCreds = Boolean(staticToken || process.env.GOOGLE_APPLICATION_CREDENTIALS);
  if (args.projectId && args.ownerId && hasCreds) {
    const getAccessToken = staticToken
      ? async () => staticToken
      : createGoogleAccessTokenProvider({ scope: 'https://www.googleapis.com/auth/datastore' });
    const adapter = createFirestoreRestMigrationAdapter({
      projectId: args.projectId,
      databaseId: args.databaseId,
      ownerId: args.ownerId,
      getAccessToken,
    });
    const result = await runFinancialMigration(adapter, {
      mode: args.mode,
      confirmOwner: args.confirmOwner,
      backupPath: args.mode === 'rollback' ? args.rollbackFile : args.backupOut,
      resume: args.resume,
      resumeStatePath: args.resumeState,
    });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }

  console.log(
    JSON.stringify(
      {
        status: 'CLI_READY_REQUIRES_OWNER_APPROVAL_AND_ADMIN_TOKEN',
        mode: args.mode,
        resume: args.resume,
        notice:
          'لم يُنفَّذ أي تعديل على قاعدة الإنتاج. للتنفيذ الفعلي على مشروع اختباري أو بعد موافقة أحمد، مرّر --project و--owner و--confirm-owner و--backup-out مع FIRESTORE_ACCESS_TOKEN أو GOOGLE_APPLICATION_CREDENTIALS.',
      },
      null,
      2
    )
  );
}
