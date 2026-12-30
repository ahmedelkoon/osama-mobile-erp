import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_STATE,
  stripSecretsDeep,
  validateBackupSchema,
} from './persistentStore.js';
import {
  createGoogleAccessTokenProvider,
  decodeFirestoreValue,
  encodeFirestoreValue,
} from './erpDataProvider.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadFirebaseConfig() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, '..', 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export const WARN_CLOUD_STATE_BYTES = 700_000;
export const MAX_CLOUD_STATE_BYTES = 900_000;

/**
 * Multi-instance-safe Firestore persistent state store using Firestore REST transactions
 * and optimistic concurrency (`updateTime` preconditions).
 * - Implements the same interface as `createPersistentStore` PLUS async `runAtomic(mutator)`.
 * - Reuses `validateBackupSchema` and `stripSecretsDeep` so corrupt state is never saved.
 * - Enforces explicit 900KB document size cap with early warning at 700KB so writes never silently exceed Firestore 1MiB limit.
 * - Never leaks secrets or internal paths in `getPublicHealthReason()`.
 */
export function createFirestoreStore(options = {}) {
  const cfg = loadFirebaseConfig();
  const projectId = String(options.projectId || process.env.FIRESTORE_PROJECT_ID || cfg.projectId || '').trim();
  const databaseId = String(
    options.databaseId || process.env.FIRESTORE_DATABASE_ID || cfg.firestoreDatabaseId || '(default)'
  ).trim();
  const collectionId = String(options.collectionId || process.env.WA_AGENT_STATE_COLLECTION || 'whatsappAgentState').trim();
  const docId = String(options.docId || process.env.WA_AGENT_STATE_DOC || 'singleton').trim();
  const maxRetries = Number(options.maxRetries) > 0 ? Number(options.maxRetries) : 6;
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  const tokenProvider =
    typeof options.tokenProvider === 'function'
      ? options.tokenProvider
      : createGoogleAccessTokenProvider({
          scope: 'https://www.googleapis.com/auth/datastore',
          fetchImpl,
        });

  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;
  const docPath = `projects/${projectId}/databases/${databaseId}/documents/${collectionId}/${docId}`;
  const docUrl = `${baseUrl}/${encodeURIComponent(collectionId)}/${encodeURIComponent(docId)}`;

  let state = DEFAULT_STATE();
  let lastUpdateTime = null;
  let loadError = null;
  let lastSaveError = null;

  const parseRawDoc = (doc) => {
    if (!doc || !doc.fields?.stateJson) {
      return { state: DEFAULT_STATE(), updateTime: doc?.updateTime || null, bytes: 0 };
    }
    const rawJson = decodeFirestoreValue(doc.fields.stateJson);
    const rawStr = typeof rawJson === 'string' ? rawJson : JSON.stringify(rawJson);
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    const valid = validateBackupSchema(parsed);
    if (!valid.ok) throw new Error(valid.error);
    const bytes = Buffer.byteLength(rawStr, 'utf8');
    return {
      state: {
        version: 1,
        whatsapp: { ...DEFAULT_STATE().whatsapp, ...parsed.whatsapp },
        agent: { ...DEFAULT_STATE().agent, ...parsed.agent },
      },
      updateTime: doc.updateTime || null,
      bytes,
    };
  };

  let lastStateBytes = 0;

  const buildWritePayload = (candidate, updateTime) => {
    const clean = stripSecretsDeep(candidate);
    if (clean?.whatsapp && Array.isArray(clean.whatsapp.sendTimestamps)) {
      const cutoff = Date.now() - 5 * 60_000;
      clean.whatsapp.sendTimestamps = clean.whatsapp.sendTimestamps.filter((t) => typeof t === 'number' && t >= cutoff);
    }
    const valid = validateBackupSchema(clean);
    if (!valid.ok) {
      return { ok: false, error: valid.error };
    }
    const serialized = JSON.stringify(clean);
    const bytes = Buffer.byteLength(serialized, 'utf8');
    if (bytes > MAX_CLOUD_STATE_BYTES) {
      return {
        ok: false,
        code: 'CLOUD_STATE_TOO_LARGE',
        error: `حجم الحالة السحابية (${bytes} بايت) تجاوز الحد الآمن (${MAX_CLOUD_STATE_BYTES} بايت) — يلزم أرشفة السجلات القديمة أو تقسيم التخزين.`,
      };
    }
    if (bytes >= WARN_CLOUD_STATE_BYTES) {
      console.warn(`[CLOUD_STATE_SIZE_WARNING] bytes=${bytes} warnAt=${WARN_CLOUD_STATE_BYTES} maxBytes=${MAX_CLOUD_STATE_BYTES}`);
    }
    lastStateBytes = bytes;
    const write = {
      update: {
        name: docPath,
        fields: {
          version: encodeFirestoreValue(1),
          updatedAt: encodeFirestoreValue(new Date().toISOString()),
          stateBytes: encodeFirestoreValue(bytes),
          stateJson: encodeFirestoreValue(serialized),
        },
      },
    };
    if (updateTime) {
      write.currentDocument = { updateTime };
    } else {
      write.currentDocument = { exists: false };
    }
    return { ok: true, write, clean, bytes };
  };

  const readRemote = async (token, transactionId = '') => {
    const qs = transactionId ? `?transaction=${encodeURIComponent(transactionId)}` : '';
    const resp = await fetchImpl(`${docUrl}${qs}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (resp.status === 404) {
      return { exists: false, state: DEFAULT_STATE(), updateTime: null, bytes: 0 };
    }
    if (!resp.ok) {
      throw new Error(`Cloud store read failed (HTTP ${resp.status})`);
    }
    const doc = await resp.json();
    const parsed = parseRawDoc(doc);
    return { exists: true, state: parsed.state, updateTime: parsed.updateTime, bytes: parsed.bytes };
  };

  const load = async () => {
    try {
      const token = await tokenProvider();
      const remote = await readRemote(token);
      state = remote.state;
      lastUpdateTime = remote.updateTime;
      lastStateBytes = Number(remote.bytes) || 0;
      if (lastStateBytes >= WARN_CLOUD_STATE_BYTES) {
        console.warn(`[CLOUD_STATE_SIZE_WARNING] bytes=${lastStateBytes} warnAt=${WARN_CLOUD_STATE_BYTES} maxBytes=${MAX_CLOUD_STATE_BYTES}`);
      }
      loadError = null;
      return state;
    } catch (err) {
      loadError = `Cloud store corrupted or unreachable (${err instanceof Error ? err.message : 'unknown'})`;
      return state;
    }
  };

  /**
   * Commits current state to Firestore with optimistic concurrency (`updateTime`).
   * On contention (409/412) returns `{ ok: false, retryable: true, code: 'CONFLICT' }`.
   */
  const commitCandidate = async (candidate, expectedUpdateTime = lastUpdateTime) => {
    const built = buildWritePayload(candidate, expectedUpdateTime);
    if (!built.ok) {
      lastSaveError = built.error;
      return { ok: false, ...(built.code ? { code: built.code } : {}), error: built.error };
    }
    try {
      const token = await tokenProvider();
      const resp = await fetchImpl(`${baseUrl}:commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes: [built.write] }),
      });
      if (resp.status === 409 || resp.status === 412) {
        return { ok: false, retryable: true, code: 'CONFLICT', error: 'تعارض كتابة متزامن — يرجى إعادة المحاولة.' };
      }
      if (!resp.ok) {
        lastSaveError = `Cloud store write failed (HTTP ${resp.status})`;
        return { ok: false, error: lastSaveError };
      }
      const data = await resp.json().catch(() => ({}));
      const newUpdateTime = data?.writeResults?.[0]?.updateTime || data?.commitTime || new Date().toISOString();
      state = built.clean;
      lastUpdateTime = newUpdateTime;
      lastSaveError = null;
      loadError = null;
      return { ok: true, updateTime: newUpdateTime };
    } catch (err) {
      lastSaveError = err instanceof Error ? err.message : 'Cloud store write failed';
      return { ok: false, error: lastSaveError };
    }
  };

  /**
   * Multi-instance atomic read-modify-write with automatic retry on concurrent conflict.
   * Ensures two Cloud Run instances can NEVER overwrite each other or send duplicate reports/approvals.
   */
  const runAtomic = async (mutator) => {
    if (loadError) {
      return { ok: false, code: 'STATE_CORRUPTED', retryable: true, error: 'الحالة السحابية تالفة أو غير متاحة.' };
    }
    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      let token;
      try {
        token = await tokenProvider();
      } catch (err) {
        lastSaveError = err instanceof Error ? err.message : 'Auth token failed';
        return { ok: false, code: 'SAVE_FAILED', retryable: true, error: lastSaveError };
      }

      let remote;
      try {
        remote = await readRemote(token);
      } catch (err) {
        loadError = err instanceof Error ? err.message : 'Cloud store read failed';
        return { ok: false, code: 'STATE_CORRUPTED', retryable: true, error: loadError };
      }

      const working = JSON.parse(JSON.stringify(remote.state));
      const outcome = await mutator(working);
      if (outcome && outcome.abort === true) {
        state = remote.state;
        lastUpdateTime = remote.updateTime;
        return outcome;
      }

      const saved = await commitCandidate(working, remote.updateTime);
      if (saved.ok) {
        return { ok: true, ...(outcome || {}) };
      }
      if (!saved.retryable) {
        return saved;
      }
      // Small jittered backoff before retrying transaction on contention
      await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 25)));
    }
    lastSaveError = 'تم تجاوز عدد محاولات القفل المتزامن.';
    return { ok: false, code: 'LOCK_CONTENTION', retryable: true, error: lastSaveError };
  };

  const save = async () => commitCandidate(state, lastUpdateTime);

  const exportBackup = () => ({
    exportedAt: new Date().toISOString(),
    ...stripSecretsDeep(state),
  });

  const restoreBackup = async (backupObj) => {
    const valid = validateBackupSchema(backupObj);
    if (!valid.ok) return { ok: false, error: valid.error };
    const clean = stripSecretsDeep(backupObj);
    const candidate = {
      version: 1,
      whatsapp: { ...DEFAULT_STATE().whatsapp, ...clean.whatsapp },
      agent: { ...DEFAULT_STATE().agent, ...clean.agent },
    };
    const token = await tokenProvider().catch(() => '');
    let remoteUpdateTime = lastUpdateTime;
    if (token) {
      try {
        const resp = await fetchImpl(docUrl, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
        if (resp.status === 404) remoteUpdateTime = null;
        else if (resp.ok) {
          const doc = await resp.json();
          remoteUpdateTime = doc?.updateTime || null;
        }
      } catch {
        // proceed with cached updateTime
      }
    }
    const res = await commitCandidate(candidate, remoteUpdateTime);
    if (!res.ok) return { ok: false, error: `فشل حفظ النسخة السحابية: ${res.error}` };
    loadError = null;
    lastSaveError = null;
    return { ok: true };
  };

  return {
    backend: 'firestore',
    getState: () => state,
    getLoadError: () => loadError,
    getLastSaveError: () => lastSaveError,
    hasLoadError: () => Boolean(loadError),
    getPublicHealthReason: () => (loadError ? 'state_corrupted' : lastSaveError ? 'save_failed' : null),
    isDegraded: () => Boolean(loadError || lastSaveError),
    getSizeInfo: () => ({
      bytes: lastStateBytes,
      warnBytes: WARN_CLOUD_STATE_BYTES,
      maxBytes: MAX_CLOUD_STATE_BYTES,
      pct: Math.round((lastStateBytes / MAX_CLOUD_STATE_BYTES) * 1000) / 10,
      warning: lastStateBytes >= WARN_CLOUD_STATE_BYTES,
    }),
    load,
    save,
    runAtomic,
    exportBackup,
    restoreBackup,
  };
}
