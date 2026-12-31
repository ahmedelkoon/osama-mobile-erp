import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeFirestoreDoc, encodeFirestoreValue } from '../server/erpDataProvider.js';

/**
 * One-time, reversible, resumable migration engine isolating sensitive fields out of
 * `products`, `sales`, `repairs`, AND `transactions` into restricted collections:
 *   - productFinancials/{id}:     { ownerId, costPrice, updatedAt }
 *   - saleFinancials/{id}:        { ownerId, costTotal, profit, lineCosts?, updatedAt }
 *   - repairFinancials/{id}:      { ownerId, partsCost, lineCosts?, updatedAt }
 *   - salePrivateNotes/{id}:      { ownerId, internalNote, updatedAt }
 *   - transactionFinancials/{id}: { ownerId, costTotal?, profit?, priorCostPrices?, purchaseUnitCosts?, updatedAt }
 *
 * SAFETY:
 *   - Defaults to `--dry-run` (zero writes).
 *   - `--apply` enforces `confirmOwner` INSIDE `runFinancialMigration()` itself (NOT only CLI!).
 *   - Refuses to overwrite an existing backup file unless `--resume` with matching `resumeStatePath` is used.
 *   - Verifies EVERY copied value including `lineCosts`, `priorCostPrices`, and `purchaseUnitCosts`
 *     before stripping ANY legacy inline field.
 *   - Tracks auditable resume state (`copiedKeys`, `strippedKeys`) across interruptions.
 *   - Full `--rollback <backup.json>` restores all 4 collections identically.
 */
export function buildFinancialMigrationPlan({
  products = [],
  sales = [],
  repairs = [],
  transactions = [],
  nowIso = new Date().toISOString(),
}) {
  const writes = [];
  const strips = [];
  const backup = {
    createdAt: nowIso,
    products: {},
    sales: {},
    repairs: {},
    transactions: {},
  };

  for (const p of products) {
    if (!p?.id || !p.ownerId || p.costPrice === undefined) continue;
    const costPrice = Math.max(0, Number(p.costPrice) || 0);
    backup.products[p.id] = { ownerId: p.ownerId, costPrice: p.costPrice };
    writes.push({
      collection: 'productFinancials',
      id: p.id,
      data: { ownerId: p.ownerId, costPrice, updatedAt: nowIso },
    });
    strips.push({ collection: 'products', id: p.id, deleteFields: ['costPrice'] });
  }

  for (const s of sales) {
    if (!s?.id || !s.ownerId) continue;
    const hasCost = s.costTotal !== undefined;
    const hasProfit = s.profit !== undefined;
    const hasNote = s.internalNote !== undefined && String(s.internalNote).trim().length > 0;
    const hasLineCosts = Array.isArray(s.items) && s.items.some((li) => li && li.costPrice !== undefined);
    if (!hasCost && !hasProfit && !hasNote && !hasLineCosts) continue;

    backup.sales[s.id] = {
      ownerId: s.ownerId,
      ...(hasCost ? { costTotal: s.costTotal } : {}),
      ...(hasProfit ? { profit: s.profit } : {}),
      ...(s.internalNote !== undefined ? { internalNote: s.internalNote } : {}),
      ...(hasLineCosts ? { items: structuredClone(s.items) } : {}),
    };

    if (hasCost || hasProfit || hasLineCosts) {
      const lineCosts = Array.isArray(s.items) ? s.items.map((li) => Math.max(0, Number(li?.costPrice) || 0)) : undefined;
      writes.push({
        collection: 'saleFinancials',
        id: s.id,
        data: {
          ownerId: s.ownerId,
          costTotal: Math.max(0, Number(s.costTotal) || 0),
          profit: Number(s.profit) || 0,
          ...(lineCosts ? { lineCosts } : {}),
          updatedAt: nowIso,
        },
      });
    }
    if (hasNote) {
      writes.push({
        collection: 'salePrivateNotes',
        id: s.id,
        data: {
          ownerId: s.ownerId,
          internalNote: String(s.internalNote).trim().slice(0, 500),
          updatedAt: nowIso,
        },
      });
    }
    const deleteFields = [];
    if (hasCost) deleteFields.push('costTotal');
    if (hasProfit) deleteFields.push('profit');
    if (s.internalNote !== undefined) deleteFields.push('internalNote');
    const cleanItems = hasLineCosts
      ? s.items.map((li) => {
          const { costPrice: _lc, ...rest } = li || {};
          return rest;
        })
      : undefined;
    strips.push({
      collection: 'sales',
      id: s.id,
      deleteFields,
      ...(cleanItems ? { setFields: { items: cleanItems } } : {}),
    });
  }

  for (const r of repairs) {
    if (!r?.id || !r.ownerId) continue;
    const hasPartsCost = r.partsCost !== undefined;
    const hasLogCosts = Array.isArray(r.partsLog) && r.partsLog.some((pl) => pl && pl.cost !== undefined && pl.cost !== 0);
    if (!hasPartsCost && !hasLogCosts) continue;
    backup.repairs[r.id] = {
      ownerId: r.ownerId,
      ...(hasPartsCost ? { partsCost: r.partsCost } : {}),
      ...(Array.isArray(r.partsLog) ? { partsLog: structuredClone(r.partsLog) } : {}),
    };
    const lineCosts = Array.isArray(r.partsLog) ? r.partsLog.map((pl) => Math.max(0, Number(pl?.cost) || 0)) : undefined;
    writes.push({
      collection: 'repairFinancials',
      id: r.id,
      data: {
        ownerId: r.ownerId,
        partsCost: Math.max(0, Number(r.partsCost) || 0),
        ...(lineCosts ? { lineCosts } : {}),
        updatedAt: nowIso,
      },
    });
    const cleanLog = hasLogCosts ? r.partsLog.map((pl) => ({ ...pl, cost: 0 })) : undefined;
    strips.push({
      collection: 'repairs',
      id: r.id,
      deleteFields: hasPartsCost ? ['partsCost'] : [],
      ...(cleanLog ? { setFields: { partsLog: cleanLog } } : {}),
    });
  }

  for (const t of transactions) {
    if (!t?.id || !t.ownerId) continue;
    const isPurchaseDoc = t.type === 'purchase' || t.type === 'purchase_return';
    const hasCost = t.costTotal !== undefined;
    const hasProfit = t.profit !== undefined;
    const hasPriorCosts = Array.isArray(t.items) && t.items.some((li) => li && li.priorCostPrice !== undefined);
    const hasPurchaseUnitCosts = isPurchaseDoc && Array.isArray(t.items) && t.items.some((li) => li && Number(li.unitPrice) > 0);
    if (!hasCost && !hasProfit && !hasPriorCosts && !hasPurchaseUnitCosts) continue;

    backup.transactions[t.id] = {
      ownerId: t.ownerId,
      ...(hasCost ? { costTotal: t.costTotal } : {}),
      ...(hasProfit ? { profit: t.profit } : {}),
      ...(Array.isArray(t.items) ? { items: structuredClone(t.items) } : {}),
    };

    const finData = { ownerId: t.ownerId, updatedAt: nowIso };
    if (hasCost) finData.costTotal = Number(t.costTotal) || 0;
    if (hasProfit) finData.profit = Number(t.profit) || 0;
    if (hasPriorCosts) finData.priorCostPrices = t.items.map((li) => Math.max(0, Number(li?.priorCostPrice) || 0));
    if (hasPurchaseUnitCosts) finData.purchaseUnitCosts = t.items.map((li) => Math.max(0, Number(li?.unitPrice) || 0));

    writes.push({
      collection: 'transactionFinancials',
      id: t.id,
      data: finData,
    });

    const deleteFields = [];
    if (hasCost) deleteFields.push('costTotal');
    if (hasProfit) deleteFields.push('profit');
    const cleanItems =
      hasPriorCosts || hasPurchaseUnitCosts
        ? t.items.map((li) => {
            const { priorCostPrice: _pc, ...rest } = li || {};
            return isPurchaseDoc ? { ...rest, unitPrice: 0 } : rest;
          })
        : undefined;
    strips.push({
      collection: 'transactions',
      id: t.id,
      deleteFields,
      ...(cleanItems ? { setFields: { items: cleanItems } } : {}),
    });
  }

  return { writes, strips, backup };
}

function arraysEqualNum(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (Number(a[i]) !== Number(b[i])) return false;
  }
  return true;
}

export async function runFinancialMigration(
  adapter,
  {
    mode = 'dry-run',
    confirmOwner = '',
    backupPath = '',
    resume = false,
    resumeStatePath = '',
    nowIso = new Date().toISOString(),
  } = {}
) {
  if (mode === 'rollback') {
    if (!backupPath) return { ok: false, code: 'ROLLBACK_BACKUP_REQUIRED', error: 'مسار النسخة الاحتياطية مطلوب للرجوع.' };
    const bk =
      typeof adapter.loadBackup === 'function'
        ? await adapter.loadBackup(backupPath)
        : JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    let restored = 0;
    for (const [id, data] of Object.entries(bk.products || {})) {
      await adapter.patchDoc('products', id, { costPrice: data.costPrice });
      restored += 1;
    }
    for (const [id, data] of Object.entries(bk.sales || {})) {
      const patch = {};
      if ('costTotal' in data) patch.costTotal = data.costTotal;
      if ('profit' in data) patch.profit = data.profit;
      if ('internalNote' in data) patch.internalNote = data.internalNote;
      if ('items' in data) patch.items = data.items;
      await adapter.patchDoc('sales', id, patch);
      restored += 1;
    }
    for (const [id, data] of Object.entries(bk.repairs || {})) {
      const patch = {};
      if ('partsCost' in data) patch.partsCost = data.partsCost;
      if ('partsLog' in data) patch.partsLog = data.partsLog;
      await adapter.patchDoc('repairs', id, patch);
      restored += 1;
    }
    for (const [id, data] of Object.entries(bk.transactions || {})) {
      const patch = {};
      if ('costTotal' in data) patch.costTotal = data.costTotal;
      if ('profit' in data) patch.profit = data.profit;
      if ('items' in data) patch.items = data.items;
      await adapter.patchDoc('transactions', id, patch);
      restored += 1;
    }
    return { ok: true, mode: 'rollback', restored };
  }

  const [products, sales, repairs, transactions] = await Promise.all([
    adapter.listDocs('products'),
    adapter.listDocs('sales'),
    adapter.listDocs('repairs'),
    adapter.listDocs('transactions'),
  ]);

  const plan = buildFinancialMigrationPlan({ products, sales, repairs, transactions, nowIso });
  const summary = {
    mode,
    resume,
    counts: {
      productsToMigrate: Object.keys(plan.backup.products).length,
      salesToMigrate: Object.keys(plan.backup.sales).length,
      repairsToMigrate: Object.keys(plan.backup.repairs).length,
      transactionsToMigrate: Object.keys(plan.backup.transactions).length,
      isolatedWrites: plan.writes.length,
      inlineStrips: plan.strips.length,
    },
    mismatches: [],
    applied: false,
  };

  if (mode !== 'apply') {
    return { ok: true, ...summary, sampleWrites: plan.writes.slice(0, 4) };
  }

  // Enforce confirmOwner strictly INSIDE the migration engine (never CLI-only!)
  if (!String(confirmOwner || '').trim()) {
    return { ok: false, code: 'CONFIRM_OWNER_REQUIRED', error: 'يلزم تمرير confirmOwner مطابق لمالك مساحة العمل قبل أي تنفيذ.' };
  }
  const allOwners = new Set([
    ...products.map((d) => d.ownerId).filter(Boolean),
    ...sales.map((d) => d.ownerId).filter(Boolean),
    ...repairs.map((d) => d.ownerId).filter(Boolean),
    ...transactions.map((d) => d.ownerId).filter(Boolean),
  ]);
  for (const ow of allOwners) {
    if (String(ow) !== String(confirmOwner).trim()) {
      return {
        ok: false,
        code: 'CONFIRM_OWNER_MISMATCH',
        error: `تأكيد المالك (${confirmOwner}) لا يطابق ownerId الموجود في البيانات (${ow}).`,
      };
    }
  }

  if (!backupPath) {
    return { ok: false, code: 'BACKUP_PATH_REQUIRED_BEFORE_APPLY', error: 'مسار النسخة الاحتياطية إجباري قبل الترحيل.' };
  }

  const backupExists =
    typeof adapter.backupExists === 'function'
      ? await adapter.backupExists(backupPath)
      : fs.existsSync(backupPath);

  if (backupExists && !resume) {
    return {
      ok: false,
      code: 'BACKUP_ALREADY_EXISTS_REFUSING_OVERWRITE',
      error: 'ملف النسخة الاحتياطية موجود مسبقاً — يُمنع استبداله. استخدم resume:true لاستكمال ترحيل متوقف أو اختر مساراً جديداً.',
    };
  }

  // 1) Save full reversible backup ONLY when creating a new run (NEVER overwrite existing backup on resume!)
  if (!backupExists) {
    if (typeof adapter.saveBackup === 'function') {
      await adapter.saveBackup(backupPath, plan.backup);
    } else {
      fs.mkdirSync(path.dirname(backupPath), { recursive: true });
      fs.writeFileSync(backupPath, JSON.stringify(plan.backup, null, 2), { encoding: 'utf8', flag: 'wx' });
    }
  }

  const state =
    resume && resumeStatePath && typeof adapter.loadResumeState === 'function'
      ? (await adapter.loadResumeState(resumeStatePath)) || { copiedKeys: [], strippedKeys: [] }
      : resume && resumeStatePath && fs.existsSync(resumeStatePath)
      ? JSON.parse(fs.readFileSync(resumeStatePath, 'utf8'))
      : { copiedKeys: [], strippedKeys: [] };

  const copiedSet = new Set(state.copiedKeys || []);
  const strippedSet = new Set(state.strippedKeys || []);
  const persistState = async () => {
    const next = { updatedAt: nowIso, copiedKeys: Array.from(copiedSet), strippedKeys: Array.from(strippedSet) };
    if (!resumeStatePath) return;
    if (typeof adapter.saveResumeState === 'function') {
      await adapter.saveResumeState(resumeStatePath, next);
    } else {
      fs.mkdirSync(path.dirname(resumeStatePath), { recursive: true });
      fs.writeFileSync(resumeStatePath, JSON.stringify(next, null, 2), 'utf8');
    }
  };

  // 2) Copy sensitive fields to isolated collections (skips already-copied keys on safe resume)
  for (const w of plan.writes) {
    const key = `${w.collection}:${w.id}`;
    if (copiedSet.has(key)) continue;
    await adapter.setDoc(w.collection, w.id, w.data);
    copiedSet.add(key);
    await persistState();
  }

  // 3) Verify EVERY copied document & nested array (lineCosts / priorCostPrices / purchaseUnitCosts) BEFORE stripping!
  for (const w of plan.writes) {
    const readBack = await adapter.getDoc(w.collection, w.id);
    if (!readBack || readBack.ownerId !== w.data.ownerId) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'missing_or_owner_mismatch' });
      continue;
    }
    if (w.collection === 'productFinancials' && Number(readBack.costPrice) !== Number(w.data.costPrice)) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'costPrice_mismatch' });
    }
    if (w.collection === 'saleFinancials') {
      if (
        Number(readBack.costTotal) !== Number(w.data.costTotal) ||
        Number(readBack.profit) !== Number(w.data.profit) ||
        (w.data.lineCosts && !arraysEqualNum(readBack.lineCosts, w.data.lineCosts))
      ) {
        summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'sale_financial_or_lineCosts_mismatch' });
      }
    }
    if (w.collection === 'repairFinancials') {
      if (
        Number(readBack.partsCost) !== Number(w.data.partsCost) ||
        (w.data.lineCosts && !arraysEqualNum(readBack.lineCosts, w.data.lineCosts))
      ) {
        summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'repair_financial_or_lineCosts_mismatch' });
      }
    }
    if (w.collection === 'transactionFinancials') {
      if (
        (w.data.costTotal !== undefined && Number(readBack.costTotal) !== Number(w.data.costTotal)) ||
        (w.data.profit !== undefined && Number(readBack.profit) !== Number(w.data.profit)) ||
        (w.data.priorCostPrices && !arraysEqualNum(readBack.priorCostPrices, w.data.priorCostPrices)) ||
        (w.data.purchaseUnitCosts && !arraysEqualNum(readBack.purchaseUnitCosts, w.data.purchaseUnitCosts))
      ) {
        summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'transaction_financial_mismatch' });
      }
    }
    if (w.collection === 'salePrivateNotes' && String(readBack.internalNote) !== String(w.data.internalNote)) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'internalNote_mismatch' });
    }
  }

  if (summary.mismatches.length > 0) {
    return { ok: false, code: 'VERIFICATION_MISMATCH_ABORTED_BEFORE_STRIP', ...summary };
  }

  // 4) Strip legacy inline fields ONLY after 100% read-back verification (skips already-stripped keys on resume)
  for (const st of plan.strips) {
    const key = `${st.collection}:${st.id}`;
    if (strippedSet.has(key)) continue;
    await adapter.stripDoc(st.collection, st.id, st.deleteFields, st.setFields || null);
    strippedSet.add(key);
    await persistState();
  }

  summary.applied = true;
  return { ok: true, ...summary };
}

/**
 * Reusable Firestore REST Admin adapter factory for authorized one-time execution.
 * (NOT executed automatically on production!)
 */
export function createFirestoreRestMigrationAdapter({
  projectId,
  databaseId = '(default)',
  ownerId,
  getAccessToken,
  fetchImpl = globalThis.fetch,
}) {
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
  const authHeaders = async () => ({
    Authorization: `Bearer ${await getAccessToken()}`,
    'Content-Type': 'application/json',
  });
  const docUrl = (col, id) => `${base}/${col}/${encodeURIComponent(id)}`;

  return {
    async listDocs(col) {
      const headers = await authHeaders();
      const resp = await fetchImpl(`${base}:runQuery`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: col }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'ownerId' },
                op: 'EQUAL',
                value: { stringValue: ownerId },
              },
            },
          },
        }),
      });
      if (!resp.ok) throw new Error(`listDocs(${col}) HTTP ${resp.status}`);
      const rows = await resp.json();
      return rows.filter((r) => r.document).map((r) => decodeFirestoreDoc(r.document));
    },
    async getDoc(col, id) {
      const resp = await fetchImpl(docUrl(col, id), { headers: await authHeaders() });
      if (resp.status === 404) return null;
      if (!resp.ok) throw new Error(`getDoc(${col}/${id}) HTTP ${resp.status}`);
      return decodeFirestoreDoc(await resp.json());
    },
    async setDoc(col, id, data) {
      const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encodeFirestoreValue(v)]));
      const resp = await fetchImpl(docUrl(col, id), {
        method: 'PATCH',
        headers: await authHeaders(),
        body: JSON.stringify({ fields }),
      });
      if (!resp.ok) throw new Error(`setDoc(${col}/${id}) HTTP ${resp.status}`);
    },
    async patchDoc(col, id, patch) {
      const mask = Object.keys(patch).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
      const fields = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, encodeFirestoreValue(v)]));
      const resp = await fetchImpl(`${docUrl(col, id)}?${mask}`, {
        method: 'PATCH',
        headers: await authHeaders(),
        body: JSON.stringify({ fields }),
      });
      if (!resp.ok) throw new Error(`patchDoc(${col}/${id}) HTTP ${resp.status}`);
    },
    async stripDoc(col, id, deleteFields = [], setFields = null) {
      const maskKeys = [...deleteFields, ...(setFields ? Object.keys(setFields) : [])];
      if (maskKeys.length === 0) return;
      const mask = maskKeys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
      const fields = setFields
        ? Object.fromEntries(Object.entries(setFields).map(([k, v]) => [k, encodeFirestoreValue(v)]))
        : {};
      const resp = await fetchImpl(`${docUrl(col, id)}?${mask}`, {
        method: 'PATCH',
        headers: await authHeaders(),
        body: JSON.stringify({ fields }),
      });
      if (!resp.ok) throw new Error(`stripDoc(${col}/${id}) HTTP ${resp.status}`);
    },
  };
}

function parseCliArgs(argv) {
  const out = { mode: 'dry-run', confirmOwner: '', backupOut: '', rollbackFile: '', resume: false, resumeState: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--apply') out.mode = 'apply';
    else if (a === '--dry-run') out.mode = 'dry-run';
    else if (a === '--resume') out.resume = true;
    else if (a === '--resume-state') out.resumeState = argv[++i] || '';
    else if (a === '--rollback') {
      out.mode = 'rollback';
      out.rollbackFile = argv[++i] || '';
    } else if (a === '--confirm-owner') out.confirmOwner = argv[++i] || '';
    else if (a === '--backup-out') out.backupOut = argv[++i] || '';
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.mode === 'apply' && (!args.confirmOwner || !args.backupOut)) {
    console.error('Refusing --apply without BOTH --confirm-owner <ownerId> and --backup-out <path.json>.');
    process.exit(1);
  }
  console.log(
    JSON.stringify(
      {
        status: 'CLI_READY_REQUIRES_OWNER_APPROVAL_AND_ADMIN_TOKEN',
        mode: args.mode,
        resume: args.resume,
        notice:
          'لم يُنفَّذ أي تعديل على قاعدة الإنتاج. لتنفيذ الترحيل بعد موافقة أحمد ومراجعة زين، استخدم createFirestoreRestMigrationAdapter مع توكن Admin ومرر --confirm-owner و--backup-out.',
      },
      null,
      2
    )
  );
}
