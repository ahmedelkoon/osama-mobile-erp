import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  MessageCircle,
  Printer,
  Share2,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { buildWhatsAppUrl, formatDateTimeAr, formatEGP } from '../utils/format';
import {
  buildInvoiceWhatsAppText,
  copyInvoiceImageToClipboard,
  downloadOrShareInvoicePdf,
  exportInvoiceToExcel,
  getDocAccent,
  INVOICE_TEMPLATES,
  installmentToInvoiceDoc,
  repairToInvoiceDoc,
  saleToInvoiceDoc,
  shareOrDownloadInvoicePng,
  transactionToInvoiceDoc,
  type InvoiceTemplateId,
  type UnifiedInvoiceDoc,
} from '../utils/invoiceExport';
import type { InstallmentContract, RepairTicket, Sale, Transaction } from '../types';

interface Props {
  sale?: Sale | null;
  repair?: RepairTicket | null;
  transaction?: Transaction | null;
  installment?: InstallmentContract | null;
  doc?: UnifiedInvoiceDoc | null;
  onClose: () => void;
}

export function InvoicePrintModal({
  sale,
  repair,
  transaction,
  installment,
  doc: explicitDoc,
  onClose,
}: Props) {
  const { settings, user, currentAppUser, customers, pushToast } = useStore();

  const sellerName =
    currentAppUser?.displayName ||
    currentAppUser?.username ||
    user?.displayName ||
    'مدير النظام';

  const unifiedDoc = useMemo<UnifiedInvoiceDoc | null>(() => {
    if (explicitDoc) return explicitDoc;
    if (sale) return saleToInvoiceDoc(sale, customers, sellerName);
    if (transaction) return transactionToInvoiceDoc(transaction, customers, sellerName);
    if (repair) return repairToInvoiceDoc(repair, sellerName);
    if (installment) return installmentToInvoiceDoc(installment, customers, sellerName);
    return null;
  }, [explicitDoc, sale, transaction, repair, installment, customers, sellerName]);

  const [template, setTemplate] = useState<InvoiceTemplateId>(() => {
    if (settings.printWidth === 'A4') return 'A4';
    if (settings.printWidth === '58mm') return '58mm';
    return '80mm';
  });
  const [waPhone, setWaPhone] = useState<string>('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedOk, setCopiedOk] = useState(false);
  const printAreaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (settings.printWidth === 'A4') setTemplate('A4');
    else if (settings.printWidth === '58mm') setTemplate('58mm');
    else setTemplate('80mm');
  }, [settings.printWidth]);

  useEffect(() => {
    if (unifiedDoc) {
      setWaPhone(unifiedDoc.partyPhone || '');
      setCopiedOk(false);
    }
  }, [unifiedDoc?.id, unifiedDoc?.partyPhone]);

  useEffect(() => {
    if (!unifiedDoc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [unifiedDoc, onClose]);

  const handlePrint = () => {
    const node = printAreaRef.current;
    if (!node) {
      window.print();
      return;
    }
    try {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
      const doc = iframe.contentWindow?.document;
      if (!doc || !iframe.contentWindow) {
        document.body.removeChild(iframe);
        window.print();
        return;
      }
      const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
        .map((el) => el.outerHTML)
        .join('\n');
      const pageW = template === '58mm' ? '58mm' : template === '80mm' ? '80mm' : template === 'A5' ? '148mm' : '210mm';
      const isTh = template === '58mm' || template === '80mm';
      const pageMargin = template === '58mm' ? '1mm' : template === '80mm' ? '2mm' : '6mm';
      const bodyPad = isTh ? '2px' : '8px';
      const extraThermalCss = isTh
        ? `.print-receipt-card{padding:${template === '58mm' ? '6px' : '10px'} !important;border:none !important;border-radius:0 !important;box-shadow:none !important;max-width:100% !important;width:100% !important;}`
        : '';
      doc.open();
      doc.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8" /><title>${unifiedDoc?.invoiceNo || 'Invoice'}</title>${styles}<style>@page{size:${pageW} auto;margin:${pageMargin};}body{background:#fff !important;color:#0f172a !important;margin:0;padding:${bodyPad};display:flex;justify-content:center;}${extraThermalCss}</style></head><body>${node.outerHTML}</body></html>`);
      doc.close();
      window.setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } finally {
          window.setTimeout(() => {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
          }, 800);
        }
      }, 250);
    } catch {
      window.print();
    }
  };

  if (!unifiedDoc) return null;

  const isThermal = template === '80mm' || template === '58mm';
  const accent = getDocAccent(unifiedDoc.kind);
  const previewMaxWidth =
    template === '58mm'
      ? 'max-w-[228px] text-[10px]'
      : template === '80mm'
      ? 'max-w-[310px] text-xs'
      : template === 'A5'
      ? 'max-w-[520px] text-xs'
      : 'max-w-[680px] text-sm';

  const handleCopyImage = async () => {
    setBusyAction('copy');
    try {
      const res = await copyInvoiceImageToClipboard(unifiedDoc, settings, template);
      if (res === 'copied') {
        setCopiedOk(true);
        pushToast('تم نسخ صورة الفاتورة للحافظة! يمكنك لصقها مباشرة في واتساب (Ctrl+V)', 'success');
        window.setTimeout(() => setCopiedOk(false), 3000);
      } else {
        pushToast('المتصفح لا يدعم النسخ المباشر للصور — تم تنزيل صورة الفاتورة PNG تلقائياً', 'info');
      }
    } catch {
      pushToast('تعذّر نسخ صورة الفاتورة، حاول حفظها كـ PNG', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSharePng = async (forceDownload = false) => {
    setBusyAction(forceDownload ? 'download-png' : 'png');
    try {
      const res = await shareOrDownloadInvoicePng(unifiedDoc, settings, template, forceDownload);
      pushToast(
        res === 'shared'
          ? 'تم فتح نافذة مشاركة صورة الفاتورة PNG'
          : `تم حفظ صورة الفاتورة (${unifiedDoc.invoiceNo}.png)`,
        'success'
      );
    } catch {
      pushToast('تعذّر تصدير صورة الفاتورة PNG', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportPdf = async () => {
    setBusyAction('pdf');
    try {
      const pdfTemplate: InvoiceTemplateId = isThermal ? template : template;
      const res = await downloadOrShareInvoicePdf(unifiedDoc, settings, pdfTemplate);
      pushToast(
        res === 'shared'
          ? 'تم فتح مشاركة ملف PDF للفاتورة'
          : `تم حفظ ملف PDF (${unifiedDoc.invoiceNo}.pdf) بنجاح`,
        'success'
      );
    } catch {
      pushToast('تعذّر إنشاء ملف PDF للفاتورة', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportExcel = () => {
    setBusyAction('excel');
    try {
      exportInvoiceToExcel(unifiedDoc, settings);
      pushToast(`تم تصدير الفاتورة إلى إكسل (${unifiedDoc.invoiceNo}.xlsx)`, 'success');
    } catch {
      pushToast('تعذّر تصدير ملف إكسل', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleWhatsApp = () => {
    const text = buildInvoiceWhatsAppText(unifiedDoc, settings);
    const cleanPhone = waPhone.replace(/\D/g, '');
    if (cleanPhone.length >= 8) {
      window.open(buildWhatsAppUrl(cleanPhone, text), '_blank', 'noopener,noreferrer');
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    }
  };

  const cfEntries = Object.entries(unifiedDoc.customFields || {}).filter(([, v]) => Boolean(v));
  const extraCharges = (unifiedDoc.extraCharges || []).filter((c) => c.amount > 0);

  return (
    <div
      dir="rtl"
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-sm overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl bg-white dark:bg-[#0f172a] text-slate-900 dark:text-slate-100 rounded-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-slate-700 max-h-[94vh] flex flex-col"
      >
        {/* Modal Header (Hidden on Print) */}
        <div className="no-print flex items-center justify-between gap-2 px-4 py-3 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-8 h-8 rounded-xl flex items-center justify-center text-white shrink-0"
              style={{ backgroundColor: accent.bg }}
            >
              <Share2 className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-black truncate">
                طباعة ومشاركة: {unifiedDoc.title} ({unifiedDoc.invoiceNo})
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-bold truncate">
                {unifiedDoc.partyLabel}: {unifiedDoc.partyName} • الإجمالي: {formatEGP(unifiedDoc.total)}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 transition shrink-0"
            title="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main 2-Column Responsive Layout */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          {/* Right Panel: Sahl-Inspired Share & Export Tiles Hub (.no-print) */}
          <div className="no-print lg:col-span-5 p-4 sm:p-5 bg-slate-50 dark:bg-slate-900/60 border-b lg:border-b-0 lg:border-l border-slate-200 dark:border-slate-800 space-y-4">
            {/* Row 1: 3 Primary Action Tiles (طباعة | إكسل | PDF) */}
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={handlePrint}
                className="flex flex-col items-center justify-center gap-2 p-3.5 rounded-2xl bg-[#f4c534] hover:bg-[#e5b525] text-slate-900 font-black shadow-sm border border-amber-400 transition active:scale-[0.98]"
              >
                <Printer className="w-7 h-7 text-slate-900" />
                <span className="text-xs">طباعة</span>
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleExportExcel}
                className="flex flex-col items-center justify-center gap-2 p-3.5 rounded-2xl bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-black border border-slate-200 dark:border-slate-700 shadow-sm transition active:scale-[0.98] disabled:opacity-60"
              >
                <FileSpreadsheet className="w-7 h-7 text-emerald-600" />
                <span className="text-xs">إكسل Excel</span>
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleExportPdf()}
                className="flex flex-col items-center justify-center gap-2 p-3.5 rounded-2xl bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-black border border-slate-200 dark:border-slate-700 shadow-sm transition active:scale-[0.98] disabled:opacity-60"
              >
                <FileText className="w-7 h-7 text-rose-600" />
                <span className="text-xs">{busyAction === 'pdf' ? 'جاري...' : 'PDF'}</span>
              </button>
            </div>

            {/* Row 2: Image PNG + Copy Image + WhatsApp */}
            <div className="grid grid-cols-2 gap-2.5">
              {/* PNG Share/Save + Copy Image */}
              <div className="rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-2.5 flex flex-col gap-2 shadow-sm">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleSharePng(false)}
                  className="flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-sky-700 dark:text-sky-300 font-black transition disabled:opacity-60"
                >
                  <ImageIcon className="w-7 h-7 text-sky-600" />
                  <span className="text-xs">
                    {busyAction === 'png' ? 'جاري التجهيز...' : 'مشاركة / حفظ PNG'}
                  </span>
                </button>

                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleCopyImage()}
                    className={`w-full py-2 px-2.5 rounded-xl font-black text-xs inline-flex items-center justify-center gap-1.5 border transition ${
                      copiedOk
                        ? 'bg-emerald-600 text-white border-emerald-500'
                        : 'bg-slate-100 dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {copiedOk ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>
                      {busyAction === 'copy'
                        ? 'جاري النسخ...'
                        : copiedOk
                        ? 'تم نسخ الصورة ✓'
                        : 'نسخ صورة (Ctrl+V)'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleSharePng(true)}
                    className="w-full py-1.5 px-2 rounded-lg text-[11px] font-bold text-slate-500 hover:text-sky-600 hover:bg-slate-100 dark:hover:bg-slate-900 inline-flex items-center justify-center gap-1 transition"
                  >
                    <Download className="w-3 h-3" />
                    <span>تنزيل PNG على الجهاز</span>
                  </button>
                </div>
              </div>

              {/* WhatsApp Tile + Editable Phone */}
              <div className="rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-2.5 flex flex-col justify-between gap-2 shadow-sm">
                <button
                  type="button"
                  onClick={handleWhatsApp}
                  className="flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 font-black transition"
                >
                  <MessageCircle className="w-7 h-7 text-emerald-600" />
                  <span className="text-xs">إرسال واتساب</span>
                </button>

                <div className="space-y-1">
                  <label className="block text-[10px] font-bold text-slate-500">
                    رقم الواتساب (اختياري)
                  </label>
                  <input
                    dir="ltr"
                    value={waPhone}
                    onChange={(e) => setWaPhone(e.target.value)}
                    placeholder="010xxxxxxxx"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono font-bold text-xs text-center outline-none focus:border-emerald-500"
                  />
                  <div className="text-[10px] text-slate-400 text-center">
                    أو انسخ الصورة والصقها في المحادثة
                  </div>
                </div>
              </div>
            </div>

            {/* Template / Paper Size Selector (Just like Sahl) */}
            <div className="rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-3 space-y-2 shadow-sm">
              <div className="text-xs font-black text-slate-700 dark:text-slate-200">
                قالب الطباعة والتصدير (صورة / PDF / طابعة)
              </div>
              <div className="space-y-1">
                {INVOICE_TEMPLATES.map((tpl) => {
                  const active = template === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setTemplate(tpl.id)}
                      className={`w-full text-right px-3 py-1.5 rounded-lg text-xs font-bold flex items-center justify-between transition ${
                        active
                          ? 'bg-sky-600 text-white shadow-sm'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span>{tpl.label}</span>
                      {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Left Panel: Live Printable Invoice Document */}
          <div className="lg:col-span-7 p-4 sm:p-6 bg-slate-200/70 dark:bg-slate-950/60 overflow-y-auto flex justify-center">
            <div
              ref={printAreaRef}
              className={`print-receipt-card bg-white text-slate-900 rounded-xl shadow-lg border border-slate-200 p-5 w-full h-fit ${previewMaxWidth}`}
            >
              {/* Top Accent Bar */}
              <div
                className="h-1.5 -mx-5 -mt-5 mb-4 rounded-t-xl"
                style={{ backgroundColor: accent.bg }}
              />

              {/* Shop Header */}
              <div className="text-center border-b border-dashed border-slate-300 pb-3 mb-3 space-y-1">
                <div className="font-black text-base">{settings.shopName}</div>
                {settings.shopNameEn && (
                  <div className="text-[11px] font-bold tracking-wide text-slate-600">
                    {settings.shopNameEn}
                  </div>
                )}
                {settings.tagline && (
                  <div className="text-[11px] text-slate-500">{settings.tagline}</div>
                )}
                {(settings.orderPhone || settings.supportPhone1 || settings.supportPhone2) && (
                  <div className="text-[10.5px] text-slate-600 space-y-0.5">
                    {settings.orderPhone && (
                      <div>
                        الطلبات والواتساب:{' '}
                        <span className="font-mono font-bold">{settings.orderPhone}</span>
                      </div>
                    )}
                    {(settings.supportPhone1 || settings.supportPhone2) && (
                      <div>
                        الشكاوى والمقترحات:{' '}
                        <span className="font-mono font-bold">
                          {[settings.supportPhone1, settings.supportPhone2]
                            .filter(Boolean)
                            .join(' - ')}
                        </span>
                      </div>
                    )}
                  </div>
                )}
                {settings.address && (
                  <div className="text-[10px] text-slate-500">{settings.address}</div>
                )}
                {(settings.taxNumber || settings.commercialReg) && (
                  <div className="text-[10px] text-slate-500 font-mono">
                    {settings.taxNumber ? `الرقم الضريبي: ${settings.taxNumber}` : ''}{' '}
                    {settings.commercialReg ? `• س.ت: ${settings.commercialReg}` : ''}
                  </div>
                )}
              </div>

              {/* Document Title Badge */}
              <div className="text-center mb-3">
                <span
                  className="inline-block px-4 py-1 rounded-lg font-black text-xs border"
                  style={{
                    backgroundColor: accent.badge,
                    color: accent.text,
                    borderColor: accent.bg,
                  }}
                >
                  {template === 'A4-delivery'
                    ? `${unifiedDoc.title} — بوليصة توصيل`
                    : unifiedDoc.title}
                </span>
              </div>

              {/* Metadata */}
              <div className="space-y-1.5 bg-slate-50 rounded-xl p-3 border border-slate-200 mb-3">
                <div className="flex justify-between font-bold">
                  <span className="text-slate-500">رقم المستند:</span>
                  <span className="font-mono">{unifiedDoc.invoiceNo}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">التاريخ:</span>
                  <span>{formatDateTimeAr(unifiedDoc.createdAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{unifiedDoc.partyLabel}:</span>
                  <span className="font-bold">{unifiedDoc.partyName}</span>
                </div>
                {unifiedDoc.partyPhone && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">الهاتف:</span>
                    <span className="font-mono font-bold">{unifiedDoc.partyPhone}</span>
                  </div>
                )}
                {unifiedDoc.referenceNo && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">مرجع الفاتورة الأصلية:</span>
                    <span className="font-mono font-bold text-rose-600">{unifiedDoc.referenceNo}</span>
                  </div>
                )}
                {(unifiedDoc.paymentMethod || unifiedDoc.walletName) && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">السداد / الخزينة:</span>
                    <span className="font-bold">
                      {[unifiedDoc.paymentMethod, unifiedDoc.walletName].filter(Boolean).join(' • ')}
                    </span>
                  </div>
                )}
                {settings.showSellerOnInvoice !== false && unifiedDoc.sellerName && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">الموظف:</span>
                    <span>{unifiedDoc.sellerName}</span>
                  </div>
                )}
              </div>

              {/* Items Table */}
              <div className="border-y border-dashed border-slate-300 py-2.5 my-2.5">
                {unifiedDoc.items.length > 0 ? (
                  <table className="w-full text-[11px] text-right border-collapse">
                    <thead>
                      <tr className="border-b border-slate-300 text-slate-600">
                        <th className="py-1 font-bold">الصنف / البيان</th>
                        <th className="py-1 font-bold text-center">ك</th>
                        <th className="py-1 font-bold text-center">السعر</th>
                        <th className="py-1 font-bold text-left">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-dashed divide-slate-200">
                      {unifiedDoc.items.map((item, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 pr-0.5 font-semibold text-slate-800">
                            <div>{item.name}</div>
                            {((settings.showImeiOnInvoice !== false && item.sku) || item.meta) && (
                              <div className="text-[9.5px] font-mono text-slate-400">
                                {[
                                  settings.showImeiOnInvoice !== false ? item.sku : '',
                                  item.meta,
                                ]
                                  .filter(Boolean)
                                  .join(' • ')}
                              </div>
                            )}
                          </td>
                          <td className="py-1.5 text-center font-bold">{item.qty}</td>
                          <td className="py-1.5 text-center">
                            {item.unitPrice > 0 ? formatEGP(item.unitPrice) : '—'}
                          </td>
                          <td className="py-1.5 text-left font-bold">
                            {item.total > 0 ? formatEGP(item.total) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="leading-relaxed text-slate-700 font-semibold">
                    {unifiedDoc.itemsSummaryFallback || unifiedDoc.title}
                  </div>
                )}
              </div>

              {/* Totals */}
              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-600">المجموع الفرعي:</span>
                  <span className="font-bold">{formatEGP(unifiedDoc.subtotal)}</span>
                </div>
                {(unifiedDoc.discount || 0) > 0 && (
                  <div className="flex justify-between text-rose-600">
                    <span>الخصم:</span>
                    <span>- {formatEGP(unifiedDoc.discount || 0)}</span>
                  </div>
                )}
                {(unifiedDoc.taxAmount || 0) > 0 && (
                  <div className="flex justify-between text-slate-700">
                    <span>ضريبة القيمة المضافة:</span>
                    <span>+ {formatEGP(unifiedDoc.taxAmount || 0)}</span>
                  </div>
                )}
                {(unifiedDoc.tradeInCredit || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>استبدال ({unifiedDoc.tradeInDevice || 'جهاز'}):</span>
                    <span>- {formatEGP(unifiedDoc.tradeInCredit || 0)}</span>
                  </div>
                )}
                {(unifiedDoc.additionAmount || 0) > 0 && (
                  <div className="flex justify-between">
                    <span>{unifiedDoc.additionLabel || 'رسوم إضافية'}:</span>
                    <span>+ {formatEGP(unifiedDoc.additionAmount || 0)}</span>
                  </div>
                )}
                {extraCharges.map((chg, idx) => (
                  <div key={idx} className="flex justify-between">
                    <span>
                      {chg.label}
                      {chg.percent && chg.percent > 0 ? ` (${chg.percent}%)` : ''}:
                    </span>
                    <span>+ {formatEGP(chg.amount)}</span>
                  </div>
                ))}

                <div
                  className="flex justify-between font-black text-sm px-3 py-2 rounded-lg text-white mt-2"
                  style={{ backgroundColor: accent.bg }}
                >
                  <span>الإجمالي النهائي:</span>
                  <span>{formatEGP(unifiedDoc.total)}</span>
                </div>

                {unifiedDoc.paidAmount !== undefined && (
                  <div className="flex justify-between font-bold text-emerald-700 pt-1">
                    <span>المدفوع:</span>
                    <span>{formatEGP(unifiedDoc.paidAmount)}</span>
                  </div>
                )}
                {(unifiedDoc.remainingAmount || 0) > 0 && (
                  <div className="flex justify-between text-rose-600 font-bold">
                    <span>المتبقي / آجل:</span>
                    <span>{formatEGP(unifiedDoc.remainingAmount || 0)}</span>
                  </div>
                )}
                {settings.showBalanceOnInvoice &&
                  typeof unifiedDoc.partyBalance === 'number' &&
                  unifiedDoc.partyBalance !== 0 && (
                    <div className="flex justify-between text-[11px] font-bold pt-1 border-t border-dashed border-slate-200">
                      <span>رصيد الحساب الحالي:</span>
                      <span
                        className={
                          unifiedDoc.partyBalance > 0 ? 'text-rose-600' : 'text-emerald-700'
                        }
                      >
                        {formatEGP(Math.abs(unifiedDoc.partyBalance))}{' '}
                        {unifiedDoc.partyBalance > 0 ? '(عليه)' : '(له)'}
                      </span>
                    </div>
                  )}

                {cfEntries.length > 0 && (
                  <div className="pt-1.5 border-t border-dashed border-slate-200 space-y-0.5 text-[11px]">
                    {cfEntries.map(([k, v]) => (
                      <div key={k} className="flex justify-between">
                        <span className="text-slate-500">{k}:</span>
                        <span className="font-bold">{v}</span>
                      </div>
                    ))}
                  </div>
                )}
                {unifiedDoc.note && (
                  <div className="pt-1.5 text-[11px] text-slate-600 border-t border-dashed border-slate-200">
                    <span className="font-bold">ملاحظة:</span> {unifiedDoc.note}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="text-center border-t border-dashed border-slate-300 pt-3 mt-4 text-[11px] text-slate-600 space-y-1">
                <div className="font-bold">{settings.invoiceFooter}</div>
                <div className="text-[10px] text-slate-400 font-mono">
                  {unifiedDoc.invoiceNo}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
