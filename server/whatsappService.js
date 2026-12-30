import crypto from 'node:crypto';

/**
 * Approved WhatsApp Business Platform templates (utility category).
 * Outside the 24-hour customer service window, ONLY these templates may be sent.
 */
export const APPROVED_TEMPLATES = Object.freeze({
  order_confirmed: {
    name: 'order_confirmed_ar',
    category: 'UTILITY',
    label: 'تأكيد طلب',
    ownerPreApproved: true,
  },
  repair_ready: {
    name: 'repair_ready_ar',
    category: 'UTILITY',
    label: 'صيانة جاهزة',
    ownerPreApproved: true,
  },
  installment_reminder: {
    name: 'installment_reminder_ar',
    category: 'UTILITY',
    label: 'تذكير قسط',
    ownerPreApproved: true,
  },
  payment_confirmed: {
    name: 'payment_confirmed_ar',
    category: 'UTILITY',
    label: 'تأكيد دفع',
    ownerPreApproved: true,
  },
  invoice_followup: {
    name: 'invoice_followup_ar',
    category: 'UTILITY',
    label: 'متابعة فاتورة',
    ownerPreApproved: false,
  },
  owner_morning_report: {
    name: 'owner_morning_report_ar',
    category: 'UTILITY',
    label: 'تقرير المالك الصباحي',
    ownerPreApproved: true,
  },
  owner_evening_report: {
    name: 'owner_evening_report_ar',
    category: 'UTILITY',
    label: 'تقرير المالك المسائي',
    ownerPreApproved: true,
  },
});

export const WINDOW_24H_MS = 24 * 60 * 60 * 1000;

/**
 * Redacts common secret/token patterns so no token or API key ever leaks into logs or responses.
 */
export function redactSecrets(input, extraSecrets = []) {
  let str = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  for (const secret of extraSecrets) {
    if (secret && typeof secret === 'string' && secret.length >= 4) {
      str = str.split(secret).join('[REDACTED]');
    }
  }
  return str
    .replace(/Bearer\s+[A-Za-z0-9._\-~+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(EAA[A-Za-z0-9]{10,}|oma_[A-Za-z0-9_\-]{8,}|sk_[A-Za-z0-9_\-]{8,})\b/g, '[REDACTED]');
}

/**
 * Constant-time HMAC SHA-256 verification of Meta's X-Hub-Signature-256 header.
 */
export function verifyWebhookSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret || typeof appSecret !== 'string') return false;
  if (!signatureHeader || typeof signatureHeader !== 'string') return false;
  if (!signatureHeader.startsWith('sha256=')) return false;

  const expectedHex = crypto
    .createHmac('sha256', appSecret)
    .update(Buffer.isBuffer(rawBody) ? rawBody : String(rawBody || ''), 'utf8')
    .digest('hex');
  const providedHex = signatureHeader.slice('sha256='.length).trim().toLowerCase();

  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(providedHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies Meta GET webhook subscription challenge.
 */
export function handleWebhookVerify(query, verifyToken) {
  const mode = String(query?.['hub.mode'] || '');
  const token = String(query?.['hub.verify_token'] || '');
  const challenge = String(query?.['hub.challenge'] || '');
  if (!verifyToken) return { ok: false, status: 503, body: 'Webhook verify token not configured' };
  if (mode === 'subscribe' && token && token === verifyToken) {
    return { ok: true, status: 200, body: challenge };
  }
  return { ok: false, status: 403, body: 'Forbidden' };
}

/**
 * Checks whether a customer conversation is currently inside the 24-hour service window.
 */
export function isWithin24HourWindow(lastInboundIso, nowMs = Date.now()) {
  if (!lastInboundIso) return false;
  const t = new Date(lastInboundIso).getTime();
  if (Number.isNaN(t)) return false;
  const diff = nowMs - t;
  return diff >= 0 && diff <= WINDOW_24H_MS;
}

/**
 * Parses a Meta WhatsApp Business Platform webhook payload into normalized messages & statuses.
 */
export function normalizeWebhookPayload(payload) {
  const messages = [];
  const statuses = [];
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value || {};
      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      const contactNameByWa = new Map();
      for (const c of contacts) {
        if (c?.wa_id) {
          contactNameByWa.set(String(c.wa_id), String(c?.profile?.name || c.wa_id));
        }
      }

      if (Array.isArray(value.messages)) {
        for (const msg of value.messages) {
          const from = String(msg?.from || '').trim();
          const id = String(msg?.id || '').trim();
          if (!id || !from) continue;
          const tsSec = Number(msg?.timestamp);
          const timestampIso = Number.isFinite(tsSec)
            ? new Date(tsSec * 1000).toISOString()
            : new Date().toISOString();
          const text =
            msg?.type === 'text'
              ? String(msg?.text?.body || '')
              : msg?.type === 'button'
              ? String(msg?.button?.text || '')
              : msg?.type === 'interactive'
              ? String(
                  msg?.interactive?.button_reply?.title ||
                    msg?.interactive?.list_reply?.title ||
                    ''
                )
              : '';
          messages.push({
            id,
            from,
            contactName: contactNameByWa.get(from) || from,
            type: String(msg?.type || 'unknown'),
            text,
            timestampIso,
          });
        }
      }

      if (Array.isArray(value.statuses)) {
        for (const st of value.statuses) {
          const id = String(st?.id || '').trim();
          const status = String(st?.status || '').trim();
          if (!id || !status) continue;
          const tsSec = Number(st?.timestamp);
          statuses.push({
            messageId: id,
            status,
            recipientId: String(st?.recipient_id || ''),
            timestampIso: Number.isFinite(tsSec)
              ? new Date(tsSec * 1000).toISOString()
              : new Date().toISOString(),
            errorTitle: st?.errors?.[0]?.title ? String(st.errors[0].title) : '',
          });
        }
      }
    }
  }

  return { messages, statuses };
}

function normalizePhoneDigits(raw) {
  return String(raw || '').replace(/\D+/g, '');
}

/**
 * Creates a self-contained WhatsApp server service with:
 * - Idempotent webhook ingestion (no duplicate messages on retries)
 * - Conversation inbox state (status, assignee, linked customer, consent/opt-out)
 * - Strict 24h window enforcement & approved template gate
 * - Limited safe automation (published products, repair status, installments after phone check, handoff)
 * - Unanswered & urgent-keyword detection
 * - Secret-safe audit log & dry-run default (never sends real Meta HTTP calls in this batch)
 */
export function createWhatsAppService(options = {}) {
  const dryRun = options.dryRun !== false; // default true: never send real messages in this batch
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const maxPerMinute = Number(options.rateLimitPerMinute) > 0 ? Number(options.rateLimitPerMinute) : 30;
  const urgentKeywords = Array.isArray(options.urgentKeywords)
    ? options.urgentKeywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean)
    : ['عاجل', 'ضروري', 'مشكلة', 'شكوى', 'ضمان', 'حجز'];
  const unansweredMinutesThreshold =
    Number(options.unansweredMinutesThreshold) > 0 ? Number(options.unansweredMinutesThreshold) : 30;
  const automationEnabled = options.automationEnabled !== false;

  /** @type {Map<string, any>} */
  const seenMessageIds = new Map();
  /** @type {Map<string, any>} */
  const conversations = new Map();
  /** @type {Array<any>} */
  const auditLog = [];
  /** @type {Array<any>} */
  const sendTimestamps = [];
  /** @type {Array<any>} */
  const ownerFallbackReports = [];

  const getOrCreateConv = (phone, contactName = '') => {
    const key = normalizePhoneDigits(phone);
    let conv = conversations.get(key);
    if (!conv) {
      conv = {
        id: `conv_${key}`,
        phone: key,
        contactName: contactName || key,
        status: 'open', // open | pending | handoff | closed
        assignedTo: '',
        linkedCustomerId: '',
        optedIn: true,
        lastInboundAt: '',
        lastOutboundAt: '',
        needsReply: false,
        urgent: false,
        matchedUrgentKeywords: [],
        messages: [],
      };
      conversations.set(key, conv);
    } else if (contactName && conv.contactName === conv.phone) {
      conv.contactName = contactName;
    }
    return conv;
  };

  const logAudit = (entry) => {
    auditLog.push({
      id: `wa_audit_${auditLog.length + 1}`,
      at: new Date(nowFn()).toISOString(),
      ...entry,
      detail: redactSecrets(entry.detail || ''),
    });
  };

  const ingestWebhook = (payload) => {
    const { messages, statuses } = normalizeWebhookPayload(payload);
    let ingestedMessages = 0;
    let duplicateMessages = 0;
    let updatedStatuses = 0;

    for (const msg of messages) {
      if (seenMessageIds.has(msg.id)) {
        duplicateMessages += 1;
        continue;
      }
      seenMessageIds.set(msg.id, true);
      ingestedMessages += 1;

      const conv = getOrCreateConv(msg.from, msg.contactName);
      const lowerText = msg.text.trim().toLowerCase();

      // Opt-out / STOP handling
      if (['stop', 'إيقاف', 'ايقاف', 'الغاء الاشتراك', 'إلغاء الاشتراك'].includes(lowerText)) {
        conv.optedIn = false;
      }

      // Urgent keyword detection
      const matched = urgentKeywords.filter((kw) => lowerText.includes(kw));
      if (matched.length > 0) {
        conv.urgent = true;
        conv.matchedUrgentKeywords = Array.from(new Set([...conv.matchedUrgentKeywords, ...matched]));
      }

      conv.lastInboundAt = msg.timestampIso;
      conv.needsReply = true;
      conv.status = conv.status === 'closed' ? 'open' : conv.status;
      conv.messages.push({
        id: msg.id,
        direction: 'in',
        type: msg.type,
        text: msg.text,
        status: 'received',
        at: msg.timestampIso,
      });

      logAudit({
        action: 'webhook_inbound',
        phone: conv.phone,
        messageId: msg.id,
        detail: matched.length > 0 ? `urgent keywords: ${matched.join(', ')}` : 'received',
      });
    }

    for (const st of statuses) {
      const conv = conversations.get(normalizePhoneDigits(st.recipientId));
      if (!conv) continue;
      const target = conv.messages.find((m) => m.id === st.messageId);
      if (!target) continue;
      if (target.status !== st.status) {
        target.status = st.status;
        target.statusUpdatedAt = st.timestampIso;
        if (st.errorTitle) target.errorTitle = st.errorTitle;
        updatedStatuses += 1;
      }
    }

    return { ingestedMessages, duplicateMessages, updatedStatuses };
  };

  const evaluateLimitedAutomation = ({ phone, text, publishedProducts = [], repairs = [], installments = [] }) => {
    if (!automationEnabled) {
      return { action: 'handoff', reason: 'الأتمتة متوقفة من الإعدادات', replyText: '' };
    }
    const q = String(text || '').trim().toLowerCase();
    if (!q) {
      return { action: 'handoff', reason: 'رسالة غير نصية', replyText: '' };
    }
    if (['موظف', 'بشري', 'خدمة العملاء', 'مساعدة'].some((k) => q.includes(k))) {
      return {
        action: 'handoff',
        reason: 'طلب العميل التحدث مع موظف',
        replyText: 'تم تحويل محادثتك لأحد موظفي المحل وسيتم الرد عليك حالاً.',
      };
    }

    // 1. Repair status inquiry
    if (q.includes('صيانة') || q.includes('جهازي')) {
      const norm = normalizePhoneDigits(phone);
      const found = repairs.find((r) => normalizePhoneDigits(r.customerPhone).endsWith(norm.slice(-10)));
      if (found) {
        return {
          action: 'reply',
          reason: 'repair_status',
          replyText: `حالة جهازك (${found.deviceModel || found.ticketNo}): ${found.status}.`,
        };
      }
      return { action: 'handoff', reason: 'لم يُعثر على تذكرة صيانة مطابقة للرقم', replyText: '' };
    }

    // 2. Installment inquiry (ONLY after verifying phone matches registered customer)
    if (q.includes('قسط') || q.includes('أقساط') || q.includes('اقساط')) {
      const norm = normalizePhoneDigits(phone);
      const found = installments.find((c) => normalizePhoneDigits(c.customerPhone).endsWith(norm.slice(-10)));
      if (found) {
        return {
          action: 'reply',
          reason: 'installment_verified',
          replyText: `القسط القادم للعقد ${found.contractNo}: ${found.monthlyAmount} ج.م بتاريخ ${found.nextDueDate}.`,
        };
      }
      return { action: 'handoff', reason: 'يلزم التحقق من رقم هاتف مسجل للأقساط', replyText: '' };
    }

    // 3. Price/stock check from PUBLISHED products ONLY
    const publishedMatch = publishedProducts.find(
      (p) =>
        p.published === true &&
        p.showInStore !== false &&
        p.name &&
        q.includes(String(p.name).trim().toLowerCase())
    );
    if (publishedMatch) {
      const avail = publishedMatch.isService || Number(publishedMatch.qty) > 0 ? 'متوفر حالياً' : 'غير متوفر حالياً';
      return {
        action: 'reply',
        reason: 'published_product_lookup',
        replyText: `${publishedMatch.name}: السعر ${publishedMatch.storePrice ?? publishedMatch.retailPrice} ج.م — ${avail}.`,
      };
    }

    return { action: 'handoff', reason: 'استفسار يحتاج مراجعة موظف', replyText: '' };
  };

  const sendMessage = ({
    to,
    text = '',
    templateKey = '',
    templateParams = [],
    approved = false,
    actor = 'system',
    isOwnerReport = false,
    simulateFailure = false,
  }) => {
    const phone = normalizePhoneDigits(to);
    if (!phone) return { ok: false, error: 'رقم المستلم غير صالح' };

    const nowMs = nowFn();
    // Rate limit enforcement
    while (sendTimestamps.length > 0 && nowMs - sendTimestamps[0] > 60_000) {
      sendTimestamps.shift();
    }
    if (sendTimestamps.length >= maxPerMinute) {
      logAudit({ action: 'send_blocked_rate_limit', phone, actor, detail: 'rate limit exceeded' });
      return { ok: false, error: 'تم تجاوز الحد الأقصى للإرسال في الدقيقة' };
    }

    const conv = getOrCreateConv(phone);
    if (!isOwnerReport && !conv.optedIn) {
      logAudit({ action: 'send_blocked_opt_out', phone, actor, detail: 'customer opted out' });
      return { ok: false, error: 'العميل أوقف استقبال رسائل واتساب (Opt-out)' };
    }

    const in24h = isWithin24HourWindow(conv.lastInboundAt, nowMs);
    const templateMeta = templateKey ? APPROVED_TEMPLATES[templateKey] : null;

    if (templateKey && !templateMeta) {
      logAudit({ action: 'send_blocked_unknown_template', phone, actor, detail: templateKey });
      return { ok: false, error: 'القالب المطلوب غير معتمد' };
    }

    // Strict 24h window gate: outside 24h, free text is NEVER allowed
    if (!in24h && !templateMeta) {
      logAudit({ action: 'send_blocked_outside_24h', phone, actor, detail: 'free text outside 24h window' });
      return {
        ok: false,
        code: 'OUTSIDE_24H_WINDOW',
        error: 'خارج نافذة 24 ساعة: يُمنع إرسال نص حر ويجب استخدام قالب معتمد من Meta.',
      };
    }

    // Explicit approval gate (unless owner-pre-approved template)
    const preApproved = Boolean(templateMeta?.ownerPreApproved);
    if (!approved && !preApproved) {
      logAudit({ action: 'send_blocked_needs_approval', phone, actor, detail: templateKey || 'free_text' });
      return {
        ok: false,
        code: 'APPROVAL_REQUIRED',
        error: 'إرسال هذه الرسالة يحتاج موافقة صريحة مسجلة من المالك قبل التنفيذ.',
      };
    }

    if (simulateFailure) {
      const failId = `wa_fail_${nowMs}`;
      if (isOwnerReport) {
        ownerFallbackReports.push({
          id: failId,
          at: new Date(nowMs).toISOString(),
          templateKey,
          params: templateParams,
          reason: 'simulated_send_failure',
        });
      }
      logAudit({ action: 'send_failed_fallback', phone, actor, detail: failId });
      return { ok: false, code: 'SEND_FAILED', fallbackSaved: isOwnerReport, error: 'فشل الإرسال وحُفظت نسخة احتياطية' };
    }

    const msgId = `wamid.sim.${nowMs}.${Math.random().toString(36).slice(2, 8)}`;
    sendTimestamps.push(nowMs);
    conv.lastOutboundAt = new Date(nowMs).toISOString();
    conv.needsReply = false;
    conv.messages.push({
      id: msgId,
      direction: 'out',
      type: templateMeta ? 'template' : 'text',
      templateName: templateMeta?.name || '',
      text: templateMeta ? `[TEMPLATE:${templateMeta.name}] ${templateParams.join(' | ')}` : String(text),
      status: dryRun ? 'simulated' : 'sent',
      dryRun,
      at: conv.lastOutboundAt,
    });

    logAudit({
      action: dryRun ? 'send_simulated' : 'send_dispatched',
      phone,
      actor,
      messageId: msgId,
      detail: templateMeta ? `template:${templateMeta.name}` : 'free_text_in_24h',
    });

    return { ok: true, id: msgId, dryRun, mode: templateMeta ? 'template' : 'free_text' };
  };

  const getUnansweredConversations = (nowMs = nowFn()) => {
    const out = [];
    for (const conv of conversations.values()) {
      if (!conv.needsReply || !conv.lastInboundAt) continue;
      const waitMinutes = Math.floor((nowMs - new Date(conv.lastInboundAt).getTime()) / 60_000);
      if (waitMinutes >= unansweredMinutesThreshold) {
        out.push({
          id: conv.id,
          phone: conv.phone,
          contactName: conv.contactName,
          waitMinutes,
          urgent: conv.urgent,
          matchedUrgentKeywords: conv.matchedUrgentKeywords,
          lastInboundAt: conv.lastInboundAt,
        });
      }
    }
    return out;
  };

  return {
    dryRun,
    APPROVED_TEMPLATES,
    ingestWebhook,
    sendMessage,
    evaluateLimitedAutomation,
    getUnansweredConversations,
    getConversations: () => Array.from(conversations.values()),
    getOwnerFallbackReports: () => [...ownerFallbackReports],
    getAuditLog: () => [...auditLog],
    updateConversationMeta: (phone, patch = {}, actor = 'staff') => {
      const conv = getOrCreateConv(phone);
      if (patch.assignedTo !== undefined) conv.assignedTo = String(patch.assignedTo);
      if (patch.linkedCustomerId !== undefined) conv.linkedCustomerId = String(patch.linkedCustomerId);
      if (patch.status !== undefined) conv.status = String(patch.status);
      if (patch.optedIn !== undefined) conv.optedIn = Boolean(patch.optedIn);
      logAudit({ action: 'conversation_updated', phone: conv.phone, actor, detail: Object.keys(patch).join(',') });
      return conv;
    },
  };
}
