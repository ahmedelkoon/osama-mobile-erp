/**
 * Approved Adhkar data and pure reminder scheduling helpers.
 * Texts are kept strictly verbatim as approved by the user.
 */

export const ADHKAR_GROUPS = [
  {
    id: 'general',
    title: 'أذكار عامة',
    items: [
      { id: 'gen-1', text: 'سبحان الله وبحمده.' },
      { id: 'gen-2', text: 'سبحان الله العظيم.' },
      { id: 'gen-3', text: 'لا إله إلا الله.' },
      { id: 'gen-4', text: 'الحمد لله.' },
      { id: 'gen-5', text: 'الله أكبر.' },
      { id: 'gen-6', text: 'أستغفر الله وأتوب إليه.' },
      { id: 'gen-7', text: 'لا حول ولا قوة إلا بالله.' },
      { id: 'gen-8', text: 'سبحان الله والحمد لله ولا إله إلا الله والله أكبر.' },
    ],
  },
  {
    id: 'salawat',
    title: 'الصلاة على النبي ﷺ',
    items: [
      { id: 'sal-1', text: 'اللهم صل وسلم وبارك على نبينا محمد.' },
      { id: 'sal-2', text: 'اللهم صل على محمد وعلى آل محمد.' },
      { id: 'sal-3', text: 'صلوا على النبي ﷺ.' },
      { id: 'sal-4', text: 'اللهم صل وسلم على سيدنا محمد.' },
    ],
  },
];

export const ALL_ADHKAR_ITEMS = ADHKAR_GROUPS.flatMap((group) =>
  group.items.map((item) => ({
    ...item,
    groupId: group.id,
    groupTitle: group.title,
  }))
);

export const ALL_ADHKAR_IDS = ALL_ADHKAR_ITEMS.map((item) => item.id);

export const DEFAULT_ADHKAR_INTERVAL_MINUTES = 5;
export const MIN_ADHKAR_INTERVAL_MINUTES = 1;
export const MAX_ADHKAR_INTERVAL_MINUTES = 240;

export const DEFAULT_ADHKAR_DISPLAY_SECONDS = 5;
export const MIN_ADHKAR_DISPLAY_SECONDS = 3;
export const MAX_ADHKAR_DISPLAY_SECONDS = 15;

export const DEFAULT_ADHKAR_CONFIG = {
  enabled: true,
  intervalMinutes: DEFAULT_ADHKAR_INTERVAL_MINUTES,
  displayDurationSeconds: DEFAULT_ADHKAR_DISPLAY_SECONDS,
  enabledIds: [...ALL_ADHKAR_IDS],
};

export function getAdhkarStorageKey(workspaceOwnerId) {
  return workspaceOwnerId ? `osama_adhkar_config_v1_${workspaceOwnerId}` : 'osama_adhkar_config_v1';
}

export function clampIntervalMinutes(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_ADHKAR_INTERVAL_MINUTES;
  return Math.min(MAX_ADHKAR_INTERVAL_MINUTES, Math.max(MIN_ADHKAR_INTERVAL_MINUTES, Math.round(num)));
}

export function clampDisplaySeconds(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_ADHKAR_DISPLAY_SECONDS;
  return Math.min(MAX_ADHKAR_DISPLAY_SECONDS, Math.max(MIN_ADHKAR_DISPLAY_SECONDS, Math.round(num)));
}

export function normalizeAdhkarConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      enabled: DEFAULT_ADHKAR_CONFIG.enabled,
      intervalMinutes: DEFAULT_ADHKAR_CONFIG.intervalMinutes,
      displayDurationSeconds: DEFAULT_ADHKAR_CONFIG.displayDurationSeconds,
      enabledIds: [...ALL_ADHKAR_IDS],
    };
  }
  const validSet = new Set(ALL_ADHKAR_IDS);
  const enabledIds = Array.isArray(raw.enabledIds)
    ? Array.from(new Set(raw.enabledIds.filter((id) => typeof id === 'string' && validSet.has(id))))
    : [...ALL_ADHKAR_IDS];
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    intervalMinutes: clampIntervalMinutes(raw.intervalMinutes),
    displayDurationSeconds: clampDisplaySeconds(raw.displayDurationSeconds),
    enabledIds,
  };
}

export function toggleDhikrItem(config, itemId) {
  const normalized = normalizeAdhkarConfig(config);
  const exists = normalized.enabledIds.includes(itemId);
  const nextIds = exists
    ? normalized.enabledIds.filter((id) => id !== itemId)
    : ALL_ADHKAR_IDS.filter((id) => id === itemId || normalized.enabledIds.includes(id));
  return {
    ...normalized,
    enabledIds: nextIds,
  };
}

export function toggleAdhkarGroup(config, groupId, enableAll) {
  const normalized = normalizeAdhkarConfig(config);
  const group = ADHKAR_GROUPS.find((g) => g.id === groupId);
  if (!group) return normalized;
  const groupIds = new Set(group.items.map((item) => item.id));
  const shouldEnable =
    typeof enableAll === 'boolean'
      ? enableAll
      : !group.items.every((item) => normalized.enabledIds.includes(item.id));

  const nextSet = new Set(normalized.enabledIds);
  for (const id of groupIds) {
    if (shouldEnable) nextSet.add(id);
    else nextSet.delete(id);
  }
  return {
    ...normalized,
    enabledIds: ALL_ADHKAR_IDS.filter((id) => nextSet.has(id)),
  };
}

/**
 * Picks the next enabled dhikr while avoiding repeating `lastId` back-to-back
 * whenever more than one dhikr is enabled.
 */
export function pickNextDhikr(config, lastId = '', randomFn = Math.random) {
  const normalized = normalizeAdhkarConfig(config);
  const enabledItems = ALL_ADHKAR_ITEMS.filter((item) => normalized.enabledIds.includes(item.id));
  if (enabledItems.length === 0) return null;
  if (enabledItems.length === 1) return enabledItems[0];

  const pool = lastId ? enabledItems.filter((item) => item.id !== lastId) : enabledItems;
  const candidates = pool.length > 0 ? pool : enabledItems;
  const rawRand = Number(randomFn());
  const safeRand = Number.isFinite(rawRand) ? Math.min(0.999999, Math.max(0, rawRand)) : 0;
  const idx = Math.floor(safeRand * candidates.length);
  return candidates[idx] || candidates[0];
}
