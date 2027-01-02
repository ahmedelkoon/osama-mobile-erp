import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  MessageCircle,
  PackagePlus,
  Plus,
  Printer,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { buildWhatsAppUrl, formatDateTimeAr, formatEGP, REPAIR_STAGES } from '../utils/format';
import { InvoicePrintModal } from '../components/InvoicePrintModal';
import { ProductPickerField } from '../components/ProductPickerModal';
import { BarcodeScanButton } from '../components/BarcodeScannerModal';
import { SmartDataTable } from '../components/SmartDataTable';
import type { RepairStatus, RepairTicket } from '../types';

export function RepairsPage() {
  const {
    repairs,
    products,
    staff,
    settings,
    isOwner,
    currentAppUser,
    pushToast,
    createRepair,
    updateRepairStatus,
    consumeRepairPart,
    deleteRepair,
  } = useStore();

  const canViewCosts = isOwner || currentAppUser?.role === 'manager' || Boolean(currentAppUser?.canViewCosts);

  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [selected, setSelected] = useState<RepairTicket | null>(null);
  const [printTicket, setPrintTicket] = useState<RepairTicket | null>(null);
  const [partToAdd, setPartToAdd] = useState('');
  const [partQuantity, setPartQuantity] = useState(1);
  const [consumingPart, setConsumingPart] = useState(false);

  const [form, setForm] = useState({
    customerName: '',
    customerPhone: '',
    deviceBrand: 'Apple',
    deviceModel: '',
    imei: '',
    issue: '',
    intakeCondition: '',
    receivedAccessories: '',
    technician: staff.find((s) => s.role === 'technician')?.name || 'إبراهيم محمد',
    deposit: 0,
    estimatedCost: 0,
    warrantyDays: 14,
    notes: '',
  });

  const technicians = staff.filter((s) => s.role === 'technician' || s.role === 'manager');
  const spareParts = products.filter((p) => p.warehouse === 'parts' && p.qty > 0);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return repairs.filter((r) => {
      if (filterStatus !== 'all' && r.status !== filterStatus) return false;
      if (!q) return true;
      return (
        r.ticketNo.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.customerPhone.includes(q) ||
        r.deviceModel.toLowerCase().includes(q) ||
        r.imei.toLowerCase().includes(q)
      );
    });
  }, [repairs, filterStatus, search]);

  const openCount = repairs.filter((r) => !['delivered', 'cancelled', 'cannot_repair'].includes(r.status)).length;
  const readyCount = repairs.filter((r) => r.status === 'ready').length;
  const totalRevenue = repairs.filter((r) => r.status === 'delivered').reduce((s, r) => s + (r.finalCost || r.estimatedCost), 0);
  const totalParts = repairs.reduce((s, r) => s + r.partsCost, 0);
  const netProfit = totalRevenue - totalParts;

  const activeTicket = selected ? repairs.find((r) => r.id === selected.id) || selected : null;

  const formatWhatsAppMsg = (r: RepairTicket) => {
    const stageLabel = REPAIR_STAGES.find((s) => s.id === r.status)?.label || r.status;
    const total = r.finalCost || r.estimatedCost;
    const remaining = Math.max(0, total - Number(r.paidAmount ?? r.deposit ?? 0));
    return settings.whatsappRepairTemplate
      .replaceAll('{customer_name}', r.customerName)
      .replaceAll('{company_name}', settings.shopName)
      .replaceAll('{device}', `${r.deviceBrand} ${r.deviceModel}`)
      .replaceAll('{ticket_no}', r.ticketNo)
      .replaceAll('{status}', stageLabel)
      .replaceAll('{total_cost}', String(total))
      .replaceAll('{paid}', String(Number(r.paidAmount ?? r.deposit ?? 0)))
      .replaceAll('{remaining}', String(remaining))
      .replaceAll('{warranty}', String(r.warrantyDays))
      .replaceAll('{tech_name}', r.technician || 'فريق الصيانة');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.customerName.trim() || !form.deviceModel.trim() || !form.issue.trim()) return;
    const created = await createRepair({
      customerName: form.customerName.trim(),
      customerPhone: form.customerPhone.trim(),
      deviceBrand: form.deviceBrand,
      deviceModel: form.deviceModel.trim(),
      imei: form.imei.trim(),
      issue: form.issue.trim(),
      intakeCondition: form.intakeCondition.trim(),
      receivedAccessories: form.receivedAccessories.split(/[،,\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 20),
      technician: form.technician,
      status: 'received',
      deposit: Number(form.deposit) || 0,
      estimatedCost: Number(form.estimatedCost) || 0,
      partsCost: 0,
      finalCost: Number(form.estimatedCost) || 0,
      warrantyDays: Number(form.warrantyDays) || 0,
      notes: form.notes.trim(),
    });
    if (created) {
      setShowCreate(false);
      setForm({
        customerName: '',
        customerPhone: '',
        deviceBrand: 'Apple',
        deviceModel: '',
        imei: '',
        issue: '',
        intakeCondition: '',
        receivedAccessories: '',
        technician: technicians[0]?.name || '',
        deposit: 0,
        estimatedCost: 0,
        warrantyDays: 14,
        notes: '',
      });
      setPrintTicket(created);
    }
  };

  return (
    <div className="space-y-5">
      {/* Shift KPIs */}
      {(() => {
        const canSeeCosts = Boolean(isOwner || currentAppUser?.role === 'manager' || currentAppUser?.canViewCosts);
        const totalPaid = repairs.reduce((s, r) => s + Number(r.paidAmount ?? r.deposit ?? 0), 0);
        return (
          <div className={`grid grid-cols-2 gap-3 ${canSeeCosts ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
            <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-bold text-slate-500">تذاكر مفتوحة</div>
              <div className="text-2xl font-black mt-1 text-cyan-500">{openCount}</div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-bold text-slate-500">جاهز للتسليم</div>
              <div className="text-2xl font-black mt-1 text-emerald-500">{readyCount}</div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-bold text-slate-500">إيراد الصيانة</div>
              <div className="text-xl font-black mt-1">{formatEGP(totalRevenue)}</div>
            </div>
            {canSeeCosts ? (
              <>
                <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] font-bold text-slate-500">تكلفة قطع الغيار</div>
                  <div className="text-xl font-black mt-1 text-amber-500">{formatEGP(totalParts)}</div>
                </div>
                <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] font-bold text-slate-500">صافي ربح الصيانة</div>
                  <div className="text-xl font-black mt-1 text-emerald-500">{formatEGP(netProfit)}</div>
                </div>
              </>
            ) : (
              <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-bold text-slate-500">المدفوع / العربون</div>
                <div className="text-xl font-black mt-1 text-blue-500">{formatEGP(totalPaid)}</div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px]">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث برقم التذكرة، اسم العميل، الموبايل، الموديل، أو IMEI..."
              className="w-full pr-4 pl-11 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-cyan-500"
            />
            <div className="absolute left-1.5 top-1/2 -translate-y-1/2">
              <BarcodeScanButton
                onScan={(code) => setSearch(code)}
                title="مسح IMEI أو باركود التذكرة بالكاميرا"
              />
            </div>
          </div>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-3 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-xs font-bold"
          >
            <option value="all">كل المراحل</option>
            {REPAIR_STAGES.map((st) => (
              <option key={st.id} value={st.id}>
                {st.label}
              </option>
            ))}
          </select>
        </div>

        <button
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold shadow-lg shadow-cyan-500/20"
        >
          <Plus className="w-4 h-4" /> استلام جهاز جديد
        </button>
      </div>

      {/* Mobile Touch Cards (< md) */}
      <div className="md:hidden space-y-3">
        {filtered.map((r) => {
          const stage = REPAIR_STAGES.find((s) => s.id === r.status);
          const total = r.finalCost || r.estimatedCost;
          const remaining = Math.max(0, total - Number(r.paidAmount ?? r.deposit ?? 0));
          return (
            <div
              key={r.id}
              className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-[11px] font-bold text-cyan-500">{r.ticketNo}</div>
                  <div className="font-extrabold text-sm">
                    {r.deviceBrand} {r.deviceModel}
                  </div>
                  <div className="text-xs text-slate-500">
                    {r.customerName} • {r.customerPhone || 'بدون رقم'}
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold border shrink-0 ${stage?.color}`}>
                  {stage?.label}
                </span>
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-xl">
                {r.issue}
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">الفني: <strong className="text-slate-800 dark:text-slate-200">{r.technician || 'غير محدد'}</strong></span>
                <span className="font-black text-emerald-500">متبقي {formatEGP(remaining)}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  onClick={() => setSelected(r)}
                  className="col-span-2 py-2.5 rounded-xl bg-cyan-600 text-white text-xs font-bold"
                >
                  فتح وإدارة المراحل
                </button>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => setPrintTicket(r)}
                    className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center"
                    title="طباعة"
                  >
                    <Printer className="w-4 h-4" />
                  </button>
                  {r.customerPhone && (
                    <a
                      href={buildWhatsAppUrl(r.customerPhone, formatWhatsAppMsg(r))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 py-2.5 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center"
                      title="واتساب"
                    >
                      <MessageCircle className="w-4 h-4" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="text-center py-10 text-xs text-slate-400">لا توجد تذاكر صيانة مطابقة</div>
        )}
      </div>

      {/* Desktop Tickets Table (md+) */}
      <div className="hidden md:block">
        <SmartDataTable<RepairTicket>
          tableId="repairs_tickets"
          title="تذاكر وأجهزة الصيانة"
          rows={filtered}
          getRowKey={(r) => r.id}
          emptyText="لا توجد تذاكر صيانة مطابقة"
          columns={[
            {
              key: 'ticketNo',
              label: 'التذكرة',
              defaultWidth: 135,
              sortable: true,
              filterType: 'text',
              filterValue: (r) => r.ticketNo,
              sortValue: (r) => r.ticketNo,
              render: (r) => (
                <div>
                  <div className="font-mono font-bold text-cyan-600 dark:text-cyan-400">{r.ticketNo}</div>
                  <div className="text-[10px] text-slate-400">{formatDateTimeAr(r.createdAt)}</div>
                </div>
              ),
            },
            {
              key: 'customerName',
              label: 'العميل',
              defaultWidth: 155,
              sortable: true,
              filterType: 'text',
              filterValue: (r) => `${r.customerName} ${r.customerPhone || ''}`,
              sortValue: (r) => r.customerName,
              render: (r) => (
                <div>
                  <div className="font-bold truncate">{r.customerName}</div>
                  <div className="text-[11px] font-mono text-slate-500">{r.customerPhone || '—'}</div>
                </div>
              ),
            },
            {
              key: 'device',
              label: 'الجهاز والعطل وIMEI',
              defaultWidth: 220,
              filterType: 'text',
              filterValue: (r) => `${r.deviceBrand} ${r.deviceModel} ${r.issue} ${r.imei || ''}`,
              render: (r) => (
                <div>
                  <div className="font-bold truncate">
                    {r.deviceBrand} {r.deviceModel}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{r.issue}</div>
                  {r.imei && <div className="text-[10px] font-mono text-slate-400 truncate">IMEI: {r.imei}</div>}
                </div>
              ),
            },
            {
              key: 'technician',
              label: 'الفني',
              defaultWidth: 120,
              filterType: 'select',
              filterOptions: Array.from(new Set(repairs.map((x) => x.technician || 'غير محدد'))).map((t) => ({
                value: t,
                label: t,
              })),
              filterValue: (r) => r.technician || 'غير محدد',
              sortValue: (r) => r.technician || 'غير محدد',
              render: (r) => <span className="font-semibold">{r.technician || 'غير محدد'}</span>,
            },
            {
              key: 'status',
              label: 'المرحلة',
              defaultWidth: 130,
              align: 'center',
              filterType: 'select',
              filterOptions: REPAIR_STAGES.map((st) => ({ value: st.id, label: st.label })),
              filterValue: (r) => r.status,
              render: (r) => {
                const stage = REPAIR_STAGES.find((s) => s.id === r.status);
                return (
                  <span className={`inline-block px-2.5 py-1 rounded-full text-[11px] font-bold border ${stage?.color}`}>
                    {stage?.label}
                  </span>
                );
              },
            },
            {
              key: 'total',
              label: 'التكلفة',
              defaultWidth: 115,
              align: 'center',
              sortable: true,
              filterType: 'number',
              filterValue: (r) => r.finalCost || r.estimatedCost,
              sortValue: (r) => r.finalCost || r.estimatedCost,
              render: (r) => {
                const total = r.finalCost || r.estimatedCost;
                const remaining = Math.max(0, total - Number(r.paidAmount ?? r.deposit ?? 0));
                return (
                  <div>
                    <div className="font-extrabold">{formatEGP(total)}</div>
                    <div className="text-[10px] text-slate-500">متبقي: {formatEGP(remaining)}</div>
                  </div>
                );
              },
            },
          ]}
          actionsWidth={175}
          renderActions={(r) => (
            <div className="inline-flex items-center gap-1.5">
              <button
                onClick={() => setSelected(r)}
                className="px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-[11px]"
              >
                فتح وإدارة
              </button>
              <button
                onClick={() => setPrintTicket(r)}
                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:text-cyan-500"
                title="طباعة الإيصال والباركود"
              >
                <Printer className="w-4 h-4" />
              </button>
              {r.customerPhone && (
                <a
                  href={buildWhatsAppUrl(r.customerPhone, formatWhatsAppMsg(r))}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25"
                  title="إرسال تحديث واتساب"
                >
                  <MessageCircle className="w-4 h-4" />
                </a>
              )}
            </div>
          )}
        />
      </div>

      {/* Create Repair Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-xl bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <Wrench className="w-5 h-5 text-cyan-500" /> استلام جهاز جديد للصيانة
              </h3>
              <button type="button" onClick={() => setShowCreate(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold mb-1">اسم العميل *</label>
                <input
                  required
                  value={form.customerName}
                  onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">رقم الموبايل (واتساب)</label>
                <input
                  value={form.customerPhone}
                  onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
                  placeholder="010..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">الشركة / الماركة</label>
                <select
                  value={form.deviceBrand}
                  onChange={(e) => setForm({ ...form, deviceBrand: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  {['Apple', 'Samsung', 'Xiaomi', 'Oppo', 'Realme', 'Huawei', 'Vivo', 'Infinix', 'أخرى'].map(
                    (b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">موديل الجهاز *</label>
                <input
                  required
                  value={form.deviceModel}
                  onChange={(e) => setForm({ ...form, deviceModel: e.target.value })}
                  placeholder="مثال: iPhone 14 Pro Max"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">IMEI / الرقم التسلسلي</label>
                <input
                  value={form.imei}
                  onChange={(e) => setForm({ ...form, imei: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">الفني المسؤول</label>
                <select
                  value={form.technician}
                  onChange={(e) => setForm({ ...form, technician: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  {technicians.map((t) => (
                    <option key={t.id} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                  <option value="غير محدد">غير محدد</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold mb-1">وصف العطل *</label>
                <textarea
                  required
                  rows={2}
                  value={form.issue}
                  onChange={(e) => setForm({ ...form, issue: e.target.value })}
                  placeholder="مثال: كسر شاشة، عطل شحن، تغيير بطارية..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold mb-1">حالة الجهاز الخارجية عند الاستلام</label>
                <textarea
                  rows={2}
                  value={form.intakeCondition}
                  onChange={(e) => setForm({ ...form, intakeCondition: e.target.value })}
                  placeholder="مثال: خدوش بالإطار، كسر بالشاشة، الكاميرا سليمة..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold mb-1">الملحقات المستلمة مع الجهاز</label>
                <input
                  value={form.receivedAccessories}
                  onChange={(e) => setForm({ ...form, receivedAccessories: e.target.value })}
                  placeholder="مثال: علبة، شاحن، جراب — افصل بين العناصر بفاصلة"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">التكلفة المتوقعة (ج.م)</label>
                <input
                  type="number"
                  value={form.estimatedCost}
                  onChange={(e) => setForm({ ...form, estimatedCost: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">العربون (ج.م)</label>
                <input
                  type="number"
                  value={form.deposit}
                  onChange={(e) => setForm({ ...form, deposit: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">مدة الضمان (أيام)</label>
                <input
                  type="number"
                  value={form.warrantyDays}
                  onChange={(e) => setForm({ ...form, warrantyDays: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">ملاحظات إضافية</label>
                <input
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold"
              >
                تسجيل الاستلام وطباعة الإيصال
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Repair Detail & Workflow Pipeline Modal */}
      {activeTicket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-2xl bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="text-xs font-mono text-cyan-500 font-bold">{activeTicket.ticketNo}</div>
                <h3 className="font-extrabold text-base">
                  {activeTicket.deviceBrand} {activeTicket.deviceModel} — {activeTicket.customerName}
                </h3>
                <div className="text-xs text-slate-500 mt-0.5">
                  الموبايل: {activeTicket.customerPhone || '—'} • الفني: {activeTicket.technician} • الضمان:{' '}
                  {activeTicket.warrantyDays} يوم
                </div>
              </div>
              <button onClick={() => setSelected(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            {/* Interactive 6-Stage Pipeline */}
            <div>
              <div className="text-xs font-bold text-slate-500 mb-2">مراحل الصيانة (اضغط للانتقال للمرحلة):</div>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                {REPAIR_STAGES.map((st, idx) => {
                  const currentIdx = REPAIR_STAGES.findIndex((x) => x.id === activeTicket.status);
                  const done = idx <= currentIdx;
                  return (
                    <button
                      key={st.id}
                      onClick={() => {
                        if (st.id === activeTicket.status) return;
                        const note = window.prompt(
                          st.id === 'repairing' && activeTicket.status === 'waiting_approval'
                            ? 'سجّل تأكيد موافقة العميل على بدء الإصلاح (اسم الموافق أو مرجع الموافقة):'
                            : `ملاحظة تغيير الحالة إلى «${st.label}» (اختياري):`,
                          ''
                        );
                        if (note === null) return;
                        if (st.id === 'repairing' && activeTicket.status === 'waiting_approval' && !note.trim()) {
                          pushToast('يجب تسجيل موافقة العميل قبل بدء الإصلاح.', 'error');
                          return;
                        }
                        void updateRepairStatus(
                          activeTicket.id,
                          st.id as RepairStatus,
                          st.id === 'repairing' && activeTicket.status === 'waiting_approval'
                            ? { customerApprovedAt: new Date().toISOString(), customerApprovalNote: note.trim(), statusNote: note.trim() }
                            : { statusNote: note.trim() }
                        );
                      }}
                      className={`p-2.5 rounded-xl border text-[11px] font-bold flex flex-col items-center gap-1 transition ${
                        activeTicket.status === st.id
                          ? 'bg-cyan-600 text-white border-cyan-500 shadow-lg shadow-cyan-500/20'
                          : done
                          ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                          : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-500 hover:border-cyan-500'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{st.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Issue & Financial Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <div className="text-slate-500">التكلفة النهائية</div>
                <div className="text-lg font-black mt-0.5 tabular-nums">
                  {formatEGP(activeTicket.finalCost || activeTicket.estimatedCost)}
                </div>
              </div>
              {canViewCosts ? (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <div className="text-slate-500">قطع الغيار المصروفة</div>
                  <div className="text-lg font-black text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                    {formatEGP(activeTicket.partsCost)}
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <div className="text-slate-500">المدفوع / العربون</div>
                  <div className="text-lg font-black text-sky-600 dark:text-sky-400 mt-0.5 tabular-nums">
                    {formatEGP(Number(activeTicket.paidAmount ?? activeTicket.deposit ?? 0))}
                  </div>
                </div>
              )}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <div className="text-slate-500">المتبقي على العميل</div>
                <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                  {formatEGP(
                    Math.max(0, (activeTicket.finalCost || activeTicket.estimatedCost) - Number(activeTicket.paidAmount ?? activeTicket.deposit ?? 0))
                  )}
                </div>
              </div>
            </div>

            {/* Consume Spare Part directly from Inventory */}
            <div className="p-3.5 rounded-xl bg-cyan-500/5 border border-cyan-500/20 space-y-2 text-xs">
              <div className="font-bold flex items-center gap-1.5 text-cyan-600 dark:text-cyan-400">
                <PackagePlus className="w-4 h-4" /> صرف قطعة غيار من المخزن لهذه التذكرة
              </div>
              <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center">
                <div className="flex-1 min-w-0">
                  <ProductPickerField
                    value={partToAdd}
                    onChange={(p) => setPartToAdd(p ? p.id : '')}
                    onlyInStock={true}
                    allowServices={false}
                    defaultWarehouse="parts"
                    placeholder="— اختر قطعة غيار متوفرة أو ابحث بالأعمدة —"
                    modalTitle="اختيار قطعة غيار لصرفها على تذكرة الصيانة"
                  />
                </div>
                <label className="w-20 shrink-0">
                  <span className="block text-[10px] font-bold text-slate-500 mb-1">الكمية</span>
                  <input type="number" min={1} max={10000} step={1} value={partQuantity} onChange={(e) => setPartQuantity(Math.max(1, Math.floor(Number(e.target.value) || 1)))} className="w-full px-2 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold" />
                </label>
                <button
                  disabled={!partToAdd || partQuantity < 1 || consumingPart}
                  onClick={async () => {
                    const part = products.find((p) => p.id === partToAdd);
                    if (!part || consumingPart) return;
                    setConsumingPart(true);
                    try {
                      await consumeRepairPart(activeTicket, part, 0, partQuantity);
                      setPartToAdd('');
                      setPartQuantity(1);
                    } finally {
                      setConsumingPart(false);
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-bold shrink-0"
                >
                  {consumingPart ? 'جاري الصرف...' : 'صرف وخصم'}
                </button>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs space-y-1">
              <div className="font-bold text-slate-500">العطل والملاحظات:</div>
              <div>{activeTicket.issue}</div>
              {activeTicket.intakeCondition && <div><span className="font-bold">حالة الجهاز عند الاستلام: </span>{activeTicket.intakeCondition}</div>}
              {!!activeTicket.receivedAccessories?.length && <div><span className="font-bold">الملحقات المستلمة: </span>{activeTicket.receivedAccessories.join('، ')}</div>}
              {activeTicket.notes && <div className="text-slate-500 pt-1">{activeTicket.notes}</div>}
            </div>
            {!!activeTicket.statusHistory?.length && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs space-y-2">
                <div className="font-bold text-slate-500">سجل مراحل التذكرة</div>
                <div className="space-y-2">
                  {[...activeTicket.statusHistory].reverse().map((event, index) => (
                    <div key={`${event.at}-${index}`} className="flex items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-1.5 last:border-0">
                      <div className="min-w-0">
                        <div className="font-bold">{REPAIR_STAGES.find((stage) => stage.id === event.to)?.label || event.to}</div>
                        <div className="text-slate-500">{event.actorName}{event.note ? ` — ${event.note}` : ''}</div>
                      </div>
                      <time className="text-slate-500 whitespace-nowrap">{new Date(event.at).toLocaleString('ar-EG')}</time>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                onClick={async () => {
                  const hasPaid = Number(activeTicket.paidAmount ?? activeTicket.deposit ?? 0) > 0;
                  const hasParts = Array.isArray(activeTicket.partsLog) && activeTicket.partsLog.length > 0;
                  if (activeTicket.status === 'delivered' || hasPaid || hasParts) {
                    pushToast(
                      'لا يمكن حذف تذكرة صيانة عليها دفعات أو قطع غيار أو تم تسليمها! قم بتعديل الحالة أو عمل تسوية.',
                      'error'
                    );
                    return;
                  }
                  const ok = window.confirm(
                    `تأكيد حذف تذكرة الصيانة ${activeTicket.ticketNo} نهائياً؟ لا يمكن التراجع عن الحذف.`
                  );
                  if (!ok) return;
                  await deleteRepair(activeTicket.id);
                  setSelected(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold"
              >
                <Trash2 className="w-4 h-4" /> حذف التذكرة
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {activeTicket.customerPhone && (
                  <a
                    href={buildWhatsAppUrl(activeTicket.customerPhone, formatWhatsAppMsg(activeTicket))}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                  >
                    <MessageCircle className="w-4 h-4" /> إرسال تحديث واتساب
                  </a>
                )}
                <button
                  onClick={() => setPrintTicket(activeTicket)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold"
                >
                  <Printer className="w-4 h-4" /> طباعة إيصال وباركود
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <InvoicePrintModal repair={printTicket} onClose={() => setPrintTicket(null)} />
    </div>
  );
}
