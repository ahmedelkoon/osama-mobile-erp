/**
 * Strict Phase 1 executors for owner-approved personal AI agent proposals.
 *
 * GUARANTEES:
 * - Only runs AFTER owner explicit confirmation & atomic reservation inside agentService.
 * - Draft purchases NEVER alter inventory, supplier balances, or treasury.
 * - Price updates ONLY alter selling price (costPrice is strictly forbidden) and log before/after.
 * - WhatsApp sends strictly respect opt-in, STOP/opt-out, 24h free-text window, approved templates,
 *   and WHATSAPP_DRY_RUN=true default.
 * - Conversation meta updates strictly allow non-financial follow-up fields only (never consent override).
 */

export function createPhase1Executor({
  store,
  whatsappService,
  erpPriceWriter = null,
  now = () => Date.now(),
} = {}) {
  const isAsyncStore = Boolean(store && typeof store.runAtomic === 'function');

  const commitState = async (mutator) => {
    if (!store) return { ok: true };
    if (isAsyncStore) {
      return store.runAtomic(mutator);
    }
    const res = mutator(store.getState());
    if (res?.abort) return res;
    const saved = store.save();
    return saved?.ok ? res : { ok: false, status: 503, code: 'SAVE_FAILED', error: saved?.error || 'فشل الحفظ المحلي.' };
  };

  return async function executePhase1Record(rec) {
    if (!rec || typeof rec !== 'object') {
      return { ok: false, status: 400, code: 'INVALID_RECORD', error: 'سجل الموافقة غير صالح.' };
    }
    const payload = rec.payload && typeof rec.payload === 'object' ? rec.payload : {};
    const nowIso = new Date(now()).toISOString();

    // 1. Create Draft Purchase (ZERO effect on inventory, supplier balance, or treasury!)
    if (rec.actionType === 'create_draft_purchase') {
      const items = Array.isArray(payload.items) ? payload.items : [];
      const docRef = `DPO-${now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const expectedTotal =
        Number(payload.expectedTotal) ||
        items.reduce((s, it) => s + (Number(it?.qty) || 0) * (Number(it?.unitPrice) || 0), 0);

      const draft = {
        id: docRef,
        docRef,
        approvalId: rec.id,
        status: 'draft_pending_erp_approval',
        supplierId: String(payload.supplierId || rec.targetId || ''),
        supplierName: String(payload.supplierName || ''),
        warehouse: String(payload.warehouse || 'devices'),
        items: items.map((it) => ({
          productId: String(it?.productId || ''),
          sku: String(it?.sku || ''),
          name: String(it?.name || ''),
          qty: Math.max(0, Number(it?.qty) || 0),
          unitPrice: Math.max(0, Number(it?.unitPrice) || 0),
        })),
        expectedTotal: Math.round(expectedTotal * 100) / 100,
        notes: String(payload.notes || rec.reason || ''),
        affectsInventory: false,
        affectsSupplierBalance: false,
        affectsTreasury: false,
        requestedByAgentId: rec.requestedByAgentId,
        approvedBy: rec.decidedBy,
        createdAt: nowIso,
      };

      const saved = await commitState((working) => {
        working.agent.draftPurchases = working.agent.draftPurchases || {};
        working.agent.draftPurchases[docRef] = draft;
        return { ok: true, docRef, draft };
      });
      if (!saved?.ok) return saved;
      return {
        ok: true,
        docRef,
        draft,
        storageTarget: 'agent_state_staging',
        syncedToErp: false,
        affectsInventory: false,
        affectsAccounts: false,
      };
    }

    // 2. Update selling price (single item or bounded batch — NEVER touches costPrice!)
    if (rec.actionType === 'update_price') {
      const normalizedItems = Array.isArray(payload.items) && payload.items.length > 0
        ? payload.items.map((it) => ({
            productId: String(it?.productId || it?.sku || ''),
            oldPrice: Number(it?.oldPrice ?? rec.beforeValues?.retailPrice ?? 0),
            newPrice: Number(it?.newPrice ?? 0),
          }))
        : [
            {
              productId: String(payload.productId || payload.sku || rec.targetId || ''),
              oldPrice: Number(payload.oldPrice ?? rec.beforeValues?.retailPrice ?? 0),
              newPrice: Number(payload.newPrice ?? rec.afterValues?.retailPrice ?? 0),
            },
          ];

      if (normalizedItems.length === 0 || normalizedItems.length > 100) {
        return { ok: false, status: 400, code: 'INVALID_PRICE_ITEMS', error: 'عدد الأصناف لتعديل السعر غير صالح (1 إلى 100).' };
      }
      for (const it of normalizedItems) {
        if (!it.productId) {
          return { ok: false, status: 400, code: 'MISSING_PRODUCT_ID', error: 'معرف الصنف الثابت (productId/sku) إجباري.' };
        }
        if (!Number.isFinite(it.newPrice) || it.newPrice <= 0) {
          return { ok: false, status: 400, code: 'INVALID_SELLING_PRICE', error: `سعر البيع الجديد غير صالح للصنف ${it.productId}.` };
        }
      }

      // NEVER report executed/ok when no real server ERP price writer is connected!
      if (typeof erpPriceWriter !== 'function') {
        return {
          ok: false,
          status: 503,
          code: 'ERP_PRICE_WRITER_NOT_CONFIGURED',
          appliedLive: false,
          error: 'كاتب أسعار البيع الخادمي داخل ERP غير مفعّل بعد — لم يُطبَّق التعديل ولم يُسجَّل كمنفّذ.',
        };
      }

      const docRef = `PRC-${now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const writeRes = await erpPriceWriter(normalizedItems, rec);
      if (!writeRes?.ok) {
        return {
          ok: false,
          status: Number(writeRes?.status) || 500,
          code: writeRes?.code || 'ERP_PRICE_WRITE_FAILED',
          appliedLive: false,
          error: writeRes?.error || 'تعذر تطبيق تعديل السعر على نظام المحل.',
        };
      }

      const logEntry = {
        id: docRef,
        docRef,
        approvalId: rec.id,
        appliedLive: true,
        itemCount: normalizedItems.length,
        beforeValues: rec.beforeValues || Object.fromEntries(normalizedItems.map((i) => [i.productId, i.oldPrice])),
        afterValues: rec.afterValues || Object.fromEntries(normalizedItems.map((i) => [i.productId, i.newPrice])),
        items: normalizedItems,
        approvedBy: rec.decidedBy,
        executedAt: nowIso,
      };

      const saved = await commitState((working) => {
        working.agent.priceChangeLog = working.agent.priceChangeLog || [];
        working.agent.priceChangeLog.push(logEntry);
        return { ok: true, docRef, logEntry };
      });
      if (!saved?.ok) return saved;
      return { ok: true, docRef, appliedLive: true, itemCount: normalizedItems.length, logEntry };
    }

    // 3. Create internal task / reminder linked to customer, document, or repair ticket
    if (rec.actionType === 'create_internal_task') {
      const title = String(payload.title || rec.previewText || '').trim();
      if (!title) {
        return { ok: false, status: 400, code: 'MISSING_TASK_TITLE', error: 'عنوان المهمة أو التذكير إجباري.' };
      }
      const docRef = `TSK-${now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const task = {
        id: docRef,
        docRef,
        approvalId: rec.id,
        status: 'open',
        title: title.slice(0, 200),
        description: String(payload.description || rec.reason || '').slice(0, 1000),
        dueAt: String(payload.dueAt || ''),
        priority: String(payload.priority || 'normal'),
        assignedTo: String(payload.assignedTo || ''),
        customerId: String(payload.customerId || ''),
        linkedDocRef: String(payload.docRef || rec.targetId || ''),
        repairTicketId: String(payload.repairTicketId || ''),
        requestedByAgentId: rec.requestedByAgentId,
        approvedBy: rec.decidedBy,
        createdAt: nowIso,
      };

      const saved = await commitState((working) => {
        working.agent.tasks = working.agent.tasks || {};
        working.agent.tasks[docRef] = task;
        return { ok: true, docRef, task };
      });
      if (!saved?.ok) return saved;
      return { ok: true, docRef, task, storageTarget: 'agent_state_staging', syncedToErp: false };
    }

    // 4. Update non-financial WhatsApp follow-up metadata (NEVER opt-in override!)
    if (rec.actionType === 'update_conversation_meta') {
      if (!whatsappService) {
        return { ok: false, status: 503, code: 'WHATSAPP_UNAVAILABLE', error: 'خدمة واتساب غير متاحة حالياً.' };
      }
      const phone = String(payload.phone || rec.targetPhone || rec.targetId || '').replace(/\D+/g, '');
      if (!phone) {
        return { ok: false, status: 400, code: 'MISSING_PHONE', error: 'رقم المحادثة إجباري.' };
      }
      const patch = {};
      if (payload.status !== undefined) patch.status = payload.status;
      if (payload.assignedTo !== undefined) patch.assignedTo = payload.assignedTo;
      if (payload.needsReply !== undefined) patch.needsReply = Boolean(payload.needsReply);
      if (payload.linkedCustomerId !== undefined) patch.linkedCustomerId = payload.linkedCustomerId;

      const fn = whatsappService.updateConversationMetaAsync || whatsappService.updateConversationMeta;
      const res = await fn(phone, patch, `agent_approved:${rec.decidedBy}`);
      if (!res?.ok) return res;
      return { ok: true, docRef: `CONV-${phone}`, conversation: res.conversation };
    }

    // 5. WhatsApp single-recipient template or free-text send (consent + STOP + 24h window + dry-run!)
    if (
      rec.actionType === 'send_template' ||
      rec.actionType === 'send_text' ||
      rec.actionType === 'draft_whatsapp_reply'
    ) {
      if (!whatsappService) {
        return { ok: false, status: 503, code: 'WHATSAPP_UNAVAILABLE', error: 'خدمة واتساب غير متاحة حالياً.' };
      }
      const to = String(rec.targetPhone || payload.to || '').replace(/\D+/g, '');
      if (!to) {
        return { ok: false, status: 400, code: 'MISSING_PHONE', error: 'رقم المستلم إجباري.' };
      }
      if (rec.actionType === 'send_template') {
        const params = Array.isArray(payload.templateParams)
          ? payload.templateParams.map((p) => String(p))
          : Array.isArray(rec.templateParams)
          ? rec.templateParams.map((p) => String(p))
          : [];
        if (params.length === 0) {
          return { ok: false, status: 400, code: 'MISSING_TEMPLATE_PARAMS', error: 'معاملات القالب المبصومة مفقودة — أُوقف الإرسال.' };
        }
        return whatsappService.sendMessage({
          to,
          templateKey: rec.templateKey,
          templateParams: params,
          approvalId: rec.id,
          actor: rec.decidedBy || 'owner',
        });
      }
      const text = String(payload.text || rec.previewText || '');
      return whatsappService.sendMessage({
        to,
        text,
        approvalId: rec.id,
        actor: rec.decidedBy || 'owner',
      });
    }

    return { ok: false, status: 400, code: 'INVALID_ACTION_TYPE', error: `عملية غير مدعومة (${rec.actionType}).` };
  };
}
