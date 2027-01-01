import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

/**
 * Decodes a Firestore REST typed Value object into plain JS.
 */
export function decodeFirestoreValue(value) {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return String(value.timestampValue);
  if ('stringValue' in value) return String(value.stringValue);
  if ('arrayValue' in value) {
    const items = Array.isArray(value.arrayValue?.values) ? value.arrayValue.values : [];
    return items.map(decodeFirestoreValue);
  }
  if ('mapValue' in value) {
    const fields = value.mapValue?.fields || {};
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return null;
}

/**
 * Encodes a plain JS value into a Firestore REST typed Value object.
 */
export function encodeFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { nullValue: null };
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(encodeFirestoreValue) } };
  }
  if (typeof value === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      fields[k] = encodeFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { nullValue: null };
}

export function decodeFirestoreDoc(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const out = {};
  if (doc.name) {
    const parts = String(doc.name).split('/');
    out.id = parts[parts.length - 1];
  }
  const fields = doc.fields || {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

/**
 * Creates a Google OAuth2 access token provider using:
 * 1) Service account JSON file (GOOGLE_APPLICATION_CREDENTIALS) via RS256 JWT (no external deps)
 * 2) GCP Cloud Run Metadata Server (default ADC on Cloud Run)
 */
export function createGoogleAccessTokenProvider({
  scope = 'https://www.googleapis.com/auth/datastore',
  credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || '',
  fetchImpl = globalThis.fetch,
} = {}) {
  let cachedToken = '';
  let expiresAtMs = 0;

  return async function getAccessToken() {
    if (cachedToken && Date.now() < expiresAtMs - 60_000) {
      return cachedToken;
    }

    if (credentialsPath && fs.existsSync(credentialsPath)) {
      const sa = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
      const nowSec = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const claim = Buffer.from(
        JSON.stringify({
          iss: sa.client_email,
          scope,
          aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
          exp: nowSec + 3600,
          iat: nowSec,
        })
      ).toString('base64url');
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${header}.${claim}`);
      const sig = signer.sign(sa.private_key, 'base64url');
      const jwt = `${header}.${claim}.${sig}`;

      const resp = await fetchImpl(sa.token_uri || 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: jwt,
        }).toString(),
      });
      if (!resp.ok) {
        throw new Error(`OAuth token exchange failed (HTTP ${resp.status})`);
      }
      const data = await resp.json();
      cachedToken = String(data.access_token || '');
      expiresAtMs = Date.now() + Number(data.expires_in || 3600) * 1000;
      if (!cachedToken) throw new Error('Empty OAuth access token');
      return cachedToken;
    }

    // Cloud Run / GCE Metadata server ADC
    const metaResp = await fetchImpl(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      { headers: { 'Metadata-Flavor': 'Google' } }
    );
    if (!metaResp.ok) {
      throw new Error('Server Firestore credentials are not configured');
    }
    const meta = await metaResp.json();
    cachedToken = String(meta.access_token || '');
    expiresAtMs = Date.now() + Number(meta.expires_in || 300) * 1000;
    if (!cachedToken) throw new Error('Empty metadata access token');
    return cachedToken;
  };
}

/**
 * Strictly READ-ONLY Firestore REST ERP Data Provider.
 * - Exposes ONLY query/get methods — ZERO write/patch/delete/commit capability.
 * - Workspace ownerId is ALWAYS server-configured (callers can NEVER override ownerId).
 */
/**
 * Pure helper merging isolated read-only financial collections into public ERP docs
 * exclusively for server-side authorized owner reporting.
 */
export function mergeIsolatedErpFinancials({
  products = [],
  sales = [],
  repairs = [],
  transactions = [],
  productFinancials = [],
  saleFinancials = [],
  repairFinancials = [],
  transactionFinancials = [],
}) {
  const byId = (arr) => {
    const map = new Map();
    for (const d of arr) if (d?.id) map.set(d.id, d);
    return map;
  };
  const sameOwner = (pub, fin) =>
    !pub?.ownerId || !fin?.ownerId || String(pub.ownerId) === String(fin.ownerId);

  const pf = byId(productFinancials);
  const sf = byId(saleFinancials);
  const rf = byId(repairFinancials);
  const tf = byId(transactionFinancials);

  const missingSaleFinancialIds = [];

  const mergedSales = sales.map((s) => {
    const f = sf.get(s.id);
    if (!f || !sameOwner(s, f)) {
      if (s.status === 'completed' && s.costTotal === undefined && s.profit === undefined) {
        missingSaleFinancialIds.push(s.id);
      }
      return s;
    }
    const items = Array.isArray(s.items)
      ? s.items.map((li, idx) =>
          typeof f.lineCosts?.[idx] === 'number' && Number.isFinite(f.lineCosts[idx])
            ? { ...li, costPrice: Math.max(0, f.lineCosts[idx]) }
            : li
        )
      : s.items;
    return {
      ...s,
      ...(f.costTotal !== undefined ? { costTotal: Number(f.costTotal) || 0 } : {}),
      ...(f.profit !== undefined ? { profit: Number(f.profit) || 0 } : {}),
      ...(items ? { items } : {}),
    };
  });

  return {
    products: products.map((p) => {
      const f = pf.get(p.id);
      return f && sameOwner(p, f) && f.costPrice !== undefined
        ? { ...p, costPrice: Number(f.costPrice) || 0 }
        : p;
    }),
    sales: mergedSales,
    repairs: repairs.map((r) => {
      const f = rf.get(r.id);
      if (!f || !sameOwner(r, f)) return r;
      const partsLog = Array.isArray(r.partsLog)
        ? r.partsLog.map((pl, idx) =>
            typeof f.lineCosts?.[idx] === 'number' && Number.isFinite(f.lineCosts[idx])
              ? { ...pl, cost: Math.max(0, f.lineCosts[idx]) }
              : pl
          )
        : r.partsLog;
      return {
        ...r,
        ...(f.partsCost !== undefined ? { partsCost: Number(f.partsCost) || 0 } : {}),
        ...(partsLog ? { partsLog } : {}),
      };
    }),
    transactions: transactions.map((t) => {
      const f = tf.get(t.id);
      if (!f || !sameOwner(t, f)) return t;
      const isPurchaseDoc = t.type === 'purchase' || t.type === 'purchase_return';
      const items = Array.isArray(t.items)
        ? t.items.map((li, idx) => ({
            ...li,
            ...(isPurchaseDoc && typeof f.purchaseUnitCosts?.[idx] === 'number' && Number.isFinite(f.purchaseUnitCosts[idx])
              ? { unitPrice: Math.max(0, f.purchaseUnitCosts[idx]) }
              : {}),
            ...(typeof f.priorCostPrices?.[idx] === 'number' && Number.isFinite(f.priorCostPrices[idx])
              ? { priorCostPrice: Math.max(0, f.priorCostPrices[idx]) }
              : {}),
          }))
        : t.items;
      return {
        ...t,
        ...(f.costTotal !== undefined ? { costTotal: Number(f.costTotal) || 0 } : {}),
        ...(f.profit !== undefined ? { profit: Number(f.profit) || 0 } : {}),
        ...(items ? { items } : {}),
      };
    }),
    _financialWarnings: {
      missingSaleFinancialCount: missingSaleFinancialIds.length,
      missingSaleFinancialIds: missingSaleFinancialIds.slice(0, 50),
    },
  };
}



/**
 * Normalizes an appUsers document into the server-side actor shape used for RBAC.
 * `canEditCosts` is honoured ONLY for managers (owner is implicitly privileged);
 * `canViewCosts` alone is read-only and never grants a financial write.
 */
function actorFromAppUserDoc(cleanUid, ownerId, userDoc) {
  const role = String(userDoc.role || 'viewer');
  return {
    uid: cleanUid,
    ownerId,
    role,
    active: userDoc.active !== false,
    displayName: String(userDoc.displayName || userDoc.username || cleanUid),
    username: String(userDoc.username || ''),
    staffId: String(userDoc.staffId || ''),
    staffName: String(userDoc.staffName || ''),
    canViewCosts: role === 'manager' || userDoc.canViewCosts === true,
    canEditCosts: role === 'manager' && userDoc.canEditCosts === true,
  };
}

function ownerActor(cleanUid, ownerId) {
  return {
    uid: cleanUid,
    ownerId,
    role: 'owner',
    active: true,
    displayName: 'owner',
    username: '',
    staffId: '',
    staffName: '',
    canViewCosts: true,
    canEditCosts: true,
  };
}

export function createFirestoreErpDataProvider(options = {}) {
  const cfg = loadFirebaseConfig();
  const projectId = String(options.projectId || process.env.FIRESTORE_PROJECT_ID || cfg.projectId || '').trim();
  const databaseId = String(
    options.databaseId || process.env.FIRESTORE_DATABASE_ID || cfg.firestoreDatabaseId || '(default)'
  ).trim();
  const ownerId = String(options.ownerId || process.env.ERP_WORKSPACE_OWNER_ID || '').trim();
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

  const isConfigured = () => Boolean(projectId && databaseId && ownerId);

  const queryByOwner = async (collectionId, pageSize = 2000, hardMaxDocs = 25_000) => {
    const token = await tokenProvider();
    const docs = [];
    let lastDocName = '';
    let truncated = false;

    while (docs.length < hardMaxDocs) {
      const remaining = hardMaxDocs - docs.length;
      const limit = Math.min(pageSize, remaining);
      const structuredQuery = {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'ownerId' },
            op: 'EQUAL',
            value: { stringValue: ownerId },
          },
        },
        orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit,
      };
      if (lastDocName) {
        structuredQuery.startAt = {
          values: [{ referenceValue: lastDocName }],
          before: false,
        };
      }

      const resp = await fetchImpl(`${baseUrl}:runQuery`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ structuredQuery }),
      });
      if (!resp.ok) {
        throw new Error(`Read-only Firestore query failed on ${collectionId} (HTTP ${resp.status})`);
      }
      const rows = await resp.json();
      if (!Array.isArray(rows)) break;
      const pageDocs = [];
      for (const row of rows) {
        if (row && row.document) {
          pageDocs.push(row.document);
          docs.push(decodeFirestoreDoc(row.document));
        }
      }
      if (pageDocs.length < limit) break;
      const nextCursor = pageDocs[pageDocs.length - 1]?.name || '';
      if (!nextCursor || nextCursor === lastDocName) break;
      lastDocName = nextCursor;
      if (docs.length >= hardMaxDocs) {
        truncated = true;
        console.error(`[ERP_QUERY_TRUNCATED] collection=${collectionId} hardMaxDocs=${hardMaxDocs}`);
      }
    }
    return { docs, truncated };
  };

  const getDocument = async (collectionId, docId) => {
    const token = await tokenProvider();
    const resp = await fetchImpl(
      `${baseUrl}/${encodeURIComponent(collectionId)}/${encodeURIComponent(String(docId))}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (resp.status === 404) return null;
    if (!resp.ok) {
      throw new Error(`Read-only Firestore get failed on ${collectionId} (HTTP ${resp.status})`);
    }
    return decodeFirestoreDoc(await resp.json());
  };

  /**
   * Fetches the full read-only ERP dataset for the configured workspace ownerId.
   * Merges isolated financial collections strictly server-side for authorized owner reports.
   * Never mutates any ERP document.
   */
  const fetchDataset = async () => {
    if (!isConfigured()) {
      throw new Error('ERP_DATA_PROVIDER_NOT_CONFIGURED');
    }
    const financialFetchErrors = [];
    const trackedFinancialQuery = async (col) => {
      try {
        return await queryByOwner(col);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || 'unknown');
        financialFetchErrors.push({ collection: col, error: msg });
        console.error(`[ERP_FINANCIAL_FETCH_ERROR] collection=${col} error=${msg}`);
        return { docs: [], truncated: false, failed: true };
      }
    };
    const [salesR, txR, custR, prodR, repR, instR, pfR, sfR, rfR, tfR, settingsDoc] =
      await Promise.all([
        queryByOwner('sales'),
        queryByOwner('transactions'),
        queryByOwner('customers'),
        queryByOwner('products'),
        queryByOwner('repairs'),
        queryByOwner('installments'),
        trackedFinancialQuery('productFinancials'),
        trackedFinancialQuery('saleFinancials'),
        trackedFinancialQuery('repairFinancials'),
        trackedFinancialQuery('transactionFinancials'),
        getDocument('settings', ownerId),
      ]);

    const truncatedCollections = [];
    if (salesR.truncated) truncatedCollections.push('sales');
    if (txR.truncated) truncatedCollections.push('transactions');
    if (custR.truncated) truncatedCollections.push('customers');
    if (prodR.truncated) truncatedCollections.push('products');
    if (repR.truncated) truncatedCollections.push('repairs');
    if (instR.truncated) truncatedCollections.push('installments');
    if (pfR.truncated) truncatedCollections.push('productFinancials');
    if (sfR.truncated) truncatedCollections.push('saleFinancials');
    if (rfR.truncated) truncatedCollections.push('repairFinancials');
    if (tfR.truncated) truncatedCollections.push('transactionFinancials');

    const merged = mergeIsolatedErpFinancials({
      products: prodR.docs,
      sales: salesR.docs,
      repairs: repR.docs,
      transactions: txR.docs,
      productFinancials: pfR.docs,
      saleFinancials: sfR.docs,
      repairFinancials: rfR.docs,
      transactionFinancials: tfR.docs,
    });

    const financialDegraded =
      financialFetchErrors.length > 0 ||
      truncatedCollections.some((c) => c.endsWith('Financials')) ||
      merged._financialWarnings.missingSaleFinancialCount > 0;

    if (options.strictFinancials && financialFetchErrors.length > 0) {
      throw new Error(
        `ERP_FINANCIAL_FETCH_FAILED: ${financialFetchErrors.map((e) => e.collection).join(', ')}`
      );
    }

    return {
      sales: merged.sales,
      transactions: merged.transactions,
      customers: custR.docs,
      products: merged.products,
      repairs: merged.repairs,
      installments: instR.docs,
      settings: settingsDoc || {},
      _meta: {
        truncatedCollections,
        truncated: truncatedCollections.length > 0,
        financialFetchErrors,
        missingSaleFinancialCount: merged._financialWarnings.missingSaleFinancialCount,
        missingSaleFinancialIds: merged._financialWarnings.missingSaleFinancialIds,
        financialDegraded,
      },
    };
  };

  /**
   * Looks up an app user's verified role server-side (read-only) for API RBAC.
   */
  const getAppUserRole = async (uid) => {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid || !isConfigured()) return null;
    if (cleanUid === ownerId) {
      return ownerActor(cleanUid, ownerId);
    }
    const userDoc = await getDocument('appUsers', cleanUid);
    if (!userDoc || userDoc.ownerId !== ownerId) return null;
    return actorFromAppUserDoc(cleanUid, ownerId, userDoc);
  };

  /**
   * Resolves a verified Firebase Auth UID to its workspace ownerId and role (read-only).
   * Unlike getAppUserRole(), this works on Cloud Run even when ERP_WORKSPACE_OWNER_ID is not set,
   * deriving ownerId strictly from Firestore `appUsers/{uid}` or `settings/{uid}`.
   */
  const resolveAuthenticatedWorkspace = async (uid) => {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid || !projectId || !databaseId) return null;
    if (ownerId && cleanUid === ownerId) {
      return ownerActor(cleanUid, ownerId);
    }
    const userDoc = await getDocument('appUsers', cleanUid);
    if (userDoc && typeof userDoc.ownerId === 'string' && userDoc.ownerId.trim()) {
      return actorFromAppUserDoc(cleanUid, String(userDoc.ownerId).trim(), userDoc);
    }
    const settingsDoc = await getDocument('settings', cleanUid);
    if (settingsDoc && String(settingsDoc.ownerId || '').trim() === cleanUid) {
      return ownerActor(cleanUid, cleanUid);
    }
    return null;
  };

  return {
    isConfigured,
    getProjectInfo: () => ({ projectId, databaseId, hasOwnerId: Boolean(ownerId) }),
    fetchDataset,
    getAppUserRole,
    resolveAuthenticatedWorkspace,
  };
}
