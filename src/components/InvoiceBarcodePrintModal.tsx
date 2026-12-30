import React, { useEffect, useMemo, useState } from 'react';
import { Barcode, Printer, RefreshCw, Settings2, Sparkles, X } from 'lucide-react';
import type { Product } from '../types';
import { generateBarcodeSvgString, loadBarcodeSettings } from '../utils/barcodeSvg';
import { formatEGP } from '../utils/format';
import { BarcodeSettingsModal } from './BarcodeSettingsModal';

export interface InvoiceBarcodeRow {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  qty: number;
  price: number;
  barcode: string;
}

interface InvoiceBarcodePrintModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  items: InvoiceBarcodeRow[];
  products: Product[];
  shopName: string;
  vatRate?: number;
  onGenerateBarcode: (productId: string, newBarcode: string) => Promise<boolean>;
  pushToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

function generateNewBarcodeValue(): string {
  return `622${String(Math.floor(100000000 + Math.random() * 899999999))}`;
}

export function InvoiceBarcodePrintModal({
  open,
  onClose,
  title = 'طباعة ملصقات الباركود',
  items,
  products,
  shopName,
  vatRate = 0,
  onGenerateBarcode,
  pushToast,
}: InvoiceBarcodePrintModalProps) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [localBarcodes, setLocalBarcodes] = useState<Record<string, string>>({});
  const [selectedId, setSelectedId] = useState<string>('');
  const [generating, setGenerating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [printerChoice, setPrinterChoice] = useState(() => loadBarcodeSettings().printerLabel);

  useEffect(() => {
    if (!open) return;
    const initCounts: Record<string, number> = {};
    const initCodes: Record<string, string> = {};
    for (const it of items) {
      initCounts[it.productId] = Math.max(1, Math.round(it.qty || 1));
      const prod = products.find((p) => p.id === it.productId);
      initCodes[it.productId] = (prod?.barcode2 || it.barcode || '').trim();
    }
    setCounts(initCounts);
    setLocalBarcodes(initCodes);
    setSelectedId(items[0]?.productId || '');
  }, [open, items, products]);

  const totalLabels = useMemo(
    () => items.reduce((s, it) => s + Math.max(0, Number(counts[it.productId] ?? 1)), 0),
    [items, counts]
  );

  if (!open) return null;

  const selectedProduct = products.find((p) => p.id === selectedId) || null;

  const handleGenerateMissing = async () => {
    const missing = items.filter((it) => !(localBarcodes[it.productId] || '').trim());
    if (missing.length === 0) {
      pushToast('كل الأصناف في الجدول لديها باركود بالفعل', 'info');
      return;
    }
    setGenerating(true);
    let created = 0;
    try {
      const nextCodes = { ...localBarcodes };
      for (const it of missing) {
        const code = generateNewBarcodeValue();
        const ok = await onGenerateBarcode(it.productId, code);
        if (ok) {
          nextCodes[it.productId] = code;
          created++;
        }
      }
      setLocalBarcodes(nextCodes);
      pushToast(`تم توليد وحفظ باركود لعدد ${created} صنف بنجاح`, 'success');
    } finally {
      setGenerating(false);
    }
  };

  const handlePrint = () => {
    const cfg = loadBarcodeSettings();
    const labelsHtml: string[] = [];
    for (const it of items) {
      const n = Math.max(0, Math.round(Number(counts[it.productId] ?? 1)));
      if (n <= 0) continue;
      const code =
        cfg.codeSource === 'sku'
          ? it.sku || localBarcodes[it.productId] || '0000'
          : localBarcodes[it.productId] || it.sku || '0000';
      const svg = generateBarcodeSvgString(code, cfg.barcodeHeightMm);
      const priceVal = cfg.priceIncludesVat && vatRate > 0 ? it.price * (1 + vatRate / 100) : it.price;
      const esc = (v: unknown) =>
        String(v ?? '')
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;')
          .replaceAll("'", '&#39;');
      const priceText = esc(formatEGP(priceVal));
      const nameStyle = cfg.twoLineName
        ? `font-size:${cfg.nameFontSize}pt;line-height:1.15;max-height:2.4em;overflow:hidden;`
        : `font-size:${cfg.nameFontSize}pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`;

      const oneLabel = `
        <div class="lbl" style="width:${cfg.labelWidthMm}mm;padding-top:${cfg.topMarginMm}mm;padding-left:${cfg.leftMarginMm}mm;font-family:${esc(cfg.fontFamily)},Tahoma,Arial,sans-serif;">
          ${shopName ? `<div style="font-size:${cfg.titleFontSize}pt;font-weight:700;text-align:center;">${esc(shopName)}</div>` : ''}
          ${svg}
          ${cfg.showCode ? `<div style="font-size:${cfg.codeFontSize}pt;text-align:center;font-family:monospace;">${esc(code)}</div>` : ''}
          ${cfg.showName ? `<div style="${nameStyle}font-weight:700;text-align:center;">${esc(it.name)}</div>` : ''}
          ${cfg.showPrice ? `<div style="font-size:${cfg.priceFontSize}pt;font-weight:800;text-align:center;">${priceText}</div>` : ''}
        </div>
      `;
      for (let i = 0; i < n; i++) {
        labelsHtml.push(oneLabel);
      }
    }

    if (labelsHtml.length === 0) {
      pushToast('اختر عدد ملصقات أكبر من صفر للطباعة', 'warning');
      return;
    }

    const w = window.open('', '_blank', 'width=800,height=600');
    if (!w) {
      pushToast('اسمح بفتح النوافذ المنبثقة لإتمام الطباعة', 'error');
      return;
    }
    const safeTitle = String(title || '').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    w.document.write(`<!doctype html><html dir="rtl"><head><meta charset="utf-8"><title>${safeTitle}</title>
      <style>
        *{box-sizing:border-box;margin:0;padding:0;}
        body{background:#fff;padding:4mm;}
        .grid{display:flex;flex-wrap:wrap;gap:${cfg.gapMm}mm;align-items:flex-start;}
        .lbl{border:1px dashed #ddd;padding:1.5mm;page-break-inside:avoid;display:flex;flex-direction:column;gap:0.6mm;}
        @media print { .lbl{border:none;} body{padding:0;} }
      </style></head><body><div class="grid">${labelsHtml.join('')}</div>
      <script>window.onload=()=>{setTimeout(()=>{window.print();},150);};</script></body></html>`);
    w.document.close();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Sahl Title Header */}
        <div className="px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-300 dark:border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2 font-black text-sm text-emerald-700 dark:text-emerald-400">
            <Barcode className="w-5 h-5" />
            <span>{title}</span>
            <span className="text-[11px] font-bold text-slate-500">({items.length} صنف • {totalLabels} ملصق)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next: Record<string, number> = {};
                items.forEach((it) => (next[it.productId] = Math.max(1, Math.round(it.qty || 1))));
                setCounts(next);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold"
            >
              <RefreshCw className="w-3.5 h-3.5" /> تحديث
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-rose-500 hover:text-white text-xs font-bold transition"
            >
              <X className="w-3.5 h-3.5" /> إغلاق
            </button>
          </div>
        </div>

        {/* Green Guidance Banner (from Sahl) */}
        <div className="bg-[#22b567] text-white text-center text-xs font-black py-1.5 px-3">
          ينصح باستخدام طابعة باركود حرارية للطباعة بسهولة وسرعة — عدّل «عدد الملصقات» في العمود الأصفر قبل الطباعة
        </div>

        {/* Body: Right Table + Left Controls (matching Sahl f_033.jpg) */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Table */}
          <div className="flex-1 overflow-auto">
            {items.length === 0 ? (
              <div className="p-12 text-center text-sm font-bold text-slate-400">
                لا توجد أصناف في الفاتورة حالياً لطباعة ملصقاتها
              </div>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 border-b border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="p-2 text-right font-black border-l border-slate-200 dark:border-slate-700 w-20">رقم الصنف</th>
                    <th className="p-2 text-right font-black border-l border-slate-200 dark:border-slate-700">اسم الصنف</th>
                    <th className="p-2 text-center font-black border-l border-slate-200 dark:border-slate-700 w-20">الوحدة</th>
                    <th className="p-2 text-center font-black border-l border-slate-200 dark:border-slate-700 w-28 bg-amber-200/80 dark:bg-amber-900/50">
                      عدد الملصقات
                    </th>
                    <th className="p-2 text-center font-black border-l border-slate-200 dark:border-slate-700 w-36">باركود</th>
                    <th className="p-2 text-left font-black w-24">سعر البيع</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {items.map((it) => {
                    const isSel = selectedId === it.productId;
                    const code = localBarcodes[it.productId] || '';
                    return (
                      <tr
                        key={it.productId}
                        onClick={() => setSelectedId(it.productId)}
                        className={`cursor-pointer ${
                          isSel
                            ? 'bg-[#22b567] text-white font-bold'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="p-2 font-mono border-l border-slate-200/60 dark:border-slate-700/60">{it.sku || '-'}</td>
                        <td className="p-2 font-bold border-l border-slate-200/60 dark:border-slate-700/60">{it.name}</td>
                        <td className="p-2 text-center border-l border-slate-200/60 dark:border-slate-700/60">{it.unit || 'قطعة'}</td>
                        <td
                          className={`p-1 text-center border-l border-slate-200/60 dark:border-slate-700/60 ${
                            isSel ? 'bg-amber-300/90 text-slate-900' : 'bg-amber-100/80 dark:bg-amber-900/30'
                          }`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="number"
                            min={0}
                            value={counts[it.productId] ?? 1}
                            onChange={(e) =>
                              setCounts((prev) => ({
                                ...prev,
                                [it.productId]: Math.max(0, Number(e.target.value) || 0),
                              }))
                            }
                            className="w-16 text-center px-1 py-1 rounded bg-white/90 dark:bg-slate-900 text-slate-900 dark:text-white border border-amber-400 font-black"
                          />
                        </td>
                        <td className="p-2 text-center font-mono border-l border-slate-200/60 dark:border-slate-700/60">
                          {code ? (
                            code
                          ) : (
                            <span className={`text-[10px] font-bold ${isSel ? 'text-amber-100' : 'text-rose-500'}`}>
                              بدون باركود
                            </span>
                          )}
                        </td>
                        <td className="p-2 text-left font-black font-mono">{Number(it.price || 0).toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Side Controls Panel */}
          <div className="w-full md:w-56 shrink-0 bg-slate-50 dark:bg-slate-900 border-t md:border-t-0 md:border-r border-slate-300 dark:border-slate-700 p-3 flex flex-col gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="w-full py-2.5 px-3 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 border border-slate-300 dark:border-slate-700 font-black flex items-center justify-center gap-1.5"
            >
              <Settings2 className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              إعداد الباركود
            </button>
            <button
              type="button"
              disabled={generating || items.length === 0}
              onClick={() => void handleGenerateMissing()}
              className="w-full py-2.5 px-3 rounded-xl bg-white dark:bg-slate-800 hover:bg-amber-50 border border-slate-300 dark:border-slate-700 font-black flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4 text-amber-500" />
              {generating ? 'جاري التوليد...' : 'توليد أكواد باركود للأصناف الجديدة'}
            </button>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <label className="block font-bold text-slate-600 dark:text-slate-300 text-center">
                اختر طابعة الباركود
              </label>
              <select
                value={printerChoice}
                onChange={(e) => setPrinterChoice(e.target.value)}
                className="w-full px-2 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-bold text-[11px]"
              >
                <option value="الطابعة الحرارية الافتراضية">الطابعة الحرارية الافتراضية</option>
                <option value="Xprinter XP-370B">Xprinter XP-370B</option>
                <option value="XP-80C">XP-80C</option>
                <option value="حفظ كملف PDF">حفظ كملف PDF</option>
              </select>
            </div>

            <button
              type="button"
              disabled={totalLabels === 0}
              onClick={handlePrint}
              className="mt-auto w-full py-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-black flex items-center justify-center gap-2 shadow"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة الملصقات ({totalLabels})</span>
            </button>
          </div>
        </div>
      </div>

      <BarcodeSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        product={selectedProduct}
        shopName={shopName}
        vatRate={vatRate}
        onSaved={() => pushToast('تم حفظ إعدادات الباركود بنجاح', 'success')}
      />
    </div>
  );
}
