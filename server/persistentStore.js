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
    ownerApprovedTemplates: {},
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

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Strictly validates a backup/state object before accepting it on load or restore.
 */
export function validateBackupSchema(obj) {
  if (!isPlainObject(obj)) return { ok: false, error: 'النسخة الاحتياطية يجب أن تكون كائن JSON' };
  if (obj.version !== 1) return { ok: false, error: 'إصدار النسخة الاحتياطية غير مدعوم (المطلوب version: 1)' };
  if (!isPlainObject(obj.whatsapp)) return { ok: false, error: 'قسم whatsapp مفقود أو غير صالح' };
  if (!isPlainObject(obj.agent)) return { ok: false, error: 'قسم agent مفقود أو غير صالح' };
  if (!Array.isArray(obj.whatsapp.seenMessageIds)) {
    return { ok: false, error: 'حقل whatsapp.seenMessageIds يجب أن يكون مصفوفة' };
  }
  if (!isPlainObject(obj.whatsapp.conversations)) {
    return { ok: false, error: 'حقل whatsapp.conversations يجب أن يكون كائناً' };
  }
  if (!isPlainObject(obj.agent.agents)) {
    return { ok: false, error: 'حقل agent.agents يجب أن يكون كائناً' };
  }
  if (!isPlainObject(obj.agent.approvals)) {
    return { ok: false, error: 'حقل agent.approvals يجب أن يكون كائناً' };
  }
  const allowedTopKeys = new Set(['version', 'whatsapp', 'agent', 'exportedAt']);
  for (const k of Object.keys(obj)) {
    if (!allowedTopKeys.has(k)) {
      return { ok: false, error: `حقل غير معروف في النسخة الاحتياطية: ${k}` };
    }
  }
  return { ok: true };
}

/**
 * Atomic JSON-file persistent store for WhatsApp & Agent state.
 * - Survives process restarts (temp file + atomic rename)
 * - Quarantines corrupt files and enters reachable degraded mode (throwOnCorrupt: false)
 *   so /api/health reports degraded and /api/whatsapp-agent/restore remains reachable
 * - Strictly validates backups and clears loadError upon successful restore
 */
export function createPersistentStore(filePath = '', options = {}) {
  const throwOnCorrupt = options.throwOnCorrupt === true;
  const resolvedPath = filePath ? path.resolve(filePath) : '';
  let state = DEFAULT_STATE();
  let loadError = null;

  const load = () => {
    if (!resolvedPath) return state;
    if (!fs.existsSync(resolvedPath)) {
      loadError = null;
      return state;
    }
    const raw = fs.readFileSync(resolvedPath, 'utf8');
    try {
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
    const valid = validateBackupSchema(backupObj);
    if (!valid.ok) return { ok: false, error: valid.error };
    const clean = stripSecretsDeep(backupObj);
    state = {
      version: 1,
      whatsapp: { ...DEFAULT_STATE().whatsapp, ...clean.whatsapp },
      agent: { ...DEFAULT_STATE().agent, ...clean.agent },
    };
    loadError = null;
    save();
    return { ok: true };
  };

  load();

  return {
    filePath: resolvedPath,
    getState: () => state,
    getLoadError: () => loadError,
    isDegraded: () => Boolean(loadError),
    save,
    load,
    exportBackup,
    restoreBackup,
  };
}
