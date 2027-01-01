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
 *   - Full `--rollback <backup.json>` restores all 4 collections identically.
 */
export function buildFinancialMigrationPlan({
  products = [],
  sales = [],
  repairs = [],
  transactions = [],
  nowIso = new Date().toISOString(),
}) {
  const writes = [];
  const strips = [];
  const backup = {
    createdAt: nowIso,
    products: {},
    sales: {},
    repairs: {},
    transactions: {},
  };

  for (const p of products) {
    if (!p?.id || !p.ownerId || p.costPrice === undefined) continue;
    const costPrice = Math.max(0, Number(p.costPrice) || 0);
    backup.products[p.id] = { ownerId: p.ownerId, costPrice: p.costPrice };
    writes.push({
      collection: 'productFinancials',
      id: p.id,
      data: { ownerId: p.ownerId, costPrice, updatedAt: nowIso },
    });
    strips.push({ collection: 'products', id: p.id, deleteFields: ['costPrice'] });
  }

  for (const s of sales) {
    if (!s?.id || !s.ownerId) continue;
    const hasCost = s.costTotal !== undefined;
    const hasProfit = s.profit !== undefined;
    const hasNote = s.internalNote !== undefined && String(s.internalNote).trim().length > 0;
    const hasLineCosts = Array.isArray(s.items) && s.items.some((li) => li && li.costPrice !== undefined);
    if (!hasCost && !hasProfit && !hasNote && !hasLineCosts) continue;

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
          costTotal: Math.max(0, Number(s.costTotal) || 0),
          profit: Number(s.profit) || 0,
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
          internalNote: String(s.internalNote).trim().slice(0, 500),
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
    strips.push({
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
        partsCost: Math.max(0, Number(r.partsCost) || 0),
        ...(lineCosts ? { lineCosts, lineProductIds: r.partsLog.map((pl) => String(pl?.productId ?? '').trim()) } : {}),
        updatedAt: nowIso,
      },
    });
    const cleanLog = hasLogCosts ? r.partsLog.map((pl) => ({ ...pl, cost: 0 })) : undefined;
    strips.push({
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
      if (hasCost) finData.costTotal = Number(t.costTotal) || 0;
      if (hasProfit) finData.profit = Number(t.profit) || 0;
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
    strips.push({
      collection: 'transactions',
      id: t.id,
      deleteFields,
      ...(Object.keys(setFields).length > 0 ? { setFields } : {}),
    });
  }

  return { writes, strips, backup };
}

function recordedCostOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : null;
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

    // Preflight every isolated record before restoring any public document.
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

  const [products, sales, repairs, transactions] = await Promise.all([
    adapter.listDocs('products'),
    adapter.listDocs('sales'),
    adapter.listDocs('repairs'),
    adapter.listDocs('transactions'),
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
    applied: false,
  };

  if (mode !== 'apply') {
    return { ok: true, ...summary }; // never print cost/note samples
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

  // 1) Save full reversible backup ONLY when creating a new run (NEVER overwrite existing backup on resume!)
  const serializedBackup = JSON.stringify(plan.backup, null, 2);
  summary.backupChecksum = crypto.createHash('sha256').update(serializedBackup, 'utf8').digest('hex');
  if (resume) {
    const savedBackup = typeof adapter.loadBackup === 'function'
      ? await adapter.loadBackup(backupPath)
      : JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    if (!savedBackup) {
      return { ok: false, code: 'RESUME_BACKUP_NOT_FOUND', error: 'تعذر قراءة النسخة الاحتياطية الأصلية للاستئناف.' };
    }
    summary.backupChecksum = crypto.createHash('sha256')
      .update(JSON.stringify(savedBackup, null, 2), 'utf8')
      .digest('hex');
  }
  if (!backupExists) {
    if (typeof adapter.saveBackup === 'function') {
      await adapter.saveBackup(backupPath, plan.backup);
    } else {
      fs.mkdirSync(path.dirname(backupPath), { recursive: true });
      fs.writeFileSync(backupPath, serializedBackup, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      fs.writeFileSync(`${backupPath}.sha256`, `${summary.backupChecksum}  ${path.basename(backupPath)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
  }

  const loadedState = resume && resumeStatePath && typeof adapter.loadResumeState === 'function'
    ? await adapter.loadResumeState(resumeStatePath)
    : resume && resumeStatePath && fs.existsSync(resumeStatePath)
      ? JSON.parse(fs.readFileSync(resumeStatePath, 'utf8'))
      : null;
  if (resume && (
    !loadedState
    || loadedState.backupPath !== backupPath
    || loadedState.backupChecksum !== summary.backupChecksum
    || !Array.isArray(loadedState.copiedKeys)
    || !Array.isArray(loadedState.strippedKeys)
  )) {
    return {
      ok: false,
      code: 'RESUME_STATE_MISMATCH',
      error: 'ملف حالة الاستئناف غير موجود أو لا يطابق النسخة الاحتياطية الأصلية؛ تم إيقاف الاستكمال دون كتابة.',
    };
  }
  const state = loadedState || { copiedKeys: [], strippedKeys: [] };
  const copiedSet = new Set(state.copiedKeys || []);
  const strippedSet = new Set(state.strippedKeys || []);
  const persistState = async () => {
    const next = {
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
      fs.writeFileSync(resumeStatePath, JSON.stringify(next, null, 2), 'utf8');
    }
  };
  // Persist an empty checkpoint before the first Firestore write so an
  // interrupted first copy can be resumed against this exact backup.
  if (!resume) await persistState();

  // Helper checking if an already-existing isolated document conflicts with the migration payload
  const hasConflict = (existing, expected, collection) => {
    if (!existing) return false;
    // An existing isolated record must be explicitly owned by this workspace.
    if (existing.ownerId !== expected.ownerId) return true;
    if (collection === 'productFinancials' && Number(existing.costPrice) !== Number(expected.costPrice)) return true;
    if (collection === 'saleFinancials') {
      return Number(existing.costTotal) !== Number(expected.costTotal)
        || Number(existing.profit) !== Number(expected.profit)
        || (Array.isArray(existing.lineCosts) && Array.isArray(expected.lineCosts)
          && !arraysEqualNum(existing.lineCosts, expected.lineCosts))
        || (Array.isArray(existing.lineProductIds) && Array.isArray(expected.lineProductIds)
          && JSON.stringify(existing.lineProductIds) !== JSON.stringify(expected.lineProductIds));
    }
    if (collection === 'repairFinancials') {
      return Number(existing.partsCost) !== Number(expected.partsCost)
        || (Array.isArray(existing.lineCosts) && Array.isArray(expected.lineCosts)
          && !arraysEqualNum(existing.lineCosts, expected.lineCosts))
        || (Array.isArray(existing.lineProductIds) && Array.isArray(expected.lineProductIds)
          && JSON.stringify(existing.lineProductIds) !== JSON.stringify(expected.lineProductIds));
    }
    if (collection === 'transactionFinancials') {
      return (expected.costTotal !== undefined && existing.costTotal !== undefined
          && Number(existing.costTotal) !== Number(expected.costTotal))
        || (expected.profit !== undefined && existing.profit !== undefined
          && Number(existing.profit) !== Number(expected.profit))
        || (Array.isArray(existing.priorCostPrices) && Array.isArray(expected.priorCostPrices)
          && !arraysEqualNum(existing.priorCostPrices, expected.priorCostPrices))
        || (Array.isArray(existing.purchaseUnitCosts) && Array.isArray(expected.purchaseUnitCosts)
          && !arraysEqualNum(existing.purchaseUnitCosts, expected.purchaseUnitCosts));
    }
    if (collection === 'salePrivateNotes') {
      return String(existing.internalNote ?? '') !== String(expected.internalNote ?? '');
    }
    return false;
  };

  // 2) Copy sensitive fields to isolated collections (detects conflicts instead of silent overwrite!)
  for (const w of plan.writes) {
    const key = `${w.collection}:${w.id}`;
    if (copiedSet.has(key)) continue;
    const existing = await adapter.getDoc(w.collection, w.id);
    if (hasConflict(existing, w.data, w.collection)) {
      return {
        ok: false,
        code: 'ISOLATED_DOC_CONFLICT_ABORTED',
        error: `تعارض في المستند المعزول ${w.collection}/${w.id} — تم الإيقاف بدلاً من الكتابة فوق بيانات مختلفة.`,
        conflict: { collection: w.collection, id: w.id },
        ...summary,
      };
    }
    await adapter.setDoc(w.collection, w.id, w.data);
    copiedSet.add(key);
    await persistState();
  }

  // 3) Verify EVERY copied document & nested array (lineCosts / priorCostPrices / purchaseUnitCosts) BEFORE stripping!
  for (const w of plan.writes) {
    const readBack = await adapter.getDoc(w.collection, w.id);
    if (!readBack || readBack.ownerId !== w.data.ownerId) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'missing_or_owner_mismatch' });
      continue;
    }
    if (w.collection === 'productFinancials' && Number(readBack.costPrice) !== Number(w.data.costPrice)) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'costPrice_mismatch' });
    }
    if (w.collection === 'saleFinancials') {
      if (
        Number(readBack.costTotal) !== Number(w.data.costTotal) ||
        Number(readBack.profit) !== Number(w.data.profit) ||
        (w.data.lineCosts && !arraysEqualNum(readBack.lineCosts, w.data.lineCosts)) ||
        (w.data.lineProductIds && JSON.stringify(readBack.lineProductIds) !== JSON.stringify(w.data.lineProductIds))
      ) {
        summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'sale_financial_lineCosts_or_productIds_mismatch' });
      }
    }
    if (w.collection === 'repairFinancials') {
      if (
        Number(readBack.partsCost) !== Number(w.data.partsCost) ||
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
  for (const st of plan.strips) {
    const key = `${st.collection}:${st.id}`;
    if (strippedSet.has(key)) continue;
    await adapter.stripDoc(st.collection, st.id, st.deleteFields, st.setFields || null);
    strippedSet.add(key);
    await persistState();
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
    async listDocs(col) {
      const headers = await authHeaders();
      const resp = await fetchImpl(`${base}:runQuery`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: col }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'ownerId' },
                op: 'EQUAL',
                value: { stringValue: ownerId },
              },
            },
          },
        }),
      });
      if (!resp.ok) throw new Error(`listDocs(${col}) HTTP ${resp.status}`);
      const rows = await resp.json();
      return rows.filter((r) => r.document).map((r) => decodeFirestoreDoc(r.document));
    },
    async getDoc(col, id) {
      const resp = await fetchImpl(docUrl(col, id), { headers: await authHeaders() });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`getDoc(${col}/${id}) HTTP ${resp.status}`);
      return decodeFirestoreDoc(await resp.json());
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
    async patchDoc(col, id, patch) {
      const mask = Object.keys(patch).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
      const fields = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, encodeFirestoreValue(v)]));
      const resp = await fetchImpl(`${docUrl(col, id)}?${mask}`, {
        method: 'PATCH',
        headers: await authHeaders(),
        body: JSON.stringify({ fields }),
      });
      if (!resp.ok) throw new Error(`patchDoc(${col}/${id}) HTTP ${resp.status}`);
    },
    async deleteDoc(col, id) {
      const resp = await fetchImpl(docUrl(col, id), { method: 'DELETE', headers: await authHeaders() });
      if (!resp.ok && resp.status !== 404) throw new Error(`deleteDoc(${col}/${id}) HTTP ${resp.status}`);
    },
    async stripDoc(col, id, deleteFields = [], setFields = null) {
      const maskKeys = [...deleteFields, ...(setFields ? Object.keys(setFields) : [])];
      if (maskKeys.length === 0) return;
      const mask = maskKeys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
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
  if (args.mode === 'apply' && (!args.confirmOwner || !args.backupOut)) {
    console.error('Refusing --apply without BOTH --confirm-owner <ownerId> and --backup-out <path.json>.');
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
