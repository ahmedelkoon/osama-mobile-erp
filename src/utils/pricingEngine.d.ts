export interface ErpPolicySettings {
  trackingModuleEnabled: boolean;
  defaultSerialSource: 'real' | 'internal' | 'both';
  manualBatchOverridePolicy: 'none' | 'manager' | 'manager_owner';
  shortagePolicy: 'block' | 'manager_exception';
  belowCostPolicy: 'block' | 'manager_approval' | 'allow';
  defaultPricePolicy: 'retail' | 'wholesale' | 'cost_plus_margin' | 'customer_last' | 'manual';
  marginType: 'percent' | 'fixed';
  roundingStep: 0 | 1 | 5 | 10;
  rememberCustomerLastPrice: boolean;
  customerLastPriceMonths: number;
  customerLastPricePolicy: 'suggest' | 'auto' | 'off';
  defaultCatalogView: 'grid' | 'list';
  catalogViewStorage: 'device' | 'shared';
  repairConsumptionMode: 'quantity' | 'by_tracking_mode';
  openRepairsOnDisable: 'continue' | 'freeze';
  repairPhotoRetentionDays: number;
  manualReturnWithoutInvoice: boolean;
  internalSerialPrefix: string;
  pricingModuleEnabled: boolean;
  repairsModuleEnabled: boolean;
  businessActivities: { devices: boolean; parts: boolean; accessories: boolean };
  defaultMarginValue: number;
}

export const DEFAULT_ERP_POLICY_SETTINGS: ErpPolicySettings;

export function applyRounding(price: number, step?: number): number;

export function resolveCostBasis(
  product: { trackingMode?: string; averageCost?: number; costPrice?: number },
  context?: {
    serialUnitCost?: number;
    allocatedUnitCost?: number;
    availableBatches?: Array<{ remainingQty?: number; unitCost?: number }>;
  }
): { cost: number; basis: string; isEstimated: boolean };

export function isCustomerLastPriceValid(
  entry: { price?: number; soldAt?: string; sourceStatus?: string } | null | undefined,
  policySettings?: Partial<ErpPolicySettings>,
  nowIso?: string
): boolean;

export function resolveUnitPrice(params: {
  product: {
    trackingMode?: string;
    retailPrice?: number;
    wholesalePrice?: number;
    sellPrice?: number;
    averageCost?: number;
    costPrice?: number;
  };
  customerTier?: 'retail' | 'wholesale';
  manualPrice?: number | string | null;
  customerLastPriceEntry?: { price?: number; soldAt?: string; sourceStatus?: string } | null;
  costContext?: {
    serialUnitCost?: number;
    allocatedUnitCost?: number;
    availableBatches?: Array<{ remainingQty?: number; unitCost?: number }>;
  };
  policy?: Partial<ErpPolicySettings>;
  nowIso?: string;
}): {
  price: number;
  source: string;
  labelAr: string;
  isAutoApplied: boolean;
  isEstimated: boolean;
  costBasis: string;
  belowCost: boolean;
  suggestedPrice?: number;
  suggestedSource?: string;
  suggestedLabelAr?: string;
};

export function resolveSupplierPurchasePrice(
  product: { id?: string; lastPurchasePrice?: number; costPrice?: number },
  supplierId?: string,
  supplierPrices?: Record<string, { price?: number }>
): { price: number; source: string; isSupplierSpecific: boolean; labelAr: string };

export function validateReturnQuantity(
  originalQty: number,
  previouslyReturnedQty: number,
  requestedQty: number
): { ok: boolean; remainingReturnable: number; error?: string };
