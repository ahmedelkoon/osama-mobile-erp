import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { auth } from '../firebase';
import { useStore } from '../context/StoreContext';
import {
  WhatsAppInboxPanel,
  type InboxConversationItem,
} from '../components/WhatsAppInboxPanel';
import { AgentApprovalsPanel } from '../components/AgentApprovalsPanel';

/**
 * Live Owner/Manager WhatsApp Inbox & Owner-Only Agent Approvals page.
 * Authenticates solely with the signed-in user's Firebase Auth ID token (ZERO API keys or tokens stored in client).
 */
export function WhatsAppInboxPage() {
  const { isOwner, currentAppUser } = useStore();
  const canAccessInbox = isOwner || currentAppUser?.role === 'manager';

  const [section, setSection] = useState<'inbox' | 'approvals'>('inbox');
  const [conversations, setConversations] = useState<InboxConversationItem[]>([]);
  const [dryRun, setDryRun] = useState(true);
  const [loading, setLoading] = useState(false);
  const [savingPhone, setSavingPhone] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fetchInbox = useCallback(async () => {
    if (!canAccessInbox) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        setErrorMessage('تعذر الحصول على جلسة الدخول للتحقق من الصلاحية.');
        return;
      }
      const resp = await fetch('/api/whatsapp/inbox', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMessage(data?.error || `تعذر تحميل صندوق الوارد (HTTP ${resp.status}).`);
        return;
      }
      setDryRun(data?.dryRun !== false);
      setConversations(Array.isArray(data?.conversations) ? data.conversations : []);
    } catch {
      setErrorMessage('تعذر الاتصال بخدمة صندوق وارد واتساب حالياً.');
    } finally {
      setLoading(false);
    }
  }, [canAccessInbox]);

  useEffect(() => {
    void fetchInbox();
  }, [fetchInbox]);

  const handleUpdateConversation = async (
    phone: string,
    patch: Partial<InboxConversationItem>
  ) => {
    if (!canAccessInbox) return;
    setSavingPhone(phone);
    setErrorMessage(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        setErrorMessage('جلسة الدخول غير صالحة — يرجى إعادة تسجيل الدخول.');
        return;
      }
      const resp = await fetch(`/api/whatsapp/conversations/${encodeURIComponent(phone)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(patch),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMessage(data?.error || `تعذر حفظ التعديل (HTTP ${resp.status}).`);
        return;
      }
      if (data?.conversation) {
        setConversations((prev) =>
          prev.map((c) => (c.phone === phone ? data.conversation : c))
        );
      }
    } catch {
      setErrorMessage('تعذر الاتصال بالخادم لتحديث المحادثة.');
    } finally {
      setSavingPhone('');
    }
  };

  if (!canAccessInbox) {
    return (
      <div className="p-8 max-w-lg mx-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2 text-xs text-slate-600 dark:text-slate-400">
        <ShieldCheck className="w-7 h-7 mx-auto text-amber-500" />
        <div className="font-black text-sm text-slate-900 dark:text-slate-100">
          صندوق وارد واتساب مخصص للمالك والمشرف فقط
        </div>
        <p>تم حجب هذا القسم عن حسابات الكاشير والفنيين لحماية خصوصية العملاء.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {isOwner && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSection('inbox')}
            className={`px-4 py-2 rounded-xl text-xs font-black border transition ${
              section === 'inbox'
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            صندوق وارد واتساب
          </button>
          <button
            type="button"
            onClick={() => setSection('approvals')}
            className={`px-4 py-2 rounded-xl text-xs font-black border transition ${
              section === 'approvals'
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            طلبات موافقة الوكيل (للمالك فقط)
          </button>
        </div>
      )}

      {isOwner && section === 'approvals' ? (
        <AgentApprovalsPanel />
      ) : (
        <WhatsAppInboxPanel
          conversations={conversations}
          dryRun={dryRun}
          loading={loading}
          savingPhone={savingPhone}
          errorMessage={errorMessage}
          onRefresh={() => void fetchInbox()}
          onUpdateConversation={(phone, patch) => void handleUpdateConversation(phone, patch)}
        />
      )}
    </div>
  );
}
