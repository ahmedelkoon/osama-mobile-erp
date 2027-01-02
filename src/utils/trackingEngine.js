/**
 * Core domain engine for Item Tracking (Unit A):
 *   - Quantity-only (weighted average cost)
 *   - FIFO Batches (per-purchase-line lot tracking & exact reversal)
 *   - Serialized Units (unique internal/real serials, FSM transitions, warranty, stocktake)
 *
 * Pure JS module with zero side effects so both React UI and `node --test` share it directly.
 */

export const TRACKING_MODES = ['quantity', 'fifo', 'serial'];

export const SERIAL_SOURCES = ['real', 'internal', 'both'];

export const SERIAL_STATUS = Object.freeze({
  AVAILABLE: 'available',
  RESERVED: 'reserved',
  SOLD: 'sold',
  CONSUMED_IN_REPAIR: 'consumed_in_repair',
  QUARANTINE: 'quarantine',
  DAMAGED: 'damaged',
  RETURNED_TO_SUPPLIER: 'returned_to_supplier',
});

/**
 * Allowed state transitions for a serialized unit (prevents silent reuse or illegal jumps).
 */
export const ALLOWED_SERIAL_TRANSITIONS = Object.freeze({
  [SERIAL_STATUS.AVAILABLE]: [
    SERIAL_STATUS.RESERVED,
    SERIAL_STATUS.SOLD,
    SERIAL_STATUS.CONSUMED_IN_REPAIR,
    SERIAL_STATUS.QUARANTINE,
    SERIAL_STATUS.DAMAGED,
    SERIAL_STATUS.RETURNED_TO_SUPPLIER,
  ],
  [SERIAL_STATUS.RESERVED]: [
    SERIAL_STATUS.AVAILABLE,
    SERIAL_STATUS.SOLD,
    SERIAL_STATUS.CONSUMED_IN_REPAIR,
    SERIAL_STATUS.QUARANTINE,
  ],
  [SERIAL_STATUS.SOLD]: [
    SERIAL_STATUS.AVAILABLE, // only via valid healthy sale return
    SERIAL_STATUS.QUARANTINE, // return needing inspection
    SERIAL_STATUS.DAMAGED, // defective return
  ],
  [SERIAL_STATUS.CONSUMED_IN_REPAIR]: [
    SERIAL_STATUS.QUARANTINE,
    SERIAL_STATUS.DAMAGED,
    SERIAL_STATUS.AVAILABLE, // only via explicit inspection/reversal
  ],
  [SERIAL_STATUS.QUARANTINE]: [
    SERIAL_STATUS.AVAILABLE,
    SERIAL_STATUS.DAMAGED,
    SERIAL_STATUS.RETURNED_TO_SUPPLIER,
  ],
  [SERIAL_STATUS.DAMAGED]: [
    SERIAL_STATUS.RETURNED_TO_SUPPLIER,
  ],
  [SERIAL_STATUS.RETURNED_TO_SUPPLIER]: [], // terminal state (R-A-45)
});

function roundCost(value) {
  const num = Number(value) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function normSerial(value) {
  return String(value ?? '').trim().toUpperCase();
}

/**
 * R-A-02: Tracking mode cannot change once the item has stock or historical activity,
 * except through the formal opening initialization flow (R-A-70).
 */
export function canChangeTrackingMode(product, hasHistory = false, viaOpeningInit = false) {
  if (viaOpeningInit) return { allowed: true };
  const qty = Number(product?.qty) || 0;
  if (qty !== 0 || hasHistory) {
    return {
      allowed: false,
      reason: 'لا يمكن تغيير وضع التتبع لصنف لديه مخزون أو حركات سابقة إلا عبر مستند تهيئة افتتاحي.',
    };
  }
  return { allowed: true };
}

/**
 * R-A-11: Every confirmed purchase line creates an independent batch record.
 */
export function createBatchFromPurchaseLine({
  id,
  batchNo,
  productId,
  supplierId = '',
  purchaseId = '',
  receivedAt,
  qty,
  unitCost,
  isEstimatedCost = false,
  note = '',
}) {
  const cleanQty = Number(qty) || 0;
  if (!productId || cleanQty <= 0) {
    throw new Error('بيانات الدفعة غير مكتملة: يجب تحديد الصنف وكمية أكبر من صفر.');
  }
  return {
    id: String(id || batchNo || `batch-${Date.now()}`),
    batchNo: String(batchNo || id || `B-${Date.now()}`),
    productId: String(productId),
    supplierId: String(supplierId || ''),
    purchaseId: String(purchaseId || ''),
    receivedAt: receivedAt || new Date().toISOString(),
    originalQty: cleanQty,
    remainingQty: cleanQty,
    unitCost: roundCost(unitCost),
    isEstimatedCost: Boolean(isEstimatedCost),
    status: 'active',
    note: String(note || ''),
  };
}

/**
 * R-A-31, R-A-32, R-A-33:
 * Allocates requested quantity across available FIFO batches (oldest `receivedAt` first).
 * Supports authorized manual override (with mandatory reason) and blocks negative batches
 * unless explicitly permitted by S-04 (`allowShortage`).
 */
export function allocateFifoBatches(batches, requestedQty, options = {}) {
  const qtyNeeded = Number(requestedQty) || 0;
  if (qtyNeeded <= 0) {
    return { ok: false, error: 'الكمية المطلوبة يجب أن تكون أكبر من صفر.' };
  }

  const {
    manualBatchId = '',
    manualOverridePolicy = 'none', // S-03: 'none' | 'manager' | 'manager_owner'
    actorRole = 'cashier', // 'owner' | 'manager' | 'cashier' | 'technician'
    overrideReason = '',
    allowShortage = false, // S-04
    fallbackUnitCost = 0,
  } = options;

  const activeBatches = (Array.isArray(batches) ? batches : [])
    .filter((b) => b && (Number(b.remainingQty) || 0) > 0 && b.status !== 'closed')
    .map((b) => ({ ...b }))
    .sort((a, b) => String(a.receivedAt || '').localeCompare(String(b.receivedAt || '')));

  if (manualBatchId) {
    const allowedByPolicy =
      manualOverridePolicy === 'manager_owner'
        ? actorRole === 'owner' || actorRole === 'manager'
        : manualOverridePolicy === 'manager'
        ? actorRole === 'manager'
        : false;
    if (!allowedByPolicy) {
      return { ok: false, error: 'صلاحية حسابك لا تسمح باختيار دفعة يدوية مخالفة لـ FIFO.' };
    }
    if (!String(overrideReason || '').trim()) {
      return { ok: false, error: 'يجب تسجيل سبب اختيار الدفعة اليدوية في سجل التدقيق.' };
    }
    const targetIdx = activeBatches.findIndex((b) => b.id === manualBatchId);
    if (targetIdx === -1) {
      return { ok: false, error: 'الدفعة المختارة غير متاحة أو رصيدها صفر.' };
    }
    const [target] = activeBatches.splice(targetIdx, 1);
    activeBatches.unshift(target);
  }

  const allocations = [];
  let remaining = qtyNeeded;
  let totalCost = 0;

  for (const batch of activeBatches) {
    if (remaining <= 0) break;
    const avail = Number(batch.remainingQty) || 0;
    const take = Math.min(avail, remaining);
    if (take <= 0) continue;
    const unitCost = roundCost(batch.unitCost);
    const subtotalCost = roundCost(take * unitCost);
    allocations.push({
      batchId: batch.id,
      batchNo: batch.batchNo || batch.id,
      qty: take,
      unitCost,
      subtotalCost,
      manualOverride: Boolean(manualBatchId && batch.id === manualBatchId),
      overrideReason: manualBatchId && batch.id === manualBatchId ? String(overrideReason).trim() : '',
    });
    batch.remainingQty = roundCost(avail - take);
    if (batch.remainingQty <= 0) {
      batch.remainingQty = 0;
      batch.status = 'exhausted';
    }
    remaining = roundCost(remaining - take);
    totalCost = roundCost(totalCost + subtotalCost);
  }

  if (remaining > 0) {
    if (!allowShortage) {
      return {
        ok: false,
        error: `رصيد الدفعات غير كافٍ (المطلوب: ${qtyNeeded}، المتاح: ${qtyNeeded - remaining}).`,
        shortageQty: remaining,
      };
    }
    const estCost = roundCost(fallbackUnitCost);
    const estSubtotal = roundCost(remaining * estCost);
    allocations.push({
      batchId: null,
      batchNo: 'SHORTAGE-PENDING',
      qty: remaining,
      unitCost: estCost,
      subtotalCost: estSubtotal,
      pendingReconciliation: true,
    });
    totalCost = roundCost(totalCost + estSubtotal);
  }

  return {
    ok: true,
    allocations,
    totalCost,
    effectiveUnitCost: roundCost(totalCost / qtyNeeded),
    hasShortage: remaining > 0,
    shortageQty: remaining,
    updatedBatches: activeBatches,
  };
}

/**
 * R-A-40 / R-A-44: Reverses saved batch allocations back into the EXACT original batches
 * at their original unit cost (never creates a phantom new batch).
 */
export function reverseBatchAllocations(batches, allocations) {
  const byId = new Map((Array.isArray(batches) ? batches : []).map((b) => [b.id, { ...b }]));
  let restoredQty = 0;
  let restoredCost = 0;

  for (const alloc of Array.isArray(allocations) ? allocations : []) {
    if (!alloc || !alloc.batchId) continue;
    const qty = Number(alloc.qty) || 0;
    if (qty <= 0) continue;
    const batch = byId.get(alloc.batchId);
    if (!batch) {
      throw new Error(`لا يمكن إرجاع الكمية لأن الدفعة الأصلية (${alloc.batchId}) غير موجودة.`);
    }
    batch.remainingQty = roundCost((Number(batch.remainingQty) || 0) + qty);
    if (batch.remainingQty > 0 && batch.status === 'exhausted') {
      batch.status = 'active';
    }
    restoredQty = roundCost(restoredQty + qty);
    restoredCost = roundCost(restoredCost + qty * roundCost(alloc.unitCost ?? batch.unitCost));
  }

  return {
    updatedBatches: Array.from(byId.values()),
    restoredQty,
    restoredCost,
  };
}

/**
 * R-A-20: Generates deterministic internal serial format: `<PREFIX>-<CODE>-<00001>`.
 */
export function formatInternalSerial(prefix = 'ITM', productCode = 'PRD', sequence = 1) {
  const cleanPrefix = String(prefix || 'ITM').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'ITM';
  const cleanCode = String(productCode || 'PRD').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'PRD';
  const seqNum = Math.max(1, Math.floor(Number(sequence) || 1));
  return `${cleanPrefix}-${cleanCode}-${String(seqNum).padStart(5, '0')}`;
}

/**
 * R-A-14 / R-A-15: Validates serial list before confirming a serialized purchase line.
 */
export function validateSerialBatchForPurchase(serials, expectedQty, existingSerials = []) {
  const required = Math.max(0, Math.floor(Number(expectedQty) || 0));
  const rawList = Array.isArray(serials) ? serials : [];
  const existingSet = new Set(existingSerials.map(normSerial).filter(Boolean));

  const cleaned = [];
  const seen = new Set();
  const duplicates = [];
  const alreadyUsed = [];
  let emptyCount = 0;

  for (const item of rawList) {
    const val = normSerial(item);
    if (!val) {
      emptyCount += 1;
      continue;
    }
    if (seen.has(val)) {
      duplicates.push(val);
      continue;
    }
    if (existingSet.has(val)) {
      alreadyUsed.push(val);
      continue;
    }
    seen.add(val);
    cleaned.push(val);
  }

  const missingCount = Math.max(0, required - cleaned.length);
  const ok =
    required > 0 &&
    emptyCount === 0 &&
    duplicates.length === 0 &&
    alreadyUsed.length === 0 &&
    cleaned.length === required;

  return {
    ok,
    required,
    entered: cleaned.length,
    missingCount,
    emptyCount,
    duplicates,
    alreadyUsed,
    cleanedSerials: cleaned,
  };
}

export function canTransitionSerial(fromStatus, toStatus) {
  const allowed = ALLOWED_SERIAL_TRANSITIONS[fromStatus];
  if (!Array.isArray(allowed)) return false;
  return allowed.includes(toStatus);
}

/**
 * Transitions a serialized unit safely through ALLOWED_SERIAL_TRANSITIONS.
 */
export function transitionSerialStatus(unit, nextStatus, meta = {}) {
  if (!unit || !unit.status) {
    return { ok: false, error: 'بيانات السيريال غير صالحة.' };
  }
  if (!canTransitionSerial(unit.status, nextStatus)) {
    return {
      ok: false,
      error: `انتقال حالة السيريال غير مسموح من «${unit.status}» إلى «${nextStatus}».`,
    };
  }
  const now = meta.at || new Date().toISOString();
  const historyEntry = {
    from: unit.status,
    to: nextStatus,
    at: now,
    actorId: meta.actorId || '',
    refType: meta.refType || '',
    refId: meta.refId || '',
    reason: meta.reason || '',
  };
  return {
    ok: true,
    unit: {
      ...unit,
      status: nextStatus,
      updatedAt: now,
      statusHistory: [...(Array.isArray(unit.statusHistory) ? unit.statusHistory : []), historyEntry],
    },
  };
}

export function computeWarrantyEndDate(startIso, warrantyDays) {
  const days = Math.max(0, Math.floor(Number(warrantyDays) || 0));
  if (!startIso || days === 0) return null;
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
  return end.toISOString();
}

/**
 * R-A-62: Reconciles serialized stocktake into the 3 required lists:
 * matched, missing (system says available, not scanned), unexpected (scanned but missing or wrong status).
 */
export function reconcileSerialStocktake(systemUnits, scannedSerials) {
  const sysMap = new Map();
  for (const unit of Array.isArray(systemUnits) ? systemUnits : []) {
    const key = normSerial(unit?.serialNumber);
    if (key) sysMap.set(key, unit);
  }

  const scannedSet = new Set();
  for (const s of Array.isArray(scannedSerials) ? scannedSerials : []) {
    const key = normSerial(s);
    if (key) scannedSet.add(key);
  }

  const matched = [];
  const missing = [];
  const unexpected = [];

  for (const [serial, unit] of sysMap.entries()) {
    if (scannedSet.has(serial)) {
      if (unit.status === SERIAL_STATUS.AVAILABLE) {
        matched.push(unit);
      } else {
        unexpected.push({ serialNumber: serial, unit, reason: `unexpected_status:${unit.status}` });
      }
    } else if (unit.status === SERIAL_STATUS.AVAILABLE) {
      missing.push(unit);
    }
  }

  for (const serial of scannedSet) {
    if (!sysMap.has(serial)) {
      unexpected.push({ serialNumber: serial, unit: null, reason: 'unregistered' });
    }
  }

  return { matched, missing, unexpected };
}

/**
 * R-G-04 / R-A-06 / R-A-54: Strips cost & supplier secrets when `canViewCosts` is false.
 */
export function stripBatchPrivateFields(batch, canViewCosts = false) {
  if (!batch || canViewCosts) return batch;
  const { unitCost: _unitCost, supplierId: _supplierId, purchaseId: _purchaseId, ...safe } = batch;
  return safe;
}

export function stripSerialPrivateFields(unit, canViewCosts = false) {
  if (!unit || canViewCosts) return unit;
  const { unitCost: _unitCost, supplierId: _supplierId, purchasePrice: _purchasePrice, ...safe } = unit;
  return safe;
}
