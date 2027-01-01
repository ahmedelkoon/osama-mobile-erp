import crypto from 'node:crypto';

import {
  decodeFirestoreDoc,
  encodeFirestoreValue,
  createGoogleAccessTokenProvider,
} from './erpDataProvider.js';

/**
 * Authoritative server-side financial-record computation & writer.
 *
 * WHY THIS EXISTS:
 * When a cashier WITHOUT `canViewCosts` creates/edits a sale, consumes a repair part,
 * acquires a trade-in device, or records a return/purchase, their browser MUST NOT
 * hold or read `costPrice`, `costTotal`, `profit`, `partsCost`, or `priorCostPrice`.
 * Therefore the server computes and persists:
 *   - `saleFinancials/{saleId}`
 *   - `repairFinancials/{repairId}`
 *   - `productFinancials/{productId}` (trade-in / purchase)
 *   - `transactionFinancials/{txId}`
 * directly from authoritative stored costs, returning `{ ok: true, kind, id }` ONLY (NEVER
 * leaking any cost or profit numbers back in the HTTP response to unauthorized callers!).
 *
 * AUTHORIZATION / HISTORY RULES (close-leak batch):
 * - An authenticated `actor` is REQUIRED (fail closed). `viewer` and unknown/inactive
 *   roles can never trigger a write.
 * - Normal members (cashier / technician / manager WITHOUT `canEditCosts`) may only
 *   perform the FIRST financial write for a RECENT entity (see
 *   FINANCIAL_SYNC_RECENT_WINDOW_MS) that they created, when creator identity is
 *   recorded on the entity. They can never re-sync an old entity and can never
 *   overwrite an existing financial document.
 * - Only the owner, or a manager with `canEditCosts === true`, may re-sync an old
 *   entity or overwrite an existing financial document.
 * - Historical financial values are never recomputed from today's product cost:
 *   an overwrite reuses the already-recorded `lineCosts` (sale/repair), the original
 *   sale's recorded line costs (return), the source sale's `tradeInCredit`
 *   (trade-in), or the already-recorded product cost (transfer). When no historical
 *   cost is recorded for an old entity/line, the sync is REJECTED instead of
 *   fabricating historical profit from today's cost.
 * - Costs are always strict: if any required cost is missing, nothing is written
 *   (no final profit/cost document). The legacy `strictCosts` option is retained
 *   for call-site compatibility but can no longer disable strictness.
 * - Every rejection and every privileged overwrite/historical sync writes a clear
 *   audit record to `auditLogs` (best effort) and a structured server log line.
 *   Audit records never contain cost/profit numbers.
 */

/** Normal (non-privileged) sync is limited to entities this recent. */
export const FINANCIAL_SYNC_RECENT_WINDOW_MS = 2 * 60 * 60 * 1000;

const KIND_CONFIG = {
  sale: { entityCol: 'sales', financialCol: 'saleFinancials', notFoundCode: 'SALE_NOT_FOUND', notFoundError: 'الفاتورة غير موجودة.' },
  repair: { entityCol: 'repairs', financialCol: 'repairFinancials', notFoundCode: 'REPAIR_NOT_FOUND', notFoundError: 'تذكرة الصيانة غير موجودة.' },
  trade_in_product: { entityCol: 'products', financialCol: 'productFinancials', notFoundCode: 'PRODUCT_NOT_FOUND', notFoundError: 'الصنف غير موجود.' },
  transfer_product: { entityCol: 'products', financialCol: 'productFinancials', notFoundCode: 'PRODUCT_NOT_FOUND', notFoundError: 'الصنف غير موجود.' },
  transaction_return: { entityCol: 'transactions', financialCol: 'transactionFinancials', notFoundCode: 'TRANSACTION_NOT_FOUND', notFoundError: 'الحركة غير موجودة.' },
};

const NORMAL_ROLES = new Set(['cashier', 'technician', 'manager']);

function r2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function cleanStr(v) {
  return String(v || '').trim();
}

/** True only for a genuinely recorded finite number (null/'' are NOT a zero cost). */
function hasFiniteNumber(v) {
  return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
}

function parseTimeMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'object') {
    const sec = Number(value.seconds ?? value._seconds);
    if (Number.isFinite(sec)) return sec * 1000;
    return null;
  }
  const ms = Date.parse(String(value));
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Recency timestamp per kind. Sales/transactions use `createdAt` only (an edit must
 * not make an old invoice look new). Repairs/products legitimately receive new
 * activity later (a part consumed today on an old ticket, a just-created trade-in /
 * transfer destination), so they use `updatedAt` when present; per-line part
 * timestamps are additionally checked for repairs.
 */
function entityTimestampMs(kind, entity) {
  if (kind === 'sale' || kind === 'repair' || kind === 'trade_in_product' || kind === 'transfer_product') {
    const updated = parseTimeMs(entity?.updatedAt);
    const created = parseTimeMs(entity?.createdAt);
    if (updated !== null && created !== null) return Math.max(updated, created);
    return updated ?? created;
  }
  return parseTimeMs(entity?.createdAt);
}

function normalizeActor(actor) {
  if (!actor || typeof actor !== 'object') return null;
  const role = cleanStr(actor.role).toLowerCase();
  const names = new Set(
    [actor.displayName, actor.staffName, actor.username, actor.name]
      .map((n) => cleanStr(n).toLowerCase())
      .filter(Boolean)
  );
  return {
    uid: cleanStr(actor.uid),
    role,
    active: actor.active !== false,
    canEditCosts: actor.canEditCosts === true,
    canViewCosts: actor.canViewCosts === true,
    staffId: cleanStr(actor.staffId),
    names,
    displayName: cleanStr(actor.displayName || actor.staffName || actor.username || actor.uid || role),
    // Owner, or manager explicitly granted canEditCosts (canViewCosts alone is read-only).
    privileged: role === 'owner' || (role === 'manager' && actor.canEditCosts === true),
  };
}

/**
 * Creator check "when possible from the data": entities record `createdByName`
 * (and sales/transactions a `salespersonId`); a future `createdByUid` is honoured
 * if present. Returns true when no creator identity is recorded (recency and
 * first-write-only still apply), or when any recorded identity matches the actor.
 */
function creatorMatches(entity, actor) {
  const creatorUid = cleanStr(entity?.createdByUid || entity?.createdById || entity?.createdBy);
  const creatorName = cleanStr(entity?.createdByName).toLowerCase();
  const salespersonId = cleanStr(entity?.salespersonId);
  if (!creatorUid && !creatorName && !salespersonId) return true;
  if (creatorUid && actor.uid && creatorUid === actor.uid) return true;
  if (creatorName && actor.names.has(creatorName)) return true;
  if (salespersonId && actor.staffId && salespersonId === actor.staffId) return true;
  return false;
}

async function writeAudit(adapter, { ownerId, actor, kind, entityId, action, code, detail, nowIso }) {
  const record = {
    ownerId,
    actorName: actor?.displayName || 'unknown',
    actorUid: actor?.uid || '',
    actorRole: actor?.role || 'none',
    action,
    entityType: kind || '',
    entityRef: entityId || '',
    beforeSummary: '',
    // Code/detail only — NEVER cost or profit numbers.
    afterSummary: detail ? `${code}: ${detail}` : code,
    createdAt: nowIso,
  };
  // Structured server log is always emitted, even if the audit write fails.
  console.error(`[FINANCIAL_SYNC_AUDIT] ${JSON.stringify({ action, code, kind, entityId, actorUid: record.actorUid, actorRole: record.actorRole })}`);
  try {
    const auditId = `finsync_${crypto.randomUUID()}`;
    await adapter.setDoc('auditLogs', auditId, record);
    return true;
  } catch (err) {
    console.error('[FINANCIAL_SYNC_AUDIT_WRITE_FAILED]', err instanceof Error ? err.message : 'unknown');
    return false;
  }
}

/**
 * Pure authoritative computation helper (testable without live Firestore).
 *
 * @param adapter {{ getDoc(col,id):Promise<object|null>, setDoc(col,id,data):Promise<void> }}
 * @param options {{ kind:string, entityId:string, ownerId:string,
 *   actor:{uid?:string, role:string, canEditCosts?:boolean, canViewCosts?:boolean,
 *     displayName?:string, staffName?:string, username?:string, staffId?:string, active?:boolean},
 *   strictCosts?:boolean, nowIso?:string, recentWindowMs?:number }}
 */
export async function syncFinancialRecord(
  adapter,
  { kind, entityId, ownerId, actor: rawActor, strictCosts: _strictCostsOption, nowIso = new Date().toISOString(), recentWindowMs = FINANCIAL_SYNC_RECENT_WINDOW_MS } = {}
) {
  // Strict costs are unconditional: a missing cost must never produce a final
  // profit/cost document, whoever asks. `_strictCostsOption === false` is ignored.
  void _strictCostsOption;
  const cleanId = cleanStr(entityId);
  const cleanOwner = cleanStr(ownerId);
  const cleanKind = cleanStr(kind);
  const actor = normalizeActor(rawActor);
  const nowMs = parseTimeMs(nowIso) ?? Date.now();
  const windowMs = Number.isFinite(Number(recentWindowMs)) && Number(recentWindowMs) > 0
    ? Number(recentWindowMs)
    : FINANCIAL_SYNC_RECENT_WINDOW_MS;

  const reject = async (status, code, error, extra = {}) => {
    const auditLogged = cleanOwner
      ? await writeAudit(adapter, {
          ownerId: cleanOwner,
          actor,
          kind: cleanKind,
          entityId: cleanId,
          action: 'financial_sync_rejected',
          code,
          detail: extra.auditDetail || '',
          nowIso,
        })
      : false;
    const { auditDetail: _ignored, ...rest } = extra;
    return { ok: false, status, code, error, auditLogged, ...rest };
  };

  if (!cleanId || !cleanOwner) {
    return { ok: false, status: 400, code: 'INVALID_PARAMS', error: 'entityId و ownerId إجباريان.' };
  }
  const config = KIND_CONFIG[cleanKind];
  if (!config) {
    return { ok: false, status: 400, code: 'INVALID_KIND', error: `نوع غير مدعوم للمزامنة المالية (${cleanKind}).` };
  }

  // --- Actor gate (fail closed, before any entity read/write) ---
  if (!actor || !actor.role) {
    return reject(403, 'FINANCIAL_SYNC_ACTOR_REQUIRED', 'المزامنة المالية تتطلب حساباً موثّقاً معروف الدور.');
  }
  if (!actor.active) {
    return reject(403, 'FINANCIAL_SYNC_FORBIDDEN_ROLE', 'الحساب غير مفعّل — المزامنة المالية مرفوضة.');
  }
  if (!actor.privileged && !NORMAL_ROLES.has(actor.role)) {
    // Includes `viewer` and any unknown role: read-only accounts never write financials.
    return reject(403, 'FINANCIAL_SYNC_FORBIDDEN_ROLE', 'هذا الدور لا يملك صلاحية المزامنة المالية.');
  }

  const entity = await adapter.getDoc(config.entityCol, cleanId);
  if (!entity || entity.ownerId !== cleanOwner) {
    return reject(404, config.notFoundCode, config.notFoundError);
  }
  const existingFin = await adapter.getDoc(config.financialCol, cleanId);
  if (existingFin && existingFin.ownerId !== cleanOwner) {
    return reject(409, 'FINANCIAL_DOC_OWNER_MISMATCH', 'المستند المالي الموجود تابع لمساحة أخرى — لن يتم الكتابة فوقه.');
  }

  const entityTsMs = entityTimestampMs(cleanKind, entity);
  const entityAgeMs = entityTsMs === null ? null : nowMs - entityTsMs;
  const entityRecent = entityAgeMs !== null && entityAgeMs >= -windowMs && entityAgeMs <= windowMs;
  const entityHistorical = !entityRecent;

  // --- Normal-member gate: first write only, recent entity, own entity ---
  if (!actor.privileged) {
    if (existingFin && cleanKind !== 'sale' && cleanKind !== 'repair') {
      return reject(
        403,
        'FINANCIAL_SYNC_OVERWRITE_FORBIDDEN',
        'يوجد مستند مالي مسجل لهذا الكيان — إعادة المزامنة مقصورة على المالك أو مشرف بصلاحية تعديل التكلفة (canEditCosts).',
        { auditDetail: `role=${actor.role} existingFinancialDoc=true` }
      );
    }
    if (entityTsMs === null) {
      return reject(
        403,
        'FINANCIAL_SYNC_ENTITY_TIMESTAMP_MISSING',
        'لا يمكن إثبات حداثة هذا الكيان من بياناته — المزامنة العادية مرفوضة.',
        { auditDetail: `role=${actor.role}` }
      );
    }
    if (!entityRecent) {
      return reject(
        403,
        'FINANCIAL_SYNC_STALE_ENTITY',
        'هذا كيان قديم — إعادة مزامنته مقصورة على المالك أو مشرف بصلاحية تعديل التكلفة (canEditCosts).',
        { auditDetail: `role=${actor.role} entityAgeMs=${entityAgeMs}` }
      );
    }
    if (!creatorMatches(entity, actor)) {
      return reject(
        403,
        'FINANCIAL_SYNC_CREATOR_MISMATCH',
        'المزامنة العادية مقصورة على منشئ الكيان الحديث.',
        { auditDetail: `role=${actor.role}` }
      );
    }
  }

  const missingProductIds = [];
  const readCurrentCostForProduct = async (productId) => {
    const pid = cleanStr(productId);
    if (!pid) {
      missingProductIds.push('(missing-product-id)');
      return { cost: 0, found: false };
    }
    const fin = await adapter.getDoc('productFinancials', pid);
    if (fin && fin.ownerId === cleanOwner && hasFiniteNumber(fin.costPrice)) {
      return { cost: Math.max(0, Number(fin.costPrice)), found: true };
    }
    const pub = await adapter.getDoc('products', pid);
    if (pub && pub.ownerId === cleanOwner && hasFiniteNumber(pub.costPrice)) {
      return { cost: Math.max(0, Number(pub.costPrice)), found: true };
    }
    missingProductIds.push(pid);
    return { cost: 0, found: false };
  };

  const missingCostRejection = (error) =>
    reject(422, 'MISSING_PRODUCT_COST', error, {
      missingCostCount: missingProductIds.length,
      auditDetail: `missingCostCount=${missingProductIds.length} financialDocWritten=false`,
    });
  const historicalCostRejection = (error) =>
    reject(422, 'HISTORICAL_COST_UNAVAILABLE', error, {
      auditDetail: 'refused to recompute historical financials from current product cost; financialDocWritten=false',
    });

  let historicalCostPreserved = false;

  const finishWrite = async (data, extra = {}) => {
    const financialDoc = { ownerId: cleanOwner, ...data, updatedAt: nowIso };
    if (actor.privileged) {
      await adapter.setDoc(config.financialCol, cleanId, financialDoc);
    } else if (existingFin) {
      if (typeof adapter.replaceDocIfUpdatedAt !== 'function') {
        return reject(
          503,
          'FINANCIAL_SYNC_ATOMIC_UPDATE_UNAVAILABLE',
          'تعذر تأمين تحديث السجل المالي ضد الطلبات المتزامنة — لم تتم الكتابة.'
        );
      }
      const replaced = await adapter.replaceDocIfUpdatedAt(
        config.financialCol,
        cleanId,
        financialDoc,
        existingFin.updatedAt
      );
      if (!replaced) {
        return reject(
          409,
          'FINANCIAL_SYNC_CONCURRENT_UPDATE',
          'تم تحديث السجل المالي بالتزامن — أعد المحاولة لقراءة أحدث نسخة.'
        );
      }
    } else {
      if (typeof adapter.createDocIfAbsent !== 'function') {
        return reject(
          503,
          'FINANCIAL_SYNC_ATOMIC_CREATE_UNAVAILABLE',
          'تعذر تأمين إنشاء السجل المالي ضد الطلبات المتزامنة — لم تتم الكتابة.'
        );
      }
      const created = await adapter.createDocIfAbsent(config.financialCol, cleanId, financialDoc);
      if (!created) {
        return reject(
          409,
          'FINANCIAL_SYNC_OVERWRITE_FORBIDDEN',
          'تم إنشاء سجل مالي لهذا الكيان بالتزامن — لن تتم الكتابة فوقه.'
        );
      }
    }
    if (actor.privileged && (existingFin || entityHistorical)) {
      await writeAudit(adapter, {
        ownerId: cleanOwner,
        actor,
        kind: cleanKind,
        entityId: cleanId,
        action: existingFin ? 'financial_sync_privileged_overwrite' : 'financial_sync_historical',
        code: existingFin ? 'PRIVILEGED_OVERWRITE' : 'PRIVILEGED_HISTORICAL_SYNC',
        detail: `role=${actor.role} historicalCostPreserved=${historicalCostPreserved}`,
        nowIso,
      });
    }
    // Return zero financial numbers so an unauthorized caller never sees them.
    return {
      ok: true,
      kind: cleanKind,
      id: cleanId,
      financialDocWritten: true,
      overwritten: Boolean(existingFin),
      historicalCostPreserved,
      missingCostCount: 0,
      ...extra,
    };
  };

  if (cleanKind === 'sale') {
    const items = Array.isArray(entity.items) ? entity.items : [];
    const lineCosts = [];
    let costTotal = 0;

    const recordedLineCosts =
      existingFin && Array.isArray(existingFin.lineCosts) ? existingFin.lineCosts : null;
    const recordedIds = existingFin && Array.isArray(existingFin.lineProductIds)
      ? existingFin.lineProductIds.map((v) => cleanStr(v))
      : null;
    const usedRecordedIndexes = new Set();
    for (let idx = 0; idx < items.length; idx += 1) {
      const li = items[idx];
      const qty = Math.max(0, Number(li?.qty) || 0);
      if (li?.isService) {
        lineCosts.push(0);
        continue;
      }
      const pid = cleanStr(li?.productId);
      let recordedIndex = -1;
      if (recordedLineCosts && recordedIds && recordedIds[idx] === pid && hasFiniteNumber(recordedLineCosts[idx])) {
        recordedIndex = idx;
      } else if (recordedLineCosts && recordedIds) {
        recordedIndex = recordedIds.findIndex(
          (recordedPid, recordedIdx) =>
            recordedPid === pid && !usedRecordedIndexes.has(recordedIdx) && hasFiniteNumber(recordedLineCosts[recordedIdx])
        );
      }
      if (recordedIndex >= 0) {
        usedRecordedIndexes.add(recordedIndex);
        historicalCostPreserved = true;
        const unitCost = Math.max(0, Number(recordedLineCosts[recordedIndex]) || 0);
        lineCosts.push(r2(unitCost));
        costTotal += unitCost * qty;
        continue;
      }
      if (entityHistorical) {
        return historicalCostRejection(
          'فاتورة قديمة بلا تكلفة تاريخية مسجلة لبعض بنودها — رُفض حساب ربحها بتكلفة اليوم.'
        );
      }
      const { cost: unitCost } = await readCurrentCostForProduct(pid);
      lineCosts.push(r2(unitCost));
      costTotal += unitCost * qty;
    }
    if (missingProductIds.length > 0) {
      return missingCostRejection('تعذر إيجاد تكلفة بعض الأصناف — لم يُكتب أي ربح نهائي.');
    }

    costTotal = r2(costTotal);
    const subtotal = Math.max(0, Number(entity.subtotal) || 0);
    const discount = Math.max(0, Number(entity.discount) || 0);
    const deliveryFee = Math.max(0, Number(entity.deliveryFee) || 0);
    const extraChargesTotal = Math.max(0, Number(entity.extraChargesTotal) || 0);
    const profit = r2(subtotal - discount + deliveryFee + extraChargesTotal - costTotal);
    return finishWrite({
      costTotal,
      profit,
      lineCosts,
      lineProductIds: items.map((li) => cleanStr(li?.productId)),
    });
  }

  if (cleanKind === 'repair') {
    const partsLog = Array.isArray(entity.partsLog) ? entity.partsLog : [];
    const lineCosts = [];
    let partsCost = 0;
    const recordedLineCosts =
      existingFin && Array.isArray(existingFin.lineCosts) ? existingFin.lineCosts : null;
    const recordedIds = existingFin && Array.isArray(existingFin.lineProductIds)
      ? existingFin.lineProductIds.map((v) => cleanStr(v))
      : null;

    for (let idx = 0; idx < partsLog.length; idx += 1) {
      const pl = partsLog[idx];
      const qty = Math.max(1, Number(pl?.qty) || 1);
      const pid = cleanStr(pl?.productId);
      const recordedUsable =
        recordedLineCosts !== null &&
        idx < recordedLineCosts.length &&
        hasFiniteNumber(recordedLineCosts[idx]) &&
        recordedIds !== null &&
        idx < recordedIds.length &&
        recordedIds[idx] === pid;
      if (recordedUsable) {
        historicalCostPreserved = true;
        const unitCost = Math.max(0, Number(recordedLineCosts[idx]) || 0);
        lineCosts.push(r2(unitCost));
        partsCost += unitCost * qty;
        continue;
      }
      // Unrecorded line: current cost is only contemporaneous if the part itself
      // (or, absent a part timestamp, the ticket activity) is recent.
      const partTsMs = parseTimeMs(pl?.at);
      const lineRecent =
        partTsMs !== null
          ? nowMs - partTsMs >= -windowMs && nowMs - partTsMs <= windowMs
          : entityRecent;
      if (!lineRecent) {
        return historicalCostRejection(
          'قطعة صيانة قديمة بلا تكلفة تاريخية مسجلة — رُفض حسابها بتكلفة اليوم.'
        );
      }
      const { cost: unitCost } = await readCurrentCostForProduct(pid);
      lineCosts.push(r2(unitCost));
      partsCost += unitCost * qty;
    }
    if (missingProductIds.length > 0) {
      return missingCostRejection('تعذر إيجاد تكلفة بعض قطع الصيانة — لم يُكتب أي إجمالي نهائي.');
    }
    return finishWrite({
      partsCost: r2(partsCost),
      lineCosts,
      lineProductIds: partsLog.map((pl) => cleanStr(pl?.productId)),
    });
  }

  if (cleanKind === 'trade_in_product') {
    // Trade-in cost must come from the linked sale's authoritative tradeInCredit
    // (a historical source), never caller input and never today's product cost.
    const saleId = cleanStr(entity.sourceSaleId);
    let tradeCost;
    if (saleId) {
      const sale = await adapter.getDoc('sales', saleId);
      if (!sale || sale.ownerId !== cleanOwner) {
        return reject(
          422,
          'SOURCE_SALE_NOT_FOUND',
          'فاتورة الاستبدال المرجعية غير موجودة أو تابعة لمساحة أخرى.'
        );
      }
      if (!hasFiniteNumber(sale.tradeInCredit)) {
        return reject(422, 'MISSING_PRODUCT_COST', 'قيمة الاستبدال التاريخية غير مسجلة في الفاتورة المرجعية — لم يُكتب شيء.', {
          missingCostCount: 1,
        });
      }
      tradeCost = Math.max(0, Number(sale.tradeInCredit));
      historicalCostPreserved = Boolean(existingFin);
    } else if (hasFiniteNumber(entity.costPrice)) {
      tradeCost = Math.max(0, Number(entity.costPrice));
    } else {
      return reject(
        422,
        'TRADE_IN_SOURCE_REQUIRED',
        'جهاز الاستبدال لا يحمل sourceSaleId لإثبات تكلفته خادمياً.'
      );
    }
    return finishWrite({ costPrice: r2(tradeCost) });
  }

  if (cleanKind === 'transfer_product') {
    if (existingFin) {
      // Privileged overwrite only (normal members were rejected above): preserve
      // the recorded historical cost instead of copying today's source cost.
      if (!hasFiniteNumber(existingFin.costPrice)) {
        return historicalCostRejection('المستند المالي الموجود لا يحمل تكلفة تاريخية صالحة — رُفض استبدالها بتكلفة اليوم.');
      }
      historicalCostPreserved = true;
      return finishWrite({ costPrice: r2(Math.max(0, Number(existingFin.costPrice))) });
    }
    if (entityHistorical) {
      return historicalCostRejection('صنف محوّل قديم بلا تكلفة تاريخية مسجلة — رُفض نسخه بتكلفة المصدر اليوم.');
    }
    const sourceProductId = cleanStr(entity.sourceProductId);
    if (!sourceProductId) {
      return reject(422, 'TRANSFER_SOURCE_REQUIRED', 'الصنف المحوّل لا يحمل sourceProductId.');
    }
    const { cost, found } = await readCurrentCostForProduct(sourceProductId);
    if (!found) {
      return missingCostRejection('تعذر إيجاد تكلفة الصنف المصدر للتحويل — لم يُكتب شيء.');
    }
    return finishWrite({ costPrice: r2(cost) });
  }

  if (cleanKind === 'transaction_return') {
    // Prefer the original sale's stored lineCosts over live product cost — always.
    const origSaleId = cleanStr(entity.originalSaleId || entity.refSaleId);
    let origSaleCostMap = null;
    let origSaleRecent = false;
    if (origSaleId) {
      const origSale = await adapter.getDoc('sales', origSaleId);
      const origFin = await adapter.getDoc('saleFinancials', origSaleId);
      if (origSale && origSale.ownerId === cleanOwner) {
        const origTsMs = parseTimeMs(origSale.createdAt);
        origSaleRecent =
          origTsMs !== null && nowMs - origTsMs >= -windowMs && nowMs - origTsMs <= windowMs;
        const recordedIdsMatch =
          origFin &&
          Array.isArray(origSale.items) &&
          Array.isArray(origFin.lineCosts) &&
          Array.isArray(origFin.lineProductIds) &&
          origFin.lineCosts.length === origSale.items.length &&
          origFin.lineProductIds.length === origSale.items.length &&
          origFin.lineProductIds.every((pid, idx) => cleanStr(pid) === cleanStr(origSale.items[idx]?.productId));
        if (origFin && origFin.ownerId === cleanOwner && recordedIdsMatch) {
          origSaleCostMap = new Map();
          origSale.items.forEach((sLi, idx) => {
            if (sLi?.productId && hasFiniteNumber(origFin.lineCosts[idx])) {
              origSaleCostMap.set(cleanStr(sLi.productId), Math.max(0, Number(origFin.lineCosts[idx])));
            }
          });
        }
      }
    }

    const items = Array.isArray(entity.items) ? entity.items : [];
    let returnedCost = 0;
    for (const li of items) {
      const qty = Math.max(0, Number(li?.qty) || 0);
      const pid = cleanStr(li?.productId);
      if (origSaleCostMap && origSaleCostMap.has(pid)) {
        historicalCostPreserved = true;
        returnedCost += origSaleCostMap.get(pid) * qty;
        continue;
      }
      // No recorded historical cost for this line. Today's product cost is only
      // acceptable when the economic event is recent: a recent return of a recent
      // sale, or a recent free return with no original sale. Otherwise reject —
      // a return today of an old sale must not be costed at today's price.
      const currentCostIsContemporaneous = origSaleId ? origSaleRecent && entityRecent : entityRecent;
      if (!currentCostIsContemporaneous) {
        return historicalCostRejection(
          'لا توجد تكلفة تاريخية مسجلة للصنف المرتجع من فاتورته الأصلية — رُفض حسابه بتكلفة اليوم.'
        );
      }
      const { cost: unitCost } = await readCurrentCostForProduct(pid);
      returnedCost += unitCost * qty;
    }
    if (missingProductIds.length > 0) {
      return missingCostRejection('تعذر إيجاد تكلفة بعض الأصناف المرتجعة — لم يُكتب أي ربح نهائي.');
    }
    returnedCost = r2(returnedCost);
    const refundTotal = Math.max(0, Number(entity.invoiceTotal ?? entity.amount) || 0);
    let afterDiscount = refundTotal;
    if (origSaleId) {
      const origSale = await adapter.getDoc('sales', origSaleId);
      if (origSale && origSale.ownerId === cleanOwner) {
        const rawItemsValue = items.reduce(
          (sum, li) => sum + Math.max(0, Number(li?.qty) || 0) * Math.max(0, Number(li?.unitPrice) || 0),
          0
        );
        const subtotal = Math.max(0, Number(origSale.subtotal) || 0);
        const discountRatio = subtotal > 0 ? Math.min(1, Math.max(0, (Number(origSale.discount) || 0) / subtotal)) : 0;
        afterDiscount = r2(rawItemsValue * (1 - discountRatio));
      }
    } else if (hasFiniteNumber(entity.discountAmount)) {
      afterDiscount = r2(Math.max(0, refundTotal - Math.max(0, Number(entity.discountAmount) || 0)));
    }
    const returnedProfit = r2(afterDiscount - returnedCost);
    return finishWrite({
      costTotal: -returnedCost,
      profit: -returnedProfit,
      lineProductIds: items.map((li) => cleanStr(li?.productId)),
    });
  }

  return { ok: false, status: 400, code: 'INVALID_KIND', error: `نوع غير مدعوم للمزامنة المالية (${cleanKind}).` };
}

/**
 * Firestore REST Admin adapter for authoritative server-side financialSync endpoint.
 * Used in Cloud Run when GOOGLE_APPLICATION_CREDENTIALS or ADC is available.
 */
export function createFirestoreFinancialSyncAdapter({
  projectId,
  databaseId = '(default)',
  fetchImpl = globalThis.fetch,
  getAccessToken = createGoogleAccessTokenProvider({
    scope: 'https://www.googleapis.com/auth/datastore',
    fetchImpl,
  }),
} = {}) {
  const cleanProject = String(projectId || '').trim();
  const cleanDb = String(databaseId || '(default)').trim();
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cleanProject
  )}/databases/${encodeURIComponent(cleanDb)}/documents`;

  const isConfigured = () => Boolean(cleanProject && cleanDb);

  return {
    isConfigured,
    async getDoc(col, id) {
      const token = await getAccessToken();
      const resp = await fetchImpl(`${base}/${encodeURIComponent(col)}/${encodeURIComponent(String(id))}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`financialSync getDoc(${col}/${id}) HTTP ${resp.status}`);
      return decodeFirestoreDoc(await resp.json());
    },
    async setDoc(col, id, data) {
      const token = await getAccessToken();
      const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encodeFirestoreValue(v)]));
      const resp = await fetchImpl(`${base}/${encodeURIComponent(col)}/${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
      });
      if (!resp.ok) throw new Error(`financialSync setDoc(${col}/${id}) HTTP ${resp.status}`);
    },
    async createDocIfAbsent(col, id, data) {
      const token = await getAccessToken();
      const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encodeFirestoreValue(v)]));
      const resp = await fetchImpl(
        `${base}/${encodeURIComponent(col)}/${encodeURIComponent(String(id))}?currentDocument.exists=false`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ fields }),
        }
      );
      if (resp.ok) return true;
      let errorStatus = '';
      try {
        const body = await resp.json();
        errorStatus = String(body?.error?.status || '');
      } catch {
        // Keep the HTTP status as the fallback diagnostic.
      }
      if (resp.status === 409 || errorStatus === 'FAILED_PRECONDITION' || errorStatus === 'ALREADY_EXISTS') {
        return false;
      }
      throw new Error(`financialSync createDocIfAbsent(${col}/${id}) HTTP ${resp.status}`);
    },
    async replaceDocIfUpdatedAt(col, id, data, expectedUpdatedAt) {
      const token = await getAccessToken();
      const currentResp = await fetchImpl(`${base}/${encodeURIComponent(col)}/${encodeURIComponent(String(id))}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (currentResp.status === 404) return false;
      if (!currentResp.ok) throw new Error(`financialSync replaceDocIfUpdatedAt get(${col}/${id}) HTTP ${currentResp.status}`);
      const current = await currentResp.json();
      const decoded = decodeFirestoreDoc(current);
      if (String(decoded?.updatedAt || '') !== String(expectedUpdatedAt || '')) return false;
      const updateTime = String(current?.updateTime || '');
      if (!updateTime) return false;
      const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encodeFirestoreValue(v)]));
      const resp = await fetchImpl(
        `${base}/${encodeURIComponent(col)}/${encodeURIComponent(String(id))}?currentDocument.updateTime=${encodeURIComponent(updateTime)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ fields }),
        }
      );
      if (resp.ok) return true;
      let errorStatus = '';
      try {
        const body = await resp.json();
        errorStatus = String(body?.error?.status || '');
      } catch {}
      if (resp.status === 409 || errorStatus === 'FAILED_PRECONDITION' || errorStatus === 'ALREADY_EXISTS') return false;
      throw new Error(`financialSync replaceDocIfUpdatedAt(${col}/${id}) HTTP ${resp.status}`);
    },
  };
}
