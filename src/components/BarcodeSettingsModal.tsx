import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Barcode, Check, Printer, X } from 'lucide-react';
import type { Product } from '../types';
import { formatEGP } from '../utils/format';
import {
  type BarcodeLabelSettings,
  escapeHtml,
  generateBarcodeSvgString,
  loadBarcodeSettings,
  saveBarcodeSettings,
} from '../utils/barcodeSvg';

interface BarcodeSettingsModalProps {
  open: boolean;
  onClose: () => void;
  product?: Product | null;
  shopName?: string;
  vatRate?: number;
  onSaved?: () => void;
}

function printLabelsHtml(
  items: { code: string; name: string; price: number }[],
  cfg: BarcodeLabelSettings,
  shopName: string
) {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const labelHtml = (it: { code: string; name: string; price: number }) => {
    const svg = generateBarcodeSvgString(it.code, cfg.barcodeHeightMm);
    return `
      <div class="lbl" style="
        width:${cfg.labelWidthMm}mm;
        padding-top:${cfg.topMarginMm}mm;
        padding-left:${cfg.leftMarginMm}mm;
        font-family:${escapeHtml(cfg.fontFamily)}, sans-serif;
        box-sizing:border-box;
        text-align:center;
        overflow:hidden;
      ">
        ${shopName ? `<div style="font-size:${cfg.titleFontSize}pt;font-weight:700;line-height:1.1;margin-bottom:0.6mm;">${escapeHtml(shopName)}</div>` : ''}
        <div style="width:100%;">${svg}</div>
        ${cfg.showCode ? `<div style="font-size:${cfg.codeFontSize}pt;font-weight:700;font-family:monospace;line-height:1.1;margin-top:0.4mm;">${escapeHtml(it.code)}</div>` : ''}
        ${cfg.showName ? `<div style="font-size:${cfg.nameFontSize}pt;font-weight:700;line-height:1.15;${cfg.twoLineName ? '' : 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'}">${escapeHtml(it.name)}</div>` : ''}
        ${cfg.showPrice ? `<div style="font-size:${cfg.priceFontSize}pt;font-weight:900;line-height:1.15;">${escapeHtml(formatEGP(it.price))}</div>` : ''}
      </div>
    `;
  };

  let bodyInner = '';
  if (cfg.doubleHorizontal) {
    for (let i = 0; i < items.length; i += 2) {
      const a = items[i];
      const b = items[i + 1];
      bodyInner += `<div class="page" style="display:flex;gap:${cfg.gapMm}mm;align-items:flex-start;justify-content:center;page-break-after:always;">${labelHtml(a)}${b ? labelHtml(b) : ''}</div>`;
    }
  } else if (cfg.doubleVertical) {
    for (let i = 0; i < items.length; i += 2) {
      const a = items[i];
      const b = items[i + 1];
      bodyInner += `<div class="page" style="display:flex;flex-direction:column;gap:${cfg.gapMm}mm;align-items:center;page-break-after:always;">${labelHtml(a)}${b ? labelHtml(b) : ''}</div>`;
    }
  } else {
    bodyInner = items
      .map((it) => `<div class="page" style="page-break-after:always;">${labelHtml(it)}</div>`)
      .join('');
  }

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(`<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>
    @page { margin: 0; }
    body { margin: 0; padding: 0; background: #fff; color: #000; }
    .page:last-child { page-break-after: auto; }
  </style></head><body>${bodyInner}</body></html>`);
  doc.close();
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => iframe.remove(), 1200);
  }, 180);
}

export function BarcodeSettingsModal({
  open,
  onClose,
  product,
  shopName = 'مؤسسة أسامة',
  vatRate = 0,
  onSaved,
}: BarcodeSettingsModalProps) {
  const [cfg, setCfg] = useState<BarcodeLabelSettings>(() => loadBarcodeSettings());
  const [copies, setCopies] = useState<number>(product && product.qty > 0 ? Math.min(20, Math.round(product.qty)) : 1);

  const sampleCode = useMemo(() => {
    if (product) {
      return cfg.codeSource === 'barcode'
        ? (product.barcode2 || product.sku || '1001')
        : (product.sku || '1001');
    }
    return '62210002471';
  }, [product, cfg.codeSource]);

  const samplePrice = useMemo(() => {
    let base = 150;
    if (product) {
      base =
        cfg.priceSource === 'wholesale'
          ? product.wholesalePrice
          : cfg.priceSource === 'superWholesale'
          ? product.superWholesalePrice || product.wholesalePrice
          : cfg.priceSource === 'minPrice'
          ? product.minPrice || product.retailPrice
          : product.retailPrice;
    }
    if (cfg.priceIncludesVat && vatRate > 0) {
      return Math.round(base * (1 + vatRate / 100) * 100) / 100;
    }
    return base;
  }, [product, cfg.priceSource, cfg.priceIncludesVat, vatRate]);

  const sampleName = product ? product.name : 'شاشة أيفون 13 أصلي';
  const previewSvg = useMemo(
    () => generateBarcodeSvgString(sampleCode, Math.max(6, Math.min(22, cfg.barcodeHeightMm))),
    [sampleCode, cfg.barcodeHeightMm]
  );

  if (!open) return null;

  const update = <K extends keyof BarcodeLabelSettings>(key: K, val: BarcodeLabelSettings[K]) => {
    setCfg((prev) => ({ ...prev, [key]: val }));
  };

  const handleSaveAndPrint = () => {
    saveBarcodeSettings(cfg);
    onSaved?.();
    const list = Array.from({ length: Math.max(1, Math.min(200, copies)) }, () => ({
      code: sampleCode,
      name: sampleName,
      price: samplePrice,
    }));
    printLabelsHtml(list, cfg, shopName);
  };

  return createPortal(
    <div
      className="no-print fixed inset-0 z-[110] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[94dvh] flex flex-col overflow-hidden bg-white dark:bg-[#0b1324] rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl text-xs"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        {/* Header */}
        <div className="shrink-0 px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#0f172a]">
          <div className="flex items-center gap-2 font-black text-base text-emerald-600 dark:text-emerald-400">
            <Barcode className="w-5 h-5" />
            <span>{product ? `طباعة باركود: ${product.name}` : 'إعداد الباركود'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-rose-500/20 hover:text-rose-600 font-bold"
          >
            <X className="w-4 h-4" /> إغلاق
          </button>
        </div>

        {/* Green Guidance Banner (matching Sahl screenshot) */}
        <div className="shrink-0 bg-[#16a34a] text-white text-center font-extrabold py-2 px-3 text-[11px] sm:text-xs">
          عدّل هذه القياسات واطبع الملصق حتى تصل إلى الشكل الأفضل لك — ابدأ بضبط الهامش الأيسر وعرض الملصق، ثم الهامش الأعلى والطول
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* Interactive Visual Label Designer Area */}
          <div className="bg-slate-200/70 dark:bg-slate-900 rounded-2xl p-4 sm:p-6 flex flex-col items-center gap-4 border border-slate-300 dark:border-slate-700">
            {/* Top Margin */}
            <div className="flex flex-col items-center gap-1">
              <span className="font-black text-slate-700 dark:text-slate-200">الهامش العلوي (مم)</span>
              <input
                type="number"
                min={0}
                max={30}
                value={cfg.topMarginMm}
                onChange={(e) => update('topMarginMm', Math.max(0, Number(e.target.value) || 0))}
                className="w-20 text-center py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 font-mono font-black"
              />
            </div>

            {/* Middle Row: Left Margin | Live Label Preview | Barcode Height */}
            <div className="flex flex-wrap items-center justify-center gap-4 w-full">
              {/* Left Margin */}
              <div className="flex flex-col items-center gap-1">
                <span className="font-black text-slate-700 dark:text-slate-200">الهامش الأيسر</span>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={cfg.leftMarginMm}
                  onChange={(e) => update('leftMarginMm', Math.max(0, Number(e.target.value) || 0))}
                  className="w-20 text-center py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 font-mono font-black"
                />
              </div>

              {/* Live Barcode Card */}
              <div className="bg-slate-300/80 dark:bg-slate-800 p-4 rounded-xl border-2 border-dashed border-slate-400 dark:border-slate-600 flex flex-col items-center gap-2 min-w-[230px]">
                <div
                  className="bg-white text-black rounded p-2 shadow-sm flex flex-col items-center"
                  style={{
                    width: `${Math.max(150, Math.min(320, cfg.labelWidthMm * 6.5))}px`,
                    paddingTop: `${Math.max(4, cfg.topMarginMm * 2)}px`,
                    paddingLeft: `${Math.max(4, cfg.leftMarginMm * 2)}px`,
                    fontFamily: `${cfg.fontFamily}, sans-serif`,
                  }}
                >
                  {shopName && (
                    <div
                      className="font-black text-center leading-tight mb-0.5 truncate w-full"
                      style={{ fontSize: `${Math.max(8, (cfg.titleFontSize || 8) * 1.35)}px` }}
                    >
                      {shopName}
                    </div>
                  )}
                  <div className="w-full" dangerouslySetInnerHTML={{ __html: previewSvg }} />
                  {cfg.showCode && (
                    <div className="font-mono font-bold mt-0.5" style={{ fontSize: `${Math.max(9, cfg.codeFontSize * 1.4)}px` }}>
                      {sampleCode}
                    </div>
                  )}
                  {cfg.showName && (
                    <div
                      className={`font-bold text-center w-full ${cfg.twoLineName ? '' : 'truncate'}`}
                      style={{ fontSize: `${Math.max(9, cfg.nameFontSize * 1.4)}px` }}
                    >
                      {sampleName}
                    </div>
                  )}
                  {cfg.showPrice && (
                    <div className="font-black" style={{ fontSize: `${Math.max(10, cfg.priceFontSize * 1.5)}px` }}>
                      {formatEGP(samplePrice)}
                    </div>
                  )}
                </div>

                {/* Inline Checkboxes (matching Sahl screenshot) */}
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1 font-bold text-slate-800 dark:text-slate-100">
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfg.showName}
                      onChange={(e) => update('showName', e.target.checked)}
                      className="accent-blue-600 w-3.5 h-3.5"
                    />
                    <span>اسم الصنف</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfg.showPrice}
                      onChange={(e) => update('showPrice', e.target.checked)}
                      className="accent-blue-600 w-3.5 h-3.5"
                    />
                    <span>السعر</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfg.showCode}
                      onChange={(e) => update('showCode', e.target.checked)}
                      className="accent-blue-600 w-3.5 h-3.5"
                    />
                    <span>كود الصنف</span>
                  </label>
                </div>
              </div>

              {/* Barcode Height */}
              <div className="flex flex-col items-center gap-1">
                <span className="font-black text-slate-700 dark:text-slate-200">طول الباركود (مم)</span>
                <input
                  type="number"
                  min={5}
                  max={40}
                  value={cfg.barcodeHeightMm}
                  onChange={(e) => update('barcodeHeightMm', Math.max(5, Number(e.target.value) || 10))}
                  className="w-20 text-center py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 font-mono font-black"
                />
              </div>
            </div>

            {/* Label Width */}
            <div className="flex flex-col items-center gap-1">
              <span className="font-black text-slate-700 dark:text-slate-200">عرض الملصق (مم)</span>
              <input
                type="number"
                min={15}
                max={100}
                value={cfg.labelWidthMm}
                onChange={(e) => update('labelWidthMm', Math.max(15, Number(e.target.value) || 25))}
                className="w-20 text-center py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 font-mono font-black"
              />
            </div>
          </div>

          {/* Bottom Controls Grid (matching Sahl screenshot) */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            {/* Right: Fonts & Options */}
            <div className="md:col-span-5 space-y-3">
              <div>
                <label className="block font-bold mb-1">الخط المستخدم</label>
                <select
                  value={cfg.fontFamily}
                  onChange={(e) => update('fontFamily', e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-bold"
                >
                  <option value="Tahoma">Tahoma</option>
                  <option value="Cairo">Cairo</option>
                  <option value="Arial">Arial</option>
                  <option value="monospace">Monospace</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold mb-1">حجم العنوان</label>
                  <input
                    type="number"
                    min={4}
                    max={20}
                    value={cfg.titleFontSize}
                    onChange={(e) => update('titleFontSize', Math.max(4, Number(e.target.value) || 6))}
                    className="w-full text-center py-1 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">حجم الاسم</label>
                  <input
                    type="number"
                    min={4}
                    max={20}
                    value={cfg.nameFontSize}
                    onChange={(e) => update('nameFontSize', Math.max(4, Number(e.target.value) || 6))}
                    className="w-full text-center py-1 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">حجم الكود</label>
                  <input
                    type="number"
                    min={4}
                    max={20}
                    value={cfg.codeFontSize}
                    onChange={(e) => update('codeFontSize', Math.max(4, Number(e.target.value) || 6))}
                    className="w-full text-center py-1 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
              </div>
              <div className="space-y-1.5 font-bold">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.doubleHorizontal}
                    onChange={(e) => update('doubleHorizontal', e.target.checked)}
                    className="accent-blue-600 w-3.5 h-3.5"
                  />
                  <span>ملصق مزدوج أفقي (2 باركود بجانب بعض)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.doubleVertical}
                    onChange={(e) => update('doubleVertical', e.target.checked)}
                    className="accent-blue-600 w-3.5 h-3.5"
                  />
                  <span>ملصق مزدوج رأسي</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.priceIncludesVat}
                    onChange={(e) => update('priceIncludesVat', e.target.checked)}
                    className="accent-blue-600 w-3.5 h-3.5"
                  />
                  <span>سعر البيع يشمل الضريبة</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.twoLineName}
                    onChange={(e) => update('twoLineName', e.target.checked)}
                    className="accent-blue-600 w-3.5 h-3.5"
                  />
                  <span>طباعة اسم الصنف على سطرين</span>
                </label>
              </div>
            </div>

            {/* Middle: Code source, Price source, Gap, Copies */}
            <div className="md:col-span-4 space-y-3">
              <div>
                <label className="block font-bold mb-1">الكود المستخدم</label>
                <select
                  value={cfg.codeSource}
                  onChange={(e) => update('codeSource', e.target.value as 'barcode' | 'sku')}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-bold"
                >
                  <option value="barcode">الباركود (الاختياري)</option>
                  <option value="sku">رقم الصنف</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">سعر البيع</label>
                <select
                  value={cfg.priceSource}
                  onChange={(e) => update('priceSource', e.target.value as BarcodeLabelSettings['priceSource'])}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-bold"
                >
                  <option value="retail">سعر البيع (قطاعي)</option>
                  <option value="wholesale">جملة</option>
                  <option value="superWholesale">جملة الجملة</option>
                  <option value="minPrice">أقل سعر بيع</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold mb-1">حجم السعر</label>
                  <input
                    type="number"
                    min={4}
                    max={20}
                    value={cfg.priceFontSize}
                    onChange={(e) => update('priceFontSize', Math.max(4, Number(e.target.value) || 6))}
                    className="w-full text-center py-1 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">المسافة (مم)</label>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={cfg.gapMm}
                    onChange={(e) => update('gapMm', Math.max(0, Number(e.target.value) || 0))}
                    className="w-full text-center py-1 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold mb-1">عدد الملصقات للطباعة</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={copies}
                  onChange={(e) => setCopies(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                  className="w-full text-center py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-400 font-mono font-black"
                />
              </div>
            </div>

            {/* Left: Big Golden Save & Print Test Button (matching Sahl screenshot) */}
            <div className="md:col-span-3 flex flex-col gap-2">
              <button
                type="button"
                onClick={handleSaveAndPrint}
                className="w-full py-6 px-3 rounded-xl bg-[#f0c430] hover:bg-[#e5b51c] text-slate-950 border-2 border-[#d4a514] font-black shadow-md flex flex-col items-center justify-center gap-2 transition"
              >
                <div className="w-10 h-10 rounded-full bg-sky-500 text-white flex items-center justify-center shadow">
                  <Check className="w-6 h-6 stroke-[3]" />
                </div>
                <span className="text-center leading-snug">
                  {product ? `حفظ وطباعة (${copies}) ملصق` : 'حفظ الإعدادات وطباعة نموذج للباركود'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  saveBarcodeSettings(cfg);
                  onSaved?.();
                }}
                className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold inline-flex items-center justify-center gap-1"
              >
                <Printer className="w-3.5 h-3.5" /> حفظ الإعدادات فقط
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
