import crypto from 'node:crypto';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPersistentStore } from './server/persistentStore.js';
import {
  createWhatsAppService,
  handleWebhookVerify,
  verifyWebhookSignature,
  APPROVED_TEMPLATES,
} from './server/whatsappService.js';
import {
  createAgentService,
  ALL_AGENT_SCOPES,
  getDueScheduledReport,
} from './server/agentService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const distDir = path.join(__dirname, 'dist');

// Persistent server-side state (single-instance local testing; swap adapter for Firestore/GCS before multi-instance Cloud Run)
// throwOnCorrupt: false keeps /api/health (degraded) and /api/whatsapp-agent/restore reachable!
const stateFile =
  process.env.WA_AGENT_STATE_FILE || path.join(__dirname, '.data', 'whatsapp-agent-state.json');
const persistentStore = createPersistentStore(stateFile, { throwOnCorrupt: false });

// Server-side-only instances (dryRun=true by default; zero real messages sent in this batch)
const agentService = createAgentService({
  store: persistentStore,
  rateLimitPerMinute: Number(process.env.AGENT_RATE_LIMIT_PER_MIN) || 60,
});
const whatsappService = createWhatsAppService({
  store: persistentStore,
  dryRun: process.env.WHATSAPP_DRY_RUN !== 'false',
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  accessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
  unansweredMinutesThreshold: Number(process.env.WA_UNANSWERED_MINUTES) || 30,
  approvalVerifier: (approvalId, ctx) => agentService.verifyApprovalRecord(approvalId, ctx),
  approvalConsumer: (approvalId, messageId) => agentService.consumeApprovalRecord(approvalId, messageId),
});

// Fixed-length SHA-256 timing-safe compare so key length is NEVER leaked by early return
function timingSafeEqualsStr(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || ''), 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(String(b || ''), 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function requireOwnerKey(req, res, next) {
  const configured = process.env.OWNER_ADMIN_KEY || '';
  if (!configured) {
    return res.status(503).json({ error: 'OWNER_ADMIN_KEY is not configured on server' });
  }
  const provided = req.get('X-Owner-Admin-Key') || '';
  if (!provided || !timingSafeEqualsStr(provided, configured)) {
    return res.status(401).json({ error: 'Unauthorized owner action' });
  }
  next();
}

function requireHealthyStore(_req, res, next) {
  if (persistentStore.isDegraded()) {
    return res.status(503).json({
      error: 'ملف حالة واتساب/الوكيل تالف ومعزول — يرجى الاستعادة عبر POST /api/whatsapp-agent/restore',
      code: 'STATE_CORRUPTED',
      storeError: persistentStore.getLoadError(),
    });
  }
  next();
}

app.disable('x-powered-by');
app.use(
  express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      // Preserve exact raw bytes for Meta X-Hub-Signature-256 verification
      req.rawBody = buf;
    },
  })
);

// Baseline security headers (compatible with Firebase Google Sign-In popups & camera barcode scanner)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  next();
});

app.get('/api/health', (_req, res) => {
  const storeError = persistentStore.getLoadError();
  res.status(storeError ? 500 : 200).json({
    status: storeError ? 'degraded' : 'ok',
    service: 'osama-mobile-erp',
    whatsappDryRun: whatsappService.dryRun,
    ...(storeError ? { storeError } : {}),
    timestamp: new Date().toISOString(),
  });
});

// ================= WhatsApp Business Platform (server-only, dry-run default) =================
app.get('/api/whatsapp/webhook', (req, res) => {
  const result = handleWebhookVerify(req.query, process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '');
  res.status(result.status).type('text/plain').send(result.body);
});

app.post('/api/whatsapp/webhook', requireHealthyStore, (req, res) => {
  const appSecret = process.env.WHATSAPP_APP_SECRET || '';
  if (!appSecret) {
    return res.status(503).json({ error: 'WHATSAPP_APP_SECRET is not configured on server' });
  }
  const sig = req.get('X-Hub-Signature-256') || '';
  if (!verifyWebhookSignature(req.rawBody || '', sig, appSecret)) {
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }
  const summary = whatsappService.ingestWebhook(req.body);
  return res.json({ ok: true, ...summary });
});

app.get('/api/whatsapp/templates', (_req, res) => {
  res.json({
    ok: true,
    dryRun: whatsappService.dryRun,
    templates: APPROVED_TEMPLATES,
    ownerApprovedTemplates: whatsappService.getOwnerApprovedTemplates(),
  });
});

app.post('/api/whatsapp/templates/:key/approve', requireOwnerKey, requireHealthyStore, (req, res) => {
  const result = whatsappService.approveTemplate(req.params.key, 'owner');
  if (!result.ok) return res.status(400).json(result);
  res.json(result);
});

app.delete('/api/whatsapp/templates/:key/approve', requireOwnerKey, requireHealthyStore, (req, res) => {
  const result = whatsappService.revokeTemplateApproval(req.params.key, 'owner');
  res.json(result);
});

app.get('/api/whatsapp/inbox', requireOwnerKey, requireHealthyStore, (req, res) => {
  const q = String(req.query.q || '');
  const status = String(req.query.status || 'all');
  res.json({
    ok: true,
    dryRun: whatsappService.dryRun,
    conversations: whatsappService.searchConversations({ q, status }),
    unanswered: whatsappService.getUnansweredConversations(),
  });
});

app.patch('/api/whatsapp/conversations/:phone', requireOwnerKey, requireHealthyStore, (req, res) => {
  const conv = whatsappService.updateConversationMeta(req.params.phone, req.body || {}, 'owner');
  res.json({ ok: true, conversation: conv });
});

app.post('/api/whatsapp/send', requireOwnerKey, requireHealthyStore, async (req, res) => {
  // Explicit allowlist: callers can NEVER spoof isOwnerReport, simulateFailure, or actor
  const { to, text, templateKey, templateParams, approvalId } = req.body || {};
  const result = await whatsappService.sendMessage({
    to: String(to || ''),
    text: String(text || ''),
    templateKey: String(templateKey || ''),
    templateParams: Array.isArray(templateParams) ? templateParams.map((p) => String(p)) : [],
    approvalId: String(approvalId || ''),
    actor: 'owner',
    isOwnerReport: false,
  });
  if (!result.ok) return res.status(result.status || 400).json(result);
  return res.json(result);
});

// ================= Scheduled Cairo Owner Report Tick (Cloud Scheduler or opt-in local timer) =================
app.post('/api/reports/scheduled-tick', requireOwnerKey, requireHealthyStore, async (req, res) => {
  const schedule = {
    morningTime: process.env.WA_MORNING_REPORT_TIME || '09:00',
    eveningTime: process.env.WA_EVENING_REPORT_TIME || '23:30',
  };
  const nowDate = req.body?.nowIso ? new Date(req.body.nowIso) : new Date();
  const due = getDueScheduledReport(nowDate, schedule, (k) => whatsappService.hasSentReport(k));
  if (!due) return res.json({ ok: true, skipped: true, reason: 'no report due' });

  const recipient = process.env.WHATSAPP_RECIPIENT_PHONE || '';
  if (!recipient) {
    return res.status(503).json({ ok: false, error: 'WHATSAPP_RECIPIENT_PHONE is not configured' });
  }
  const tplKey = due.reportType === 'morning' ? 'owner_morning_report' : 'owner_evening_report';
  const sendRes = await whatsappService.sendMessage({
    to: recipient,
    templateKey: tplKey,
    templateParams: [due.dateKey, due.reportType],
    isOwnerReport: true,
    reportDedupKey: due.dedupKey,
    actor: 'scheduler',
  });
  if (!sendRes.ok) return res.status(sendRes.status || 400).json(sendRes);
  return res.json({ ok: true, due, sendRes });
});

// ================= Personal AI Agent (Read-Only by default, strict scopes, approval-gated writes) =================
app.get('/api/agent/scopes', (_req, res) => {
  res.json({ ok: true, scopes: ALL_AGENT_SCOPES, defaultMode: 'read_only' });
});

app.post('/api/agent/keys', requireOwnerKey, requireHealthyStore, (req, res) => {
  const { name, scopes, role } = req.body || {};
  const created = agentService.registerAgent({ name, scopes, role });
  res.status(201).json({ ok: true, ...created });
});

app.get('/api/agent/keys', requireOwnerKey, requireHealthyStore, (_req, res) => {
  res.json({ ok: true, agents: agentService.getAgents() });
});

app.post('/api/agent/keys/:id/revoke', requireOwnerKey, requireHealthyStore, (req, res) => {
  const result = agentService.revokeAgentKey(req.params.id, 'owner');
  if (!result.ok) return res.status(404).json(result);
  res.json(result);
});

app.post('/api/agent/reports/daily', requireHealthyStore, (req, res) => {
  const rawKey = req.get('X-Agent-Key') || '';
  const auth = agentService.authenticate(rawKey);
  if (!auth.ok) return res.status(auth.status || 401).json({ error: auth.error });

  const allowTestDataset = process.env.ALLOW_TEST_DATASET === 'true';
  if (!allowTestDataset) {
    return res.status(503).json({
      error: 'مصدر بيانات ERP الخادمي (Firestore Admin Read-Only) غير مفعّل بعد — لا يُسمح للأجنت بإرسال أرقام من طرفه.',
      code: 'ERP_DATA_PROVIDER_NOT_CONFIGURED',
    });
  }

  const { dataset = {}, dateKey, reportType } = req.body || {};
  const result = agentService.readDailyReport(
    rawKey,
    {
      ...dataset,
      unansweredWhatsApp: whatsappService.getUnansweredConversations(),
    },
    { dateKey, reportType }
  );
  if (!result.ok) return res.status(result.status || 401).json({ error: result.error });
  res.json(result);
});

app.get('/api/agent/approvals', requireOwnerKey, requireHealthyStore, (_req, res) => {
  res.json({ ok: true, approvals: agentService.getApprovals() });
});

app.post('/api/agent/approvals', requireHealthyStore, (req, res) => {
  const rawKey = req.get('X-Agent-Key') || '';
  const result = agentService.requestApproval(rawKey, req.body || {});
  if (!result.ok) return res.status(result.status || 401).json({ error: result.error });
  return res.json(result);
});

app.post('/api/agent/approvals/:id/decide', requireOwnerKey, requireHealthyStore, (req, res) => {
  const result = agentService.decideApproval(req.params.id, {
    decision: req.body?.decision,
    decidedBy: 'owner',
    note: req.body?.note || '',
  });
  if (!result.ok) return res.status(result.status || 400).json(result);
  res.json(result);
});

app.get('/api/agent/audit', requireOwnerKey, requireHealthyStore, (_req, res) => {
  res.json({
    ok: true,
    whatsappAudit: whatsappService.getAuditLog(),
    agentAudit: agentService.getAuditLog(),
    ownerFallbackReports: whatsappService.getOwnerFallbackReports(),
  });
});

app.get('/api/whatsapp-agent/backup', requireOwnerKey, (_req, res) => {
  res.json({ ok: true, backup: persistentStore.exportBackup() });
});

app.post('/api/whatsapp-agent/restore', requireOwnerKey, (req, res) => {
  const result = persistentStore.restoreBackup(req.body?.backup || req.body);
  if (!result.ok) return res.status(400).json(result);
  // Immediately reload live memory in both services so no restart is needed
  agentService.reload();
  whatsappService.reload();
  res.json({ ok: true, restoredAt: new Date().toISOString(), degraded: persistentStore.isDegraded() });
});

app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Long-lived immutable cache for Vite hashed assets; return real 404 if a hashed asset is missing
app.use(
  '/assets',
  express.static(path.join(distDir, 'assets'), {
    maxAge: '1y',
    immutable: true,
    index: false,
  })
);
app.get('/assets/*', (_req, res) => {
  res.status(404).type('text/plain').send('Asset not found');
});

app.use(
  express.static(distDir, {
    maxAge: '1h',
    index: false,
  })
);

app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(distDir, 'index.html'));
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(port, host, () => {
  console.log(`Server listening on http://localhost:${port}`);
});
