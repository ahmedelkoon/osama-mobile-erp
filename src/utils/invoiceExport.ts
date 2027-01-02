import * as XLSX from 'xlsx';
import { formatDateTimeAr, formatEGP } from './format';
import type {
  Customer,
  InstallmentContract,
  RepairTicket,
  Sale,
  ShopSettings,
  Transaction,
} from '../types';

export type UnifiedDocKind =
  | 'sale'
  | 'quote'
  | 'held'
  | 'sale_return'
  | 'purchase'
  | 'purchase_return'
  | 'receipt'
  | 'expense'
  | 'repair'
  | 'installment';

export type InvoiceTemplateId = '80mm' | '58mm' | 'A4' | 'A5' | 'A4-delivery';

export const INVOICE_TEMPLATES: { id: InvoiceTemplateId; label: string; short: string }[] = [
  { id: '80mm', label: '80mm — بون كاشير حراري', short: '80mm حراري' },
  { id: '58mm', label: '58mm — بون حراري مصغّر', short: '58mm مصغّر' },
  { id: 'A4', label: 'A4 — فاتورة رسمية كاملة', short: 'A4 رسمي' },
  { id: 'A5', label: 'A5 — نصف صفحة رسمية', short: 'A5 نصف صفحة' },
  { id: 'A4-delivery', label: 'A4 — بوليصة توصيل وشحن', short: 'A4 توصيل' },
];

export interface UnifiedInvoiceLine {
  name: string;
  sku?: string;
  qty: number;
  unitPrice: number;
  total: number;
  meta?: string;
}

export interface UnifiedInvoiceDoc {
  id: string;
  kind: UnifiedDocKind;
  title: string;
  invoiceNo: string;
  createdAt: string;
  partyLabel: string;
  partyName: string;
  partyPhone?: string;
  partyBalance?: number;
  sellerName?: string;
  paymentMethod?: string;
  walletName?: string;
  statusLabel?: string;
  referenceNo?: string;
  items: UnifiedInvoiceLine[];
  itemsSummaryFallback?: string;
  subtotal: number;
  discount?: number;
  taxAmount?: number;
  additionLabel?: string;
  additionAmount?: number;
  extraCharges?: { label: string; percent?: number; amount: number }[];
  tradeInDevice?: string;
  tradeInCredit?: number;
  total: number;
  paidAmount?: number;
  remainingAmount?: number;
  note?: string;
  customFields?: Record<string, string>;
}

const DOC_ACCENTS: Record<UnifiedDocKind, { bg: string; badge: string; text: string }> = {
  sale: { bg: '#059669', badge: '#ecfdf5', text: '#065f46' },
  quote: { bg: '#d97706', badge: '#fffbeb', text: '#92400e' },
  held: { bg: '#475569', badge: '#f1f5f9', text: '#334155' },
  sale_return: { bg: '#e11d48', badge: '#fff1f2', text: '#9f1239' },
  purchase: { bg: '#4f46e5', badge: '#eef2ff', text: '#3730a3' },
  purchase_return: { bg: '#ea580c', badge: '#fff7ed', text: '#9a3412' },
  receipt: { bg: '#0284c7', badge: '#f0f9ff', text: '#075985' },
  expense: { bg: '#dc2626', badge: '#fef2f2', text: '#991b1b' },
  repair: { bg: '#0891b2', badge: '#ecfeff', text: '#155e75' },
  installment: { bg: '#7c3aed', badge: '#f5f3ff', text: '#5b21b6' },
};

export function getDocAccent(kind: UnifiedDocKind) {
  return DOC_ACCENTS[kind] || DOC_ACCENTS.sale;
}

export function saleToInvoiceDoc(
  sale: Sale,
  customers: Customer[],
  sellerName?: string
): UnifiedInvoiceDoc {
  const cust = customers.find((c) => c.id === sale.customerId);
  const kind: UnifiedDocKind =
    sale.status === 'quote'
      ? 'quote'
      : sale.status === 'held'
      ? 'held'
      : sale.status === 'returned'
      ? 'sale_return'
      : 'sale';

  const title =
    sale.status === 'quote'
      ? 'عرض أسعار'
      : sale.status === 'held'
      ? 'فاتورة مبيعات معلّقة'
      : sale.status === 'returned'
      ? 'فاتورة مبيعات (مرتجع)'
      : 'فاتورة مبيعات';

  const items: UnifiedInvoiceLine[] = Array.isArray(sale.items)
    ? sale.items.map((it) => {
        const cfParts = it.customFields
          ? Object.entries(it.customFields)
              .filter(([, v]) => Boolean(v))
              .map(([k, v]) => `${k}: ${v}`)
          : [];
        return {
          name: it.name,
          sku: it.sku,
          qty: it.qty,
          unitPrice: it.unitPrice,
          total: it.qty * it.unitPrice,
          meta: cfParts.join(' • ') || undefined,
        };
      })
    : [];

  const remaining = Math.max(0, sale.total - sale.paidAmount);

  return {
    id: sale.id,
    kind,
    title,
    invoiceNo: sale.invoiceNo,
    createdAt: sale.createdAt,
    partyLabel: 'العميل',
    partyName: sale.customerName || 'عميل نقدي',
    partyPhone: cust?.phone,
    partyBalance: cust?.balance,
    sellerName: sale.createdByName || sellerName,
    paymentMethod: sale.paymentMethod,
    walletName: sale.walletName,
    statusLabel:
      sale.status === 'completed'
        ? 'مكتملة'
        : sale.status === 'partial_returned'
        ? 'مرتجع جزئي'
        : sale.status === 'returned'
        ? 'مرتجع'
        : sale.status === 'quote'
        ? 'عرض أسعار'
        : 'معلّقة',
    items,
    itemsSummaryFallback: sale.itemsSummary,
    subtotal: sale.subtotal,
    discount: sale.discount,
    taxAmount: sale.taxAmount || 0,
    additionLabel: sale.deliveryFee > 0 ? sale.deliveryFeeType?.trim() || 'رسوم إضافية' : undefined,
    additionAmount: sale.deliveryFee || 0,
    extraCharges: Array.isArray(sale.extraCharges) ? sale.extraCharges : [],
    tradeInDevice: sale.tradeInDevice,
    tradeInCredit: sale.tradeInCredit,
    total: sale.total,
    paidAmount: sale.status === 'completed' || sale.status === 'partial_returned' ? sale.paidAmount : undefined,
    remainingAmount: sale.status === 'completed' || sale.status === 'partial_returned' ? remaining : undefined,
    note: sale.note,
    customFields: sale.customFields,
  };
}

function parseLinesFromNote(note: string): UnifiedInvoiceLine[] {
  if (!note) return [];
  const results: UnifiedInvoiceLine[] = [];
  // Pattern: Name (×2 @ 150) or Name (×2)
  const re = /([^،|—\-]+?)\s*\(×\s*(\d+(?:\.\d+)?)\s*(?:@\s*(\d+(?:\.\d+)?))?\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(note)) !== null) {
    const name = m[1].trim();
    const qty = Number(m[2]) || 1;
    const unitPrice = Number(m[3]) || 0;
    if (name) {
      results.push({
        name,
        qty,
        unitPrice,
        total: qty * unitPrice,
      });
    }
  }
  return results;
}

export function transactionToInvoiceDoc(
  tx: Transaction,
  customers: Customer[],
  sellerName?: string
): UnifiedInvoiceDoc {
  const matchedParty = customers.find(
    (c) => c.name.trim().toLowerCase() === (tx.partyName || '').trim().toLowerCase()
  );

  let kind: UnifiedDocKind = tx.direction === 'in' ? 'receipt' : 'expense';
  let title = tx.direction === 'in' ? 'سند قبض نقدية' : 'سند صرف نقدية';
  let partyLabel = tx.direction === 'in' ? 'المستلم منه' : 'المستفيد';

  const isSalesReturn =
    (tx.type === 'sale' && tx.direction === 'out') ||
    tx.refNo.startsWith('RET-') ||
    tx.refNo.startsWith('SRET-') ||
    (tx.category || '').includes('مرتجع مبيعات') ||
    (tx.category || '').includes('مرتجع من فاتورة');

  const isPurchaseReturn =
    (tx.type === 'purchase' && tx.direction === 'in') ||
    tx.refNo.startsWith('PRET-') ||
    (tx.category || '').includes('مرتجع شراء');

  if (isSalesReturn) {
    kind = 'sale_return';
    title = 'فاتورة مرتجع مبيعات';
    partyLabel = 'العميل';
  } else if (isPurchaseReturn) {
    kind = 'purchase_return';
    title = 'فاتورة مرتجع مشتريات';
    partyLabel = 'المورد';
  } else if (tx.type === 'purchase') {
    kind = 'purchase';
    title = 'فاتورة مشتريات';
    partyLabel = 'المورد';
  } else if (tx.type === 'expense' || tx.type === 'salary') {
    kind = 'expense';
    title = tx.category || 'إيصال مصروف';
    partyLabel = 'الجهة';
  } else if (tx.type === 'debt_payment' || tx.type === 'installment' || tx.type === 'repair' || tx.type === 'sale') {
    kind = tx.direction === 'in' ? 'receipt' : 'expense';
    title = tx.category || (tx.direction === 'in' ? 'سند قبض' : 'سند صرف');
    partyLabel = 'العميل';
  }

  const structuredItems: UnifiedInvoiceLine[] = Array.isArray(tx.items)
    ? tx.items.map((it) => ({
        name: it.name,
        sku: it.sku,
        qty: it.qty,
        unitPrice: it.unitPrice,
        total: it.qty * it.unitPrice,
      }))
    : parseLinesFromNote(tx.note || '');

  const itemsSum = structuredItems.reduce((s, i) => s + i.total, 0);
  const netTotal =
    typeof tx.invoiceTotal === 'number' && tx.invoiceTotal > 0
      ? tx.invoiceTotal
      : itemsSum > 0 && tx.amount === 0
      ? itemsSum
      : Math.max(tx.amount, itemsSum);

  const paid = tx.amount;
  const remaining = Math.max(0, netTotal - paid);

  return {
    id: tx.id,
    kind,
    title,
    invoiceNo: tx.refNo || tx.id.slice(0, 8).toUpperCase(),
    createdAt: tx.createdAt,
    partyLabel,
    partyName: tx.partyName || (partyLabel === 'المورد' ? 'مورد نقدي' : 'عميل نقدي'),
    partyPhone: matchedParty?.phone,
    partyBalance: matchedParty?.balance,
    sellerName: tx.createdByName || sellerName,
    paymentMethod: tx.category || (tx.direction === 'in' ? 'وارد' : 'منصرف'),
    walletName: tx.walletName,
    statusLabel: tx.category,
    referenceNo: tx.originalRefNo,
    items: structuredItems,
    itemsSummaryFallback: structuredItems.length === 0 ? tx.note || tx.category : undefined,
    subtotal:
      tx.type === 'purchase' && ((tx.discountAmount || 0) > 0 || (tx.extraChargesTotal || 0) > 0)
        ? Math.round((netTotal + (tx.discountAmount || 0) - (tx.extraChargesTotal || 0)) * 100) / 100
        : itemsSum > 0
        ? itemsSum
        : netTotal,
    discount: tx.discountAmount || 0,
    additionLabel: tx.extraChargesTotal && tx.extraChargesTotal > 0 ? 'مصاريف إضافية' : undefined,
    additionAmount: tx.extraChargesTotal || 0,
    total: netTotal,
    paidAmount: paid,
    remainingAmount: remaining > 0 ? remaining : undefined,
    note: tx.note,
  };
}

export function repairToInvoiceDoc(repair: RepairTicket, sellerName?: string): UnifiedInvoiceDoc {
  const totalCost = repair.finalCost > 0 ? repair.finalCost : repair.estimatedCost;
  const paidAmt = Number(repair.paidAmount ?? repair.deposit ?? 0);
  const remaining = Math.max(0, totalCost - paidAmt);
  const statusMap: Record<RepairTicket['status'], string> = {
    received: 'مستلم',
    diagnosing: 'قيد الفحص',
    waiting_approval: 'بانتظار موافقة العميل',
    waiting_parts: 'بانتظار قطعة غيار',
    repairing: 'قيد الصيانة',
    ready: 'جاهز للتسليم',
    cannot_repair: 'تعذر الإصلاح',
    cancelled: 'ملغي',
    delivered: 'تم التسليم',
  };

  return {
    id: repair.id,
    kind: 'repair',
    title: 'إيصال / فاتورة صيانة',
    invoiceNo: repair.ticketNo,
    createdAt: repair.createdAt,
    partyLabel: 'العميل',
    partyName: repair.customerName,
    partyPhone: repair.customerPhone,
    sellerName: repair.technician || sellerName,
    statusLabel: statusMap[repair.status] || repair.status,
    items: [
      {
        name: `${repair.deviceBrand} ${repair.deviceModel} — ${repair.issue}`,
        sku: repair.imei || undefined,
        qty: 1,
        unitPrice: totalCost,
        total: totalCost,
        meta: repair.warrantyDays > 0 ? `ضمان ${repair.warrantyDays} يوم` : undefined,
      },
    ],
    subtotal: totalCost,
    total: totalCost,
    paidAmount: paidAmt,
    remainingAmount: remaining,
    note: repair.notes,
  };
}

export function installmentToInvoiceDoc(
  contract: InstallmentContract,
  customers: Customer[],
  sellerName?: string
): UnifiedInvoiceDoc {
  const cust = customers.find((c) => c.id === contract.customerId);
  const paidInstallments = Math.max(0, contract.paidMonths) * Math.max(0, contract.monthlyAmount);
  const totalPaid = Math.min(
    contract.totalPayable,
    Math.max(0, contract.downPayment || 0) + Math.max(0, contract.adminFee || 0) + paidInstallments
  );
  const remaining = Math.max(0, contract.totalPayable - totalPaid);

  return {
    id: contract.id,
    kind: 'installment',
    title: 'بيان عقد تقسيط',
    invoiceNo: contract.contractNo,
    createdAt: contract.createdAt,
    partyLabel: 'العميل',
    partyName: contract.customerName,
    partyPhone: contract.customerPhone || cust?.phone,
    sellerName,
    statusLabel:
      contract.status === 'completed'
        ? 'مكتمل السداد'
        : contract.status === 'overdue'
        ? 'متأخر السداد'
        : 'عقد نشط',
    items: [
      {
        name: `${contract.deviceName} (${contract.paidMonths}/${contract.months} قسط × ${formatEGP(contract.monthlyAmount)})`,
        sku: contract.imei || undefined,
        qty: 1,
        unitPrice: contract.totalPayable,
        total: contract.totalPayable,
        meta: `مقدم: ${formatEGP(contract.downPayment)}`,
      },
    ],
    subtotal: contract.devicePrice,
    discount: contract.discount,
    additionLabel: contract.adminFee > 0 ? 'مصاريف إدارية' : undefined,
    additionAmount: contract.adminFee,
    total: contract.totalPayable,
    paidAmount: totalPaid,
    remainingAmount: remaining,
    note:
      contract.status !== 'completed' && contract.nextDueDate
        ? `تاريخ القسط القادم: ${contract.nextDueDate}`
        : 'تم سداد كامل الأقساط بنجاح',
  };
}

function wrapArabicText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const paragraphs = clean.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/);
    let current = '';
    for (const w of words) {
      const test = current ? `${current} ${w}` : w;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        current = w;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/**
 * Renders a razor-sharp 2x Retina Arabic RTL invoice directly to an HTML5 Canvas.
 * Zero CORS issues, 100% native Arabic shaping on Desktop & Mobile browsers.
 */
export function renderInvoiceToCanvas(
  doc: UnifiedInvoiceDoc,
  settings: ShopSettings,
  template: InvoiceTemplateId = '80mm'
): HTMLCanvasElement {
  const isThermal = template === '80mm' || template === '58mm';
  const logicalWidth =
    template === '58mm' ? 380 : template === '80mm' ? 480 : template === 'A5' ? 680 : 820;
  const pad = isThermal ? 22 : 36;
  const contentW = logicalWidth - pad * 2;
  const fontFamily = '"Cairo", "Tajawal", "Segoe UI", Tahoma, Arial, sans-serif';
  const accent = getDocAccent(doc.kind);

  // Measure height dynamically first using a scratch canvas
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d')!;
  const baseFont = isThermal ? 13 : 14;

  mctx.font = `700 ${baseFont}px ${fontFamily}`;
  const itemColW = isThermal ? contentW * 0.44 : contentW * 0.48;
  const wrappedItems = doc.items.map((it) => {
    const nameLines = wrapArabicText(mctx, it.name, itemColW);
    const metaText = [
      settings.showImeiOnInvoice !== false && it.sku ? `كود: ${it.sku}` : '',
      it.meta || '',
    ]
      .filter(Boolean)
      .join(' • ');
    const metaLines = metaText ? wrapArabicText(mctx, metaText, itemColW) : [];
    return { it, nameLines, metaLines };
  });

  const fallbackLines =
    doc.items.length === 0 && doc.itemsSummaryFallback
      ? wrapArabicText(mctx, doc.itemsSummaryFallback, contentW - 16)
      : [];
  const noteLines = doc.note ? wrapArabicText(mctx, `ملاحظة: ${doc.note}`, contentW - 16) : [];
  const footerLines = settings.invoiceFooter
    ? wrapArabicText(mctx, settings.invoiceFooter, contentW)
    : [];

  const cfEntries = Object.entries(doc.customFields || {}).filter(([, v]) => Boolean(v));
  const extraCharges = (doc.extraCharges || []).filter((c) => c.amount > 0);

  let estHeight = 190; // Header + badge
  if (settings.address) estHeight += 20;
  if (settings.orderPhone) estHeight += 20;
  if (settings.taxNumber || settings.commercialReg) estHeight += 20;
  estHeight += 120; // Metadata card
  if (doc.referenceNo) estHeight += 22;
  estHeight += 42; // Table header
  if (wrappedItems.length > 0) {
    for (const row of wrappedItems) {
      estHeight += Math.max(30, row.nameLines.length * 19 + row.metaLines.length * 15 + 14);
    }
  } else {
    estHeight += Math.max(40, fallbackLines.length * 19 + 20);
  }
  estHeight += 110; // Totals card base
  if ((doc.discount || 0) > 0) estHeight += 24;
  if ((doc.taxAmount || 0) > 0) estHeight += 24;
  if ((doc.additionAmount || 0) > 0) estHeight += 24;
  if ((doc.tradeInCredit || 0) > 0) estHeight += 24;
  estHeight += extraCharges.length * 24;
  if (doc.paidAmount !== undefined) estHeight += 24;
  if ((doc.remainingAmount || 0) > 0) estHeight += 24;
  if (settings.showBalanceOnInvoice && typeof doc.partyBalance === 'number' && doc.partyBalance !== 0) {
    estHeight += 24;
  }
  if (cfEntries.length > 0) estHeight += cfEntries.length * 22 + 24;
  if (noteLines.length > 0) estHeight += noteLines.length * 18 + 26;
  estHeight += footerLines.length * 18 + 68;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = logicalWidth * scale;
  canvas.height = Math.max(520, estHeight) * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // White background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, logicalWidth, canvas.height / scale);

  // Top accent strip
  ctx.fillStyle = accent.bg;
  ctx.fillRect(0, 0, logicalWidth, 8);

  let y = 26;

  // Shop header (centered)
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  ctx.fillStyle = '#0f172a';
  ctx.font = `900 ${isThermal ? 19 : 23}px ${fontFamily}`;
  ctx.fillText(settings.shopName || 'نظام إدارة المبيعات', logicalWidth / 2, y);
  y += isThermal ? 26 : 31;

  if (settings.shopNameEn) {
    ctx.fillStyle = '#64748b';
    ctx.font = `700 ${isThermal ? 10 : 11}px ${fontFamily}`;
    ctx.fillText(settings.shopNameEn, logicalWidth / 2, y);
    y += 17;
  }

  if (settings.address) {
    ctx.fillStyle = '#475569';
    ctx.font = `600 ${isThermal ? 11 : 12}px ${fontFamily}`;
    ctx.fillText(settings.address, logicalWidth / 2, y);
    y += 18;
  }

  const phones = [
    settings.orderPhone ? `طلب وواتساب: ${settings.orderPhone}` : '',
    settings.supportPhone1 ? `شكاوى: ${settings.supportPhone1}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  if (phones) {
    ctx.fillStyle = '#334155';
    ctx.font = `700 ${isThermal ? 11 : 12}px ${fontFamily}`;
    ctx.fillText(phones, logicalWidth / 2, y);
    y += 19;
  }

  if (settings.taxNumber || settings.commercialReg) {
    const taxLine = [
      settings.taxNumber ? `ضريبي: ${settings.taxNumber}` : '',
      settings.commercialReg ? `س.ت: ${settings.commercialReg}` : '',
    ]
      .filter(Boolean)
      .join(' • ');
    ctx.fillStyle = '#64748b';
    ctx.font = `600 11px ${fontFamily}`;
    ctx.fillText(taxLine, logicalWidth / 2, y);
    y += 18;
  }

  // Document Title Pill
  y += 6;
  const pillW = Math.min(contentW, isThermal ? 260 : 320);
  const pillH = 32;
  const pillX = (logicalWidth - pillW) / 2;
  ctx.fillStyle = accent.badge;
  ctx.strokeStyle = accent.bg;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(pillX, y, pillW, pillH, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = accent.text;
  ctx.font = `900 ${isThermal ? 14 : 16}px ${fontFamily}`;
  ctx.fillText(
    template === 'A4-delivery' ? `${doc.title} — بوليصة توصيل` : doc.title,
    logicalWidth / 2,
    y + 7
  );
  y += pillH + 14;

  // Metadata Box
  const metaRows: [string, string][] = [
    ['رقم المستند:', doc.invoiceNo],
    ['التاريخ والوقت:', formatDateTimeAr(doc.createdAt)],
    [`${doc.partyLabel}:`, doc.partyName],
  ];
  if (doc.partyPhone) metaRows.push(['الهاتف:', doc.partyPhone]);
  if (doc.referenceNo) metaRows.push(['مرجع الفاتورة الأصلية:', doc.referenceNo]);
  if (doc.paymentMethod || doc.walletName) {
    metaRows.push([
      'السداد / الخزينة:',
      [doc.paymentMethod, doc.walletName].filter(Boolean).join(' • '),
    ]);
  }
  if (settings.showSellerOnInvoice !== false && doc.sellerName) {
    metaRows.push(['الموظف:', doc.sellerName]);
  }

  const metaBoxH = metaRows.length * 22 + 16;
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(pad, y, contentW, metaBoxH, 10);
  ctx.fill();
  ctx.stroke();

  let my = y + 10;
  for (const [k, v] of metaRows) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#64748b';
    ctx.font = `700 12px ${fontFamily}`;
    ctx.fillText(k, logicalWidth - pad - 12, my);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 12px ${fontFamily}`;
    ctx.fillText(v, pad + 12, my);
    my += 22;
  }
  y += metaBoxH + 14;

  // Table Header
  const colNameRight = logicalWidth - pad - 8;
  const colQtyX = pad + contentW * 0.44;
  const colPriceX = pad + contentW * 0.25;
  const colTotalLeft = pad + 8;

  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.roundRect(pad, y, contentW, 30, 6);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 12px ${fontFamily}`;
  ctx.textAlign = 'right';
  ctx.fillText('الصنف / البيان', colNameRight, y + 8);
  ctx.textAlign = 'center';
  ctx.fillText('الكمية', colQtyX, y + 8);
  ctx.fillText('السعر', colPriceX, y + 8);
  ctx.textAlign = 'left';
  ctx.fillText('الإجمالي', colTotalLeft, y + 8);
  y += 32;

  // Table Rows
  if (wrappedItems.length > 0) {
    wrappedItems.forEach((row, idx) => {
      const rowH = Math.max(30, row.nameLines.length * 19 + row.metaLines.length * 15 + 12);
      if (idx % 2 === 1) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(pad, y, contentW, rowH);
      }
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad, y + rowH);
      ctx.lineTo(logicalWidth - pad, y + rowH);
      ctx.stroke();

      let ly = y + 7;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 ${baseFont - 1}px ${fontFamily}`;
      for (const ln of row.nameLines) {
        ctx.fillText(ln, colNameRight, ly);
        ly += 19;
      }
      if (row.metaLines.length > 0) {
        ctx.fillStyle = '#64748b';
        ctx.font = `600 10.5px ${fontFamily}`;
        for (const ml of row.metaLines) {
          ctx.fillText(ml, colNameRight, ly);
          ly += 15;
        }
      }

      ctx.fillStyle = '#0f172a';
      ctx.font = `800 12px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.fillText(String(row.it.qty), colQtyX, y + 8);
      ctx.fillText(
        row.it.unitPrice > 0 ? row.it.unitPrice.toLocaleString('en-US') : '—',
        colPriceX,
        y + 8
      );
      ctx.textAlign = 'left';
      ctx.fillText(
        row.it.total > 0 ? row.it.total.toLocaleString('en-US') : '—',
        colTotalLeft,
        y + 8
      );

      y += rowH;
    });
  } else if (fallbackLines.length > 0) {
    const boxH = fallbackLines.length * 19 + 16;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(pad, y, contentW, boxH);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#1e293b';
    ctx.font = `700 12.5px ${fontFamily}`;
    let fy = y + 8;
    for (const fl of fallbackLines) {
      ctx.fillText(fl, colNameRight, fy);
      fy += 19;
    }
    y += boxH;
  }

  y += 14;

  // Totals Summary Box
  const totalLines: { label: string; value: string; color?: string; bold?: boolean }[] = [
    { label: 'المجموع الفرعي:', value: formatEGP(doc.subtotal) },
  ];
  if ((doc.discount || 0) > 0) {
    totalLines.push({ label: 'الخصم:', value: `- ${formatEGP(doc.discount || 0)}`, color: '#e11d48' });
  }
  if ((doc.taxAmount || 0) > 0) {
    totalLines.push({ label: 'ضريبة القيمة المضافة:', value: `+ ${formatEGP(doc.taxAmount || 0)}` });
  }
  if ((doc.additionAmount || 0) > 0) {
    totalLines.push({
      label: `${doc.additionLabel || 'رسوم إضافية'}:`,
      value: `+ ${formatEGP(doc.additionAmount || 0)}`,
    });
  }
  for (const chg of extraCharges) {
    totalLines.push({
      label: `${chg.label}${chg.percent && chg.percent > 0 ? ` (${chg.percent}%)` : ''}:`,
      value: `+ ${formatEGP(chg.amount)}`,
    });
  }
  if ((doc.tradeInCredit || 0) > 0) {
    totalLines.push({
      label: `استبدال (${doc.tradeInDevice || 'جهاز'}):`,
      value: `- ${formatEGP(doc.tradeInCredit || 0)}`,
      color: '#059669',
    });
  }

  const grandRows: { label: string; value: string; color?: string }[] = [];
  if (doc.paidAmount !== undefined) {
    grandRows.push({ label: 'المدفوع:', value: formatEGP(doc.paidAmount), color: '#059669' });
  }
  if ((doc.remainingAmount || 0) > 0) {
    grandRows.push({
      label: 'المتبقي / آجل:',
      value: formatEGP(doc.remainingAmount || 0),
      color: '#e11d48',
    });
  }
  if (settings.showBalanceOnInvoice && typeof doc.partyBalance === 'number' && doc.partyBalance !== 0) {
    grandRows.push({
      label: doc.partyBalance > 0 ? 'رصيد الحساب (عليه):' : 'رصيد الحساب (له):',
      value: formatEGP(Math.abs(doc.partyBalance)),
      color: doc.partyBalance > 0 ? '#e11d48' : '#059669',
    });
  }

  const totalsBoxH = totalLines.length * 22 + 44 + grandRows.length * 22 + 12;
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(pad, y, contentW, totalsBoxH, 10);
  ctx.fill();
  ctx.stroke();

  let ty = y + 10;
  for (const tl of totalLines) {
    ctx.textAlign = 'right';
    ctx.fillStyle = tl.color || '#334155';
    ctx.font = `700 12.5px ${fontFamily}`;
    ctx.fillText(tl.label, logicalWidth - pad - 12, ty);

    ctx.textAlign = 'left';
    ctx.font = `800 12.5px ${fontFamily}`;
    ctx.fillText(tl.value, pad + 12, ty);
    ty += 22;
  }

  // Grand total bar
  ctx.fillStyle = accent.bg;
  ctx.beginPath();
  ctx.roundRect(pad + 8, ty + 2, contentW - 16, 34, 8);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${isThermal ? 14 : 16}px ${fontFamily}`;
  ctx.textAlign = 'right';
  ctx.fillText('الإجمالي النهائي:', logicalWidth - pad - 18, ty + 10);
  ctx.textAlign = 'left';
  ctx.fillText(formatEGP(doc.total), pad + 18, ty + 10);
  ty += 44;

  for (const gr of grandRows) {
    ctx.textAlign = 'right';
    ctx.fillStyle = gr.color || '#334155';
    ctx.font = `800 12.5px ${fontFamily}`;
    ctx.fillText(gr.label, logicalWidth - pad - 12, ty);
    ctx.textAlign = 'left';
    ctx.fillText(gr.value, pad + 12, ty);
    ty += 22;
  }

  y += totalsBoxH + 12;

  // Custom fields
  if (cfEntries.length > 0) {
    const cfH = cfEntries.length * 20 + 12;
    ctx.strokeStyle = '#cbd5e1';
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(pad, y, contentW, cfH);
    ctx.setLineDash([]);
    let cy = y + 7;
    for (const [k, v] of cfEntries) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#64748b';
      ctx.font = `700 11.5px ${fontFamily}`;
      ctx.fillText(`${k}:`, logicalWidth - pad - 10, cy);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 11.5px ${fontFamily}`;
      ctx.fillText(v, pad + 10, cy);
      cy += 20;
    }
    y += cfH + 10;
  }

  // Note
  if (noteLines.length > 0) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#475569';
    ctx.font = `700 11.5px ${fontFamily}`;
    for (const nl of noteLines) {
      ctx.fillText(nl, logicalWidth - pad, y);
      y += 18;
    }
    y += 8;
  }

  // Footer
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(logicalWidth - pad, y);
  ctx.stroke();
  y += 12;

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 12px ${fontFamily}`;
  for (const fl of footerLines) {
    ctx.fillText(fl, logicalWidth / 2, y);
    y += 18;
  }
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 10px ${fontFamily}`;
  ctx.fillText(`${doc.invoiceNo} • ${new Date().toLocaleDateString('ar-EG-u-nu-latn')}`, logicalWidth / 2, y + 4);
  y += 26;

  // Crop canvas cleanly to exact final height
  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = logicalWidth * scale;
  finalCanvas.height = Math.ceil(y * scale);
  const fctx = finalCanvas.getContext('2d')!;
  fctx.fillStyle = '#ffffff';
  fctx.fillRect(0, 0, finalCanvas.width, finalCanvas.height);
  fctx.drawImage(canvas, 0, 0);
  return finalCanvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality = 0.95): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('تعذّر تحويل الفاتورة إلى صورة'));
    }, type, quality);
  });
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Copies rendered invoice PNG straight to system clipboard (Ctrl+V ready for WhatsApp/Chat).
 * Falls back to downloading PNG if browser blocks clipboard image writes.
 */
export async function copyInvoiceImageToClipboard(
  doc: UnifiedInvoiceDoc,
  settings: ShopSettings,
  template: InvoiceTemplateId = '80mm'
): Promise<'copied' | 'downloaded'> {
  const canvas = renderInvoiceToCanvas(doc, settings, template);
  const blob = await canvasToBlob(canvas, 'image/png');
  try {
    if (navigator.clipboard && 'write' in navigator.clipboard && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    }
  } catch {
    // Fall through to PNG download
  }
  triggerDownload(blob, `${doc.invoiceNo || 'invoice'}.png`);
  return 'downloaded';
}

/**
 * Shares invoice PNG via native OS Share Sheet (WhatsApp/Telegram/etc.) on mobile/supported desktop,
 * or downloads the PNG cleanly on desktop.
 */
export async function shareOrDownloadInvoicePng(
  doc: UnifiedInvoiceDoc,
  settings: ShopSettings,
  template: InvoiceTemplateId = '80mm',
  forceDownload = false
): Promise<'shared' | 'downloaded'> {
  const canvas = renderInvoiceToCanvas(doc, settings, template);
  const blob = await canvasToBlob(canvas, 'image/png');
  const filename = `${doc.invoiceNo || 'invoice'}.png`;

  if (!forceDownload && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
      if (canShareFiles) {
        await navigator.share({
          title: `${doc.title} ${doc.invoiceNo}`,
          text: `${settings.shopName} — ${doc.title} رقم ${doc.invoiceNo} (${formatEGP(doc.total)})`,
          files: [file],
        });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'shared';
      }
    }
  }

  triggerDownload(blob, filename);
  return 'downloaded';
}

/**
 * Zero-dependency PDF 1.4 generator that embeds a crisp 2x JPEG render of the Arabic invoice.
 * Preserves 100% Arabic RTL shaping & styling in every PDF viewer without font issues.
 */
function buildPdfBlobFromJpeg(jpegBytes: Uint8Array, imgW: number, imgH: number): Blob {
  // Fit neatly to standard PDF points (72 pt/in)
  const ptWidth = Math.min(595.28, Math.max(226.77, imgW * 0.36));
  const ptHeight = (imgH / imgW) * ptWidth;
  const enc = new TextEncoder();

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    length += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    length += b.length;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // Obj 1: Catalog
  offsets.push(length);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets.push(length);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // Obj 3: Page
  offsets.push(length);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptWidth.toFixed(2)} ${ptHeight.toFixed(
      2
    )}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // Obj 4: JPEG Image XObject
  offsets.push(length);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // Obj 5: Content stream drawing image full-page
  const contentStream = `q\n${ptWidth.toFixed(2)} 0 0 ${ptHeight.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
  offsets.push(length);
  pushStr(`5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

  // Cross-reference table
  const xrefPos = length;
  pushStr(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`
  );

  const merged = new Uint8Array(new ArrayBuffer(length));
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.length;
  }
  return new Blob([merged], { type: 'application/pdf' });
}

export async function downloadOrShareInvoicePdf(
  doc: UnifiedInvoiceDoc,
  settings: ShopSettings,
  template: InvoiceTemplateId = 'A4'
): Promise<'shared' | 'downloaded'> {
  const canvas = renderInvoiceToCanvas(doc, settings, template);
  const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', 0.94);
  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const pdfBlob = buildPdfBlobFromJpeg(jpegBytes, canvas.width, canvas.height);
  const filename = `${doc.invoiceNo || 'invoice'}.pdf`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([pdfBlob], filename, { type: 'application/pdf' });
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
      if (canShareFiles) {
        await navigator.share({
          title: `${doc.title} ${doc.invoiceNo}`,
          files: [file],
        });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'shared';
    }
  }

  triggerDownload(pdfBlob, filename);
  return 'downloaded';
}

export function exportInvoiceToExcel(doc: UnifiedInvoiceDoc, settings: ShopSettings): void {
  const rows: (string | number)[][] = [
    [settings.shopName || 'نظام إدارة المبيعات', '', '', ''],
    [doc.title, doc.invoiceNo, 'التاريخ:', formatDateTimeAr(doc.createdAt)],
    [doc.partyLabel, doc.partyName, 'الهاتف:', doc.partyPhone || '—'],
    [
      'السداد / الخزينة',
      [doc.paymentMethod, doc.walletName].filter(Boolean).join(' - ') || '—',
      'الموظف:',
      doc.sellerName || '—',
    ],
  ];
  if (doc.referenceNo) {
    rows.push(['مرجع الفاتورة الأصلية', doc.referenceNo, '', '']);
  }
  rows.push([]);
  rows.push(['الصنف / البيان', 'الكود', 'الكمية', 'سعر الوحدة', 'الإجمالي']);

  if (doc.items.length > 0) {
    for (const it of doc.items) {
      rows.push([
        it.meta ? `${it.name} (${it.meta})` : it.name,
        it.sku || '',
        it.qty,
        it.unitPrice,
        it.total,
      ]);
    }
  } else if (doc.itemsSummaryFallback) {
    rows.push([doc.itemsSummaryFallback, '', 1, doc.total, doc.total]);
  }

  rows.push([]);
  rows.push(['المجموع الفرعي', '', '', '', doc.subtotal]);
  if ((doc.discount || 0) > 0) rows.push(['الخصم', '', '', '', -(doc.discount || 0)]);
  if ((doc.taxAmount || 0) > 0) rows.push(['ضريبة القيمة المضافة', '', '', '', doc.taxAmount || 0]);
  if ((doc.additionAmount || 0) > 0) {
    rows.push([doc.additionLabel || 'رسوم إضافية', '', '', '', doc.additionAmount || 0]);
  }
  for (const chg of doc.extraCharges || []) {
    if (chg.amount > 0) rows.push([chg.label, '', '', '', chg.amount]);
  }
  if ((doc.tradeInCredit || 0) > 0) {
    rows.push([`استبدال (${doc.tradeInDevice || 'جهاز'})`, '', '', '', -(doc.tradeInCredit || 0)]);
  }
  rows.push(['الإجمالي النهائي', '', '', '', doc.total]);
  if (doc.paidAmount !== undefined) rows.push(['المدفوع', '', '', '', doc.paidAmount]);
  if ((doc.remainingAmount || 0) > 0) rows.push(['المتبقي', '', '', '', doc.remainingAmount || 0]);

  const cfEntries = Object.entries(doc.customFields || {}).filter(([, v]) => Boolean(v));
  if (cfEntries.length > 0) {
    rows.push([]);
    for (const [k, v] of cfEntries) rows.push([k, v, '', '', '']);
  }
  if (doc.note) {
    rows.push([]);
    rows.push(['ملاحظات', doc.note, '', '', '']);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 36 }, { wch: 18 }, { wch: 10 }, { wch: 14 }, { wch: 16 }];
  ws['!views'] = [{ RTL: true }];
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'الفاتورة');
  XLSX.writeFile(wb, `${doc.invoiceNo || 'invoice'}.xlsx`);
}

export function buildInvoiceWhatsAppText(doc: UnifiedInvoiceDoc, settings: ShopSettings): string {
  const lines: string[] = [
    `*${settings.shopName}*`,
    `🧾 *${doc.title}* — رقم: \`${doc.invoiceNo}\``,
    `📅 التاريخ: ${formatDateTimeAr(doc.createdAt)}`,
    `👤 ${doc.partyLabel}: ${doc.partyName}`,
  ];
  if (doc.referenceNo) lines.push(`🔗 مرجع الفاتورة الأصلية: ${doc.referenceNo}`);
  lines.push('━━━━━━━━━━━━');
  if (doc.items.length > 0) {
    for (const it of doc.items) {
      lines.push(`• ${it.name} × ${it.qty} = ${formatEGP(it.total)}`);
    }
  } else if (doc.itemsSummaryFallback) {
    lines.push(doc.itemsSummaryFallback);
  }
  lines.push('━━━━━━━━━━━━');
  if ((doc.discount || 0) > 0) lines.push(`🏷️ الخصم: -${formatEGP(doc.discount || 0)}`);
  if ((doc.taxAmount || 0) > 0) lines.push(`🧾 ضريبة القيمة المضافة: +${formatEGP(doc.taxAmount || 0)}`);
  if ((doc.additionAmount || 0) > 0) {
    lines.push(`➕ ${doc.additionLabel || 'إضافة'}: +${formatEGP(doc.additionAmount || 0)}`);
  }
  for (const chg of doc.extraCharges || []) {
    if (chg.amount > 0) lines.push(`➕ ${chg.label}: +${formatEGP(chg.amount)}`);
  }
  if ((doc.tradeInCredit || 0) > 0) {
    lines.push(`🔄 خصم استبدال جهاز: -${formatEGP(doc.tradeInCredit || 0)}`);
  }
  lines.push(`💰 *الإجمالي النهائي: ${formatEGP(doc.total)}*`);
  if (doc.paidAmount !== undefined) lines.push(`✅ المدفوع: ${formatEGP(doc.paidAmount)}`);
  if ((doc.remainingAmount || 0) > 0) lines.push(`⏳ المتبقي: ${formatEGP(doc.remainingAmount || 0)}`);
  if (settings.showBalanceOnInvoice && typeof doc.partyBalance === 'number' && doc.partyBalance !== 0) {
    lines.push(
      doc.partyBalance > 0
        ? `📌 رصيد الحساب الحالي (عليه): ${formatEGP(doc.partyBalance)}`
        : `📌 رصيد الحساب الحالي (له): ${formatEGP(Math.abs(doc.partyBalance))}`
    );
  }
  if (doc.note) lines.push(`📝 ملاحظة: ${doc.note}`);
  if (settings.invoiceFooter) lines.push(`\n${settings.invoiceFooter}`);
  return lines.join('\n');
}
