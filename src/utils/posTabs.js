/**
 * Pure helpers for managing multiple independent POS sales invoice tabs.
 * Primary tab stays `'pos'` for backwards compatibility with existing drafts.
 * Additional tabs use `'pos:2'`, `'pos:3'`, etc.
 */

export function isPosTabKey(tabKey) {
  return tabKey === 'pos' || (typeof tabKey === 'string' && tabKey.startsWith('pos:'));
}

export function getPosDraftStorageKey(workspaceOwnerId, tabKey = 'pos') {
  if (!workspaceOwnerId) return '';
  if (!tabKey || tabKey === 'pos') {
    return `osama_pos_open_draft_v1_${workspaceOwnerId}`;
  }
  return `osama_pos_open_draft_v1_${workspaceOwnerId}_${tabKey}`;
}

export function getNextPosTabKey(openTabs) {
  const list = Array.isArray(openTabs) ? openTabs : [];
  if (!list.includes('pos')) return 'pos';
  let idx = 2;
  while (list.includes(`pos:${idx}`)) {
    idx += 1;
  }
  return `pos:${idx}`;
}

export function getPosTabLabel(tabKey, summary, posTabCount = 1) {
  const custName = String(summary?.customerName ?? '').trim();
  if (custName) return custName;
  if (tabKey === 'pos') {
    return posTabCount > 1 ? 'فاتورة بيع 1' : 'بيع';
  }
  if (typeof tabKey === 'string' && tabKey.startsWith('pos:')) {
    const suffix = tabKey.slice(4);
    return `فاتورة بيع ${suffix}`;
  }
  return 'بيع';
}

export function insertNextPosTab(openTabs, newTabKey) {
  const list = Array.isArray(openTabs) ? [...openTabs] : [];
  let lastPosIdx = -1;
  for (let i = 0; i < list.length; i += 1) {
    if (isPosTabKey(list[i])) lastPosIdx = i;
  }
  if (lastPosIdx >= 0) {
    list.splice(lastPosIdx + 1, 0, newTabKey);
    return list;
  }
  list.push(newTabKey);
  return list;
}
