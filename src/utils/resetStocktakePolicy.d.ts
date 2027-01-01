export type DataResetScope = 'goods' | 'all';
export const DATA_RESET_CONFIRMATIONS: Record<DataResetScope, string>;
export const DATA_RESET_DELETE_COLLECTIONS: Record<DataResetScope, string[]>;
export const DATA_RESET_PRESERVED_COLLECTIONS: string[];
export function validateDataResetRequest(input?: {
  isOwner?: boolean;
  scope?: string;
  confirmation?: string;
  reason?: string;
  backupFileName?: string;
  backupChecksum?: string;
  backupSaved?: boolean;
}): { ok: boolean; error: string };
export function summarizeStocktakeLines<T extends { systemQty?: number; countedQty?: number }>(
  lines?: T[]
): {
  lines: (T & { systemQty: number; countedQty: number; diffQty: number })[];
  lineCount: number;
  varianceLineCount: number;
  shortageQty: number;
  surplusQty: number;
  netDiffQty: number;
};
export function canApproveStocktake(input?: {
  isOwner?: boolean;
  role?: string;
  perms?: { stocktake_add?: boolean; stocktake_edit?: boolean } | null;
}): boolean;
