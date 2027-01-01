import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { PurchaseCartItem, Transaction } from '../types';
import { formatEGP } from '../utils/format';

interface ParsedRow {
  rowNum: number;
  invoiceNo: string;
  supplierName: string;
  payMethod: 'cash' | 'credit';
  sku: string;
  name: string;
  qty: number;
  unitCost: number;
  matchedProductId: string | null;
  matchedProductName: string | null;
  matchedSku: string | null;
}

interface GroupedInvoice {
  invoiceNo: string;
  supplierName: string;
  payMethod: 'cash' | 'credit';
  rows: ParsedRow[];
  matchedRows: ParsedRow[];
  unmatchedCount: number;
  total: number;
  isDuplicate: boolean;
}

function norm(s: unknown): string {
  return String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function toNum(v: unknown): number {
  const n = Number(String(v ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

function findCol(headers: string[], candidates: string[]): number {
  const normed = headers.map((h) => norm(h));
  for (const c of candidates) {
    const idx = normed.findIndex((h) => h === c || h.includes(c));
    if (idx >= 0) return idx;
  }
  return -1;
}

export function PurchaseInvoiceImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported?: (txs: Transaction[]) => void;
}) {
  const {
    isOwner,
    products,
    customers,
    transactions,
    activeWallets,
    completePurchaseInvoice,
    pushToast,
  } = useStore();

  const fileRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'excel' | 'paste'>('excel');
  const [pasteText, setPasteText] = useState('');
  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState<ParsedRow[]>([]);
  const [defaultSupplierId, setDefaultSupplierId] = useState('');
  const [defaultPayMode, setDefaultPayMode] = useState<'cash' | 'credit'>('credit');
  const [walletName, setWalletName] = useState(activeWallets[0] || 'خزينة المحل');
  const [importing, setImporting] = useState(false);

  // Strict owner-only guard
  if (!open || !isOwner) return null;

  const matchProduct = (sku: string, name: string) => {
    const s = norm(sku);
    const n = norm(name);
    if (s) {
      const bySku = products.find((p) => norm(p.sku) === s || norm(p.barcode2) === s);
      if (bySku) return bySku;
    }
    if (n) {
      const byName = products.find((p) => norm(p.name) === n);
      if (byName) return byName;
    }
    return null;
  };

  const buildRowsFromMatrix = (matrix: unknown[][], defaultInvNo: string): ParsedRow[] => {
    if (matrix.length === 0) return [];
    const first = matrix[0].map((x) => String(x ?? '').trim());
    const hasHeader = first.some((cell) =>
      ['رقم الصنف', 'اسم الصنف', 'الكمية', 'سعر', 'كمية', 'sku', 'name', 'qty', 'cost', 'price', 'فاتورة'].some((k) =>
        norm(cell).includes(k)
      )
    );

    const dataRows = hasHeader ? matrix.slice(1) : matrix;
    const invIdx = hasHeader ? findCol(first, ['رقم الفاتورة', 'الفاتورة', 'invoice']) : -1;
    const supIdx = hasHeader ? findCol(first, ['المورد', 'الحساب', 'supplier']) : -1;
    const payIdx = hasHeader ? findCol(first, ['طريقة السداد', 'السداد', 'payment']) : -1;
    const skuIdx = hasHeader ? findCol(first, ['رقم الصنف', 'الكود', 'sku', 'barcode', 'باركود']) : 0;
    const nameIdx = hasHeader ? findCol(first, ['اسم الصنف', 'الصنف', 'name', 'item']) : 1;
    const qtyIdx = hasHeader ? findCol(first, ['الكمية', 'كمية', 'qty', 'quantity']) : 2;
    const costIdx = hasHeader ? findCol(first, ['سعر الشراء', 'التكلفة', 'سعر', 'cost', 'price']) : 3;

    const out: ParsedRow[] = [];
    dataRows.forEach((r, idx) => {
      const sku = skuIdx >= 0 ? String(r[skuIdx] ?? '').trim() : '';
      const name = nameIdx >= 0 ? String(r[nameIdx] ?? '').trim() : '';
      const qty = qtyIdx >= 0 ? toNum(r[qtyIdx]) : 1;
      const unitCost = costIdx >= 0 ? toNum(r[costIdx]) : 0;
      if (!sku && !name) return;
      if (qty <= 0) return;
      const payRaw = payIdx >= 0 ? norm(r[payIdx]) : '';
      const payMethod: 'cash' | 'credit' =
        payRaw.includes('نقد') || payRaw.includes('cash')
          ? 'cash'
          : payRaw.includes('آجل') || payRaw.includes('اجل') || payRaw.includes('credit')
          ? 'credit'
          : defaultPayMode;
      const matched = matchProduct(sku, name);
      out.push({
        rowNum: idx + 1,
        invoiceNo: (invIdx >= 0 ? String(r[invIdx] ?? '').trim() : '') || defaultInvNo,
        supplierName: supIdx >= 0 ? String(r[supIdx] ?? '').trim() : '',
        payMethod,
        sku,
        name: name || matched?.name || '',
        qty,
        unitCost: unitCost > 0 ? unitCost : matched?.costPrice || 0,
        matchedProductId: matched?.id || null,
        matchedProductName: matched?.name || null,
        matchedSku: matched?.sku || null,
      });
    });
    return out;
  };

  const handleExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as unknown[][];
      const parsed = buildRowsFromMatrix(matrix, `IMP-${Date.now().toString().slice(-6)}`);
      setFileName(file.name);
      setRawRows(parsed);
      if (parsed.length === 0) {
        pushToast('لم يتم العثور على سطور أصناف صالحة داخل الملف', 'warning');
      } else {
        pushToast(`تمت قراءة ${parsed.length} سطر للمعاينة قبل الحفظ`, 'info');
      }
    } catch {
      pushToast('تعذرت قراءة ملف Excel/CSV — تأكد من سلامة الملف', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleParsePaste = () => {
    const lines = pasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      pushToast('الصق سطور الفاتورة أولاً ثم اضغط تحليل', 'warning');
      return;
    }
    const matrix = lines.map((l) => l.split(/\t|;|,/).map((c) => c.trim()));
    const parsed = buildRowsFromMatrix(matrix, `PASTE-${Date.now().toString().slice(-6)}`);
    setFileName('لصق نصي مباشر');
    setRawRows(parsed);
    pushToast(`تم تحليل ${parsed.length} سطر للمعاينة`, 'info');
  };

  const grouped = useMemo<GroupedInvoice[]>(() => {
    const map = new Map<string, ParsedRow[]>();
    for (const r of rawRows) {
      const k = r.invoiceNo || 'فاتورة-1';
      const arr = map.get(k) || [];
      arr.push(r);
      map.set(k, arr);
    }
    const defaultSupName = customers.find((c) => c.id === defaultSupplierId)?.name || 'مورد نقدي';
    const existingNotes = transactions
      .filter((t) => t.type === 'purchase' && !t.voided)
      .map((t) => `${t.refNo || ''} ${t.originalRefNo || ''} ${t.note || ''} ${t.id || ''}`.toLowerCase());

    return Array.from(map.entries()).map(([invNo, rows]) => {
      const matchedRows = rows.filter((r) => Boolean(r.matchedProductId));
      const total = matchedRows.reduce((s, r) => s + r.qty * r.unitCost, 0);
      const isDuplicate =
        Boolean(invNo) &&
        !invNo.startsWith('IMP-') &&
        !invNo.startsWith('PASTE-') &&
        existingNotes.some((txt) => txt.includes(invNo.toLowerCase()));
      return {
        invoiceNo: invNo,
        supplierName: rows.find((r) => r.supplierName)?.supplierName || defaultSupName,
        payMethod: rows[0]?.payMethod || defaultPayMode,
        rows,
        matchedRows,
        unmatchedCount: rows.length - matchedRows.length,
        total,
        isDuplicate,
      };
    });
  }, [rawRows, customers, defaultSupplierId, defaultPayMode, transactions]);

  const totalMatched = rawRows.filter((r) => Boolean(r.matchedProductId)).length;
  const totalUnmatched = rawRows.length - totalMatched;
  const readyInvoices = grouped.filter((g) => !g.isDuplicate && g.matchedRows.length > 0);
  const grandTotal = readyInvoices.reduce((s, g) => s + g.total, 0);

  const handleConfirmImport = async () => {
    if (importing || readyInvoices.length === 0) return;
    const ok = window.confirm(
      `تأكيد إدخال ${readyInvoices.length} فاتورة شراء بإجمالي ${formatEGP(grandTotal)}؟\nسيتم تحديث المخزون ومتوسط التكلفة ورصيد المورد والخزينة.`
    );
    if (!ok) return;

    setImporting(true);
    const created: Transaction[] = [];
    const failed: string[] = [];
    try {
      for (const inv of readyInvoices) {
        const matchedSup =
          customers.find((c) => norm(c.name) === norm(inv.supplierName)) ||
          customers.find((c) => c.id === defaultSupplierId);
        const missingProd = inv.matchedRows.find((r) => !products.find((p) => p.id === r.matchedProductId));
        if (missingProd) {
          failed.push(`${inv.invoiceNo} (صنف غير موجود)`);
          continue;
        }
        if (inv.matchedRows.some((r) => !Number.isFinite(Number(r.unitCost)) || Number(r.unitCost) <= 0)) {
          failed.push(`${inv.invoiceNo} (تحتوي على تكلفة صفر)`);
          continue;
        }
        const items: PurchaseCartItem[] = inv.matchedRows.map((r) => {
          const prod = products.find((p) => p.id === r.matchedProductId)!;
          return {
            productId: prod.id,
            sku: prod.sku,
            name: prod.name,
            category: prod.category || 'عام',
            currentQty: prod.qty ?? 0,
            qty: r.qty,
            unitCost: r.unitCost,
          };
        });
        const paidAmount = inv.payMethod === 'cash' ? inv.total : 0;
        const tx = await completePurchaseInvoice({
          items,
          discount: 0,
          supplierId: matchedSup?.id || undefined,
          supplierName: matchedSup?.name || inv.supplierName || 'مورد نقدي',
          paidAmount,
          walletName,
          note: `استيراد مالك — فاتورة رقم: ${inv.invoiceNo}`,
          operationId: `import-${inv.supplierName}-${inv.invoiceNo}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 120),
        });
        if (tx) created.push(tx);
        else failed.push(inv.invoiceNo);
      }
      if (created.length === 0) {
        pushToast(`فشل إدخال الفواتير (${failed.length}) — لم يتم إغلاق النافذة.`, 'error');
        return;
      }
      if (failed.length > 0) {
        pushToast(`تم إدخال ${created.length} فاتورة، وفشلت ${failed.length}: ${failed.join('، ')}`, 'warning');
        onImported?.(created);
        return;
      }
      pushToast(`تم إدخال ${created.length} فاتورة شراء بنجاح ✓`, 'success');
      onImported?.(created);
      setRawRows([]);
      setPasteText('');
      setFileName('');
      onClose();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'حدث خطأ أثناء الاستيراد — أُبقيت النافذة مفتوحة.', 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm"
      onClick={() => !importing && onClose()}
    >
      <div
        className="w-full max-w-4xl rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[92vh] text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-emerald-700 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 font-black text-sm">
            <FileSpreadsheet className="w-5 h-5" />
            <span>استيراد فواتير شراء (خاص بالمالك فقط)</span>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          {/* Source Switch */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setTab('excel')}
                className={`px-3 py-1.5 rounded-lg font-black inline-flex items-center gap-1.5 ${
                  tab === 'excel' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Upload className="w-3.5 h-3.5" /> رفع ملف Excel / CSV
              </button>
              <button
                type="button"
                onClick={() => setTab('paste')}
                className={`px-3 py-1.5 rounded-lg font-black inline-flex items-center gap-1.5 ${
                  tab === 'paste' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <ClipboardPaste className="w-3.5 h-3.5" /> لصق جدول مباشرة
              </button>
            </div>
            {fileName && (
              <span className="text-[11px] font-bold text-slate-500">المصدر: {fileName}</span>
            )}
          </div>

          {tab === 'excel' ? (
            <div className="p-4 rounded-xl border-2 border-dashed border-emerald-400/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-center space-y-2">
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleExcelFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black"
              >
                <Upload className="w-4 h-4" /> اختيار ملف Excel أو CSV
              </button>
              <p className="text-[11px] text-slate-500 font-bold">
                الأعمدة المدعومة تلقائياً: رقم الفاتورة، المورد، طريقة السداد، رقم الصنف، اسم الصنف، الكمية، سعر الشراء
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <textarea
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'مثال (مفصول بفاصلة أو Tab من Excel):\n7, LCD J260 OR, 2, 420\n29, LCD G530 OR, 1, 410'}
                className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono text-[11px] outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={handleParsePaste}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black"
              >
                تحليل ومعاينة السطور
              </button>
            </div>
          )}

          {/* Defaults */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div>
              <label className="block font-bold mb-1">المورد الافتراضي (إن لم يُذكر بالملف)</label>
              <select
                value={defaultSupplierId}
                onChange={(e) => setDefaultSupplierId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-bold"
              >
                <option value="">مورد نقدي</option>
                {customers.filter((c) => !c.inactive).slice(0, 200).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">طريقة السداد الافتراضية</label>
              <select
                value={defaultPayMode}
                onChange={(e) => setDefaultPayMode(e.target.value as 'cash' | 'credit')}
                className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-bold"
              >
                <option value="credit">آجل (على حساب المورد)</option>
                <option value="cash">نقدي (يُخصم من الخزينة)</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">الخزينة (في حالة النقدي)</label>
              <select
                value={walletName}
                onChange={(e) => setWalletName(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-bold"
              >
                {activeWallets.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Preview Summary */}
          {rawRows.length > 0 && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-base font-black">{readyInvoices.length} / {grouped.length}</div>
                  <div className="text-[10px] text-slate-500 font-bold">فواتير جاهزة</div>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60">
                  <div className="text-base font-black text-emerald-600">{totalMatched}</div>
                  <div className="text-[10px] text-emerald-700 font-bold">سطور مطابقة ✓</div>
                </div>
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60">
                  <div className="text-base font-black text-rose-600">{totalUnmatched}</div>
                  <div className="text-[10px] text-rose-700 font-bold">غير مطابقة (تُستبعد)</div>
                </div>
                <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60">
                  <div className="text-base font-black text-sky-600">{formatEGP(grandTotal)}</div>
                  <div className="text-[10px] text-sky-700 font-bold">إجمالي الشراء</div>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="max-h-56 overflow-auto">
                  <table className="w-full text-[11px] border-collapse">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
                      <tr>
                        <th className="p-2 text-right font-black">الحالة</th>
                        <th className="p-2 text-right font-black">الفاتورة</th>
                        <th className="p-2 text-right font-black">رقم الصنف</th>
                        <th className="p-2 text-right font-black">الصنف</th>
                        <th className="p-2 text-center font-black">كمية</th>
                        <th className="p-2 text-left font-black">سعر الشراء</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {rawRows.slice(0, 150).map((r) => (
                        <tr
                          key={r.rowNum}
                          className={
                            r.matchedProductId
                              ? ''
                              : 'bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                          }
                        >
                          <td className="p-2">
                            {r.matchedProductId ? (
                              <span className="inline-flex items-center gap-1 text-emerald-600 font-bold">
                                <CheckCircle2 className="w-3.5 h-3.5" /> مطابق
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-rose-600 font-bold">
                                <AlertTriangle className="w-3.5 h-3.5" /> غير موجود
                              </span>
                            )}
                          </td>
                          <td className="p-2 font-mono">{r.invoiceNo}</td>
                          <td className="p-2 font-mono">{r.matchedSku || r.sku || '-'}</td>
                          <td className="p-2 font-bold">{r.matchedProductName || r.name}</td>
                          <td className="p-2 text-center font-black">{r.qty}</td>
                          <td className="p-2 text-left font-mono font-bold">{formatEGP(r.unitCost)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {rawRows.length > 150 && (
                    <div className="px-3 py-2 text-[11px] font-bold bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-t border-amber-200 dark:border-amber-800">
                      المعاينة تعرض أول 150 سطراً من أصل {rawRows.length} سطراً (وجميع البنود المطابقة البالغ عددها {totalMatched} سيتم استيرادها بالكامل بدون بتر).
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-bold text-slate-500">
            يظهر هذا الخيار للمالك فقط وفي فواتير الشراء فقط
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={importing}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 font-bold"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={importing || readyInvoices.length === 0}
              onClick={() => void handleConfirmImport()}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-black"
            >
              {importing
                ? 'جاري الاستيراد...'
                : `تأكيد إدخال ${readyInvoices.length} فاتورة شراء`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
