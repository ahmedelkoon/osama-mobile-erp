import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPersistentStore } from './server/persistentStore.js';
import { createFirestoreStore } from './server/firestoreStore.js';
import { createFirestoreErpDataProvider } from './server/erpDataProvider.js';
import {
  createWhatsAppService,
  handleWebhookVerify,
  verifyWebhookSignature,
  APPROVED_TEMPLATES,
} from './server/whatsappService.js';
import {
  createAgentService,
  ALL_AGENT_SCOPES,
  DEFAULT_CATCHUP_MAX_DAYS,
  buildDailyReport,
  buildScheduledReportSummary,
  getDueScheduledReports,
} from './server/agentService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const distDir = path.join(__dirname, 'dist');
const isProdRuntime = process.env.NODE_ENV === 'production' || Boolean(process.env.K_SERVICE);

// Choose cloud Firestore store in production/Cloud Run or when explicitly requested
const requestedBackend = String(process.env.WA_AGENT_STORE_BACKEND || '').toLowerCase();
const useFirestoreStore = requestedBackend === 'firestore' || (isProdRuntime && requestedBackend !== 'file');
const stateFile =
  process.env.WA_AGENT_STATE_FILE || path.join(__dirname, '.data', 'whatsapp-agent-state.json');

const persistentStore = useFirestoreStore
  ? createFirestoreStore()
  : createPersistentStore(stateFile, { throwOnCorrupt: false });

if (useFirestoreStore) {
  await persistentStore.load();
}
if (persistentStore.isDegraded()) {
  // Log full diagnostic internally only — NEVER expose filesystem paths or secrets via HTTP responses
  console.error('[STORE_DEGRADED]', persistentStore.getLoadError() || persistentStore.getLastSaveError());
}

// Strictly read-only Firestore REST ERP data provider (NEVER writes to ERP collections)
const erpDataProvider = createFirestoreErpDataProvider();

// Server-side-only instances (dryRun=true by default; zero real messages sent until Ahmed approves)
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
  approvalReleaser: (approvalId, reason) => agentService.releaseApprovalReservation(approvalId, reason),
});

// Fixed-length SHA-256 timing-safe compare so key length is NEVER leaked by early return
function timingSafeEqualsStr(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || ''), 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(String(b || ''), 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// Cached Google public X.509 certs for zero-dependency Firebase Auth ID Token verification
let cachedCerts = null;
let cachedCertsExpMs = 0;

async function getFirebasePublicCerts() {
  if (cachedCerts && Date.now() < cachedCertsExpMs) return cachedCerts;
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) throw new Error('Failed to load Firebase certs');
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  cachedCerts = await resp.json();
  cachedCertsExpMs = Date.now() + ttlMs;
  return cachedCerts;
}

async function verifyFirebaseIdToken(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  if (header.alg !== 'RS256' || !header.kid) return null;

  const projectId = erpDataProvider.getProjectInfo().projectId;
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    !projectId ||
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec
  ) {
    return null;
  }

  const certs = await getFirebasePublicCerts();
  const cert = certs[header.kid];
  if (!cert) return null;
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const ok = verifier.verify(cert, Buffer.from(sigB64, 'base64url'));
  if (!ok) return null;
  return { uid: String(payload.sub), email: String(payload.email || '') };
}

function getTestAuthUser(bearerToken) {
  if (isProdRuntime || process.env.ALLOW_TEST_AUTH !== 'true') return null;
  try {
    const map = JSON.parse(process.env.TEST_AUTH_USERS_JSON || '{}');
    return map && typeof map === 'object' ? map[bearerToken] || null : null;
  } catch {
    return null;
  }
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
  req.authActor = 'owner';
  next();
}

/**
 * Allows Owner Admin Key OR verified Firebase ID Token with server-verified role owner/manager.
 * Strictly returns 403 for cashiers/technicians/viewers and 401 for unauthenticated requests.
 */
async function requireOwnerOrManagerAuth(req, res, next) {
  try {
    const configuredOwnerKey = process.env.OWNER_ADMIN_KEY || '';
    const providedOwnerKey = req.get('X-Owner-Admin-Key') || '';
    if (configuredOwnerKey && providedOwnerKey && timingSafeEqualsStr(providedOwnerKey, configuredOwnerKey)) {
      req.authActor = 'owner';
      req.authRole = 'owner';
      return next();
    }

    const authHeader = req.get('Authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearer) {
      return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    }

    const testUser = getTestAuthUser(bearer);
    let userRoleInfo = null;
    if (testUser) {
      userRoleInfo = testUser;
    } else {
      const verified = await verifyFirebaseIdToken(bearer);
      if (!verified) {
        return res.status(401).json({ error: 'Invalid or expired authentication token', code: 'UNAUTHORIZED' });
      }
      userRoleInfo = await erpDataProvider.getAppUserRole(verified.uid);
    }

    if (!userRoleInfo || userRoleInfo.active === false) {
      return res.status(403).json({ error: 'الحساب غير مفعّل أو غير مصرح له', code: 'FORBIDDEN' });
    }
    if (userRoleInfo.role !== 'owner' && userRoleInfo.role !== 'manager') {
      return res.status(403).json({
        error: 'صندوق وارد واتساب مخصص للمالك والمشرف فقط — محجوب عن الكاشير.',
        code: 'FORBIDDEN',
      });
    }
    req.authActor = String(userRoleInfo.displayName || userRoleInfo.uid || userRoleInfo.role);
    req.authRole = userRoleInfo.role;
    return next();
  } catch {
    return res.status(401).json({ error: 'Authentication verification failed', code: 'UNAUTHORIZED' });
  }
}

function requireHealthyStore(_req, res, next) {
  if (persistentStore.isDegraded()) {
    const reason = persistentStore.getPublicHealthReason() || 'state_corrupted';
    return res.status(503).json({
      ok: false,
      retryable: true,
      code: reason === 'save_failed' ? 'SAVE_FAILED' : 'STATE_CORRUPTED',
      storeStatus: reason,
      error:
        reason === 'save_failed'
          ? 'تم إيقاف العملية مؤقتاً بسبب فشل حفظ الحالة — أعد المحاولة بعد التعافي.'
          : 'ملف حالة واتساب/الوكيل تالف ومعزول — يرجى الاستعادة عبر POST /api/whatsapp-agent/restore',
    });
  }
  next();
}

function canUseTestDataset() {
  // NEVER allow caller-supplied dataset in production / Cloud Run
  return !isProdRuntime && process.env.ALLOW_TEST_DATASET === 'true';
}

async function resolveErpDataset(req) {
  if (erpDataProvider.isConfigured()) {
    return { source: 'firestore_admin', dataset: await erpDataProvider.fetchDataset() };
  }
  if (canUseTestDataset()) {
    return {
      source: 'test_dataset',
      dataset: req.body?.dataset && typeof req.body.dataset === 'object' ? req.body.dataset : {},
    };
  }
  return null;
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
  const degraded = persistentStore.isDegraded();
  res.status(degraded ? 500 : 200).json({
    status: degraded ? 'degraded' : 'ok',
    service: 'osama-mobile-erp',
    storeBackend: useFirestoreStore ? 'firestore' : 'file',
    whatsappDryRun: whatsappService.dryRun,
    erpDataProviderConfigured: erpDataProvider.isConfigured(),
    ...(degraded ? { storeStatus: persistentStore.getPublicHealthReason() || 'state_corrupted' } : {}),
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

app.get('/api/whatsapp/templates', requireOwnerOrManagerAuth, (_req, res) => {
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

app.get('/api/whatsapp/inbox', requireOwnerOrManagerAuth, requireHealthyStore, (req, res) => {
  const q = String(req.query.q || '');
  const status = String(req.query.status || 'all');
  res.json({
    ok: true,
    dryRun: whatsappService.dryRun,
    conversations: whatsappService.searchConversations({ q, status }),
    unanswered: whatsappService.getUnansweredConversations(),
  });
});

app.patch('/api/whatsapp/conversations/:phone', requireOwnerOrManagerAuth, requireHealthyStore, (req, res) => {
  const conv = whatsappService.updateConversationMeta(req.params.phone, req.body || {}, req.authActor || 'owner');
  res.json({ ok: true, conversation: conv });
});

app.post('/api/whatsapp/send', requireOwnerKey, requireHealthyStore, async (req, res) => {
  try {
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
  } catch (err) {
    console.error('[WA_SEND_ERROR]', err instanceof Error ? err.message : 'unknown');
    return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'تعذر معالجة طلب الإرسال حالياً.' });
  }
});

// ================= Scheduled Cairo Owner Report Tick (Cloud Scheduler or opt-in local timer) =================
app.post('/api/reports/scheduled-tick', requireOwnerKey, requireHealthyStore, async (req, res) => {
  try {
    const schedule = {
      morningTime: process.env.WA_MORNING_REPORT_TIME || '09:00',
      eveningTime: process.env.WA_EVENING_REPORT_TIME || '23:30',
    };
    const catchUpMaxDays = Math.max(
      1,
      Math.min(14, Number(process.env.WA_REPORT_CATCHUP_DAYS) || DEFAULT_CATCHUP_MAX_DAYS)
    );
    const hasCallerClock =
      req.body &&
      Object.prototype.hasOwnProperty.call(req.body, 'nowIso') &&
      req.body.nowIso !== undefined &&
      req.body.nowIso !== null &&
      req.body.nowIso !== '';
    if (hasCallerClock && (isProdRuntime || process.env.ALLOW_TEST_CLOCK !== 'true')) {
      return res.status(400).json({
        ok: false,
        code: 'CALLER_CLOCK_FORBIDDEN',
        error: 'لا يُسمح بتمرير الوقت من المستدعي خارج وضع الاختبار الصريح (ALLOW_TEST_CLOCK=true).',
      });
    }
    const nowDate = hasCallerClock ? new Date(String(req.body.nowIso)) : new Date();
    if (Number.isNaN(nowDate.getTime())) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_CLOCK',
        error: 'صيغة الوقت (nowIso) غير صالحة.',
      });
    }
    const dueList = getDueScheduledReports(
      nowDate,
      schedule,
      (k) => whatsappService.hasSentReport(k),
      { maxDays: catchUpMaxDays }
    );
    if (dueList.length === 0) {
      return res.json({ ok: true, skipped: true, reason: 'no report due', catchUpMaxDays });
    }

    const recipient = process.env.WHATSAPP_RECIPIENT_PHONE || '';
    if (!recipient) {
      return res.status(503).json({ ok: false, error: 'WHATSAPP_RECIPIENT_PHONE is not configured' });
    }

    const resolved = await resolveErpDataset(req);
    if (!resolved) {
      return res.status(503).json({
        ok: false,
        code: 'ERP_DATA_PROVIDER_NOT_CONFIGURED',
        error: 'مصدر بيانات ERP الخادمي (Firestore Admin Read-Only) غير مفعّل بعد — لا يُرسل تقرير بقيم نائبة أو فارغة.',
        catchUpMaxDays,
        pendingReports: dueList,
      });
    }

    const results = [];
    for (const due of dueList) {
      const report = buildDailyReport(
        {
          ...resolved.dataset,
          unansweredWhatsApp: whatsappService.getUnansweredConversations(),
        },
        {
          dateKey: due.dateKey,
          reportType: due.reportType,
          includeCostsProfit: true,
        }
      );
      const summary = buildScheduledReportSummary(report);
      const tplKey = due.reportType === 'morning' ? 'owner_morning_report' : 'owner_evening_report';
      const sendRes = await whatsappService.sendMessage({
        to: recipient,
        templateKey: tplKey,
        templateParams: [due.dateKey, summary],
        isOwnerReport: true,
        reportDedupKey: due.dedupKey,
        actor: 'scheduler',
      });
      results.push({ due, summary, sendRes });
      if (!sendRes.ok && sendRes.code !== 'ALREADY_SENT') {
        return res.status(sendRes.status || 400).json({
          ok: false,
          source: resolved.source,
          catchUpMaxDays,
          due,
          summary,
          sendRes,
          results,
        });
      }
    }
    return res.json({ ok: true, source: resolved.source, catchUpMaxDays, count: results.length, results });
  } catch (err) {
    console.error('[REPORT_TICK_ERROR]', err instanceof Error ? err.message : 'unknown');
    return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'تعذر تنفيذ فحص التقرير المجدول حالياً.' });
  }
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

app.post('/api/agent/reports/daily', requireHealthyStore, async (req, res) => {
  try {
    const rawKey = req.get('X-Agent-Key') || '';
    const auth = agentService.authenticate(rawKey);
    if (!auth.ok) return res.status(auth.status || 401).json({ error: auth.error });

    const resolved = await resolveErpDataset(req);
    if (!resolved) {
      return res.status(503).json({
        error: 'مصدر بيانات ERP الخادمي (Firestore Admin Read-Only) غير مفعّل بعد — لا يُسمح للأجنت بإرسال أرقام من طرفه.',
        code: 'ERP_DATA_PROVIDER_NOT_CONFIGURED',
      });
    }

    const { dateKey, reportType } = req.body || {};
    const result = agentService.readDailyReport(
      rawKey,
      {
        ...resolved.dataset,
        unansweredWhatsApp: whatsappService.getUnansweredConversations(),
      },
      { dateKey, reportType }
    );
    if (!result.ok) return res.status(result.status || 401).json({ error: result.error });
    res.json({ ...result, dataSource: resolved.source });
  } catch (err) {
    console.error('[AGENT_REPORT_ERROR]', err instanceof Error ? err.message : 'unknown');
    return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'تعذر قراءة التقرير اليومي حالياً.' });
  }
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
  try {
    res.json({ ok: true, backup: persistentStore.exportBackup() });
  } catch (err) {
    console.error('[BACKUP_ERROR]', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'تعذر إنشاء النسخة الاحتياطية حالياً.' });
  }
});

app.post('/api/whatsapp-agent/restore', requireOwnerKey, async (req, res) => {
  try {
    const candidate =
      req.body && Object.prototype.hasOwnProperty.call(req.body, 'backup') ? req.body.backup : req.body;
    const result = await persistentStore.restoreBackup(candidate);
    if (!result.ok) return res.status(400).json(result);
    // Immediately reload live memory in both services so no restart is needed
    agentService.reload();
    whatsappService.reload();
    res.json({ ok: true, restoredAt: new Date().toISOString(), degraded: persistentStore.isDegraded() });
  } catch (err) {
    console.error('[RESTORE_ERROR]', err instanceof Error ? err.message : 'unknown');
    res.status(400).json({ ok: false, code: 'INVALID_BACKUP', error: 'النسخة الاحتياطية غير صالحة أو تعذر استعادتها.' });
  }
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

// Global error isolation: malformed JSON or unexpected errors NEVER crash server or leak paths/stacks
app.use((err, _req, res, _next) => {
  if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400))) {
    return res.status(400).json({ ok: false, code: 'INVALID_JSON', error: 'صيغة JSON في الطلب غير صالحة.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'حجم الطلب يتجاوز الحد المسموح.' });
  }
  console.error('[HTTP_ERROR]', err instanceof Error ? err.message : 'unknown');
  if (res.headersSent) return;
  return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'حدث خطأ داخلي غير متوقع.' });
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(port, host, () => {
  console.log(`Server listening on http://localhost:${port}`);
});
