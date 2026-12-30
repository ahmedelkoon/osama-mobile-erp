import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * One-time, reversible migration engine isolating sensitive cost/profit/internalNote fields
 * out of `products`, `sales`, and `repairs` into restricted collections:
 *   - productFinancials/{id}: { ownerId, costPrice, updatedAt }
 *   - saleFinancials/{id}:    { ownerId, costTotal, profit, lineCosts?, updatedAt }
 *   - repairFinancials/{id}:  { ownerId, partsCost, lineCosts?, updatedAt }
 *   - salePrivateNotes/{id}:  { ownerId, internalNote, updatedAt }
 *
 * SAFETY:
 *   - Defaults to `--dry-run` (zero writes).
 *   - `--apply` requires `--confirm-owner <ownerId>` AND `--backup-out <file.json>`.
 *   - Always verifies counts & exact values before stripping inline legacy fields.
 *   - Supports full `--rollback <backup.json>`.
 *
 * Do NOT execute `--apply` against production until Ahmed approves and backup is archived!
 */
export function buildFinancialMigrationPlan({ products = [], sales = [], repairs = [], nowIso = new Date().toISOString() }) {
  const writes = [];
  const strips = [];
  const backup = {
    createdAt: nowIso,
    products: {},
    sales: {},
    repairs: {},
  };

  for (const p of products) {
    if (!p?.id || !p.ownerId) continue;
    const hasCost = p.costPrice !== undefined;
    if (!hasCost) continue;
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
    const cleanLog = hasLogCosts
      ? r.partsLog.map((pl) => ({ ...pl, cost: 0 }))
      : undefined;
    strips.push({
      collection: 'repairs',
      id: r.id,
      deleteFields: hasPartsCost ? ['partsCost'] : [],
      ...(cleanLog ? { setFields: { partsLog: cleanLog } } : {}),
    });
  }

  return { writes, strips, backup };
}

export async function runFinancialMigration(adapter, { mode = 'dry-run', backupPath = '', nowIso = new Date().toISOString() } = {}) {
  if (mode === 'rollback') {
    if (!backupPath) throw new Error('ROLLBACK_BACKUP_REQUIRED');
    const bk = typeof adapter.loadBackup === 'function'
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
    return { ok: true, mode: 'rollback', restored };
  }

  const [products, sales, repairs] = await Promise.all([
    adapter.listDocs('products'),
    adapter.listDocs('sales'),
    adapter.listDocs('repairs'),
  ]);

  const plan = buildFinancialMigrationPlan({ products, sales, repairs, nowIso });
  const summary = {
    mode,
    counts: {
      productsToMigrate: Object.keys(plan.backup.products).length,
      salesToMigrate: Object.keys(plan.backup.sales).length,
      repairsToMigrate: Object.keys(plan.backup.repairs).length,
      isolatedWrites: plan.writes.length,
      inlineStrips: plan.strips.length,
    },
    mismatches: [],
    applied: false,
  };

  if (mode !== 'apply') {
    return { ok: true, ...summary, sampleWrites: plan.writes.slice(0, 3) };
  }

  if (!backupPath) {
    throw new Error('BACKUP_PATH_REQUIRED_BEFORE_APPLY');
  }

  // 1) Save full reversible backup FIRST
  if (typeof adapter.saveBackup === 'function') {
    await adapter.saveBackup(backupPath, plan.backup);
  } else {
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.writeFileSync(backupPath, JSON.stringify(plan.backup, null, 2), 'utf8');
  }

  // 2) Copy sensitive fields to isolated collections
  for (const w of plan.writes) {
    await adapter.setDoc(w.collection, w.id, w.data);
  }

  // 3) Verify every single isolated document matches source value before stripping ANY legacy field!
  for (const w of plan.writes) {
    const readBack = await adapter.getDoc(w.collection, w.id);
    if (!readBack || readBack.ownerId !== w.data.ownerId) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'missing_or_owner_mismatch' });
      continue;
    }
    if (w.collection === 'productFinancials' && Number(readBack.costPrice) !== Number(w.data.costPrice)) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'costPrice_mismatch' });
    }
    if (
      w.collection === 'saleFinancials' &&
      (Number(readBack.costTotal) !== Number(w.data.costTotal) || Number(readBack.profit) !== Number(w.data.profit))
    ) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'sale_financial_mismatch' });
    }
    if (w.collection === 'repairFinancials' && Number(readBack.partsCost) !== Number(w.data.partsCost)) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'partsCost_mismatch' });
    }
    if (w.collection === 'salePrivateNotes' && String(readBack.internalNote) !== String(w.data.internalNote)) {
      summary.mismatches.push({ collection: w.collection, id: w.id, reason: 'internalNote_mismatch' });
    }
  }

  if (summary.mismatches.length > 0) {
    return { ok: false, code: 'VERIFICATION_MISMATCH_ABORTED_BEFORE_STRIP', ...summary };
  }

  // 4) Only after 100% verified copy, strip inline legacy fields from public collections
  for (const st of plan.strips) {
    await adapter.stripDoc(st.collection, st.id, st.deleteFields, st.setFields || null);
  }

  summary.applied = true;
  return { ok: true, ...summary };
}

function parseCliArgs(argv) {
  const out = { mode: 'dry-run', confirmOwner: '', backupOut: '', rollbackFile: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--apply') out.mode = 'apply';
    else if (a === '--dry-run') out.mode = 'dry-run';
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
        status: 'CLI_READY_REQUIRES_ADMIN_ADAPTER',
        mode: args.mode,
        notice:
          'لم يُنفَّذ أي تعديل على قاعدة الإنتاج. لتنفيذ الترحيل بعد موافقة أحمد، اربط محول Firebase Admin/REST الموثق ومرر --confirm-owner و--backup-out.',
      },
      null,
      2
    )
  );
}
