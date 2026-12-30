import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { auth } from '../firebase';

interface ApprovalItem {
  id: string;
  requestedByAgentId: string;
  requestedByName: string;
  actionType: string;
  targetType?: string;
  targetId?: string;
  targetPhone?: string;
  templateKey?: string;
  proposalFingerprint?: string;
  previewText?: string;
  impactSummary?: string;
  impact?: Record<string, unknown>;
  beforeValues?: Record<string, unknown> | null;
  afterValues?: Record<string, unknown> | null;
  reason?: string;
  dataSource?: string;
  expiresAt?: string;
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'expired' | 'failed';
  requestedAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  executionResult?: string;
  resultDocRef?: string;
}

interface AgentItem {
  id: string;
  name: string;
  role: string;
  scopes: string[];
  active: boolean;
  createdAt: string;
  revokedAt?: string;
}

interface NotificationItem {
  id: string;
  at: string;
  type: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  approvalId?: string;
  docRef?: string;
}

const ACTION_LABELS: Record<string, string> = {
  create_draft_purchase: 'إنشاء مسودة شراء',
  update_price: 'تعديل سعر بيع',
  send_template: 'إرسال قالب واتساب معتمد',
  send_text: 'إرسال رد واتساب (24 ساعة)',
  draft_whatsapp_reply: 'تجهيز رد واتساب',
  create_internal_task: 'إنشاء مهمة / تذكير داخلي',
  update_conversation_meta: 'تحديث متابعة محادثة',
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: 'بانتظار التأكيد', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' },
  approved: { label: 'موافق عليه', cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30' },
  executed: { label: 'تم التنفيذ', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' },
  rejected: { label: 'مرفوض', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30' },
  expired: { label: 'منتهي الصلاحية', cls: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30' },
  failed: { label: 'فشل التنفيذ', cls: 'bg-rose-600/20 text-rose-700 dark:text-rose-300 border-rose-500/40' },
};

function formatCairoTime(iso?: string) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function renderKeyValueObject(obj?: Record<string, unknown> | null) {
  if (!obj || Object.keys(obj).length === 0) return <span className="text-slate-400">—</span>;
  return (
    <div className="space-y-0.5 text-[11px] font-mono tabular-nums">
      {Object.entries(obj).map(([k, v]) => (
        <div key={k} className="flex items-center justify-between gap-2">
          <span className="text-slate-500 dark:text-slate-400">{k}:</span>
          <span className="font-bold text-slate-900 dark:text-slate-100 break-all">
            {typeof v === 'object' ? JSON.stringify(v) : String(v)}
          </span>
        </div>
      ))}
    </div>
  );
}

export function AgentApprovalsPanel() {
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [dryRun, setDryRun] = useState(true);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [confirmingApprove, setConfirmingApprove] = useState<ApprovalItem | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'executed' | 'rejected'>('pending');

  const fetchOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        setErrorMsg('تعذر الحصول على جلسة دخول المالك.');
        return;
      }
      const resp = await fetch('/api/agent/owner/overview', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data?.error || `تعذر تحميل طلبات موافقة الوكيل (HTTP ${resp.status}).`);
        return;
      }
      setDryRun(data?.dryRun !== false);
      setApprovals(Array.isArray(data?.approvals) ? data.approvals : []);
      setAgents(Array.isArray(data?.agents) ? data.agents : []);
      setNotifications(Array.isArray(data?.notifications) ? data.notifications : []);
    } catch {
      setErrorMsg('تعذر الاتصال بخادم الوكيل حالياً.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const handleDecision = async (approval: ApprovalItem, decision: 'approve' | 'reject') => {
    setBusyId(approval.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        setErrorMsg('جلسة الدخول غير صالحة — يرجى إعادة تسجيل الدخول.');
        return;
      }
      const resp = await fetch(`/api/agent/owner/approvals/${encodeURIComponent(approval.id)}/decide`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          decision,
          note: decisionNote.trim(),
          execute: decision === 'approve',
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data?.error || `تعذر تسجيل القرار (HTTP ${resp.status}).`);
        return;
      }
      setConfirmingApprove(null);
      setDecisionNote('');
      setStatusMsg(
        decision === 'approve'
          ? `تم تأكيد وتنفيذ الطلب ${approval.id}${data?.result?.docRef ? ` (مرجع: ${data.result.docRef})` : ''}.`
          : `تم رفض الطلب ${approval.id} نهائياً دون أي تنفيذ.`
      );
      await fetchOverview();
    } catch {
      setErrorMsg('حدث خطأ أثناء الاتصال بالخادم — تحقق من سجل التدقيق قبل إعادة المحاولة.');
    } finally {
      setBusyId('');
    }
  };

  const handleRevokeAgent = async (agent: AgentItem) => {
    if (!window.confirm(`تأكيد الإلغاء الفوري لمفتاح الوكيل "${agent.name}"؟ ستتوقف القراءة والطلبات فوراً.`)) return;
    setBusyId(agent.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const resp = await fetch(`/api/agent/owner/keys/${encodeURIComponent(agent.id)}/revoke`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data?.error || 'تعذر إلغاء مفتاح الوكيل.');
        return;
      }
      setStatusMsg(`تم إيقاف مفتاح الوكيل "${agent.name}" فوراً.`);
      await fetchOverview();
    } finally {
      setBusyId('');
    }
  };

  const pendingCount = approvals.filter((a) => a.status === 'pending').length;
  const filteredApprovals = approvals.filter((a) => {
    if (filterStatus === 'all') return true;
    return a.status === filterStatus;
  });

  return (
    <div dir="rtl" className="space-y-4 text-xs">
      {/* Header */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-blue-600/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <span>طلبات موافقة الوكيل الذكي</span>
              {pendingCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[11px] font-black tabular-nums">
                  {pendingCount} معلق
                </span>
              )}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              للمالك فقط — لا تُنفذ أي كتابة أو إرسال دون تأكيدك الصريح على العملية نفسها وبصمتها.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${
              dryRun
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
            }`}
          >
            {dryRun ? 'وضع المحاكاة (DRY_RUN)' : 'إرسال فعلي مفعّل'}
          </span>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-bold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {([
          ['pending', `المعلقة (${pendingCount})`],
          ['executed', 'المنفذة'],
          ['rejected', 'المرفوضة'],
          ['all', `الكل (${approvals.length})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilterStatus(key)}
            className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition ${
              filterStatus === key
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Proposals List */}
      <div className="space-y-3">
        {filteredApprovals.length === 0 ? (
          <div className="p-8 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-center text-slate-400 font-bold">
            لا توجد طلبات موافقة ضمن هذا التصنيف حالياً.
          </div>
        ) : (
          filteredApprovals.map((apr) => {
            const st = STATUS_BADGE[apr.status] || STATUS_BADGE.pending;
            const actionLabel = ACTION_LABELS[apr.actionType] || apr.actionType;
            return (
              <div
                key={apr.id}
                className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-black text-sm text-slate-900 dark:text-white">{actionLabel}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold border ${st.cls}`}>
                        {st.label}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>الوكيل: <strong>{apr.requestedByName}</strong></span>
                      {apr.targetId && <span>الهدف: <strong className="font-mono">{apr.targetId}</strong></span>}
                      {apr.targetPhone && <span>الهاتف: <strong className="font-mono" dir="ltr">{apr.targetPhone}</strong></span>}
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" /> ينتهي: {formatCairoTime(apr.expiresAt)}
                      </span>
                    </div>
                  </div>
                  {apr.proposalFingerprint && (
                    <span
                      className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-500"
                      title="بصمة المحتوى الكاملة SHA-256"
                    >
                      #{apr.proposalFingerprint.slice(0, 10)}
                    </span>
                  )}
                </div>

                {apr.previewText && (
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 font-bold text-slate-800 dark:text-slate-100">
                    {apr.previewText}
                  </div>
                )}

                {(apr.beforeValues || apr.afterValues) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="p-2.5 rounded-xl bg-rose-500/5 border border-rose-500/20 space-y-1">
                      <div className="text-[11px] font-black text-rose-600 dark:text-rose-400">قبل التنفيذ</div>
                      {renderKeyValueObject(apr.beforeValues)}
                    </div>
                    <div className="p-2.5 rounded-xl bg-emerald-500/5 border border-emerald-500/20 space-y-1">
                      <div className="text-[11px] font-black text-emerald-600 dark:text-emerald-400">بعد التنفيذ</div>
                      {renderKeyValueObject(apr.afterValues)}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {apr.impactSummary && <span>الأثر: <strong className="text-slate-800 dark:text-slate-200">{apr.impactSummary}</strong></span>}
                  {apr.reason && <span>السبب: <strong className="text-slate-800 dark:text-slate-200">{apr.reason}</strong></span>}
                  {apr.dataSource && <span>المصدر: <strong className="font-mono">{apr.dataSource}</strong></span>}
                  {apr.resultDocRef && <span>مرجع التنفيذ: <strong className="font-mono text-emerald-600 dark:text-emerald-400">{apr.resultDocRef}</strong></span>}
                </div>

                {apr.status === 'pending' && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      disabled={busyId === apr.id}
                      onClick={() => setConfirmingApprove(apr)}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>قبول وتنفيذ</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === apr.id}
                      onClick={() => void handleDecision(apr, 'reject')}
                      className="px-4 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 font-black inline-flex items-center gap-1.5"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>رفض مباشر</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Grid: Agent Keys (Immediate Revocation) + Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-2.5">
          <h3 className="font-black text-sm flex items-center gap-1.5">
            <Bot className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>هويات ومفاتيح الوكلاء ({agents.length})</span>
          </h3>
          {agents.length === 0 ? (
            <p className="text-[11px] text-slate-400">لم يتم تسجيل أي وكيل بعد.</p>
          ) : (
            <div className="space-y-2">
              {agents.map((ag) => (
                <div
                  key={ag.id}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-black text-xs">{ag.name}</div>
                    <div className="text-[11px] text-slate-500">
                      النطاقات: {ag.scopes.join('، ')}
                    </div>
                  </div>
                  {ag.active ? (
                    <button
                      type="button"
                      disabled={busyId === ag.id}
                      onClick={() => void handleRevokeAgent(ag)}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-black"
                    >
                      إلغاء المفتاح فوراً
                    </button>
                  ) : (
                    <span className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-500 text-[11px] font-bold">
                      موقوف
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-2.5">
          <h3 className="font-black text-sm flex items-center gap-1.5">
            <Bell className="w-4 h-4 text-amber-500" />
            <span>إشعارات الوكيل ({notifications.length})</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            القناة الحالية في مرحلة الاختبار: داخل لوحة المالك فقط. كما تُحفظ مسودات الشراء والمهام حالياً داخل حالة الوكيل المعزولة (<code className="font-mono">agent_state_staging</code>) إلى حين تفعيل محوّل الكتابة السحابي داخل ERP.
          </p>
          {notifications.length === 0 ? (
            <p className="text-[11px] text-slate-400">لا توجد إشعارات بعد.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {notifications.slice(0, 20).map((n) => (
                <div
                  key={n.id}
                  className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-[11px]">{n.title}</span>
                    <span className="text-[10px] text-slate-400 font-mono">{formatCairoTime(n.at)}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Final Confirmation Modal */}
      {confirmingApprove && (
        <div
          className="fixed inset-0 z-[80] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3"
          onClick={() => setConfirmingApprove(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center gap-2 font-black text-sm text-amber-600 dark:text-amber-400">
              <ShieldAlert className="w-5 h-5" />
              <span>تأكيد نهائي قبل التنفيذ</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              هل تؤكد تنفيذ عملية <strong>{ACTION_LABELS[confirmingApprove.actionType] || confirmingApprove.actionType}</strong> على الهدف{' '}
              <strong className="font-mono">{confirmingApprove.targetId || confirmingApprove.targetPhone || 'المحدد'}</strong>؟
              {confirmingApprove.impactSummary && (
                <span className="block mt-1 font-bold text-slate-900 dark:text-white">
                  الأثر: {confirmingApprove.impactSummary}
                </span>
              )}
            </p>
            <textarea
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              rows={2}
              placeholder="ملاحظة اختيارية تُسجل في سجل التدقيق..."
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmingApprove(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busyId === confirmingApprove.id}
                onClick={() => void handleDecision(confirmingApprove, 'approve')}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black"
              >
                {busyId === confirmingApprove.id ? 'جاري التنفيذ...' : 'نعم، تأكيد وتنفيذ'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
