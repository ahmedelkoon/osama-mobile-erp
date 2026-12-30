import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from './whatsappService.js';

const DEFAULT_STATE = () => ({
  version: 1,
  whatsapp: {
    seenMessageIds: [],
    conversations: {},
    auditLog: [],
    ownerFallbackReports: [],
    sentReports: {},
    sentAlerts: {},
  },
  agent: {
    agents: {},
    approvals: {},
    auditLog: [],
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

function stripSecretsDeep(value) {
  if (Array.isArray(value)) return value.map(stripSecretsDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_SECRET_KEYS.has(k)) continue;
      out[k] = stripSecretsDeep(v);
    }
    return out;
  }
  if (typeof value === 'string') return redactSecrets(value);
  return value;
}

/**
 * Atomic JSON-file persistent store for WhatsApp & Agent state.
 * - Survives process restarts (temp file + atomic rename)
 * - Never stores raw tokens/API keys
 * - Provides secret-free backup & restore helpers
 */
export function createPersistentStore(filePath = '') {
  const resolvedPath = filePath ? path.resolve(filePath) : '';
  let state = DEFAULT_STATE();

  const load = () => {
    if (!resolvedPath) return state;
    try {
      if (fs.existsSync(resolvedPath)) {
        const raw = fs.readFileSync(resolvedPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          state = {
            version: 1,
            whatsapp: { ...DEFAULT_STATE().whatsapp, ...(parsed.whatsapp || {}) },
            agent: { ...DEFAULT_STATE().agent, ...(parsed.agent || {}) },
          };
        }
      }
    } catch {
      state = DEFAULT_STATE();
    }
    return state;
  };

  const save = () => {
    if (!resolvedPath) return;
    const dir = path.dirname(resolvedPath);
    fs.mkdirSync(dir, { recursive: true });
    const sanitized = stripSecretsDeep(state);
    const tmp = `${resolvedPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(sanitized, null, 2), 'utf8');
    fs.renameSync(tmp, resolvedPath);
  };

  const exportBackup = () => ({
    exportedAt: new Date().toISOString(),
    ...stripSecretsDeep(state),
  });

  const restoreBackup = (backupObj) => {
    if (!backupObj || typeof backupObj !== 'object') {
      return { ok: false, error: 'ملف النسخة الاحتياطية غير صالح' };
    }
    const clean = stripSecretsDeep(backupObj);
    state = {
      version: 1,
      whatsapp: { ...DEFAULT_STATE().whatsapp, ...(clean.whatsapp || {}) },
      agent: { ...DEFAULT_STATE().agent, ...(clean.agent || {}) },
    };
    save();
    return { ok: true };
  };

  load();

  return {
    filePath: resolvedPath,
    getState: () => state,
    save,
    load,
    exportBackup,
    restoreBackup,
  };
}
