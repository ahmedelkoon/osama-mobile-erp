import type { ManagedListItem, RepairStatus, ShopSettings } from '../types';

export const APP_VERSION = 'v2.49';
export const APP_BUILD_DATE = '2026-12-31';

export const WALLETS = [
  'خزينة المحل',
  'فودافون كاش',
  'إنستاباي',
  'نقدي محمود',
  'نقدي إبراهيم',
  'نقدي عبدالرحمن',
] as const;

export const DEFAULT_BRANCHES: ManagedListItem[] = [
  { id: 'br-main', name: 'المخزن الرئيسي', active: true },
];

export const DEFAULT_WALLETS_LIST: ManagedListItem[] = WALLETS.map((name, idx) => ({
  id: `wl-${idx + 1}`,
  name,
  active: true,
}));

export const DEFAULT_CATEGORIES = [
  'الأجهزة',
  'شاشات',
  'بطاريات',
  'فلاتات وبوردات',
  'قطع داخلية',
  'ضهر',
  'فريم',
  'هاوس',
  'إكسسوارات وكهرباء',
  'أدوات وخدمات',
] as const;

export const OSAMA_PROJECT_PRESET = {
  shopName: 'مؤسسة أسامة لخدمات الهاتف المحمول',
  shopNameEn: 'OSAMA FOR MOBILE SERVICES',
  orderPhone: '01080130059',
  supportPhone1: '01030178142',
  supportPhone2: '01001886474',
  address: 'برج الصفوة - الميدان - سيدي سالم، كفر الشيخ',
  invoiceFooter: 'ربنا يبارك لنا ويباركلك',
};

export const DEFAULT_SETTINGS: Omit<ShopSettings, 'ownerId' | 'updatedAt'> = {
  shopName: OSAMA_PROJECT_PRESET.shopName,
  shopNameEn: OSAMA_PROJECT_PRESET.shopNameEn,
  tagline: 'أجهزة جديدة ومستعملة • صيانة • قطع غيار وإكسسوارات',
  orderPhone: OSAMA_PROJECT_PRESET.orderPhone,
  supportPhone1: OSAMA_PROJECT_PRESET.supportPhone1,
  supportPhone2: OSAMA_PROJECT_PRESET.supportPhone2,
  address: OSAMA_PROJECT_PRESET.address,
  taxNumber: '',
  commercialReg: '',
  vatRate: 0,
  autoApplyVat: false,
  fontScale: 100,
  invoicePrefix: 'INV-',
  repairPrefix: 'R-',
  quotePrefix: 'QT-',
  printWidth: '80mm',
  showImeiOnInvoice: true,
  showBalanceOnInvoice: true,
  showSellerOnInvoice: true,
  lossSalePolicy: 'warn',
  autoMarkupDevices: 15,
  autoMarkupAccessories: 35,
  autoMarkupParts: 30,
  commissionTiming: 'on_delivery',
  storeOpen: true,
  hideStorePrices: false,
  facebookUrl: '',
  instagramUrl: '',
  whatsappRepairTemplate:
    'السلام عليكم {customer_name}\nمن {company_name}\n\nتحديث حالة جهازك:\n📱 الجهاز: {device}\n🔖 رقم التذكرة: {ticket_no}\n📌 الحالة: {status}\n💰 التكلفة: {total_cost} ج.م\n✅ المدفوع: {paid} ج.م\n⏳ المتبقي: {remaining} ج.م\n🛡️ الضمان: {warranty} يوم',
  whatsappDebtTemplate:
    'السلام عليكم أ/ {customer_name}\nتحية طيبة من {company_name}\nنود تذكيركم بأن رصيد حسابكم الحالي هو: {balance}\nللاستفسار والسداد: {order_phone}',
  invoiceFooter: OSAMA_PROJECT_PRESET.invoiceFooter,
  customWalletsCsv: WALLETS.join('\n'),
  branches: DEFAULT_BRANCHES,
  wallets: DEFAULT_WALLETS_LIST,
  userOrder: [],
  priceList1: 'سعر البيع',
  priceList2: 'جملة',
  priceList3: 'جملة الجملة',
  priceList4: 'أقل سعر بيع',
  rememberCustomerPrice: true,
  rememberCustomerPriceMonths: 12,
  currencyName: 'جنيه',
  currencySubUnitCount: 100,
  currencySubUnitName: 'قرش',
  currencySymbol: 'ج.م',
  posAutoPrint: false,
  posInstantScanSave: false,
  posOpenCashDialog: false,
  posAllowDuplicateRows: false,
  customFields: {
    productFields: ['الماركه', 'كميه تكفى شهر', 'بدائل', '', ''],
    customerFields: ['', '', '', '', ''],
    invoiceFields: ['', '', '', '', ''],
    saleCalcFields: [
      { label: '', defaultPercent: 0, defaultAmount: 0 },
      { label: '', defaultPercent: 0, defaultAmount: 0 },
    ],
    purchaseCalcFields: ['', ''],
    invoiceItemFields: ['', '', ''],
  },
  autoLockEnabled: false,
  autoLockMinutes: 30,
  autoLockWarnSeconds: 60,
  maxCashierDiscountPercent: 15,
  blockZeroStockSale: false,
  requireOpenShift: false,
  enforceCreditLimit: false,
  businessModules: { devices: true, parts: true, accessories: true, repairs: true },
};

export const DEFAULT_CUSTOM_FIELDS = DEFAULT_SETTINGS.customFields!;

export const REPAIR_STAGES: {
  id: RepairStatus;
  label: string;
  color: string;
}[] = [
  { id: 'received', label: 'مستلم', color: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30' },
  { id: 'diagnosing', label: 'قيد الفحص', color: 'bg-sky-500/15 text-sky-700 dark:text-sky-400 border-sky-500/30' },
  { id: 'waiting_approval', label: 'موافقة العميل', color: 'bg-amber-500/15 text-amber-800 dark:text-amber-400 border-amber-500/30' },
  { id: 'waiting_parts', label: 'بانتظار قطعة غيار', color: 'bg-orange-500/15 text-orange-800 dark:text-orange-400 border-orange-500/30' },
  { id: 'repairing', label: 'قيد الصيانة', color: 'bg-violet-500/15 text-violet-700 dark:text-violet-400 border-violet-500/30' },
  { id: 'ready', label: 'جاهز للتسليم', color: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30' },
  { id: 'cannot_repair', label: 'تعذر الإصلاح', color: 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30' },
  { id: 'cancelled', label: 'ملغي', color: 'bg-slate-500/15 text-slate-700 dark:text-slate-400 border-slate-500/30' },
  { id: 'delivered', label: 'تم التسليم', color: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-500/30' },
];

let activeCurrencySymbol = 'ج.م';

export function setActiveCurrencySymbol(sym?: string) {
  const cleaned = (sym || '').trim();
  activeCurrencySymbol = cleaned || 'ج.م';
}

export function getActiveCurrencySymbol(): string {
  return activeCurrencySymbol;
}

export function formatEGP(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${safe.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${activeCurrencySymbol}`;
}

export function formatDateAr(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('ar-EG-u-nu-latn', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatDateTimeAr(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ar-EG-u-nu-latn', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function buildWhatsAppUrl(phone: string, text: string): string {
  const raw = String(phone || '').trim();
  let digits = raw.replace(/\D/g, '');
  if (!digits) {
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  let intl = digits;
  if (/^01[0125]\d{8}$/.test(digits)) {
    intl = `2${digits}`;
  } else if (/^1[0125]\d{8}$/.test(digits)) {
    intl = `20${digits}`;
  } else if (/^0\d{8,10}$/.test(digits)) {
    intl = `2${digits}`;
  }
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}

export function generateCode(prefix: string): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const r = String(Math.floor(100000 + Math.random() * 900000));
  return `${prefix}${y}${m}-${r}`;
}

export function getLocalDateIso(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isoToLocalDate(iso: string): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return getLocalDateIso(d);
}

/** Converts any ISO timestamp or date string to local YYYY-MM-DD (avoids UTC vs Egypt midnight mismatch). */
export function toLocalDateKey(input?: Date | string): string {
  if (!input) return '';
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  }
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) {
    return typeof input === 'string' ? input.slice(0, 10) : '';
  }
  return getLocalDateIso(d);
}

export function addMonthsClamped(baseDate: Date | string, monthsToAdd: number): string {
  let y: number;
  let m: number;
  let day: number;
  if (typeof baseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(baseDate)) {
    const parts = baseDate.split('-').map(Number);
    y = parts[0];
    m = parts[1] - 1;
    day = parts[2];
  } else {
    const d = typeof baseDate === 'string' ? new Date(baseDate) : baseDate;
    const valid = Number.isNaN(d.getTime()) ? new Date() : d;
    y = valid.getFullYear();
    m = valid.getMonth();
    day = valid.getDate();
  }
  const targetMonthTotal = m + monthsToAdd;
  const targetYear = y + Math.floor(targetMonthTotal / 12);
  const targetMonth = ((targetMonthTotal % 12) + 12) % 12;
  const maxDayInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(day, maxDayInMonth);
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function roundUpTo5(val: number): number {
  const safe = Math.round((Number(val) || 0) * 100) / 100;
  return Math.ceil(safe / 5) * 5;
}

/** Converts any Date or ISO timestamp to YYYY-MM-DD in Africa/Cairo timezone. */
export function toCairoDateKey(input: Date | string = new Date()): string {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  }
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) {
    return typeof input === 'string' ? input.slice(0, 10) : '';
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/**
 * Financed principal+interest EXCLUDING upfront downPayment and adminFee.
 * Guards against legacy contracts where totalPayable may already omit upfront fees.
 */
export function computeInstallmentFinancedTotal(
  totalPayable: number,
  downPayment = 0,
  adminFee = 0
): number {
  const tp = Math.max(0, Number(totalPayable) || 0);
  const upfront = Math.max(0, Number(downPayment) || 0) + Math.max(0, Number(adminFee) || 0);
  return Math.max(0, Math.round((tp - upfront) * 100) / 100);
}

/** Caps collected payment on completed sale at invoice grand total (prevents change-given overstating drawer). */
export function capPaidToTotal(paidAmount: number, total: number): number {
  const cleanTotal = Math.max(0, Number(total) || 0);
  const cleanPaid = Math.max(0, Number(paidAmount) || 0);
  return Math.round(Math.min(cleanTotal, cleanPaid) * 100) / 100;
}

/** Sale profit BEFORE trade-in tender (trade-in is acquired inventory, not a discount). */
export function computeExpectedSaleProfit(args: {
  subtotal: number;
  discount: number;
  deliveryFee?: number;
  extraChargesTotal?: number;
  costTotal: number;
}): number {
  const profit =
    (Number(args.subtotal) || 0) -
    (Number(args.discount) || 0) +
    (Number(args.deliveryFee) || 0) +
    (Number(args.extraChargesTotal) || 0) -
    (Number(args.costTotal) || 0);
  return Math.round(profit * 100) / 100;
}

export interface WalletTxLike {
  walletName: string;
  direction: 'in' | 'out';
  amount: number;
  fee?: number;
  voided?: boolean;
  reversesRefNo?: string;
  refNo?: string;
  createdAt?: string;
}

/**
 * Single source of truth for wallet balance across Dashboard, Treasury, Voucher, Reports, and Shift Close.
 * Includes `fee` on BOTH 'in' and 'out' so transfer fee debits the source wallet accurately and void reversals cancel to 0.
 * Does NOT drop voided/reversal pairs when summing cash movement so original + reversal cancel cleanly.
 */
export function computeWalletBalance(walletName: string, txs: WalletTxLike[]): { inSum: number; outSum: number; balance: number } {
  let inSum = 0;
  let outSum = 0;
  for (const t of txs) {
    if (t.walletName !== walletName) continue;
    const amt = Math.max(0, Number(t.amount) || 0) + Math.max(0, Number(t.fee) || 0);
    if (t.direction === 'in') inSum += amt;
    else outSum += amt;
  }
  const rIn = Math.round(inSum * 100) / 100;
  const rOut = Math.round(outSum * 100) / 100;
  return { inSum: rIn, outSum: rOut, balance: Math.round((rIn - rOut) * 100) / 100 };
}

/**
 * Computes expected drawer cash for a shift since `openedAt`.
 * Keeps paired voided + reversal entries inside the movement sum so voiding a shift expense nets to 0 instead of phantom +cash.
 */
export function computeShiftExpectedCash(
  openingCash: number,
  walletName: string,
  openedAt: string,
  txs: WalletTxLike[]
): { inSum: number; outSum: number; expectedCash: number } {
  const sinceTx = txs.filter(
    (t) => t.walletName === walletName && (t.createdAt || '') >= openedAt
  );
  const { inSum, outSum, balance } = computeWalletBalance(walletName, sinceTx);
  return {
    inSum,
    outSum,
    expectedCash: Math.round(((Number(openingCash) || 0) + balance) * 100) / 100,
  };
}

