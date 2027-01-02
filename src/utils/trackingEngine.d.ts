export type TrackingMode = 'quantity' | 'fifo' | 'serial';
export type SerialSource = 'real' | 'internal' | 'both';
export type SerialStatus =
  | 'available'
  | 'reserved'
  | 'sold'
  | 'consumed_in_repair'
  | 'quarantine'
  | 'damaged'
  | 'returned_to_supplier';

export interface BatchRecord {
  id: string;
  batchNo: string;
  productId: string;
  supplierId?: string;
  purchaseId?: string;
  receivedAt: string;
  originalQty: number;
  remainingQty: number;
  unitCost?: number;
  isEstimatedCost?: boolean;
  status: string;
  note?: string;
}

export interface BatchAllocation {
  batchId: string | null;
  batchNo: string;
  qty: number;
  unitCost: number;
  subtotalCost: number;
  manualOverride?: boolean;
  overrideReason?: string;
  pendingReconciliation?: boolean;
}

export interface SerialUnitRecord {
  id?: string;
  serialNumber: string;
  productId: string;
  status: SerialStatus;
  unitCost?: number;
  supplierId?: string;
  purchasePrice?: number;
  updatedAt?: string;
  statusHistory?: Array<{
    from: SerialStatus;
    to: SerialStatus;
    at: string;
    actorId: string;
    refType: string;
    refId: string;
    reason: string;
  }>;
}

export const TRACKING_MODES: TrackingMode[];
export const SERIAL_SOURCES: SerialSource[];
export const SERIAL_STATUS: Record<string, SerialStatus>;
export const ALLOWED_SERIAL_TRANSITIONS: Record<SerialStatus, SerialStatus[]>;

export function canChangeTrackingMode(
  product: { qty?: number } | undefined,
  hasHistory?: boolean,
  viaOpeningInit?: boolean
): { allowed: boolean; reason?: string };

export function createBatchFromPurchaseLine(input: {
  id?: string;
  batchNo?: string;
  productId: string;
  supplierId?: string;
  purchaseId?: string;
  receivedAt?: string;
  qty: number;
  unitCost: number;
  isEstimatedCost?: boolean;
  note?: string;
}): BatchRecord;

export function allocateFifoBatches(
  batches: BatchRecord[],
  requestedQty: number,
  options?: {
    manualBatchId?: string;
    manualOverridePolicy?: 'none' | 'manager' | 'manager_owner';
    actorRole?: 'owner' | 'manager' | 'cashier' | 'technician';
    overrideReason?: string;
    allowShortage?: boolean;
    fallbackUnitCost?: number;
  }
):
  | {
      ok: true;
      allocations: BatchAllocation[];
      totalCost: number;
      effectiveUnitCost: number;
      hasShortage: boolean;
      shortageQty: number;
      updatedBatches: BatchRecord[];
    }
  | { ok: false; error: string; shortageQty?: number };

export function reverseBatchAllocations(
  batches: BatchRecord[],
  allocations: BatchAllocation[]
): { updatedBatches: BatchRecord[]; restoredQty: number; restoredCost: number };

export function formatInternalSerial(
  prefix?: string,
  productCode?: string,
  sequence?: number
): string;

export function validateSerialBatchForPurchase(
  serials: string[],
  expectedQty: number,
  existingSerials?: string[]
): {
  ok: boolean;
  required: number;
  entered: number;
  missingCount: number;
  emptyCount: number;
  duplicates: string[];
  alreadyUsed: string[];
  cleanedSerials: string[];
};

export function canTransitionSerial(fromStatus: SerialStatus, toStatus: SerialStatus): boolean;

export function transitionSerialStatus(
  unit: SerialUnitRecord,
  nextStatus: SerialStatus,
  meta?: {
    at?: string;
    actorId?: string;
    refType?: string;
    refId?: string;
    reason?: string;
  }
): { ok: true; unit: SerialUnitRecord } | { ok: false; error: string };

export function computeWarrantyEndDate(startIso: string, warrantyDays: number): string | null;

export function reconcileSerialStocktake(
  systemUnits: SerialUnitRecord[],
  scannedSerials: string[]
): {
  matched: SerialUnitRecord[];
  missing: SerialUnitRecord[];
  unexpected: Array<{ serialNumber: string; unit: SerialUnitRecord | null; reason: string }>;
};

export function stripBatchPrivateFields<T extends Record<string, unknown>>(
  batch: T,
  canViewCosts?: boolean
): T | Omit<T, 'unitCost' | 'supplierId' | 'purchaseId'>;

export function stripSerialPrivateFields<T extends Record<string, unknown>>(
  unit: T,
  canViewCosts?: boolean
): T | Omit<T, 'unitCost' | 'supplierId' | 'purchasePrice'>;
