import React, { useMemo, useState } from 'react';
import {
  MessageSquare,
  Search,
  AlertTriangle,
  ShieldCheck,
  UserCheck,
  CheckCircle2,
  XCircle,
  RefreshCw,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';

export interface InboxMessageItem {
  id: string;
  direction: 'in' | 'out';
  type: string;
  text: string;
  status: string;
  at: string;
}

export interface InboxConversationItem {
  id: string;
  phone: string;
  contactName: string;
  status: 'open' | 'pending' | 'handoff' | 'closed';
  assignedTo: string;
  linkedCustomerId: string;
  optedIn: boolean;
  optedOut: boolean;
  urgent: boolean;
  needsReply: boolean;
  matchedUrgentKeywords: string[];
  messages: InboxMessageItem[];
}

interface WhatsAppInboxPanelProps {
  conversations: InboxConversationItem[];
  dryRun?: boolean;
  loading?: boolean;
  savingPhone?: string;
  errorMessage?: string | null;
  onRefresh?: () => void;
  onUpdateConversation?: (phone: string, patch: Partial<InboxConversationItem>) => void;
}

/**
 * Owner/Manager-gated WhatsApp Inbox panel.
 * Contains ZERO tokens, API keys, or webhook secrets — strictly consumes server-provided data.
 */
export function WhatsAppInboxPanel({
  conversations,
  dryRun = true,
  loading = false,
  savingPhone = '',
  errorMessage = null,
  onRefresh,
  onUpdateConversation,
}: WhatsAppInboxPanelProps) {
  const { isOwner, currentAppUser, customers, staff } = useStore();
  const canAccessInbox = isOwner || currentAppUser?.role === 'manager';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'pending' | 'handoff' | 'closed'>('all');
  const [selectedPhone, setSelectedPhone] = useState<string>('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      const hay = `${c.contactName} ${c.phone} ${c.assignedTo} ${c.messages.map((m) => m.text).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [conversations, search, statusFilter]);

  const selected = useMemo(
    () => filtered.find((c) => c.phone === selectedPhone) || filtered[0] || null,
    [filtered, selectedPhone]
  );

  if (!canAccessInbox) {
    return (
      <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 text-center space-y-2 text-xs text-slate-400">
        <ShieldCheck className="w-6 h-6 mx-auto text-amber-500" />
        <div className="font-black text-slate-200">صندوق وارد واتساب مخصص للمالك والمشرف فقط</div>
        <p>لا يُسمح لحساب الكاشير بالوصول إلى إعدادات أو محادثات واتساب أو التوكنات.</p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-white dark:bg-[#0c1a2e] border border-slate-200 dark:border-slate-800 overflow-hidden text-xs">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-black text-sm">
          <MessageSquare className="w-4 h-4 text-emerald-500" />
          <span>صندوق وارد واتساب الرسمي</span>
          {dryRun && (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500 text-[10px] font-black">
              وضع المحاكاة (DRY RUN)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو الرقم..."
              className="h-8 pr-8 pl-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
          >
            <option value="all">كل الحالات</option>
            <option value="open">مفتوحة</option>
            <option value="pending">قيد الانتظار</option>
            <option value="handoff">محوّلة لموظف</option>
            <option value="closed">مغلقة</option>
          </select>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="h-8 px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold inline-flex items-center gap-1 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
              title="تحديث المحادثات"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          )}
        </div>
      </div>

      {errorMessage && (
        <div className="px-4 py-2.5 bg-rose-500/10 border-b border-rose-500/30 text-rose-500 font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 min-h-[360px]">
        {/* Conversations list */}
        <div className="border-l border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[460px] overflow-y-auto">
          {loading && conversations.length === 0 ? (
            <div className="p-6 text-center text-slate-400 font-bold">جاري تحميل المحادثات...</div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-center text-slate-400 font-bold">لا توجد محادثات مطابقة حالياً</div>
          ) : (
            filtered.map((c) => {
              const active = selected?.phone === c.phone;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedPhone(c.phone)}
                  className={`w-full p-3 text-right transition space-y-1 ${
                    active ? 'bg-sky-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold truncate">{c.contactName}</span>
                    {c.urgent && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 text-[10px] font-black">
                        <AlertTriangle className="w-3 h-3" /> عاجل
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                    <span className="font-mono">{c.phone}</span>
                    <span className={c.optedOut ? 'text-rose-500 font-bold' : c.optedIn ? 'text-emerald-500 font-bold' : ''}>
                      {c.optedOut ? 'موقوف' : c.optedIn ? 'موافقة صريحة' : 'بانتظار الموافقة'}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Selected conversation detail */}
        <div className="md:col-span-2 flex flex-col">
          {!selected ? (
            <div className="flex-1 flex items-center justify-center text-slate-400 font-bold p-6">
              اختر محادثة لعرض الرسائل والإسناد والموافقة
            </div>
          ) : (
            <>
              <div className="p-3 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
                <div className="font-black text-xs ml-auto">
                  {selected.contactName} <span className="font-mono text-slate-400">({selected.phone})</span>
                </div>

                <select
                  disabled={savingPhone === selected.phone}
                  value={selected.status}
                  onChange={(e) =>
                    onUpdateConversation?.(selected.phone, {
                      status: e.target.value as InboxConversationItem['status'],
                    })
                  }
                  className="h-7 px-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-[11px]"
                  title="حالة المحادثة"
                >
                  <option value="open">مفتوحة</option>
                  <option value="pending">قيد الانتظار</option>
                  <option value="handoff">محوّلة لموظف</option>
                  <option value="closed">مغلقة</option>
                </select>

                <select
                  disabled={savingPhone === selected.phone}
                  value={selected.assignedTo}
                  onChange={(e) => onUpdateConversation?.(selected.phone, { assignedTo: e.target.value })}
                  className="h-7 px-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-[11px]"
                  title="إسناد لموظف"
                >
                  <option value="">غير مسند</option>
                  {staff.map((st) => (
                    <option key={st.id} value={st.name}>
                      {st.name}
                    </option>
                  ))}
                </select>

                <select
                  disabled={savingPhone === selected.phone}
                  value={selected.linkedCustomerId}
                  onChange={(e) => onUpdateConversation?.(selected.phone, { linkedCustomerId: e.target.value })}
                  className="h-7 px-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-[11px]"
                  title="ربط بحساب عميل"
                >
                  <option value="">ربط بعميل...</option>
                  {customers.map((cu) => (
                    <option key={cu.id} value={cu.id}>
                      {cu.name}
                    </option>
                  ))}
                </select>

                {isOwner ? (
                  <button
                    type="button"
                    disabled={savingPhone === selected.phone}
                    onClick={() => {
                      if (!selected.optedIn) {
                        const proof = window.prompt(
                          selected.optedOut
                            ? 'هذا العميل أرسل إيقاف مسبقاً! أدخل إثبات موافقته الجديدة الصريحة:'
                            : 'أدخل إثبات/مصدر موافقة العميل الصريحة (مثال: طلب في المحل / رسالة واتساب):'
                        );
                        if (!proof || !proof.trim()) return;
                        onUpdateConversation?.(selected.phone, {
                          optedIn: true,
                          consentProof: proof.trim(),
                          ...(selected.optedOut ? { overrideStop: true } : {}),
                        } as Partial<InboxConversationItem>);
                      } else {
                        onUpdateConversation?.(selected.phone, { optedIn: false });
                      }
                    }}
                    className={`h-7 px-2 rounded-lg font-bold text-[10px] inline-flex items-center gap-1 border disabled:opacity-50 ${
                      selected.optedIn
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
                        : 'bg-slate-200/70 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-400'
                    }`}
                    title="تعديل موافقة العميل (للمالك فقط مع إثبات)"
                  >
                    {selected.optedIn ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                    {selected.optedIn ? 'موافق' : 'تفعيل الموافقة'}
                  </button>
                ) : (
                  <span
                    className={`h-7 px-2 rounded-lg font-bold text-[10px] inline-flex items-center gap-1 border ${
                      selected.optedOut
                        ? 'bg-rose-500/10 border-rose-500/30 text-rose-500'
                        : selected.optedIn
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                        : 'bg-slate-200/50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-400'
                    }`}
                    title="تعديل موافقة العميل للمالك فقط"
                  >
                    {selected.optedOut ? 'موقوف (STOP)' : selected.optedIn ? 'موافقة موثّقة' : 'بانتظار موافقة المالك'}
                  </span>
                )}
              </div>

              <div className="flex-1 p-3 space-y-2 max-h-[320px] overflow-y-auto">
                {selected.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`max-w-[82%] rounded-xl px-3 py-2 space-y-1 ${
                      m.direction === 'out'
                        ? 'mr-auto bg-sky-600 text-white'
                        : 'ml-auto bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    <div className="font-bold whitespace-pre-wrap">{m.text}</div>
                    <div className="text-[10px] opacity-70 flex items-center justify-between gap-3">
                      <span className="font-mono">{m.status}</span>
                      <span>
                        {(() => {
                          const d = new Date(m.at);
                          if (Number.isNaN(d.getTime())) return m.at.slice(11, 16);
                          return new Intl.DateTimeFormat('en-GB', {
                            timeZone: 'Africa/Cairo',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false,
                          }).format(d);
                        })()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 text-[10px] text-slate-400 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-sky-500" />
                <span>أي إرسال لعميل خارج نافذة 24 ساعة يتطلب قالباً معتمداً من Meta، وكل تعديل يُسجّل في سجل التدقيق باسم المستخدم.</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
