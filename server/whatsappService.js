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
    ownerPreApproved: false,
    essentialService: true,
  },
  repair_ready: {
    name: 'repair_ready_ar',
    category: 'UTILITY',
    label: 'صيانة جاهزة',
    ownerPreApproved: false,
    essentialService: true,
  },
  installment_reminder: {
    name: 'installment_reminder_ar',
    category: 'UTILITY',
    label: 'تذكير قسط',
    ownerPreApproved: false,
    essentialService: true,
  },
  payment_confirmed: {
    name: 'payment_confirmed_ar',
    category: 'UTILITY',
    label: 'تأكيد دفع',
    ownerPreApproved: false,
    essentialService: true,
  },
  invoice_followup: {
    name: 'invoice_followup_ar',
    category: 'MARKETING',
    label: 'متابعة فاتورة / عرض',
    ownerPreApproved: false,
    essentialService: false,
  },
  owner_morning_report: {
    name: 'owner_morning_report_ar',
    category: 'UTILITY',
    label: 'تقرير المالك الصباحي',
    ownerPreApproved: false,
    essentialService: true,
  },
  owner_evening_report: {
    name: 'owner_evening_report_ar',
    category: 'UTILITY',
    label: 'تقرير المالك المسائي',
    ownerPreApproved: false,
    essentialService: true,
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
  const hA = crypto.createHash('sha256').update(token, 'utf8').digest();
  const hB = crypto.createHash('sha256').update(String(verifyToken), 'utf8').digest();
  if (mode === 'subscribe' && token && crypto.timingSafeEqual(hA, hB)) {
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

export const MAX_MESSAGE_TEXT_LEN = 5000;
const TRUNCATION_SUFFIX = '… [مقتطع]';

function clampText(value, maxLen = MAX_MESSAGE_TEXT_LEN) {
  const str = String(value ?? '');
  if (str.length <= maxLen) return str;
  if (maxLen <= TRUNCATION_SUFFIX.length) return str.slice(0, maxLen);
  return str.slice(0, maxLen - TRUNCATION_SUFFIX.length) + TRUNCATION_SUFFIX;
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
          contactNameByWa.set(
            String(c.wa_id).slice(0, 40),
            clampText(c?.profile?.name || c.wa_id, 200)
          );
        }
      }

      if (Array.isArray(value.messages)) {
        for (const msg of value.messages) {
          const from = String(msg?.from || '').trim().slice(0, 40);
          const id = String(msg?.id || '').trim().slice(0, 256);
          if (!id || !from) continue;
          const tsSec = Number(msg?.timestamp);
          const timestampIso = Number.isFinite(tsSec)
            ? new Date(tsSec * 1000).toISOString()
            : new Date().toISOString();
          const rawText =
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
            contactName: clampText(contactNameByWa.get(from) || from, 200),
            type: String(msg?.type || 'unknown').slice(0, 40),
            text: clampText(rawText, MAX_MESSAGE_TEXT_LEN),
            timestampIso,
          });
        }
      }

      if (Array.isArray(value.statuses)) {
        for (const st of value.statuses) {
          const id = String(st?.id || '').trim().slice(0, 256);
          const status = String(st?.status || '').trim().slice(0, 40);
          if (!id || !status) continue;
          const tsSec = Number(st?.timestamp);
          statuses.push({
            messageId: id,
            status,
            recipientId: String(st?.recipient_id || '').slice(0, 40),
            timestampIso: Number.isFinite(tsSec)
              ? new Date(tsSec * 1000).toISOString()
              : new Date().toISOString(),
            errorTitle: st?.errors?.[0]?.title ? clampText(st.errors[0].title, 300) : '',
          });
        }
      }
    }
  }

  return { messages, statuses };
}

export function normalizePhoneDigits(raw) {
  let digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^01[0125]\d{8}$/.test(digits)) return `2${digits}`;
  if (/^1[0125]\d{8}$/.test(digits)) return `20${digits}`;
  return digits;
}

/**
 * Sanitizes template body parameters for Meta Cloud API:
 * replaces \r, \n, \t with spaces, collapses 5+ consecutive spaces, trims, caps at 1024 chars,
 * and replaces empty strings with '-' to prevent Graph error 132018 / 131009.
 */
export function sanitizeMetaTemplateParam(raw) {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {5,}/g, '    ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, 1024);
  return cleaned || '-';
}

/**
 * Production-grade WhatsApp Business Platform server service:
 * - Persistent storage via optional `store` (survives restarts cleanly)
 * - Real Meta Graph API dispatch when `dryRun === false` (never fakes a Meta message ID on live mode)
 * - Strict customer consent: starts UNCONFIRMED (`optedIn: false`); explicit opt-in required for non-essential templates; STOP sets `optedOut: true` blocking ALL messages
 * - Verifiable owner approval record (`approvalVerifier`) rather than trusting caller booleans
 * - Report & alert deduplication surviving restarts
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
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  const apiVersion = options.apiVersion || 'v21.0';
  const phoneNumberId = options.phoneNumberId || '';
  const accessToken = options.accessToken || '';
  const approvalVerifier = typeof options.approvalVerifier === 'function' ? options.approvalVerifier : null;
  const approvalConsumer = typeof options.approvalConsumer === 'function' ? options.approvalConsumer : null;
  const approvalReleaser = typeof options.approvalReleaser === 'function' ? options.approvalReleaser : null;
  const store = options.store || null;

  const extraSecrets = [accessToken].filter(Boolean);
  let backing = store
    ? store.getState().whatsapp
    : {
        seenMessageIds: [],
        conversations: {},
        auditLog: [],
        ownerFallbackReports: [],
        sentReports: {},
        sentAlerts: {},
        ownerApprovedTemplates: {},
        sendTimestamps: [],
      };

  let seenMessageIds = new Set(backing.seenMessageIds || []);
  let conversations = backing.conversations || {};
  let auditLog = backing.auditLog || [];
  let ownerFallbackReports = backing.ownerFallbackReports || [];
  let sentReports = backing.sentReports || {};
  let sentAlerts = backing.sentAlerts || {};
  let ownerApprovedTemplates = backing.ownerApprovedTemplates || {};
  let sendTimestamps = Array.isArray(backing.sendTimestamps) ? [...backing.sendTimestamps] : [];
  const inFlightReportKeys = new Set();
  const inFlightApprovalIds = new Set();

  const reload = () => {
    if (!store) return;
    backing = store.getState().whatsapp;
    seenMessageIds = new Set(backing.seenMessageIds || []);
    conversations = backing.conversations || {};
    auditLog = backing.auditLog || [];
    ownerFallbackReports = backing.ownerFallbackReports || [];
    sentReports = backing.sentReports || {};
    sentAlerts = backing.sentAlerts || {};
    ownerApprovedTemplates = backing.ownerApprovedTemplates || {};
    sendTimestamps = Array.isArray(backing.sendTimestamps) ? [...backing.sendTimestamps] : [];
  };

  const isAsyncStore = Boolean(store && typeof store.runAtomic === 'function');

  const flush = () => {
    if (!store) return { ok: true };
    if (isAsyncStore) {
      return {
        ok: false,
        code: 'ASYNC_STORE_REQUIRES_AWAIT',
        error: 'المخزن السحابي غير متزامن — يجب انتظار الالتزام عبر runAtomic.',
      };
    }
    backing.seenMessageIds = Array.from(seenMessageIds);
    backing.conversations = conversations;
    backing.auditLog = auditLog;
    backing.ownerFallbackReports = ownerFallbackReports;
    backing.sentReports = sentReports;
    backing.sentAlerts = sentAlerts;
    backing.ownerApprovedTemplates = ownerApprovedTemplates;
    backing.sendTimestamps = sendTimestamps;
    const res = store.save();
    if (!res || typeof res.then === 'function') {
      console.error('[WA_STORE_SAVE_FAILED]', 'Unexpected async store.save() inside sync flush()');
      return {
        ok: false,
        code: 'ASYNC_STORE_REQUIRES_AWAIT',
        error: 'المخزن السحابي غير متزامن — تعذر التأكد من الحفظ متزامناً.',
      };
    }
    if (!res.ok) {
      console.error('[WA_STORE_SAVE_FAILED]', res.error);
    }
    return res;
  };

  const getOrCreateConv = (phone, contactName = '') => {
    const key = normalizePhoneDigits(phone).slice(0, 40);
    let conv = conversations[key];
    if (!conv) {
      conv = {
        id: `conv_${key}`,
        phone: key,
        contactName: clampText(contactName || key, 200),
        status: 'open', // open | pending | handoff | closed
        assignedTo: '',
        linkedCustomerId: '',
        // Strict consent default: NOT opted in until explicitly confirmed
        optedIn: false,
        optedOut: false,
        consentUpdatedAt: '',
        consentActor: '',
        lastInboundAt: '',
        lastOutboundAt: '',
        needsReply: false,
        urgent: false,
        matchedUrgentKeywords: [],
        messages: [],
      };
      conversations[key] = conv;
    } else if (contactName && conv.contactName === conv.phone) {
      conv.contactName = clampText(contactName, 200);
    }
    return conv;
  };

  const logAudit = (entry) => {
    const cleanDetail = redactSecrets(entry.detail || '', extraSecrets);
    auditLog.push({
      id: `wa_audit_${auditLog.length + 1}`,
      at: new Date(nowFn()).toISOString(),
      ...entry,
      detail: clampText(cleanDetail, 2000),
    });
  };

  const recordConsent = (phone, optedIn, actor = 'owner') => {
    const conv = getOrCreateConv(phone);
    conv.optedIn = Boolean(optedIn);
    conv.optedOut = !optedIn;
    conv.consentUpdatedAt = new Date(nowFn()).toISOString();
    conv.consentActor = String(actor);
    logAudit({
      action: optedIn ? 'consent_granted' : 'consent_revoked',
      phone: conv.phone,
      actor,
      detail: optedIn ? 'explicit opt-in recorded' : 'opt-out recorded',
    });
    flush();
    return conv;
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
      seenMessageIds.add(msg.id);
      ingestedMessages += 1;

      const conv = getOrCreateConv(msg.from, msg.contactName);
      const lowerText = msg.text.trim().toLowerCase();

      // Opt-out / STOP handling immediately revokes consent and blocks ALL messages
      if (['stop', 'إيقاف', 'ايقاف', 'الغاء الاشتراك', 'إلغاء الاشتراك'].includes(lowerText)) {
        conv.optedIn = false;
        conv.optedOut = true;
        conv.consentUpdatedAt = new Date(nowFn()).toISOString();
        conv.consentActor = 'customer_stop';
      }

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
      const conv = conversations[normalizePhoneDigits(st.recipientId)];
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

    flush();
    return { ingestedMessages, duplicateMessages, updatedStatuses };
  };

  const evaluateLimitedAutomation = ({ phone, text, publishedProducts = [], repairs = [], installments = [] }) => {
    if (!automationEnabled) {
      return { action: 'handoff', reason: 'الأتمتة متوقفة من الإعدادات', replyText: '' };
    }
    const q = String(text || '').trim().toLowerCase();
    if (!q) return { action: 'handoff', reason: 'رسالة غير نصية', replyText: '' };
    if (['موظف', 'بشري', 'خدمة العملاء', 'مساعدة'].some((k) => q.includes(k))) {
      return {
        action: 'handoff',
        reason: 'طلب العميل التحدث مع موظف',
        replyText: 'تم تحويل محادثتك لأحد موظفي المحل وسيتم الرد عليك حالاً.',
      };
    }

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

    const publishedMatch = publishedProducts.find(
      (p) => p.published === true && p.showInStore !== false && p.name && q.includes(String(p.name).trim().toLowerCase())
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

  /**
   * Honest WhatsApp send:
   * - Enforces rate limits, opt-out, explicit consent (non-essential/marketing), 24h window, and verifiable owner approval
   * - In `dryRun === true`: records `status: 'simulated'` (never claims real Meta delivery)
   * - In `dryRun === false`: dispatches to Meta Graph API and requires a real `wamid` returned by Meta; failures stay `failed` and are NEVER marked sent!
   */
  const sendMessage = async ({
    to,
    text = '',
    templateKey = '',
    templateParams = [],
    approvalId = '',
    actor = 'system',
    isOwnerReport = false,
    reportDedupKey = '',
    simulateFailure = false,
  }) => {
    if (store && typeof store.isDegraded === 'function' && store.isDegraded()) {
      return {
        ok: false,
        status: 503,
        code: 'STORE_DEGRADED',
        retryable: true,
        error: 'تم إيقاف الإرسال مؤقتاً بسبب تدهور أو فشل حفظ الحالة — أعد المحاولة بعد التعافي.',
      };
    }

    const phone = normalizePhoneDigits(to);
    if (!phone) return { ok: false, error: 'رقم المستلم غير صالح' };

    if (reportDedupKey && (sentReports[reportDedupKey] || inFlightReportKeys.has(reportDedupKey))) {
      logAudit({ action: 'report_dedup_skipped', phone, actor, detail: reportDedupKey });
      flush();
      return { ok: false, code: 'ALREADY_SENT', error: 'تم إرسال هذا التقرير مسبقاً أو يجري إرساله الآن.' };
    }
    if (approvalId && inFlightApprovalIds.has(approvalId)) {
      logAudit({ action: 'send_blocked_in_flight_approval', phone, actor, detail: approvalId });
      flush();
      return { ok: false, code: 'APPROVAL_IN_FLIGHT', error: 'هذه الموافقة قيد التنفيذ حالياً — يُمنع التكرار المتزامن.' };
    }

    const nowMs = nowFn();
    while (sendTimestamps.length > 0 && nowMs - sendTimestamps[0] > 60_000) {
      sendTimestamps.shift();
    }
    if (sendTimestamps.length >= maxPerMinute) {
      logAudit({ action: 'send_blocked_rate_limit', phone, actor, detail: 'rate limit exceeded' });
      flush();
      return { ok: false, code: 'RATE_LIMITED', error: 'تم تجاوز الحد الأقصى للإرسال في الدقيقة' };
    }

    const conv = getOrCreateConv(phone);
    if (!isOwnerReport && conv.optedOut) {
      logAudit({ action: 'send_blocked_opt_out', phone, actor, detail: 'customer opted out' });
      flush();
      return { ok: false, code: 'OPTED_OUT', error: 'العميل أوقف استقبال رسائل واتساب (STOP / Opt-out)' };
    }

    const in24h = isWithin24HourWindow(conv.lastInboundAt, nowMs);
    const templateMeta = templateKey ? APPROVED_TEMPLATES[templateKey] : null;
    if (templateKey && !templateMeta) {
      logAudit({ action: 'send_blocked_unknown_template', phone, actor, detail: templateKey });
      flush();
      return { ok: false, code: 'UNKNOWN_TEMPLATE', error: 'القالب المطلوب غير معتمد' };
    }

    // Strict consent gate: ALL non-owner-report templates require EXPLICIT recorded opt-in from customer
    if (!isOwnerReport && templateMeta && !conv.optedIn) {
      logAudit({ action: 'send_blocked_no_consent', phone, actor, detail: templateKey });
      flush();
      return {
        ok: false,
        code: 'CONSENT_REQUIRED',
        error: 'لا يمكن إرسال قالب لعميل بدون موافقة صريحة مسجلة منه أولاً.',
      };
    }

    // Strict 24h window gate
    if (!in24h && !templateMeta) {
      logAudit({ action: 'send_blocked_outside_24h', phone, actor, detail: 'free text outside 24h window' });
      flush();
      return {
        ok: false,
        code: 'OUTSIDE_24H_WINDOW',
        error: 'خارج نافذة 24 ساعة: يُمنع إرسال نص حر ويجب استخدام قالب معتمد من Meta.',
      };
    }

    // Verifiable owner approval record OR explicit recorded owner template pre-approval
    const preApproved = Boolean(templateKey && ownerApprovedTemplates[templateKey]?.approved === true);
    let approvalOk = preApproved;
    if (!approvalOk && approvalId && approvalVerifier) {
      approvalOk = Boolean(
        approvalVerifier(approvalId, {
          actionType: templateMeta ? 'send_template' : 'send_text',
          phone,
          templateKey: templateMeta ? templateKey : '',
          isTemplate: Boolean(templateMeta),
          templateParams: templateMeta ? templateParams.map((p) => String(p)) : [],
          content: templateMeta ? undefined : String(text),
        })
      );
    }
    if (!approvalOk) {
      logAudit({ action: 'send_blocked_needs_approval', phone, actor, detail: templateKey || 'free_text' });
      flush();
      return {
        ok: false,
        code: 'APPROVAL_REQUIRED',
        error: 'إرسال هذه الرسالة يحتاج سجل موافقة مالك موثّق وقابل للتحقق قبل التنفيذ.',
      };
    }

    if (reportDedupKey) inFlightReportKeys.add(reportDedupKey);
    if (!preApproved && approvalId) inFlightApprovalIds.add(approvalId);
    // Reserve rate-limit slot synchronously BEFORE any await so concurrent sends cannot bypass maxPerMinute.
    // Policy: failed/rejected attempts after slot reservation stay counted for 60s so retries cannot exceed the cap.
    const prevTimestamps = [...sendTimestamps];
    sendTimestamps.push(nowMs);
    const safeFallbackParams = Array.isArray(templateParams)
      ? templateParams.slice(0, 50).map((p) => clampText(String(p ?? ''), 1000))
      : [];
    const hadPriorReport = Boolean(reportDedupKey && sentReports[reportDedupKey]);
    let reservedApproval = false;

    const releaseReportReservation = () => {
      if (reportDedupKey && !hadPriorReport && sentReports[reportDedupKey]?.status === 'reserved') {
        delete sentReports[reportDedupKey];
      }
    };

    try {
      // Write-ahead atomic reservation BEFORE calling Meta so crashes/restarts/multi-instance races NEVER duplicate sends.
      // Re-verify ALL dynamic policy gates (consent, STOP, 24h window, template approval, owner approval) from FRESH remote state!
      if (store && typeof store.runAtomic === 'function') {
        const atomicRes = await store.runAtomic((working) => {
          const wa = working.whatsapp;
          const ag = working.agent;
          wa.sendTimestamps = (Array.isArray(wa.sendTimestamps) ? wa.sendTimestamps : []).filter(
            (t) => nowMs - t <= 60_000
          );
          if (reportDedupKey && wa.sentReports?.[reportDedupKey]) {
            return { abort: true, ok: false, code: 'ALREADY_SENT', error: 'تم إرسال هذا التقرير مسبقاً أو يجري إرساله الآن.' };
          }
          const remoteConv = wa.conversations?.[phone] || null;
          if (!isOwnerReport && remoteConv?.optedOut) {
            return { abort: true, ok: false, code: 'OPTED_OUT', error: 'العميل أوقف استقبال رسائل واتساب (STOP / Opt-out).' };
          }
          if (!isOwnerReport && templateMeta && !remoteConv?.optedIn) {
            return { abort: true, ok: false, code: 'CONSENT_REQUIRED', error: 'تم سحب موافقة العميل أو لم تُسجّل بعد.' };
          }
          if (!templateMeta && !isWithin24HourWindow(remoteConv?.lastInboundAt, nowMs)) {
            return { abort: true, ok: false, code: 'OUTSIDE_24H_WINDOW', error: 'خارج نافذة 24 ساعة: يجب استخدام قالب معتمد من Meta.' };
          }
          const remotePreApproved = Boolean(templateKey && wa.ownerApprovedTemplates?.[templateKey]?.approved === true);
          let usedRemoteApproval = false;
          if (!remotePreApproved) {
            const apr = approvalId ? ag.approvals?.[approvalId] : null;
            const expectedAction = templateMeta ? 'send_template' : 'send_text';
            const bindingOk = Boolean(
              apr &&
                apr.actionType === expectedAction &&
                normalizePhoneDigits(apr.targetPhone) === phone &&
                (!templateMeta || apr.templateKey === templateKey)
            );
            if (!apr || apr.status !== 'approved' || !apr.decidedBy || apr.consumedAt || !bindingOk) {
              return { abort: true, ok: false, code: 'APPROVAL_REQUIRED', error: 'تم سحب اعتماد القالب أو استهلاك الموافقة أو عدم تطابق بياناتها.' };
            }
            apr.status = 'executed';
            apr.consumedAt = new Date(nowMs).toISOString();
            apr.executionResult = 'reserved';
            usedRemoteApproval = true;
          }
          if (wa.sendTimestamps.length >= maxPerMinute) {
            return { abort: true, ok: false, code: 'RATE_LIMITED', error: 'تم تجاوز الحد الأقصى للإرسال في الدقيقة' };
          }
          wa.sendTimestamps.push(nowMs);
          if (reportDedupKey) {
            wa.sentReports = wa.sentReports || {};
            wa.sentReports[reportDedupKey] = {
              at: new Date(nowMs).toISOString(),
              messageId: '',
              dryRun,
              status: 'reserved',
            };
          }
          return { ok: true, usedRemoteApproval };
        });
        if (!atomicRes.ok) {
          sendTimestamps = prevTimestamps;
          const status =
            atomicRes.code === 'ALREADY_SENT' || atomicRes.code === 'APPROVAL_REQUIRED'
              ? 409
              : atomicRes.code === 'RATE_LIMITED'
              ? 429
              : atomicRes.code === 'OPTED_OUT' || atomicRes.code === 'CONSENT_REQUIRED' || atomicRes.code === 'OUTSIDE_24H_WINDOW'
              ? 403
              : 503;
          return {
            ok: false,
            status,
            code: atomicRes.code || 'SAVE_FAILED',
            retryable: Boolean(atomicRes.retryable),
            error: atomicRes.error || 'تعذر حجز الإرسال ذرياً على التخزين السحابي.',
          };
        }
        reload();
        reservedApproval = Boolean(atomicRes.usedRemoteApproval);
      } else {
        if (reportDedupKey) {
          sentReports[reportDedupKey] = {
            at: new Date(nowMs).toISOString(),
            messageId: '',
            dryRun,
            status: 'reserved',
          };
        }
        if (!preApproved && approvalId && approvalConsumer) {
          reservedApproval = Boolean(approvalConsumer(approvalId, ''));
        }
        const preFlush = flush();
        if (preFlush && preFlush.ok === false) {
          sendTimestamps = prevTimestamps;
          releaseReportReservation();
          if (reservedApproval && approvalReleaser) {
            approvalReleaser(approvalId, 'pre_send_save_failed');
          }
          return {
            ok: false,
            status: 503,
            code: 'SAVE_FAILED',
            retryable: true,
            error: 'فشل حفظ الحجز قبل الإرسال — لم تُرسل الرسالة لمنع التكرار.',
          };
        }
      }

    const releaseReservationsAsync = async (reason = '') => {
      releaseReportReservation();
      if (isAsyncStore && reportDedupKey && !hadPriorReport) {
        await store.runAtomic((working) => {
          if (working.whatsapp?.sentReports?.[reportDedupKey]?.status === 'reserved') {
            delete working.whatsapp.sentReports[reportDedupKey];
          }
          return { ok: true };
        });
        reload();
      }
      if (reservedApproval && approvalReleaser) {
        await approvalReleaser(approvalId, reason);
      }
    };

      if (simulateFailure) {
        await releaseReservationsAsync('simulated_send_failure');
        const failId = `wa_fail_${nowMs}`;
        if (isOwnerReport) {
          ownerFallbackReports.push({
            id: failId,
            at: new Date(nowMs).toISOString(),
            templateKey: String(templateKey || '').slice(0, 128),
            params: safeFallbackParams,
            reason: 'simulated_send_failure',
          });
        }
        logAudit({ action: 'send_failed_fallback', phone, actor, detail: failId });
        if (!isAsyncStore) flush();
        return { ok: false, code: 'SEND_FAILED', fallbackSaved: isOwnerReport, error: 'فشل الإرسال وحُفظت نسخة احتياطية' };
      }

      // Live Meta Graph API dispatch when dryRun === false
      let remoteMessageId = '';
      if (!dryRun) {
        if (!phoneNumberId || !accessToken) {
          await releaseReservationsAsync('missing_meta_config');
          logAudit({ action: 'send_failed_missing_config', phone, actor, detail: 'missing meta creds' });
          if (!isAsyncStore) flush();
          return {
            ok: false,
            code: 'META_NOT_CONFIGURED',
            error: 'إعدادات Meta (Phone Number ID أو Access Token) غير مكتملة على السيرفر.',
          };
        }
        const metaBody = templateMeta
          ? {
              messaging_product: 'whatsapp',
              to: phone,
              type: 'template',
              template: {
                name: templateMeta.name,
                language: { code: 'ar' },
                components: [
                  {
                    type: 'body',
                    parameters: templateParams.map((p) => ({ type: 'text', text: sanitizeMetaTemplateParam(p) })),
                  },
                ],
              },
            }
          : {
              messaging_product: 'whatsapp',
              to: phone,
              type: 'text',
              text: { body: String(text) },
            };

        try {
          const resp = await fetchImpl(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(metaBody),
          });
          const data = await resp.json().catch(() => ({}));
          const persistFailureAsync = async (action, detail, fallbackReason) => {
            if (isAsyncStore) {
              await store.runAtomic((working) => {
                const wa = working.whatsapp;
                if (isOwnerReport && fallbackReason) {
                  wa.ownerFallbackReports = wa.ownerFallbackReports || [];
                  wa.ownerFallbackReports.push({
                    id: `wa_fail_${nowMs}`,
                    at: new Date(nowMs).toISOString(),
                    templateKey: String(templateKey || '').slice(0, 128),
                    params: safeFallbackParams,
                    reason: clampText(fallbackReason, 500),
                  });
                }
                wa.auditLog = wa.auditLog || [];
                wa.auditLog.push({
                  id: `wa_audit_${wa.auditLog.length + 1}`,
                  at: new Date(nowMs).toISOString(),
                  action,
                  phone,
                  actor: String(actor).slice(0, 120),
                  detail: clampText(detail, 2000),
                });
                return { ok: true };
              });
              reload();
              return;
            }
            if (isOwnerReport && fallbackReason) {
              ownerFallbackReports.push({
                id: `wa_fail_${nowMs}`,
                at: new Date(nowMs).toISOString(),
                templateKey: String(templateKey || '').slice(0, 128),
                params: safeFallbackParams,
                reason: clampText(fallbackReason, 500),
              });
            }
            logAudit({ action, phone, actor, detail });
            flush();
          };
          if (!resp.ok) {
            const errCode = resp.status === 401 ? 'TOKEN_EXPIRED' : resp.status === 429 ? 'META_RATE_LIMIT' : 'META_HTTP_ERROR';
            const errMsg = redactSecrets(data?.error?.message || `HTTP ${resp.status}`, extraSecrets);
            // Unambiguous HTTP rejection from Meta -> safe to release reservation for retry (committed atomically on cloud store!)
            if (resp.status >= 400 && resp.status < 500) {
              await releaseReservationsAsync(errCode);
            }
            await persistFailureAsync('send_failed_meta', `${errCode}: ${errMsg}`, `${errCode}: ${errMsg}`);
            return { ok: false, code: errCode, status: resp.status, error: errMsg, fallbackSaved: isOwnerReport };
          }
          remoteMessageId = String(data?.messages?.[0]?.id || '').trim();
          if (!remoteMessageId) {
            // Ambiguous outcome (HTTP 200 without message ID) -> keep reservation locked (fail closed!)
            await persistFailureAsync('send_failed_no_meta_id', 'missing messages[0].id', '');
            return { ok: false, code: 'NO_META_MESSAGE_ID', error: 'لم تُعد Meta معرف رسالة صالحاً (wamid)؛ لم تُعلّم الرسالة كمرسلة.' };
          }
        } catch (err) {
          // Ambiguous network error -> keep reservation locked so retries never duplicate-send
          const errMsg = redactSecrets(err instanceof Error ? err.message : 'network error', extraSecrets);
          await persistFailureAsync('send_failed_network', errMsg, `NETWORK_ERROR: ${errMsg}`);
          return { ok: false, code: 'NETWORK_ERROR', error: errMsg, fallbackSaved: isOwnerReport };
        }
      }

      const msgId = dryRun
        ? `wamid.dryrun.${nowMs}.${Math.random().toString(36).slice(2, 8)}`
        : remoteMessageId;
      const outAt = new Date(nowMs).toISOString();
      const outMsg = {
        id: msgId,
        direction: 'out',
        type: templateMeta ? 'template' : 'text',
        templateName: templateMeta?.name || '',
        text: clampText(
          templateMeta ? `[TEMPLATE:${templateMeta.name}] ${templateParams.join(' | ')}` : String(text),
          MAX_MESSAGE_TEXT_LEN
        ),
        status: dryRun ? 'simulated' : 'sent',
        dryRun,
        at: outAt,
      };

      if (store && typeof store.runAtomic === 'function') {
        const finalRes = await store.runAtomic((working) => {
          const wa = working.whatsapp;
          const ag = working.agent;
          if (!wa.conversations[phone]) {
            wa.conversations[phone] = {
              id: `conv_${phone}`,
              phone,
              contactName: phone,
              status: 'open',
              assignedTo: '',
              linkedCustomerId: '',
              optedIn: false,
              optedOut: false,
              consentUpdatedAt: '',
              consentActor: '',
              lastInboundAt: '',
              lastOutboundAt: '',
              needsReply: false,
              urgent: false,
              matchedUrgentKeywords: [],
              messages: [],
            };
          }
          wa.conversations[phone].lastOutboundAt = outAt;
          wa.conversations[phone].needsReply = false;
          wa.conversations[phone].messages.push(outMsg);
          if (reportDedupKey) {
            wa.sentReports = wa.sentReports || {};
            wa.sentReports[reportDedupKey] = { at: outAt, messageId: msgId, dryRun, status: 'sent' };
          }
          if (!preApproved && approvalId && ag.approvals?.[approvalId]) {
            ag.approvals[approvalId].consumedMessageId = msgId;
            ag.approvals[approvalId].executionResult = 'ok';
          }
          wa.auditLog = wa.auditLog || [];
          wa.auditLog.push({
            id: `wa_audit_${wa.auditLog.length + 1}`,
            at: outAt,
            action: dryRun ? 'send_simulated' : 'send_dispatched',
            phone,
            actor,
            messageId: msgId,
            detail: templateMeta ? `template:${templateMeta.name}` : 'free_text_in_24h',
          });
          return { ok: true };
        });
        if (!finalRes || finalRes.ok !== true) {
          console.error('[WA_FINAL_SAVE_FAILED]', finalRes?.error || 'unknown');
          return {
            ok: false,
            status: 503,
            code: 'DISPATCHED_SAVE_FAILED',
            dispatched: true,
            persisted: false,
            retryable: false,
            id: msgId,
            dryRun,
            error: 'تم إرسال الرسالة بالفعل، لكن فشل حفظ النتيجة النهائية والتدقيق — لا تُعد الإرسال؛ الحجز المسبق يمنع التكرار.',
          };
        }
        reload();
      } else {
        conv.lastOutboundAt = outAt;
        conv.needsReply = false;
        conv.messages.push(outMsg);
        if (reportDedupKey) {
          sentReports[reportDedupKey] = { at: outAt, messageId: msgId, dryRun, status: 'sent' };
        }
        if (!preApproved && approvalId && approvalVerifier) {
          // Record final message ID on already-consumed approval
          if (store?.getState()?.agent?.approvals?.[approvalId]) {
            store.getState().agent.approvals[approvalId].consumedMessageId = msgId;
            store.getState().agent.approvals[approvalId].executionResult = 'ok';
          }
        }
        logAudit({
          action: dryRun ? 'send_simulated' : 'send_dispatched',
          phone,
          actor,
          messageId: msgId,
          detail: templateMeta ? `template:${templateMeta.name}` : 'free_text_in_24h',
        });
        const finalSave = flush();
        if (!finalSave || finalSave.ok !== true) {
          console.error('[WA_FINAL_SAVE_FAILED]', finalSave?.error || 'unknown');
          return {
            ok: false,
            status: 503,
            code: 'DISPATCHED_SAVE_FAILED',
            dispatched: true,
            persisted: false,
            retryable: false,
            id: msgId,
            dryRun,
            error: 'تم إرسال الرسالة بالفعل، لكن فشل حفظ النتيجة النهائية والتدقيق — لا تُعد الإرسال؛ الحجز المسبق يمنع التكرار.',
          };
        }
      }

      return { ok: true, id: msgId, dryRun, status: dryRun ? 'simulated' : 'sent', mode: templateMeta ? 'template' : 'free_text' };
    } finally {
      if (reportDedupKey) inFlightReportKeys.delete(reportDedupKey);
      if (!preApproved && approvalId) inFlightApprovalIds.delete(approvalId);
    }
  };

  const shouldEmitAlert = (dedupKey, cooldownMs = 60 * 60 * 1000) => {
    const nowMs = nowFn();
    const last = sentAlerts[dedupKey] ? new Date(sentAlerts[dedupKey]).getTime() : 0;
    if (last && nowMs - last < cooldownMs) return false;
    sentAlerts[dedupKey] = new Date(nowMs).toISOString();
    flush();
    return true;
  };

  const getUnansweredConversations = (nowMs = nowFn()) => {
    const out = [];
    for (const conv of Object.values(conversations)) {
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

  const searchConversations = ({ q = '', status = 'all' } = {}) => {
    const query = String(q || '').trim().toLowerCase();
    return Object.values(conversations).filter((c) => {
      if (status !== 'all' && c.status !== status) return false;
      if (!query) return true;
      const msgText = (c.messages || []).map((m) => m.text).join(' ');
      return `${c.phone} ${c.contactName} ${c.assignedTo} ${msgText}`.toLowerCase().includes(query);
    });
  };

  const approveTemplate = (templateKey, actor = 'owner') => {
    if (!APPROVED_TEMPLATES[templateKey]) {
      return { ok: false, error: 'القالب غير موجود ضمن القائمة المعتمدة' };
    }
    ownerApprovedTemplates[templateKey] = {
      approved: true,
      approvedBy: String(actor),
      approvedAt: new Date(nowFn()).toISOString(),
    };
    logAudit({ action: 'template_approved', actor, detail: templateKey });
    flush();
    return { ok: true, templateKey, approval: ownerApprovedTemplates[templateKey] };
  };

  const revokeTemplateApproval = (templateKey, actor = 'owner') => {
    delete ownerApprovedTemplates[templateKey];
    logAudit({ action: 'template_approval_revoked', actor, detail: templateKey });
    flush();
    return { ok: true, templateKey };
  };

  const applyConversationPatch = (conv, patch, actor, nowIso) => {
    if (patch.assignedTo !== undefined) conv.assignedTo = clampText(patch.assignedTo, 200);
    if (patch.linkedCustomerId !== undefined) conv.linkedCustomerId = clampText(patch.linkedCustomerId, 128);
    if (patch.status !== undefined && ['open', 'pending', 'handoff', 'closed'].includes(String(patch.status))) {
      conv.status = String(patch.status);
    }
    let consentDetail = '';
    if (patch.optedIn !== undefined) {
      conv.optedIn = Boolean(patch.optedIn);
      conv.optedOut = !patch.optedIn;
      conv.consentUpdatedAt = nowIso;
      conv.consentActor = String(actor).slice(0, 120);
      const proof = clampText(patch.consentProof || patch.consentNote || '', 300).trim();
      consentDetail = proof ? ` | proof:${proof}` : '';
      if (patch.overrideStop) consentDetail += ' | stop_override:true';
    }
    return `fields:${Object.keys(patch).join(',')}${consentDetail}`;
  };

  const approveTemplateAsync = async (templateKey, actor = 'owner') => {
    if (!APPROVED_TEMPLATES[templateKey]) {
      return { ok: false, error: 'القالب غير موجود ضمن القائمة المعتمدة' };
    }
    if (!isAsyncStore) return approveTemplate(templateKey, actor);
    const approvedAt = new Date(nowFn()).toISOString();
    const approval = { approved: true, approvedBy: String(actor).slice(0, 120), approvedAt };
    const res = await store.runAtomic((working) => {
      working.whatsapp.ownerApprovedTemplates[templateKey] = approval;
      working.whatsapp.auditLog = working.whatsapp.auditLog || [];
      working.whatsapp.auditLog.push({
        id: `wa_audit_${working.whatsapp.auditLog.length + 1}`,
        at: approvedAt,
        action: 'template_approved',
        actor: String(actor).slice(0, 120),
        detail: String(templateKey).slice(0, 200),
      });
      return { ok: true };
    });
    if (!res?.ok) return { ok: false, status: 503, code: res?.code || 'SAVE_FAILED', error: res?.error || 'تعذر حفظ اعتماد القالب سحابياً.' };
    reload();
    return { ok: true, templateKey, approval };
  };

  const revokeTemplateApprovalAsync = async (templateKey, actor = 'owner') => {
    if (!isAsyncStore) return revokeTemplateApproval(templateKey, actor);
    const at = new Date(nowFn()).toISOString();
    const res = await store.runAtomic((working) => {
      delete working.whatsapp.ownerApprovedTemplates[templateKey];
      working.whatsapp.auditLog = working.whatsapp.auditLog || [];
      working.whatsapp.auditLog.push({
        id: `wa_audit_${working.whatsapp.auditLog.length + 1}`,
        at,
        action: 'template_approval_revoked',
        actor: String(actor).slice(0, 120),
        detail: String(templateKey).slice(0, 200),
      });
      return { ok: true };
    });
    if (!res?.ok) return { ok: false, status: 503, code: res?.code || 'SAVE_FAILED', error: res?.error || 'تعذر إلغاء اعتماد القالب سحابياً.' };
    reload();
    return { ok: true, templateKey };
  };

  const updateConversationMetaAsync = async (phone, patch = {}, actor = 'staff') => {
    const key = normalizePhoneDigits(phone).slice(0, 40);
    if (!key) return { ok: false, status: 400, error: 'رقم الهاتف غير صالح' };
    if (!isAsyncStore) {
      const conv = getOrCreateConv(key);
      const detail = applyConversationPatch(conv, patch, actor, new Date(nowFn()).toISOString());
      logAudit({ action: 'conversation_updated', phone: conv.phone, actor, detail });
      const saveRes = flush();
      if (saveRes && saveRes.ok === false) {
        return { ok: false, status: 503, code: 'SAVE_FAILED', error: saveRes.error || 'تعذر حفظ تحديث المحادثة.' };
      }
      return { ok: true, conversation: conv };
    }
    let updatedConv = null;
    const nowIso = new Date(nowFn()).toISOString();
    const res = await store.runAtomic((working) => {
      const wa = working.whatsapp;
      if (!wa.conversations[key]) {
        wa.conversations[key] = {
          id: `conv_${key}`,
          phone: key,
          contactName: key,
          status: 'open',
          assignedTo: '',
          linkedCustomerId: '',
          optedIn: false,
          optedOut: false,
          consentUpdatedAt: '',
          consentActor: '',
          lastInboundAt: '',
          lastOutboundAt: '',
          needsReply: false,
          urgent: false,
          matchedUrgentKeywords: [],
          messages: [],
        };
      }
      const conv = wa.conversations[key];
      if (patch.optedIn === true && conv.consentActor === 'customer_stop' && patch.overrideStop !== true) {
        return {
          abort: true,
          ok: false,
          status: 409,
          code: 'STOP_OVERRIDE_REQUIRED',
          error: 'هذا العميل أرسل إيقاف (STOP) مسبقاً — يلزم تأكيد صريح (overrideStop: true) من المالك مع إثبات جديد.',
        };
      }
      const detail = applyConversationPatch(conv, patch, actor, nowIso);
      wa.auditLog = wa.auditLog || [];
      wa.auditLog.push({
        id: `wa_audit_${wa.auditLog.length + 1}`,
        at: nowIso,
        action: patch.overrideStop ? 'consent_stop_override' : 'conversation_updated',
        phone: key,
        actor: String(actor).slice(0, 120),
        detail: clampText(detail, 2000),
      });
      updatedConv = { ...conv };
      return { ok: true };
    });
    if (!res?.ok) {
      return {
        ok: false,
        status: res?.status || 503,
        code: res?.code || 'SAVE_FAILED',
        error: res?.error || 'تعذر حفظ تحديث المحادثة سحابياً.',
      };
    }
    reload();
    return { ok: true, conversation: updatedConv };
  };

  const ingestWebhookAsync = async (payload) => {
    if (!isAsyncStore) {
      return { ok: true, ...ingestWebhook(payload) };
    }
    const { messages, statuses } = normalizeWebhookPayload(payload);
    const nowIso = new Date(nowFn()).toISOString();
    let ingestedMessages = 0;
    let duplicateMessages = 0;
    let updatedStatuses = 0;
    const res = await store.runAtomic((working) => {
      const wa = working.whatsapp;
      const seen = new Set(wa.seenMessageIds || []);
      for (const msg of messages) {
        if (seen.has(msg.id)) {
          duplicateMessages += 1;
          continue;
        }
        seen.add(msg.id);
        ingestedMessages += 1;
        const key = normalizePhoneDigits(msg.from).slice(0, 40);
        if (!wa.conversations[key]) {
          wa.conversations[key] = {
            id: `conv_${key}`,
            phone: key,
            contactName: clampText(msg.contactName || key, 200),
            status: 'open',
            assignedTo: '',
            linkedCustomerId: '',
            optedIn: false,
            optedOut: false,
            consentUpdatedAt: '',
            consentActor: '',
            lastInboundAt: '',
            lastOutboundAt: '',
            needsReply: false,
            urgent: false,
            matchedUrgentKeywords: [],
            messages: [],
          };
        }
        const conv = wa.conversations[key];
        if (msg.contactName && (!conv.contactName || conv.contactName === conv.phone)) {
          conv.contactName = clampText(msg.contactName, 200);
        }
        const lowerText = msg.text.trim().toLowerCase();
        if (['stop', 'إيقاف', 'ايقاف', 'الغاء الاشتراك', 'إلغاء الاشتراك'].includes(lowerText)) {
          conv.optedIn = false;
          conv.optedOut = true;
          conv.consentUpdatedAt = nowIso;
          conv.consentActor = 'customer_stop';
        }
        const matched = urgentKeywords.filter((kw) => lowerText.includes(kw));
        if (matched.length > 0) {
          conv.urgent = true;
          conv.matchedUrgentKeywords = Array.from(new Set([...conv.matchedUrgentKeywords, ...matched]));
        }
        const prevInboundMs = conv.lastInboundAt ? new Date(conv.lastInboundAt).getTime() : 0;
        const msgInboundMs = msg.timestampIso ? new Date(msg.timestampIso).getTime() : Date.now();
        if (!Number.isNaN(msgInboundMs) && msgInboundMs >= (Number.isNaN(prevInboundMs) ? 0 : prevInboundMs)) {
          conv.lastInboundAt = msg.timestampIso;
        }
        conv.needsReply = true;
        conv.status = conv.status === 'closed' ? 'open' : conv.status;
        conv.messages.push({ id: msg.id, direction: 'in', type: msg.type, text: msg.text, status: 'received', at: msg.timestampIso });
        wa.auditLog = wa.auditLog || [];
        wa.auditLog.push({
          id: `wa_audit_${wa.auditLog.length + 1}`,
          at: nowIso,
          action: 'webhook_inbound',
          phone: key,
          messageId: msg.id,
          detail: matched.length > 0 ? `urgent keywords: ${matched.join(', ')}` : 'received',
        });
      }
      for (const st of statuses) {
        const conv = wa.conversations[normalizePhoneDigits(st.recipientId)];
        if (!conv) continue;
        const target = conv.messages.find((m) => m.id === st.messageId);
        if (target && target.status !== st.status) {
          target.status = st.status;
          target.statusUpdatedAt = st.timestampIso;
          if (st.errorTitle) target.errorTitle = st.errorTitle;
          updatedStatuses += 1;
        }
      }
      wa.seenMessageIds = Array.from(seen);
      return { ok: true };
    });
    if (!res?.ok) return { ok: false, status: 503, code: res?.code || 'SAVE_FAILED', error: res?.error || 'تعذر حفظ رسائل الويب هوك سحابياً.' };
    reload();
    return { ok: true, ingestedMessages, duplicateMessages, updatedStatuses };
  };

  /**
   * Seeds prior scheduled report dedup keys (without sending) to prevent first-boot backfill bursts.
   */
  const seedSentReportsAsync = async (dedupKeys = [], actor = 'owner') => {
    const cleanKeys = Array.from(new Set(dedupKeys.map((k) => String(k || '').trim()).filter((k) => k && k.length <= 128)));
    const at = new Date(nowFn()).toISOString();
    if (!isAsyncStore) {
      let seededCount = 0;
      for (const k of cleanKeys) {
        if (!sentReports[k]) {
          sentReports[k] = { at, messageId: 'seeded', dryRun: true, status: 'sent' };
          seededCount += 1;
        }
      }
      logAudit({ action: 'scheduler_seeded', actor, detail: `count:${seededCount}` });
      const saveRes = flush();
      if (saveRes && saveRes.ok === false) return { ok: false, status: 503, code: 'SAVE_FAILED', error: saveRes.error };
      return { ok: true, seededCount };
    }
    let seededCount = 0;
    const res = await store.runAtomic((working) => {
      const wa = working.whatsapp;
      wa.sentReports = wa.sentReports || {};
      for (const k of cleanKeys) {
        if (!wa.sentReports[k]) {
          wa.sentReports[k] = { at, messageId: 'seeded', dryRun: true, status: 'sent' };
          seededCount += 1;
        }
      }
      wa.auditLog = wa.auditLog || [];
      wa.auditLog.push({
        id: `wa_audit_${wa.auditLog.length + 1}`,
        at,
        action: 'scheduler_seeded',
        actor: String(actor).slice(0, 120),
        detail: `count:${seededCount}`,
      });
      return { ok: true };
    });
    if (!res?.ok) return { ok: false, status: 503, code: res?.code || 'SAVE_FAILED', error: res?.error || 'تعذر بذر مفاتيح الجدولة.' };
    reload();
    return { ok: true, seededCount };
  };

  return {
    dryRun,
    APPROVED_TEMPLATES,
    reload,
    ingestWebhook,
    ingestWebhookAsync,
    sendMessage,
    recordConsent,
    approveTemplate,
    approveTemplateAsync,
    revokeTemplateApproval,
    revokeTemplateApprovalAsync,
    getOwnerApprovedTemplates: () => ({ ...ownerApprovedTemplates }),
    shouldEmitAlert,
    hasSentReport: (dedupKey) => Boolean(sentReports[dedupKey]),
    hasAnySentReport: () => Object.keys(sentReports).length > 0,
    seedSentReportsAsync,
    evaluateLimitedAutomation,
    getUnansweredConversations,
    searchConversations,
    getConversations: () => Object.values(conversations),
    getOwnerFallbackReports: () => [...ownerFallbackReports],
    getAuditLog: () => [...auditLog],
    updateConversationMeta: (phone, patch = {}, actor = 'staff') => {
      const conv = getOrCreateConv(phone);
      const detail = applyConversationPatch(conv, patch, actor, new Date(nowFn()).toISOString());
      logAudit({ action: patch.overrideStop ? 'consent_stop_override' : 'conversation_updated', phone: conv.phone, actor, detail });
      flush();
      return conv;
    },
    updateConversationMetaAsync,
  };
}
