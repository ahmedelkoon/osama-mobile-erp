import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createWhatsAppService,
  handleWebhookVerify,
  verifyWebhookSignature,
  APPROVED_TEMPLATES,
} from './server/whatsappService.js';
import {
  createAgentService,
  ALL_AGENT_SCOPES,
} from './server/agentService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const distDir = path.join(__dirname, 'dist');

// Server-side-only instances (dryRun=true by default; zero real messages sent in this batch)
const whatsappService = createWhatsAppService({
  dryRun: process.env.WHATSAPP_DRY_RUN !== 'false',
  unansweredMinutesThreshold: Number(process.env.WA_UNANSWERED_MINUTES) || 30,
});
const agentService = createAgentService({
  rateLimitPerMinute: Number(process.env.AGENT_RATE_LIMIT_PER_MIN) || 60,
});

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
  res.json({
    status: 'ok',
    service: 'osama-mobile-erp',
    whatsappDryRun: whatsappService.dryRun,
    timestamp: new Date().toISOString(),
  });
});

// ================= WhatsApp Business Platform (server-only, dry-run default) =================
app.get('/api/whatsapp/webhook', (req, res) => {
  const result = handleWebhookVerify(req.query, process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '');
  res.status(result.status).type('text/plain').send(result.body);
});

app.post('/api/whatsapp/webhook', (req, res) => {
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
  res.json({ ok: true, dryRun: whatsappService.dryRun, templates: APPROVED_TEMPLATES });
});

// ================= Personal AI Agent (Read-Only by default, approval-gated writes) =================
app.get('/api/agent/scopes', (_req, res) => {
  res.json({ ok: true, scopes: ALL_AGENT_SCOPES, defaultMode: 'read_only' });
});

app.post('/api/agent/approvals', (req, res) => {
  const rawKey = req.get('X-Agent-Key') || '';
  const result = agentService.requestApproval(rawKey, req.body || {});
  if (!result.ok) return res.status(result.status || 401).json({ error: result.error });
  return res.json(result);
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
