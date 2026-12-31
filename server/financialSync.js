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
 * directly from authoritative stored costs, returning `{ ok: true, id }` ONLY (NEVER
 * leaking any cost or profit numbers back in the HTTP response to unauthorized callers!).
 */

function r2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Pure authoritative computation helper (testable without live Firestore).
 */
export async function syncFinancialRecord(adapter, { kind, entityId, ownerId, nowIso = new Date().toISOString() }) {
  const cleanId = String(entityId || '').trim();
  const cleanOwner = String(ownerId || '').trim();
  if (!cleanId || !cleanOwner) {
    return { ok: false, status: 400, code: 'INVALID_PARAMS', error: 'entityId و ownerId إجباريان.' };
  }

  const readCostForProduct = async (productId) => {
    if (!productId) return 0;
    const fin = await adapter.getDoc('productFinancials', productId);
    if (fin && fin.ownerId === cleanOwner && Number.isFinite(Number(fin.costPrice))) {
      return Math.max(0, Number(fin.costPrice));
    }
    const pub = await adapter.getDoc('products', productId);
    if (pub && pub.ownerId === cleanOwner && Number.isFinite(Number(pub.costPrice))) {
      return Math.max(0, Number(pub.costPrice));
    }
    return 0;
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
      const unitCost = li?.isService ? 0 : await readCostForProduct(li?.productId);
      lineCosts.push(r2(unitCost));
      costTotal += unitCost * qty;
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
    return { ok: true, kind: 'sale', id: cleanId, financialDocWritten: true };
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
      const unitCost = await readCostForProduct(pl?.productId);
      lineCosts.push(r2(unitCost));
      partsCost += unitCost;
    }
    partsCost = r2(partsCost);
    await adapter.setDoc('repairFinancials', cleanId, {
      ownerId: cleanOwner,
      partsCost,
      lineCosts,
      updatedAt: nowIso,
    });
    return { ok: true, kind: 'repair', id: cleanId, financialDocWritten: true };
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
      if (sale && sale.ownerId === cleanOwner) {
        tradeCost = Math.max(0, Number(sale.tradeInCredit) || 0);
      }
    } else if (Number.isFinite(Number(prod.costPrice))) {
      tradeCost = Math.max(0, Number(prod.costPrice));
    }
    await adapter.setDoc('productFinancials', cleanId, {
      ownerId: cleanOwner,
      costPrice: r2(tradeCost),
      updatedAt: nowIso,
    });
    return { ok: true, kind: 'trade_in_product', id: cleanId, financialDocWritten: true };
  }

  if (kind === 'transaction_return') {
    const tx = await adapter.getDoc('transactions', cleanId);
    if (!tx || tx.ownerId !== cleanOwner) {
      return { ok: false, status: 404, code: 'TRANSACTION_NOT_FOUND', error: 'الحركة غير موجودة.' };
    }
    const items = Array.isArray(tx.items) ? tx.items : [];
    let returnedCost = 0;
    for (const li of items) {
      const qty = Math.max(0, Number(li?.qty) || 0);
      const unitCost = await readCostForProduct(li?.productId);
      returnedCost += unitCost * qty;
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
    return { ok: true, kind: 'transaction_return', id: cleanId, financialDocWritten: true };
  }

  return { ok: false, status: 400, code: 'INVALID_KIND', error: `نوع غير مدعوم للمزامنة المالية (${kind}).` };
}
