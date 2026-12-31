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
 */

function r2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Pure authoritative computation helper (testable without live Firestore).
 */
export async function syncFinancialRecord(
  adapter,
  { kind, entityId, ownerId, strictCosts = false, nowIso = new Date().toISOString() }
) {
  const cleanId = String(entityId || '').trim();
  const cleanOwner = String(ownerId || '').trim();
  if (!cleanId || !cleanOwner) {
    return { ok: false, status: 400, code: 'INVALID_PARAMS', error: 'entityId و ownerId إجباريان.' };
  }

  const missingProductIds = [];
  const readCostForProduct = async (productId) => {
    const pid = String(productId || '').trim();
    if (!pid) return { cost: 0, found: false };
    const fin = await adapter.getDoc('productFinancials', pid);
    if (fin && fin.ownerId === cleanOwner && Number.isFinite(Number(fin.costPrice))) {
      return { cost: Math.max(0, Number(fin.costPrice)), found: true };
    }
    const pub = await adapter.getDoc('products', pid);
    if (pub && pub.ownerId === cleanOwner && Number.isFinite(Number(pub.costPrice))) {
      return { cost: Math.max(0, Number(pub.costPrice)), found: true };
    }
    missingProductIds.push(pid);
    return { cost: 0, found: false };
  };

  if (kind === 'sale') {
    const sale = await adapter.getDoc('sales', cleanId);
    if (!sale || sale.ownerId !== cleanOwner) {
      return { ok: false, status: 404, code: 'SALE_NOT_FOUND', error: 'الفاتورة غير موجودة.' };
    }
    const items = Array.isArray(sale.items) ? sale.items : [];
    const lineCosts = [];
    let costTotal = 0;
    for (const li of items) {
      const qty = Math.max(0, Number(li?.qty) || 0);
      if (li?.isService) {
        lineCosts.push(0);
        continue;
      }
      const { cost: unitCost } = await readCostForProduct(li?.productId);
      lineCosts.push(r2(unitCost));
      costTotal += unitCost * qty;
    }
    if (strictCosts && missingProductIds.length > 0) {
      return {
        ok: false,
        status: 422,
        code: 'MISSING_PRODUCT_COST',
        error: 'تعذر إيجاد تكلفة بعض الأصناف لإتمام المزامنة المالية الصارمة.',
        missingCostCount: missingProductIds.length,
      };
    }
    costTotal = r2(costTotal);
    const subtotal = Math.max(0, Number(sale.subtotal) || 0);
    const discount = Math.max(0, Number(sale.discount) || 0);
    const deliveryFee = Math.max(0, Number(sale.deliveryFee) || 0);
    const extraChargesTotal = Math.max(0, Number(sale.extraChargesTotal) || 0);
    const profit = r2(subtotal - discount + deliveryFee + extraChargesTotal - costTotal);

    await adapter.setDoc('saleFinancials', cleanId, {
      ownerId: cleanOwner,
      costTotal,
      profit,
      lineCosts,
      updatedAt: nowIso,
    });
    // Return zero financial numbers in response so unauthorized cashier never sees them!
    return {
      ok: true,
      kind: 'sale',
      id: cleanId,
      financialDocWritten: true,
      missingCostCount: missingProductIds.length,
    };
  }

  if (kind === 'repair') {
    const repair = await adapter.getDoc('repairs', cleanId);
    if (!repair || repair.ownerId !== cleanOwner) {
      return { ok: false, status: 404, code: 'REPAIR_NOT_FOUND', error: 'تذكرة الصيانة غير موجودة.' };
    }
    const partsLog = Array.isArray(repair.partsLog) ? repair.partsLog : [];
    const lineCosts = [];
    let partsCost = 0;
    for (const pl of partsLog) {
      const qty = Math.max(1, Number(pl?.qty) || 1);
      const { cost: unitCost } = await readCostForProduct(pl?.productId);
      lineCosts.push(r2(unitCost));
      partsCost += unitCost * qty;
    }
    if (strictCosts && missingProductIds.length > 0) {
      return {
        ok: false,
        status: 422,
        code: 'MISSING_PRODUCT_COST',
        error: 'تعذر إيجاد تكلفة بعض قطع الصيانة.',
        missingCostCount: missingProductIds.length,
      };
    }
    partsCost = r2(partsCost);
    await adapter.setDoc('repairFinancials', cleanId, {
      ownerId: cleanOwner,
      partsCost,
      lineCosts,
      updatedAt: nowIso,
    });
    return {
      ok: true,
      kind: 'repair',
      id: cleanId,
      financialDocWritten: true,
      missingCostCount: missingProductIds.length,
    };
  }

  if (kind === 'trade_in_product') {
    const prod = await adapter.getDoc('products', cleanId);
    if (!prod || prod.ownerId !== cleanOwner) {
      return { ok: false, status: 404, code: 'PRODUCT_NOT_FOUND', error: 'الصنف غير موجود.' };
    }
    // Trade-in costPrice must come from the linked sale's authoritative tradeInCredit, never caller input.
    const saleId = String(prod.sourceSaleId || '').trim();
    let tradeCost = 0;
    if (saleId) {
      const sale = await adapter.getDoc('sales', saleId);
      if (!sale || sale.ownerId !== cleanOwner) {
        return {
          ok: false,
          status: 422,
          code: 'SOURCE_SALE_NOT_FOUND',
          error: 'فاتورة الاستبدال المرجعية غير موجودة أو تابعة لمساحة أخرى.',
        };
      }
      tradeCost = Math.max(0, Number(sale.tradeInCredit) || 0);
    } else if (Number.isFinite(Number(prod.costPrice))) {
      tradeCost = Math.max(0, Number(prod.costPrice));
    } else {
      return {
        ok: false,
        status: 422,
        code: 'TRADE_IN_SOURCE_REQUIRED',
        error: 'جهاز الاستبدال لا يحمل sourceSaleId لإثبات تكلفته خادمياً.',
      };
    }
    await adapter.setDoc('productFinancials', cleanId, {
      ownerId: cleanOwner,
      costPrice: r2(tradeCost),
      updatedAt: nowIso,
    });
    return { ok: true, kind: 'trade_in_product', id: cleanId, financialDocWritten: true };
  }

  if (kind === 'transfer_product') {
    const prod = await adapter.getDoc('products', cleanId);
    if (!prod || prod.ownerId !== cleanOwner) {
      return { ok: false, status: 404, code: 'PRODUCT_NOT_FOUND', error: 'الصنف غير موجود.' };
    }
    const sourceProductId = String(prod.sourceProductId || '').trim();
    if (!sourceProductId) {
      return {
        ok: false,
        status: 422,
        code: 'TRANSFER_SOURCE_REQUIRED',
        error: 'الصنف المحوّل لا يحمل sourceProductId.',
      };
    }
    const { cost, found } = await readCostForProduct(sourceProductId);
    if (strictCosts && !found) {
      return {
        ok: false,
        status: 422,
        code: 'MISSING_PRODUCT_COST',
        error: 'تعذر إيجاد تكلفة الصنف المصدر للتحويل.',
        missingCostCount: missingProductIds.length,
      };
    }
    await adapter.setDoc('productFinancials', cleanId, {
      ownerId: cleanOwner,
      costPrice: r2(cost),
      updatedAt: nowIso,
    });
    return {
      ok: true,
      kind: 'transfer_product',
      id: cleanId,
      financialDocWritten: true,
      missingCostCount: missingProductIds.length,
    };
  }

  if (kind === 'transaction_return') {
    const tx = await adapter.getDoc('transactions', cleanId);
    if (!tx || tx.ownerId !== cleanOwner) {
      return { ok: false, status: 404, code: 'TRANSACTION_NOT_FOUND', error: 'الحركة غير موجودة.' };
    }
    // Prefer original sale's stored lineCosts from saleFinancials over live product cost!
    const origSaleId = String(tx.originalSaleId || tx.refSaleId || '').trim();
    let origSaleCostMap = null;
    if (origSaleId) {
      const origSale = await adapter.getDoc('sales', origSaleId);
      const origFin = await adapter.getDoc('saleFinancials', origSaleId);
      if (
        origSale &&
        origSale.ownerId === cleanOwner &&
        origFin &&
        origFin.ownerId === cleanOwner &&
        Array.isArray(origSale.items) &&
        Array.isArray(origFin.lineCosts)
      ) {
        origSaleCostMap = new Map();
        origSale.items.forEach((sLi, idx) => {
          if (sLi?.productId && origFin.lineCosts[idx] !== undefined) {
            origSaleCostMap.set(String(sLi.productId), Math.max(0, Number(origFin.lineCosts[idx]) || 0));
          }
        });
      }
    }

    const items = Array.isArray(tx.items) ? tx.items : [];
    let returnedCost = 0;
    for (const li of items) {
      const qty = Math.max(0, Number(li?.qty) || 0);
      const pid = String(li?.productId || '').trim();
      let unitCost = 0;
      if (origSaleCostMap && origSaleCostMap.has(pid)) {
        unitCost = origSaleCostMap.get(pid);
      } else {
        unitCost = (await readCostForProduct(pid)).cost;
      }
      returnedCost += unitCost * qty;
    }
    if (strictCosts && missingProductIds.length > 0) {
      return {
        ok: false,
        status: 422,
        code: 'MISSING_PRODUCT_COST',
        error: 'تعذر إيجاد تكلفة بعض الأصناف المرتجعة.',
        missingCostCount: missingProductIds.length,
      };
    }
    returnedCost = r2(returnedCost);
    const refundTotal = Math.max(0, Number(tx.invoiceTotal ?? tx.amount) || 0);
    const returnedProfit = r2(refundTotal - returnedCost);
    await adapter.setDoc('transactionFinancials', cleanId, {
      ownerId: cleanOwner,
      costTotal: -returnedCost,
      profit: -returnedProfit,
      updatedAt: nowIso,
    });
    return {
      ok: true,
      kind: 'transaction_return',
      id: cleanId,
      financialDocWritten: true,
      missingCostCount: missingProductIds.length,
    };
  }

  return { ok: false, status: 400, code: 'INVALID_KIND', error: `نوع غير مدعوم للمزامنة المالية (${kind}).` };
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
  };
}

