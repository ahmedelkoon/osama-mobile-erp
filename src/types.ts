export type WarehouseType = 'devices' | 'accessories' | 'parts' | 'assets';
export type PricingTier = 'retail' | 'wholesale';
export type RepairStatus =
  | 'received'
  | 'diagnosing'
  | 'waiting_approval'
  | 'waiting_parts'
  | 'repairing'
  | 'ready'
  | 'cannot_repair'
  | 'cancelled'
  | 'delivered';

export interface Product {
  id: string;
  ownerId: string;
  sku: string;
  barcode2?: string; // كود إضافي/بديل للصنف
  name: string;
  warehouse: WarehouseType;
  branch?: string; // المخزن / الفرع الفعلي من الإعدادات
  category: string;
  brand: string;
  imei: string;
  condition: string;
  unit?: string; // قطعة / علبة / كرتونة / متر / خدمة
  alternatives: string; // e.g., "M12 / A02 / M02"
  monthlyTarget: number; // كمية تكفي شهر
  qty: number;
  minQty: number;
  costPrice: number;
  lastPurchasePrice?: number; // آخر سعر شراء (من المستند المالي المعزول، للمخولين فقط)
  minPrice?: number; // أقل سعر بيع مسموح (من برنامج سهل)
  retailPrice: number;
  wholesalePrice: number;
  superWholesalePrice?: number; // جملة الجملة
  defaultDiscountPercent?: number; // نسبة خصم افتراضية %
  isService?: boolean; // خدمة ليس لها كمية (صيانة/سوفت)
  isQuickItem?: boolean; // أضف لقائمة الأصناف السريعة
  inactive?: boolean;
  archivedAt?: string;
  archivedBy?: string; // صنف غير نشط / مؤرشف
  showInStore: boolean;
  storePrice: number;
  notes: string;
  customFields?: Record<string, string>;
  sourceSaleId?: string;
  sourceProductId?: string;
  updatedAt: string;
}

export interface CartItem {
  rowId?: string;
  productId: string;
  sku: string;
  name: string;
  warehouse: WarehouseType;
  imei?: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  minPrice?: number;
  maxQty: number;
  isService?: boolean;
  lastCustomerPrice?: boolean;
  customFields?: Record<string, string>;
}

export interface SaleLineItem {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  returnedQty?: number;
  unitPrice: number;
  costPrice: number;
  isService?: boolean;
  imei?: string;
  customFields?: Record<string, string>;
}

export interface PurchaseCartItem {
  productId: string;
  sku: string;
  name: string;
  category: string;
  currentQty: number;
  qty: number;
  unitCost: number;
}

export interface SaleExtraCharge {
  label: string;
  percent: number;
  amount: number;
}

export interface Sale {
  id: string;
  ownerId: string;
  invoiceNo: string;
  customerId: string;
  customerName: string;
  pricingTier: PricingTier;
  itemsCount: number;
  itemsSummary: string;
  items?: SaleLineItem[];
  returnedItems?: Record<string, number>;
  returnedValueTotal?: number;
  operationId?: string;
  subtotal: number;
  discount: number;
  taxAmount: number;
  deliveryFee: number;
  deliveryFeeType?: string;
  extraCharges?: SaleExtraCharge[];
  extraChargesTotal?: number;
  tradeInCredit: number;
  tradeInDevice: string;
  total: number;
  costTotal: number;
  profit: number;
  paidAmount: number;
  paymentMethod: string;
  walletName: string;
  status: 'completed' | 'held' | 'partial_returned' | 'returned' | 'quote';
  note: string;
  internalNote?: string;
  customFields?: Record<string, string>;
  salespersonId?: string;
  salespersonName?: string;
  createdByName?: string;
  createdByUid?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface RepairPartLog {
  productId: string;
  name: string;
  cost: number;
  at: string;
  quantity?: number;
  unitPrice?: number;
  warehouse?: string;
  movementId?: string;
}

export interface RepairStatusEvent {
  from?: RepairStatus;
  to: RepairStatus;
  actorName: string;
  actorUid?: string;
  note?: string;
  at: string;
}

export interface RepairTicket {
  id: string;
  ownerId: string;
  ticketNo: string;
  customerName: string;
  customerId?: string;
  customerPhone: string;
  deviceBrand: string;
  deviceModel: string;
  imei: string;
  issue: string;
  technician: string;
  status: RepairStatus;
  deposit: number;
  paidAmount?: number;
  estimatedCost: number;
  partsCost: number;
  partsLog?: RepairPartLog[];
  statusHistory?: RepairStatusEvent[];
  intakeCondition?: string;
  receivedAccessories?: string[];
  intakePhotoUrls?: string[];
  customerApprovedAt?: string;
  customerApprovalNote?: string;
  assignedBy?: string;
  deliveredBy?: string;
  cancelledReason?: string;
  warrantyStartAt?: string;
  warrantyEndAt?: string;
  finalCost: number;
  warrantyDays: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface InstallmentContract {
  id: string;
  ownerId: string;
  contractNo: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  deviceName: string;
  imei: string;
  devicePrice: number;
  discount: number;
  downPayment: number;
  months: number;
  annualRate: number;
  adminFee: number;
  lateFeePerDay: number;
  monthlyAmount: number;
  totalPayable: number;
  paidMonths: number;
  nextDueDate: string;
  firstDueDate?: string;
  status: 'active' | 'completed' | 'overdue';
  createdAt: string;
}

export interface Customer {
  id: string;
  ownerId: string;
  name: string;
  kind: 'customer' | 'supplier' | 'rep' | 'other';
  segment: 'vip' | 'sales' | 'repair' | 'both' | 'new';
  phone: string;
  address: string;
  taxNumber?: string;
  defaultPricingTier?: PricingTier;
  defaultDiscountPercent?: number;
  inactive?: boolean;
  balance: number; // positive = customer owes us, negative = we owe them
  creditLimit: number;
  loyaltyPoints: number;
  blacklisted: boolean;
  blacklistReason: string;
  notes: string;
  customFields?: Record<string, string>;
  createdAt: string;
}

export interface Transaction {
  id: string;
  ownerId: string;
  refNo: string;
  type:
    | 'sale'
    | 'purchase'
    | 'repair'
    | 'transfer'
    | 'expense'
    | 'debt_payment'
    | 'installment'
    | 'salary';
  direction: 'in' | 'out';
  walletName: string;
  amount: number;
  fee: number;
  partyName: string;
  category: string;
  note: string;
  items?: {
    productId?: string;
    sku?: string;
    name: string;
    qty: number;
    returnedQty?: number;
    unitPrice: number;
    priorCostPrice?: number;
  }[];
  returnStatus?: 'none' | 'partial_returned' | 'returned';
  invoiceTotal?: number;
  discountAmount?: number;
  extraCharges?: { label: string; amount: number }[];
  extraChargesTotal?: number;
  costTotal?: number;
  profit?: number;
  originalRefNo?: string;
  originalSaleId?: string;
  originalTransactionId?: string;
  customerId?: string;
  supplierId?: string;
  returnedValueTotal?: number;
  allocations?: { id: string; refNo: string; amount: number }[];
  unallocatedAmount?: number;
  balanceDelta?: number;
  operationId?: string;
  voided?: boolean;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  voidRefNo?: string;
  reversesRefNo?: string;
  salespersonId?: string;
  salespersonName?: string;
  staffId?: string;
  paymentMethod?: string;
  createdByName?: string;
  createdByUid?: string;
  createdAt: string;
}

export interface StaffMember {
  id: string;
  ownerId: string;
  name: string;
  phone: string;
  role: 'manager' | 'technician' | 'cashier' | 'partner';
  memberType?: 'employee' | 'technician' | 'partner';
  loginRole?: AppUserRole;
  branch?: string;
  salary: number;
  payCycle: 'monthly' | 'weekly';
  commissionRate: number;
  withdrawals?: number;
  deductions?: number;
  custodyNote?: string;
  hireDate?: string;
  leaveBalance: number;
  partnerShare: number;
  active: boolean;
  linkedUserId?: string;
  linkedUsername?: string;
  createdAt: string;
}

export interface StaffMovement {
  id: string;
  ownerId: string;
  staffId: string;
  staffName: string;
  kind: 'advance' | 'deduction' | 'advance_reversal' | 'deduction_reversal' | 'salary';
  amount: number;
  note: string;
  period?: string;
  transactionRefNo?: string;
  operationId?: string;
  voided?: boolean;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  createdByName?: string;
  createdByUid?: string;
  createdAt: string;
}

export type AppUserRole = 'manager' | 'cashier' | 'technician' | 'viewer';

export interface UserPermissionsMap {
  // === تبويب الفواتير: أولاً وثانياً (مصفوفة الأنواع: عرض، جديد، تعديل، حذف) ===
  sales_view?: boolean;
  sales_add?: boolean;
  sales_edit?: boolean;
  sales_delete?: boolean;

  quotes_view?: boolean;
  quotes_add?: boolean;
  quotes_edit?: boolean;
  quotes_delete?: boolean;

  purchases_view?: boolean;
  purchases_add?: boolean;
  purchases_edit?: boolean;
  purchases_delete?: boolean;

  stocktake_view?: boolean;
  stocktake_add?: boolean;
  stocktake_edit?: boolean;
  stocktake_delete?: boolean;

  branchTransfer_view?: boolean;
  branchTransfer_add?: boolean;
  branchTransfer_edit?: boolean;
  branchTransfer_delete?: boolean;

  settlements_view?: boolean;
  settlements_add?: boolean;
  settlements_edit?: boolean;
  settlements_delete?: boolean;

  expenses_view?: boolean;
  expenses_add?: boolean;
  expenses_edit?: boolean;
  expenses_delete?: boolean;

  receipts_view?: boolean;
  receipts_add?: boolean;
  receipts_edit?: boolean;
  receipts_delete?: boolean;

  walletTransfer_edit?: boolean;
  walletTransfer_delete?: boolean;

  // === تبويب الفواتير: ثالثاً (صلاحيات البيع) ===
  allowInvoiceDiscount?: boolean;
  allowSellBelowCost?: boolean;
  allowSellBelowMinPrice?: boolean;
  allowSalesReturn?: boolean;
  followUpSalesInvoices?: boolean;
  viewSalesInvoicesProfit?: boolean;
  viewCurrentInvoiceProfit?: boolean;
  editSalesTax?: boolean;

  // === تبويب الفواتير: رابعاً (صلاحيات الشراء) ===
  allowCreditPurchase?: boolean;
  allowPurchaseReturn?: boolean;
  editPurchaseTax?: boolean;

  // === تبويب الفواتير: خامساً (صلاحيات الخزينة والشيكات والأقساط) ===
  followUpChecksInstallments?: boolean;
  addCheckInstallment?: boolean;
  bypassTreasuryInVoucher?: boolean;
  closeCreditInvoices?: boolean;

  // === تبويب البضاعة ===
  goods_view?: boolean;
  goods_add?: boolean;
  goods_edit?: boolean;
  goods_delete?: boolean;
  report_itemMovement?: boolean;
  report_warehouseStock?: boolean;
  viewInventorySummary?: boolean;
  report_warehouseMovement?: boolean;
  allowSellUnavailableQty?: boolean;
  printBarcodeLabels?: boolean;

  // === تبويب العملاء (الحسابات) ===
  accounts_view?: boolean;
  accounts_add?: boolean;
  accounts_edit?: boolean;
  accounts_delete?: boolean;
  accountKind_customer?: boolean;
  accountKind_supplier?: boolean;
  accountKind_rep?: boolean;
  accountKind_other?: boolean;
  accounts_statement?: boolean;

  // === تبويب الخزينة ===
  treasury_receiptsAnalysis?: boolean;
  treasury_expensesAnalysis?: boolean;

  // توافقية قديمة + باقي التبويبات
  allowPurchases?: boolean;
  allowDeleteInvoices?: boolean;
  allowEditProducts?: boolean;
  allowDeleteProducts?: boolean;
  allowStocktake?: boolean;
  allowBulkPriceUpdate?: boolean;
  // الحسابات (توافقية)
  allowEditCustomers?: boolean;
  allowCollectDebts?: boolean;
  allowManageBlacklist?: boolean;
  // الخزينة
  allowTreasuryVouchers?: boolean;
  allowWalletTransfer?: boolean;
  allowDeleteTransactions?: boolean;
  // تقارير متقدمة
  viewDailyReport?: boolean;
  report_salesAnalysis?: boolean;
  report_purchasesAnalysis?: boolean;
  viewPnlReport?: boolean;
  viewReorderReport?: boolean;
  viewAnalyticsReport?: boolean;
  exportReports?: boolean;
  // تقسيط
  installments_view?: boolean;
  createInstallment?: boolean;
  installments_edit?: boolean;
  installments_delete?: boolean;
  collectInstallment?: boolean;
  installments_dueAndOverdue?: boolean;
  manageInstallments?: boolean;
  // مالية الفواتير (إجمالي التكلفة والربح)
  viewInvoiceCostsProfit?: boolean;
}

export interface AppUser {
  id: string; // Firebase Auth UID
  uid: string;
  ownerId: string; // Workspace owner UID
  username: string;
  email: string;
  displayName: string;
  staffId: string;
  staffName: string;
  role: AppUserRole;
  allowedTabs: NavSection[];
  canViewCosts: boolean;
  canEditCosts?: boolean;
  defaultWallet?: string;
  maxDiscountPercent?: number;
  maxDiscountAmount?: number;
  canEditSalePrice?: boolean;
  allowCreditSale?: boolean;
  todaySalesOnly?: boolean;
  editTodaySalesOnly?: boolean;
  hideTreasuryBalance?: boolean;
  hideCustomerBalances?: boolean;
  // صلاحيات عامة (إدارة، فواتير وتاريخ، مخازن وخزائن)
  canManageProgram?: boolean;
  canBackup?: boolean;
  canRestoreBackup?: boolean;
  canEditInvoiceNumbers?: boolean;
  canEditDateTime?: boolean;
  canSendEInvoices?: boolean;
  allowedWarehouses?: string[];
  allowedWallets?: string[];
  forcedTransferTargetWallet?: string;
  perms?: UserPermissionsMap;
  pinHash?: string;
  pinSalt?: string;
  active: boolean;
  lastLoginAt?: string;
  createdAt: string;
}

export interface PublicStoreInfo {
  ownerId: string;
  shopName: string;
  shopNameEn: string;
  tagline: string;
  orderPhone: string;
  address: string;
  storeOpen: boolean;
  hideStorePrices: boolean;
  facebookUrl: string;
  instagramUrl: string;
  currencySymbol?: string;
  updatedAt: string;
}

export interface PublicStoreItem {
  id: string;
  ownerId: string;
  productId: string;
  sku: string;
  name: string;
  category: string;
  brand: string;
  condition: string;
  price: number;
  inStock: boolean;
  updatedAt: string;
}

export interface ManagedListItem {
  id: string;
  name: string;
  active: boolean;
}

export interface SaleCalcFieldConfig {
  label: string;
  defaultPercent: number;
  defaultAmount: number;
}

export interface CustomFieldsConfig {
  productFields: string[];
  customerFields: string[];
  invoiceFields: string[];
  saleCalcFields: [SaleCalcFieldConfig, SaleCalcFieldConfig];
  purchaseCalcFields: [string, string];
  invoiceItemFields: string[];
}

export interface ShopSettings {
  ownerId: string;
  shopName: string;
  shopNameEn: string;
  tagline: string;
  orderPhone: string;
  supportPhone1: string;
  supportPhone2: string;
  address: string;
  taxNumber: string;
  commercialReg: string;
  vatRate: number;
  autoApplyVat: boolean;
  fontScale: number;
  invoicePrefix: string;
  repairPrefix: string;
  quotePrefix: string;
  printWidth: '80mm' | '58mm' | 'A4';
  showImeiOnInvoice: boolean;
  showBalanceOnInvoice: boolean;
  showSellerOnInvoice: boolean;
  lossSalePolicy: 'warn' | 'block' | 'allow';
  autoMarkupDevices: number;
  autoMarkupAccessories: number;
  autoMarkupParts: number;
  commissionTiming: 'on_delivery' | 'on_ready';
  storeOpen: boolean;
  hideStorePrices: boolean;
  facebookUrl: string;
  instagramUrl: string;
  whatsappRepairTemplate: string;
  whatsappDebtTemplate: string;
  invoiceFooter: string;
  customWalletsCsv?: string;
  branches?: ManagedListItem[];
  wallets?: ManagedListItem[];
  userOrder?: string[];
  priceList1?: string;
  priceList2?: string;
  priceList3?: string;
  priceList4?: string;
  rememberCustomerPrice?: boolean;
  rememberCustomerPriceMonths?: number;
  currencyName?: string;
  currencySubUnitCount?: number;
  currencySubUnitName?: string;
  currencySymbol?: string;
  posAutoPrint?: boolean;
  posInstantScanSave?: boolean;
  posOpenCashDialog?: boolean;
  posAllowDuplicateRows?: boolean;
  customFields?: CustomFieldsConfig;
  businessModules?: { devices: boolean; parts: boolean; accessories: boolean; repairs: boolean };
  autoLockEnabled?: boolean;
  autoLockMinutes?: number;
  autoLockWarnSeconds?: number;
  maxCashierDiscountPercent?: number;
  blockZeroStockSale?: boolean;
  requireOpenShift?: boolean;
  enforceCreditLimit?: boolean;
  updatedAt: string;
}

export interface UserTableColumnPrefs {
  visible: Record<string, boolean>;
  order: string[];
  widths: Record<string, number>;
}

export type NavSection =
  | 'dashboard'
  | 'pos'
  | 'sale_return'
  | 'purchase'
  | 'purchase_return'
  | 'repairs'
  | 'installments'
  | 'inventory'
  | 'storefront'
  | 'sales'
  | 'transfers'
  | 'voucher'
  | 'customers'
  | 'staff'
  | 'reports'
  | 'whatsapp_inbox'
  | 'adhkar'
  | 'settings';

export interface ShiftSession {
  id: string;
  ownerId: string;
  cashierName: string;
  walletName: string;
  openingCash: number;
  expectedCash: number;
  countedCash: number;
  diff: number;
  tolerance: number;
  reason: string;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt?: string;
}

export interface AuditLogEntry {
  id: string;
  ownerId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityRef: string;
  beforeSummary: string;
  afterSummary: string;
  createdAt: string;
}

export interface StocktakeLine {
  productId: string;
  sku: string;
  name: string;
  warehouse: WarehouseType;
  category: string;
  systemQty: number;
  countedQty: number;
  diffQty: number;
}

export interface StocktakeDoc {
  id: string;
  ownerId: string;
  stocktakeNo: string;
  status: 'draft' | 'approved' | 'failed' | 'cancelled';
  warehouse: WarehouseType | 'all';
  category: string;
  reason: string;
  blindCount: boolean;
  lines: StocktakeLine[];
  lineCount: number;
  varianceLineCount: number;
  shortageQty: number;
  surplusQty: number;
  netDiffQty: number;
  createdByName: string;
  createdByUid: string;
  createdAt: string;
  approvedAt?: string;
  updatedAt: string;
}

export type DataResetScope = 'goods' | 'all';

export interface DataArchiveManifest {
  id: string;
  ownerId: string;
  scope: DataResetScope;
  status: 'started' | 'completed' | 'partial' | 'failed';
  reason: string;
  backupFileName: string;
  backupChecksum: string;
  countsBefore: Record<string, number>;
  countsAffected: Record<string, number>;
  preservedCollections: string[];
  actorName: string;
  actorUid: string;
  createdAt: string;
  completedAt?: string;
  updatedAt: string;
}
