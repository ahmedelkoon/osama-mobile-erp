/**
 * Core pricing & policy engine (Unit B, Section 3.3 & Section 4):
 * Includes fixed setting IDs (S-01..S-23, resolving the duplicate S-01 conflict
 * and adding missing S-23 default margin value).
 */

export const DEFAULT_ERP_POLICY_SETTINGS = Object.freeze({
  trackingModuleEnabled: false, // S-01
  defaultSerialSource: 'internal', // S-02
  manualBatchOverridePolicy: 'none', // S-03
  shortagePolicy: 'block', // S-04
  belowCostPolicy: 'block', // S-05: 'block' | 'manager_approval' | 'allow'
  defaultPricePolicy: 'retail', // S-06: 'retail' | 'wholesale' | 'cost_plus_margin' | 'customer_last' | 'manual'
  marginType: 'percent', // S-07: 'percent' | 'fixed'
  roundingStep: 1, // S-08: 0 | 1 | 5 | 10
  rememberCustomerLastPrice: true, // S-09 enabled
  customerLastPriceMonths: 6, // S-09 validity window
  customerLastPricePolicy: 'suggest', // S-10: 'suggest' | 'auto' | 'off'
  // S-11 is fixed: central Firestore only (not configurable)
  defaultCatalogView: 'grid', // S-12: 'grid' | 'list'
  catalogViewStorage: 'device', // S-13: 'device' | 'shared'
  repairConsumptionMode: 'quantity', // S-14: 'quantity' | 'by_tracking_mode'
  openRepairsOnDisable: 'continue', // S-15: 'continue' | 'freeze'
  repairPhotoRetentionDays: 365, // S-16
  manualReturnWithoutInvoice: false, // S-18 (owner only with reason)
  internalSerialPrefix: 'ITM', // S-19
  pricingModuleEnabled: false, // S-20
  repairsModuleEnabled: true, // S-21 (split out from duplicate S-01 in spec!)
  businessActivities: { devices: true, parts: true, accessories: true }, // S-22
  defaultMarginValue: 15, // S-23 (added: spec had margin type S-07 without default value!)
});

function roundMoney(value) {
  const num = Number(value) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * S-08: Applies rounding step (0 = none, 1, 5, 10).
 */
export function applyRounding(price, step = 1) {
  const val = Math.max(0, Number(price) || 0);
  const s = Number(step) || 0;
  if (s <= 0) return roundMoney(val);
  return roundMoney(Math.round(val / s) * s);
}

/**
 * R-B-34: Resolves cost basis according to the item's tracking mode.
 * - quantity: weighted average cost
 * - fifo: active allocation cost when available, otherwise weighted avg of remaining batches (isEstimated: true)
 * - serial: exact selected unit cost
 */
export function resolveCostBasis(product, context = {}) {
  const mode = product?.trackingMode || 'quantity';

  if (mode === 'serial') {
    const unitCost = Number(context.serialUnitCost);
    if (Number.isFinite(unitCost) && unitCost > 0) {
      return { cost: roundMoney(unitCost), basis: 'serial_unit', isEstimated: false };
    }
    return {
      cost: roundMoney(product?.averageCost ?? product?.costPrice ?? 0),
      basis: 'average_fallback',
      isEstimated: true,
    };
  }

  if (mode === 'fifo') {
    const allocatedCost = Number(context.allocatedUnitCost);
    if (Number.isFinite(allocatedCost) && allocatedCost > 0) {
      return { cost: roundMoney(allocatedCost), basis: 'fifo_allocated', isEstimated: false };
    }
    const batches = Array.isArray(context.availableBatches)
      ? context.availableBatches.filter((b) => (Number(b?.remainingQty) || 0) > 0)
      : [];
    if (batches.length > 0) {
      let totalQty = 0;
      let totalVal = 0;
      for (const b of batches) {
        const q = Number(b.remainingQty) || 0;
        totalQty += q;
        totalVal += q * (Number(b.unitCost) || 0);
      }
      if (totalQty > 0) {
        return { cost: roundMoney(totalVal / totalQty), basis: 'fifo_available_avg', isEstimated: true };
      }
    }
  }

  return {
    cost: roundMoney(product?.averageCost ?? product?.costPrice ?? 0),
    basis: 'weighted_average',
    isEstimated: false,
  };
}

export function isCustomerLastPriceValid(entry, policySettings = {}, nowIso = new Date().toISOString()) {
  if (!entry || entry.sourceStatus !== 'completed') return false;
  if (!policySettings.rememberCustomerLastPrice) return false;
  const price = Number(entry.price) || 0;
  if (price <= 0) return false;

  const months = Math.max(0, Number(policySettings.customerLastPriceMonths ?? 6));
  if (months === 0) return true;

  const soldAt = new Date(entry.soldAt || '');
  const now = new Date(nowIso);
  if (Number.isNaN(soldAt.getTime()) || Number.isNaN(now.getTime())) return false;

  const maxAgeMs = months * 30.44 * 24 * 60 * 60 * 1000;
  return now.getTime() - soldAt.getTime() <= maxAgeMs;
}

/**
 * R-B-31: Resolves unit price following the exact priority order:
 *   1. Authorized manual input
 *   2. Valid customer last sale price (S-09 enabled, valid window, S-10 !== 'off')
 *   3. List price (retail / wholesale)
 *   4. Cost basis + default margin (S-06 / S-07 / S-23) with rounding (S-08)
 */
export function resolveUnitPrice({
  product,
  customerTier = 'retail',
  manualPrice = null,
  customerLastPriceEntry = null,
  costContext = {},
  policy = {},
  nowIso = new Date().toISOString(),
}) {
  const cfg = { ...DEFAULT_ERP_POLICY_SETTINGS, ...policy };
  const costInfo = resolveCostBasis(product, costContext);

  const buildResult = (rawPrice, source, labelAr, isAutoApplied, isEstimated = false) => {
    const finalPrice = source === 'manual' ? roundMoney(rawPrice) : applyRounding(rawPrice, cfg.roundingStep);
    return {
      price: finalPrice,
      source,
      labelAr,
      isAutoApplied,
      isEstimated,
      costBasis: costInfo.basis,
      belowCost: costInfo.cost > 0 && finalPrice < costInfo.cost,
    };
  };

  // 1. Authorized manual override
  if (manualPrice !== null && manualPrice !== undefined && manualPrice !== '') {
    const num = Number(manualPrice);
    if (Number.isFinite(num) && num >= 0) {
      return buildResult(num, 'manual', 'سعر يدوي', true, false);
    }
  }

  // 2. Customer last sale price (S-09 & S-10)
  if (
    cfg.customerLastPricePolicy !== 'off' &&
    isCustomerLastPriceValid(customerLastPriceEntry, cfg, nowIso)
  ) {
    const autoApply = cfg.customerLastPricePolicy === 'auto';
    if (autoApply) {
      return buildResult(customerLastPriceEntry.price, 'customer_last_sale', 'آخر سعر للعميل', true, false);
    }
    // In 'suggest' mode, keep list price as active price but attach suggestion metadata
    const listPrice =
      customerTier === 'wholesale' && Number(product?.wholesalePrice) > 0
        ? Number(product.wholesalePrice)
        : Number(product?.retailPrice ?? product?.sellPrice ?? 0);
    return {
      ...buildResult(
        listPrice,
        customerTier === 'wholesale' ? 'wholesale' : 'retail',
        customerTier === 'wholesale' ? 'سعر جملة' : 'سعر تجزئة',
        true,
        false
      ),
      suggestedPrice: applyRounding(customerLastPriceEntry.price, cfg.roundingStep),
      suggestedSource: 'customer_last_sale',
      suggestedLabelAr: 'اقتراح: آخر سعر للعميل',
    };
  }

  // 4. Cost + margin policy (if S-06 is explicitly set to 'cost_plus_margin')
  if (cfg.defaultPricePolicy === 'cost_plus_margin' && costInfo.cost > 0) {
    const marginVal = Number(cfg.defaultMarginValue ?? 0);
    const computed =
      cfg.marginType === 'fixed'
        ? costInfo.cost + marginVal
        : costInfo.cost * (1 + marginVal / 100);
    return buildResult(computed, 'cost_plus_margin', 'محسوب من التكلفة + الهامش', true, costInfo.isEstimated);
  }

  // 3. List price (retail / wholesale)
  const useWholesale = customerTier === 'wholesale' || cfg.defaultPricePolicy === 'wholesale';
  const listPrice = useWholesale
    ? Number(product?.wholesalePrice ?? product?.retailPrice ?? product?.sellPrice ?? 0)
    : Number(product?.retailPrice ?? product?.sellPrice ?? 0);

  return buildResult(
    listPrice,
    useWholesale ? 'wholesale' : 'retail',
    useWholesale ? 'سعر جملة' : 'سعر تجزئة',
    true,
    false
  );
}

/**
 * R-B-39: Returns supplier-specific last purchase price if known; otherwise exposes
 * fallback general last purchase price explicitly marked as non-supplier-specific.
 */
export function resolveSupplierPurchasePrice(product, supplierId, supplierPrices = {}) {
  const key = supplierId ? `${supplierId}:${product?.id || ''}` : '';
  const supplierEntry = key ? supplierPrices[key] : null;
  if (supplierEntry && Number(supplierEntry.price) > 0) {
    return {
      price: roundMoney(supplierEntry.price),
      source: 'supplier_last_purchase',
      isSupplierSpecific: true,
      labelAr: 'آخر سعر لهذا المورد',
    };
  }
  const generalLast = Number(product?.lastPurchasePrice ?? product?.costPrice ?? 0);
  return {
    price: roundMoney(generalLast),
    source: generalLast > 0 ? 'general_last_purchase' : 'none',
    isSupplierSpecific: false,
    labelAr: generalLast > 0 ? 'معلومة بديلة: آخر سعر شراء عام' : 'لا يوجد سعر شراء مسجل',
  };
}

/**
 * R-B-47 / R-B-49: Prevents returning more than original quantity minus prior returns.
 */
export function validateReturnQuantity(originalQty, previouslyReturnedQty, requestedQty) {
  const orig = Number(originalQty) || 0;
  const prev = Math.max(0, Number(previouslyReturnedQty) || 0);
  const req = Number(requestedQty) || 0;
  const remainingReturnable = roundMoney(Math.max(0, orig - prev));

  if (req <= 0) {
    return { ok: false, remainingReturnable, error: 'كمية المرتجع يجب أن تكون أكبر من صفر.' };
  }
  if (req > remainingReturnable + 0.0001) {
    return {
      ok: false,
      remainingReturnable,
      error: `لا يمكن إرجاع (${req}) لأن المتبقي القابل للإرجاع هو (${remainingReturnable}) فقط.`,
    };
  }
  return { ok: true, remainingReturnable };
}
