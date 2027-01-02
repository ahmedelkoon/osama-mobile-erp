/**
 * Pure policy helpers for protecting customFields against accidental deletion or
 * label renames that would orphan historical values in products, customers, sales,
 * purchases, repairs, stocktakes, or other snapshot records.
 */

function hasNonEmptyFieldValue(map, key) {
  if (!map || typeof map !== 'object' || !key) return false;
  const val = map[key];
  if (val === undefined || val === null) return false;
  return String(val).trim().length > 0;
}

function countInItems(records, key) {
  if (!Array.isArray(records)) return 0;
  let count = 0;
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    const items = Array.isArray(rec.items) ? rec.items : [];
    if (items.some((item) => hasNonEmptyFieldValue(item?.customFields, key))) {
      count += 1;
    }
  }
  return count;
}

function countInRecords(records, key) {
  if (!Array.isArray(records)) return 0;
  let count = 0;
  for (const rec of records) {
    if (hasNonEmptyFieldValue(rec?.customFields, key)) {
      count += 1;
    }
  }
  return count;
}

function countInRepairs(repairs, key) {
  if (!Array.isArray(repairs)) return 0;
  let count = 0;
  for (const repair of repairs) {
    if (!repair || typeof repair !== 'object') continue;
    const directHit = hasNonEmptyFieldValue(repair.customFields, key);
    const partHit = Array.isArray(repair.partsLog)
      ? repair.partsLog.some((part) => hasNonEmptyFieldValue(part?.customFields, key))
      : false;
    if (directHit || partHit) {
      count += 1;
    }
  }
  return count;
}

function countInStocktakes(stocktakes, key) {
  if (!Array.isArray(stocktakes)) return 0;
  let count = 0;
  for (const doc of stocktakes) {
    if (!doc || typeof doc !== 'object') continue;
    const lines = Array.isArray(doc.items) ? doc.items : Array.isArray(doc.lines) ? doc.lines : [];
    if (hasNonEmptyFieldValue(doc.customFields, key) || lines.some((l) => hasNonEmptyFieldValue(l?.customFields, key))) {
      count += 1;
    }
  }
  return count;
}

/**
 * Inspects every relevant collection for stored non-empty values under `label`.
 * @param {'product'|'customer'|'invoice'|'invoiceItem'} scope
 * @param {string} label
 * @param {object} data
 */
export function findCustomFieldUsage(scope, label, data = {}) {
  const key = String(label ?? '').trim();
  if (!key) {
    return { blocked: false, count: 0, sources: [] };
  }

  const sources = [];
  const push = (source, labelAr, count) => {
    if (count > 0) sources.push({ source, label: labelAr, count });
  };

  if (scope === 'product') {
    push('products', 'الأصناف', countInRecords(data.products, key));
    push('salesItems', 'بنود فواتير البيع والمشتريات', countInItems(data.sales, key));
    push('purchasesItems', 'بنود المشتريات', countInItems(data.purchases, key));
    push('repairs', 'تذاكر الصيانة', countInRepairs(data.repairs, key));
    push('stocktakes', 'مستندات الجرد', countInStocktakes(data.stocktakes, key));
  } else if (scope === 'customer') {
    push('customers', 'العملاء والموردين', countInRecords(data.customers, key));
  } else if (scope === 'invoice') {
    push('sales', 'فواتير البيع والمشتريات', countInRecords(data.sales, key));
    push('purchases', 'فواتير المشتريات', countInRecords(data.purchases, key));
    push('repairs', 'تذاكر الصيانة', countInRepairs(data.repairs, key));
  } else if (scope === 'invoiceItem') {
    push('salesItems', 'بنود فواتير البيع والمشتريات', countInItems(data.sales, key));
    push('purchasesItems', 'بنود المشتريات', countInItems(data.purchases, key));
    push('repairs', 'تذاكر الصيانة', countInRepairs(data.repairs, key));
    push('stocktakes', 'مستندات الجرد', countInStocktakes(data.stocktakes, key));
  }

  const count = sources.reduce((sum, item) => sum + item.count, 0);
  return {
    blocked: count > 0,
    count,
    sources,
  };
}

export function formatCustomFieldUsageMessage(action, label, usage) {
  const details = (usage?.sources || []).map((s) => `${s.label} (${s.count})`).join('، ');
  const verb = action === 'rename' ? 'تغيير اسم الحقل' : 'حذف الحقل';
  return `لا يمكن ${verb} «${label}» لوجود بيانات تاريخية محفوظة عليه في: ${details}. انقل/امسح البيانات المرتبطة أولاً أو اترك اسم الحقل كما هو.`;
}

/**
 * Compares previous saved customFields definitions against the next edited config.
 * Blocks removing OR renaming any field that still has stored values in historical records.
 */
export function validateCustomFieldsConfigChange(prevConfig, nextConfig, data = {}) {
  const checks = [
    { key: 'productFields', scope: 'product' },
    { key: 'customerFields', scope: 'customer' },
    { key: 'invoiceFields', scope: 'invoice' },
    { key: 'invoiceItemFields', scope: 'invoiceItem' },
  ];

  for (const { key, scope } of checks) {
    const prevList = Array.isArray(prevConfig?.[key])
      ? prevConfig[key].map((x) => String(x ?? '').trim()).filter(Boolean)
      : [];
    const nextSet = new Set(
      Array.isArray(nextConfig?.[key])
        ? nextConfig[key].map((x) => String(x ?? '').trim()).filter(Boolean)
        : []
    );

    for (const oldLabel of prevList) {
      if (nextSet.has(oldLabel)) continue;
      const usage = findCustomFieldUsage(scope, oldLabel, data);
      if (usage.blocked) {
        return {
          allowed: false,
          fieldKey: key,
          label: oldLabel,
          usage,
          message: formatCustomFieldUsageMessage('delete', oldLabel, usage),
        };
      }
    }
  }

  return { allowed: true };
}
