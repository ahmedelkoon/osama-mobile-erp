import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from './whatsappService.js';

export const DEFAULT_STATE = () => ({
  version: 1,
  whatsapp: {
    seenMessageIds: [],
    conversations: {},
    auditLog: [],
    ownerFallbackReports: [],
    sentReports: {},
    sentAlerts: {},
    ownerApprovedTemplates: {},
    sendTimestamps: [],
  },
  agent: {
    agents: {},
    approvals: {},
    auditLog: [],
    draftPurchases: {},
    tasks: {},
    priceChangeLog: [],
    notifications: [],
    idempotencyKeys: {},
  },
});

const FORBIDDEN_SECRET_KEYS = new Set([
  'accessToken',
  'apiKey',
  'rawKey',
  'appSecret',
  'verifyToken',
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
  'OWNER_ADMIN_KEY',
]);

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_CONV_STATUSES = new Set(['open', 'pending', 'handoff', 'closed']);
const VALID_MSG_DIRECTIONS = new Set(['in', 'out']);
const VALID_AGENT_ROLES = new Set(['read_only', 'propose_only']);
const VALID_APPROVAL_STATUSES = new Set(['pending', 'approved', 'rejected', 'executed', 'expired', 'failed']);
const VALID_AGENT_SCOPES = new Set([
  'sales',
  'purchases',
  'returns',
  'treasury',
  'debts',
  'inventory',
  'repairs',
  'installments',
  'whatsapp',
  'activity_log',
  'costs_profit',
  'customer_pii',
]);
const VALID_APPROVAL_ACTION_TYPES = new Set([
  'send_template',
  'send_text',
  'draft_whatsapp_reply',
  'update_price',
  'create_draft_purchase',
  'create_internal_task',
  'update_conversation_meta',
]);
const HEX_64_RE = /^[0-9a-f]{64}$/i;

const MAX_SEEN_IDS = 50_000;
const MAX_CONVERSATIONS = 10_000;
const MAX_MESSAGES_PER_CONV = 5_000;
const MAX_AUDIT_ENTRIES = 20_000;
const MAX_MAP_ENTRIES = 10_000;
const MAX_STR_LEN = 10_000;

export function stripSecretsDeep(value) {
  if (Array.isArray(value)) return value.map(stripSecretsDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_SECRET_KEYS.has(k) || DANGEROUS_KEYS.has(k)) continue;
      out[k] = stripSecretsDeep(v);
    }
    return out;
  }
  if (typeof value === 'string') return redactSecrets(value);
  return value;
}

function isPlainObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isBoundedString(v, maxLen = MAX_STR_LEN, allowEmpty = true) {
  if (typeof v !== 'string') return false;
  if (v.length > maxLen) return false;
  if (!allowEmpty && v.trim().length === 0) return false;
  return true;
}

function hasOnlyAllowedKeys(obj, allowedSet) {
  for (const k of Object.keys(obj)) {
    if (DANGEROUS_KEYS.has(k)) return { ok: false, key: k, reason: 'dangerous' };
    if (!allowedSet.has(k)) return { ok: false, key: k, reason: 'unknown' };
  }
  return { ok: true };
}

function hasDangerousKeyDeep(value, depth = 0) {
  if (depth > 20) return true;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasDangerousKeyDeep(item, depth + 1)) return true;
    }
    return false;
  }
  if (value && typeof value === 'object') {
    for (const k of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(k)) return true;
      if (hasDangerousKeyDeep(value[k], depth + 1)) return true;
    }
  }
  return false;
}

function fail(error) {
  return { ok: false, error };
}

function validateAuditArray(arr, label) {
  if (!Array.isArray(arr)) return fail(`حقل ${label} يجب أن يكون مصفوفة`);
  if (arr.length > MAX_AUDIT_ENTRIES) return fail(`عدد سجلات ${label} يتجاوز الحد المسموح`);
  for (let i = 0; i < arr.length; i += 1) {
    const entry = arr[i];
    if (!isPlainObject(entry)) return fail(`العنصر ${i} في ${label} غير صالح`);
    if (!isBoundedString(entry.id, 128, false)) return fail(`معرف غير صالح في ${label}[${i}]`);
    if (!isBoundedString(entry.at, 64, false)) return fail(`وقت غير صالح في ${label}[${i}]`);
    if (!isBoundedString(entry.action, 128, false)) return fail(`إجراء غير صالح في ${label}[${i}]`);
    if (entry.detail !== undefined && !isBoundedString(entry.detail, 2_000)) {
      return fail(`تفاصيل غير صالحة في ${label}[${i}]`);
    }
    if (entry.phone !== undefined && !isBoundedString(entry.phone, 40)) {
      return fail(`هاتف غير صالح في ${label}[${i}]`);
    }
    if (entry.actor !== undefined && !isBoundedString(entry.actor, 120)) {
      return fail(`منفذ غير صالح في ${label}[${i}]`);
    }
    if (entry.agentId !== undefined && !isBoundedString(entry.agentId, 128)) {
      return fail(`معرف وكيل غير صالح في ${label}[${i}]`);
    }
    if (entry.messageId !== undefined && !isBoundedString(entry.messageId, 256)) {
      return fail(`معرف رسالة غير صالح في ${label}[${i}]`);
    }
  }
  return { ok: true };
}

/**
 * Deeply validates a backup/state object (every field, type, enum, nesting, and bound)
 * before accepting it on load, restore, or save.
 */
export function validateBackupSchema(obj) {
  if (!isPlainObject(obj)) return fail('النسخة الاحتياطية يجب أن تكون كائن JSON');
  if (hasDangerousKeyDeep(obj)) return fail('النسخة الاحتياطية تحتوي على مفاتيح غير آمنة');

  const topKeys = hasOnlyAllowedKeys(obj, new Set(['version', 'whatsapp', 'agent', 'exportedAt']));
  if (!topKeys.ok) return fail(`حقل غير معروف في النسخة الاحتياطية: ${topKeys.key}`);
  if (obj.version !== 1) return fail('إصدار النسخة الاحتياطية غير مدعوم (المطلوب version: 1)');
  if (obj.exportedAt !== undefined && !isBoundedString(obj.exportedAt, 64, false)) {
    return fail('حقل exportedAt غير صالح');
  }

  // ---- Validate whatsapp section ----
  if (!isPlainObject(obj.whatsapp)) return fail('قسم whatsapp مفقود أو غير صالح');
  const waKeys = hasOnlyAllowedKeys(
    obj.whatsapp,
    new Set([
      'seenMessageIds',
      'conversations',
      'auditLog',
      'ownerFallbackReports',
      'sentReports',
      'sentAlerts',
      'ownerApprovedTemplates',
      'sendTimestamps',
    ])
  );
  if (!waKeys.ok) return fail(`حقل غير معروف في whatsapp: ${waKeys.key}`);

  if (!Array.isArray(obj.whatsapp.seenMessageIds)) {
    return fail('حقل whatsapp.seenMessageIds يجب أن يكون مصفوفة');
  }
  if (obj.whatsapp.seenMessageIds.length > MAX_SEEN_IDS) {
    return fail('عدد عناصر seenMessageIds يتجاوز الحد المسموح');
  }
  for (let i = 0; i < obj.whatsapp.seenMessageIds.length; i += 1) {
    if (!isBoundedString(obj.whatsapp.seenMessageIds[i], 256, false)) {
      return fail(`معرف رسالة غير صالح في seenMessageIds[${i}]`);
    }
  }

  if (!isPlainObject(obj.whatsapp.conversations)) {
    return fail('حقل whatsapp.conversations يجب أن يكون كائناً');
  }
  const convEntries = Object.entries(obj.whatsapp.conversations);
  if (convEntries.length > MAX_CONVERSATIONS) return fail('عدد المحادثات يتجاوز الحد المسموح');
  const allowedConvKeys = new Set([
    'id',
    'phone',
    'contactName',
    'status',
    'assignedTo',
    'linkedCustomerId',
    'optedIn',
    'optedOut',
    'consentUpdatedAt',
    'consentActor',
    'lastInboundAt',
    'lastOutboundAt',
    'needsReply',
    'urgent',
    'matchedUrgentKeywords',
    'messages',
  ]);
  const allowedMsgKeys = new Set([
    'id',
    'direction',
    'type',
    'templateName',
    'text',
    'status',
    'statusUpdatedAt',
    'errorTitle',
    'dryRun',
    'at',
  ]);
  for (const [convKey, conv] of convEntries) {
    if (!isBoundedString(convKey, 64, false)) return fail('مفتاح محادثة غير صالح');
    if (!isPlainObject(conv)) return fail(`المحادثة ${convKey} يجب أن تكون كائناً`);
    const cCheck = hasOnlyAllowedKeys(conv, allowedConvKeys);
    if (!cCheck.ok) return fail(`حقل غير معروف في المحادثة ${convKey}: ${cCheck.key}`);
    if (!isBoundedString(conv.id, 128, false)) return fail(`معرف المحادثة ${convKey} غير صالح`);
    if (!isBoundedString(conv.phone, 40, false)) return fail(`رقم الهاتف في المحادثة ${convKey} غير صالح`);
    if (!isBoundedString(conv.contactName, 200)) return fail(`اسم جهة الاتصال في المحادثة ${convKey} غير صالح`);
    if (!VALID_CONV_STATUSES.has(conv.status)) return fail(`حالة المحادثة ${convKey} غير صالحة`);
    if (!isBoundedString(conv.assignedTo ?? '', 160)) return fail(`حقل assignedTo غير صالح في ${convKey}`);
    if (!isBoundedString(conv.linkedCustomerId ?? '', 128)) return fail(`حقل linkedCustomerId غير صالح في ${convKey}`);
    if (typeof conv.optedIn !== 'boolean' || typeof conv.optedOut !== 'boolean') {
      return fail(`حقول الموافقة في المحادثة ${convKey} يجب أن تكون منطقية`);
    }
    if (typeof conv.needsReply !== 'boolean' || typeof conv.urgent !== 'boolean') {
      return fail(`حقول التنبيه في المحادثة ${convKey} يجب أن تكون منطقية`);
    }
    if (conv.consentUpdatedAt !== undefined && !isBoundedString(conv.consentUpdatedAt, 64)) {
      return fail(`حقل consentUpdatedAt غير صالح في ${convKey}`);
    }
    if (conv.consentActor !== undefined && !isBoundedString(conv.consentActor, 120)) {
      return fail(`حقل consentActor غير صالح في ${convKey}`);
    }
    if (conv.lastInboundAt !== undefined && !isBoundedString(conv.lastInboundAt, 64)) {
      return fail(`حقل lastInboundAt غير صالح في ${convKey}`);
    }
    if (conv.lastOutboundAt !== undefined && !isBoundedString(conv.lastOutboundAt, 64)) {
      return fail(`حقل lastOutboundAt غير صالح في ${convKey}`);
    }
    if (!Array.isArray(conv.matchedUrgentKeywords) || conv.matchedUrgentKeywords.length > 100) {
      return fail(`حقل matchedUrgentKeywords غير صالح في ${convKey}`);
    }
    for (const kw of conv.matchedUrgentKeywords) {
      if (!isBoundedString(kw, 80, false)) return fail(`كلمة عاجلة غير صالحة في ${convKey}`);
    }
    if (!Array.isArray(conv.messages) || conv.messages.length > MAX_MESSAGES_PER_CONV) {
      return fail(`مصفوفة messages غير صالحة في ${convKey}`);
    }
    for (let i = 0; i < conv.messages.length; i += 1) {
      const m = conv.messages[i];
      if (!isPlainObject(m)) return fail(`الرسالة ${i} في ${convKey} يجب أن تكون كائناً`);
      const mCheck = hasOnlyAllowedKeys(m, allowedMsgKeys);
      if (!mCheck.ok) return fail(`حقل غير معروف في الرسالة ${i}: ${mCheck.key}`);
      if (!isBoundedString(m.id, 256, false)) return fail(`معرف رسالة غير صالح في ${convKey}[${i}]`);
      if (!VALID_MSG_DIRECTIONS.has(m.direction)) return fail(`اتجاه رسالة غير صالح في ${convKey}[${i}]`);
      if (!isBoundedString(m.type, 40, false)) return fail(`نوع رسالة غير صالح في ${convKey}[${i}]`);
      if (m.templateName !== undefined && !isBoundedString(m.templateName, 128)) {
        return fail(`اسم قالب غير صالح في ${convKey}[${i}]`);
      }
      if (!isBoundedString(m.text, 5_000)) return fail(`نص رسالة غير صالح في ${convKey}[${i}]`);
      if (!isBoundedString(m.status, 40, false)) return fail(`حالة رسالة غير صالحة في ${convKey}[${i}]`);
      if (m.statusUpdatedAt !== undefined && !isBoundedString(m.statusUpdatedAt, 64)) {
        return fail(`وقت تحديث حالة غير صالح في ${convKey}[${i}]`);
      }
      if (m.errorTitle !== undefined && !isBoundedString(m.errorTitle, 300)) {
        return fail(`وصف خطأ غير صالح في ${convKey}[${i}]`);
      }
      if (m.dryRun !== undefined && typeof m.dryRun !== 'boolean') {
        return fail(`حقل dryRun غير صالح في ${convKey}[${i}]`);
      }
      if (!isBoundedString(m.at, 64, false)) return fail(`وقت رسالة غير صالح في ${convKey}[${i}]`);
    }
  }

  if (obj.whatsapp.auditLog !== undefined) {
    const res = validateAuditArray(obj.whatsapp.auditLog, 'whatsapp.auditLog');
    if (!res.ok) return res;
  }

  if (obj.whatsapp.ownerFallbackReports !== undefined) {
    if (!Array.isArray(obj.whatsapp.ownerFallbackReports) || obj.whatsapp.ownerFallbackReports.length > MAX_AUDIT_ENTRIES) {
      return fail('حقل whatsapp.ownerFallbackReports يجب أن يكون مصفوفة ضمن الحد المسموح');
    }
    for (let i = 0; i < obj.whatsapp.ownerFallbackReports.length; i += 1) {
      const r = obj.whatsapp.ownerFallbackReports[i];
      if (!isPlainObject(r)) return fail(`تقرير احتياطي غير صالح في [${i}]`);
      if (!isBoundedString(r.id, 128, false)) return fail(`معرف تقرير احتياطي غير صالح في [${i}]`);
      if (!isBoundedString(r.at, 64, false)) return fail(`وقت تقرير احتياطي غير صالح في [${i}]`);
      if (r.templateKey !== undefined && !isBoundedString(r.templateKey, 128)) {
        return fail(`قالب تقرير احتياطي غير صالح في [${i}]`);
      }
      if (r.params !== undefined) {
        if (
          !Array.isArray(r.params) ||
          r.params.length > 50 ||
          r.params.some((p) => (typeof p !== 'string' && typeof p !== 'number') || !isBoundedString(String(p), 1_000))
        ) {
          return fail(`معاملات تقرير احتياطي غير صالحة في [${i}]`);
        }
      }
      if (r.reason !== undefined && !isBoundedString(r.reason, 500)) {
        return fail(`سبب فشل غير صالح في [${i}]`);
      }
    }
  }

  if (obj.whatsapp.sentReports !== undefined) {
    if (!isPlainObject(obj.whatsapp.sentReports)) return fail('حقل whatsapp.sentReports يجب أن يكون كائناً');
    const srEntries = Object.entries(obj.whatsapp.sentReports);
    if (srEntries.length > MAX_MAP_ENTRIES) return fail('عدد عناصر sentReports يتجاوز الحد المسموح');
    for (const [k, v] of srEntries) {
      if (!isBoundedString(k, 128, false) || !isPlainObject(v)) return fail(`سجل sentReports غير صالح: ${k}`);
      if (!isBoundedString(v.at, 64, false)) return fail(`وقت sentReports غير صالح: ${k}`);
      const isReserved = v.status === 'reserved';
      if (v.status !== undefined && v.status !== 'reserved' && v.status !== 'sent') {
        return fail(`حالة sentReports غير صالحة: ${k}`);
      }
      if (!isBoundedString(v.messageId, 256, isReserved)) return fail(`معرف رسالة sentReports غير صالح: ${k}`);
      if (v.dryRun !== undefined && typeof v.dryRun !== 'boolean') return fail(`حقل dryRun غير صالح في sentReports: ${k}`);
    }
  }

  if (obj.whatsapp.sendTimestamps !== undefined) {
    if (!Array.isArray(obj.whatsapp.sendTimestamps) || obj.whatsapp.sendTimestamps.length > 5_000) {
      return fail('حقل whatsapp.sendTimestamps يجب أن يكون مصفوفة ضمن الحد المسموح');
    }
    for (let i = 0; i < obj.whatsapp.sendTimestamps.length; i += 1) {
      const ts = obj.whatsapp.sendTimestamps[i];
      if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0) {
        return fail(`قيمة وقت إرسال غير صالحة في sendTimestamps[${i}]`);
      }
    }
  }

  if (obj.whatsapp.sentAlerts !== undefined) {
    if (!isPlainObject(obj.whatsapp.sentAlerts)) return fail('حقل whatsapp.sentAlerts يجب أن يكون كائناً');
    const saEntries = Object.entries(obj.whatsapp.sentAlerts);
    if (saEntries.length > MAX_MAP_ENTRIES) return fail('عدد عناصر sentAlerts يتجاوز الحد المسموح');
    for (const [k, v] of saEntries) {
      if (!isBoundedString(k, 256, false) || !isBoundedString(v, 64, false)) {
        return fail(`سجل sentAlerts غير صالح: ${k}`);
      }
    }
  }

  if (obj.whatsapp.ownerApprovedTemplates !== undefined) {
    if (!isPlainObject(obj.whatsapp.ownerApprovedTemplates)) {
      return fail('حقل whatsapp.ownerApprovedTemplates يجب أن يكون كائناً');
    }
    const otEntries = Object.entries(obj.whatsapp.ownerApprovedTemplates);
    if (otEntries.length > 200) return fail('عدد القوالب المعتمدة يتجاوز الحد المسموح');
    for (const [k, v] of otEntries) {
      if (!isBoundedString(k, 128, false) || !isPlainObject(v)) {
        return fail(`اعتماد قالب غير صالح: ${k}`);
      }
      if (typeof v.approved !== 'boolean') return fail(`حقل approved غير صالح للقالب: ${k}`);
      if (!isBoundedString(v.approvedBy, 120, false)) return fail(`حقل approvedBy غير صالح للقالب: ${k}`);
      if (!isBoundedString(v.approvedAt, 64, false)) return fail(`حقل approvedAt غير صالح للقالب: ${k}`);
    }
  }

  // ---- Validate agent section ----
  if (!isPlainObject(obj.agent)) return fail('قسم agent مفقود أو غير صالح');
  const agKeys = hasOnlyAllowedKeys(
    obj.agent,
    new Set([
      'agents',
      'approvals',
      'auditLog',
      'draftPurchases',
      'tasks',
      'priceChangeLog',
      'notifications',
      'idempotencyKeys',
    ])
  );
  if (!agKeys.ok) return fail(`حقل غير معروف في agent: ${agKeys.key}`);

  if (!isPlainObject(obj.agent.agents)) return fail('حقل agent.agents يجب أن يكون كائناً');
  const agentEntries = Object.entries(obj.agent.agents);
  if (agentEntries.length > 1_000) return fail('عدد الوكلاء يتجاوز الحد المسموح');
  const allowedAgentKeys = new Set(['id', 'name', 'role', 'scopes', 'keyHash', 'active', 'createdAt', 'revokedAt']);
  for (const [ak, ag] of agentEntries) {
    if (!isBoundedString(ak, 128, false) || !isPlainObject(ag)) return fail(`وكيل غير صالح: ${ak}`);
    const aCheck = hasOnlyAllowedKeys(ag, allowedAgentKeys);
    if (!aCheck.ok) return fail(`حقل غير معروف في الوكيل ${ak}: ${aCheck.key}`);
    if (!isBoundedString(ag.id, 128, false)) return fail(`معرف وكيل غير صالح: ${ak}`);
    if (!isBoundedString(ag.name, 200, false)) return fail(`اسم وكيل غير صالح: ${ak}`);
    if (!VALID_AGENT_ROLES.has(ag.role)) return fail(`دور وكيل غير صالح: ${ak}`);
    if (
      !Array.isArray(ag.scopes) ||
      ag.scopes.length > 50 ||
      ag.scopes.some((s) => !isBoundedString(s, 64, false) || !VALID_AGENT_SCOPES.has(s))
    ) {
      return fail(`نطاقات وكيل غير صالحة أو غير مسموح بها: ${ak}`);
    }
    if (typeof ag.keyHash !== 'string' || !HEX_64_RE.test(ag.keyHash)) {
      return fail(`بصمة مفتاح وكيل غير صالحة: ${ak}`);
    }
    if (typeof ag.active !== 'boolean') return fail(`حقل active غير صالح للوكيل: ${ak}`);
    if (!isBoundedString(ag.createdAt, 64, false)) return fail(`حقل createdAt غير صالح للوكيل: ${ak}`);
    if (ag.revokedAt !== undefined && !isBoundedString(ag.revokedAt, 64)) {
      return fail(`حقل revokedAt غير صالح للوكيل: ${ak}`);
    }
  }

  if (!isPlainObject(obj.agent.approvals)) return fail('حقل agent.approvals يجب أن يكون كائناً');
  const aprEntries = Object.entries(obj.agent.approvals);
  if (aprEntries.length > MAX_MAP_ENTRIES) return fail('عدد طلبات الموافقة يتجاوز الحد المسموح');
  const allowedAprKeys = new Set([
    'id',
    'requestedByAgentId',
    'requestedByName',
    'actionType',
    'targetType',
    'targetId',
    'targetPhone',
    'templateKey',
    'contentHash',
    'proposalFingerprint',
    'previewText',
    'impactSummary',
    'impact',
    'beforeValues',
    'afterValues',
    'reason',
    'dataSource',
    'expiresAt',
    'idempotencyKey',
    'payload',
    'status',
    'requestedAt',
    'decidedBy',
    'decidedAt',
    'decisionNote',
    'consumedAt',
    'consumedMessageId',
    'executionResult',
    'resultDocRef',
  ]);
  for (const [pk, apr] of aprEntries) {
    if (!isBoundedString(pk, 128, false) || !isPlainObject(apr)) return fail(`طلب موافقة غير صالح: ${pk}`);
    const pCheck = hasOnlyAllowedKeys(apr, allowedAprKeys);
    if (!pCheck.ok) return fail(`حقل غير معروف في طلب الموافقة ${pk}: ${pCheck.key}`);
    if (!isBoundedString(apr.id, 128, false)) return fail(`معرف طلب موافقة غير صالح: ${pk}`);
    if (!isBoundedString(apr.requestedByAgentId, 128, false)) return fail(`معرف طالب الموافقة غير صالح: ${pk}`);
    if (!isBoundedString(apr.requestedByName, 200)) return fail(`اسم طالب الموافقة غير صالح: ${pk}`);
    if (!isBoundedString(apr.actionType, 80, false) || !VALID_APPROVAL_ACTION_TYPES.has(apr.actionType)) {
      return fail(`نوع إجراء الموافقة غير مسموح به: ${pk}`);
    }
    if (apr.targetType !== undefined && !isBoundedString(apr.targetType, 64)) {
      return fail(`نوع الهدف في الموافقة غير صالح: ${pk}`);
    }
    if (apr.targetId !== undefined && !isBoundedString(apr.targetId, 160)) {
      return fail(`معرف الهدف في الموافقة غير صالح: ${pk}`);
    }
    if (apr.targetPhone !== undefined && !isBoundedString(apr.targetPhone, 40)) {
      return fail(`رقم الهاتف في الموافقة غير صالح: ${pk}`);
    }
    if (apr.templateKey !== undefined && !isBoundedString(apr.templateKey, 128)) {
      return fail(`اسم القالب في الموافقة غير صالح: ${pk}`);
    }
    if (apr.contentHash !== undefined && apr.contentHash !== '' && (typeof apr.contentHash !== 'string' || !HEX_64_RE.test(apr.contentHash))) {
      return fail(`بصمة المحتوى في الموافقة غير صالحة: ${pk}`);
    }
    if (apr.proposalFingerprint !== undefined && apr.proposalFingerprint !== '' && (typeof apr.proposalFingerprint !== 'string' || !HEX_64_RE.test(apr.proposalFingerprint))) {
      return fail(`بصمة الطلب في الموافقة غير صالحة: ${pk}`);
    }
    if (apr.previewText !== undefined && !isBoundedString(apr.previewText, 5_000)) {
      return fail(`نص المعاينة في الموافقة غير صالح: ${pk}`);
    }
    if (apr.impactSummary !== undefined && !isBoundedString(apr.impactSummary, 1_000)) {
      return fail(`ملخص الأثر في الموافقة غير صالح: ${pk}`);
    }
    if (apr.impact !== undefined && !isPlainObject(apr.impact)) {
      return fail(`تفاصيل الأثر في الموافقة غير صالحة: ${pk}`);
    }
    if (apr.beforeValues !== undefined && apr.beforeValues !== null && !isPlainObject(apr.beforeValues)) {
      return fail(`قيم ما قبل التنفيذ غير صالحة: ${pk}`);
    }
    if (apr.afterValues !== undefined && apr.afterValues !== null && !isPlainObject(apr.afterValues)) {
      return fail(`قيم ما بعد التنفيذ غير صالحة: ${pk}`);
    }
    if (apr.reason !== undefined && !isBoundedString(apr.reason, 1_000)) {
      return fail(`سبب الاقتراح غير صالح: ${pk}`);
    }
    if (apr.dataSource !== undefined && !isBoundedString(apr.dataSource, 200)) {
      return fail(`مصدر البيانات غير صالح: ${pk}`);
    }
    if (apr.expiresAt !== undefined && !isBoundedString(apr.expiresAt, 64)) {
      return fail(`وقت انتهاء الطلب غير صالح: ${pk}`);
    }
    if (apr.idempotencyKey !== undefined && !isBoundedString(apr.idempotencyKey, 160)) {
      return fail(`مفتاح منع التكرار غير صالح: ${pk}`);
    }
    if (apr.payload !== undefined && !isPlainObject(apr.payload)) {
      return fail(`حمولة طلب الموافقة غير صالحة: ${pk}`);
    }
    if (!VALID_APPROVAL_STATUSES.has(apr.status)) return fail(`حالة الموافقة غير صالحة: ${pk}`);
    if (!isBoundedString(apr.requestedAt, 64, false)) return fail(`وقت طلب الموافقة غير صالح: ${pk}`);
    if (apr.decidedBy !== undefined && !isBoundedString(apr.decidedBy, 120)) return fail(`حقل decidedBy غير صالح: ${pk}`);
    if (apr.decidedAt !== undefined && !isBoundedString(apr.decidedAt, 64)) return fail(`حقل decidedAt غير صالح: ${pk}`);
    if (apr.decisionNote !== undefined && !isBoundedString(apr.decisionNote, 1_000)) return fail(`حقل decisionNote غير صالح: ${pk}`);
    if (apr.consumedAt !== undefined && !isBoundedString(apr.consumedAt, 64)) return fail(`حقل consumedAt غير صالح: ${pk}`);
    if (apr.consumedMessageId !== undefined && !isBoundedString(apr.consumedMessageId, 256)) {
      return fail(`حقل consumedMessageId غير صالح: ${pk}`);
    }
    if (apr.executionResult !== undefined && !isBoundedString(apr.executionResult, 500)) {
      return fail(`حقل executionResult غير صالح: ${pk}`);
    }
    if (apr.resultDocRef !== undefined && !isBoundedString(apr.resultDocRef, 160)) {
      return fail(`مرجع المستند الناتج غير صالح: ${pk}`);
    }
  }

  if (obj.agent.auditLog !== undefined) {
    const res = validateAuditArray(obj.agent.auditLog, 'agent.auditLog');
    if (!res.ok) return res;
  }

  if (obj.agent.draftPurchases !== undefined && !isPlainObject(obj.agent.draftPurchases)) {
    return fail('حقل agent.draftPurchases يجب أن يكون كائناً');
  }
  if (obj.agent.tasks !== undefined && !isPlainObject(obj.agent.tasks)) {
    return fail('حقل agent.tasks يجب أن يكون كائناً');
  }
  if (obj.agent.priceChangeLog !== undefined && (!Array.isArray(obj.agent.priceChangeLog) || obj.agent.priceChangeLog.length > MAX_AUDIT_ENTRIES)) {
    return fail('حقل agent.priceChangeLog غير صالح');
  }
  if (obj.agent.notifications !== undefined && (!Array.isArray(obj.agent.notifications) || obj.agent.notifications.length > 1_000)) {
    return fail('حقل agent.notifications غير صالح');
  }
  if (obj.agent.idempotencyKeys !== undefined && !isPlainObject(obj.agent.idempotencyKeys)) {
    return fail('حقل agent.idempotencyKeys يجب أن يكون كائناً');
  }

  return { ok: true };
}

/**
 * Atomic JSON-file persistent store for WhatsApp & Agent state.
 * - Survives process restarts (temp file + atomic rename)
 * - Deeply validates schema on load, save, and restore (never writes corrupt state)
 * - Quarantines corrupt files and enters reachable degraded mode (throwOnCorrupt: false)
 *   so /api/health reports degraded without leaking file paths and /restore remains reachable
 * - Clears loadError upon successful validated restore
 */
export function createPersistentStore(filePath = '', options = {}) {
  const throwOnCorrupt = options.throwOnCorrupt === true;
  const resolvedPath = filePath ? path.resolve(filePath) : '';
  let state = DEFAULT_STATE();
  let loadError = null;
  let lastSaveError = null;

  const load = () => {
    if (!resolvedPath) return state;
    if (!fs.existsSync(resolvedPath)) {
      loadError = null;
      return state;
    }
    try {
      const raw = fs.readFileSync(resolvedPath, 'utf8');
      const parsed = JSON.parse(raw);
      const valid = validateBackupSchema(parsed);
      if (!valid.ok) throw new Error(valid.error);
      state = {
        version: 1,
        whatsapp: { ...DEFAULT_STATE().whatsapp, ...parsed.whatsapp },
        agent: { ...DEFAULT_STATE().agent, ...parsed.agent },
      };
      loadError = null;
      return state;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON';
      const quarantinePath = `${resolvedPath}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(resolvedPath, quarantinePath);
      } catch {
        // ignore copy error, still record loadError loudly
      }
      loadError = `State file corrupted (${msg}); quarantined copy saved to ${quarantinePath}`;
      if (throwOnCorrupt) throw new Error(loadError);
      return state;
    }
  };

  const save = () => {
    const sanitized = stripSecretsDeep(state);
    const valid = validateBackupSchema(sanitized);
    if (!valid.ok) {
      lastSaveError = valid.error;
      // Do NOT write corrupt state to disk; isolate error cleanly
      return { ok: false, error: valid.error };
    }
    if (!resolvedPath) {
      lastSaveError = null;
      return { ok: true };
    }
    try {
      const dir = path.dirname(resolvedPath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${resolvedPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(sanitized, null, 2), 'utf8');
      fs.renameSync(tmp, resolvedPath);
      lastSaveError = null;
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Write failed';
      lastSaveError = msg;
      return { ok: false, error: msg };
    }
  };

  const exportBackup = () => ({
    exportedAt: new Date().toISOString(),
    ...stripSecretsDeep(state),
  });

  const restoreBackup = (backupObj) => {
    const valid = validateBackupSchema(backupObj);
    if (!valid.ok) return { ok: false, error: valid.error };
    const clean = stripSecretsDeep(backupObj);
    const candidate = {
      version: 1,
      whatsapp: { ...DEFAULT_STATE().whatsapp, ...clean.whatsapp },
      agent: { ...DEFAULT_STATE().agent, ...clean.agent },
    };
    const recheck = validateBackupSchema(candidate);
    if (!recheck.ok) return { ok: false, error: recheck.error };
    const prevState = state;
    const prevErr = loadError;
    state = candidate;
    const saveRes = save();
    if (!saveRes.ok) {
      state = prevState;
      loadError = prevErr;
      return { ok: false, error: `فشل حفظ النسخة المستعادة: ${saveRes.error}` };
    }
    loadError = null;
    lastSaveError = null;
    return { ok: true };
  };

  load();

  return {
    filePath: resolvedPath,
    getState: () => state,
    getLoadError: () => loadError,
    getLastSaveError: () => lastSaveError,
    hasLoadError: () => Boolean(loadError),
    getPublicHealthReason: () => (loadError ? 'state_corrupted' : lastSaveError ? 'save_failed' : null),
    isDegraded: () => Boolean(loadError || lastSaveError),
    save,
    load,
    exportBackup,
    restoreBackup,
  };
}
