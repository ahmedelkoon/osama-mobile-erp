export interface AdhkarItem {
  id: string;
  text: string;
}

export interface AdhkarGroup {
  id: string;
  title: string;
  items: AdhkarItem[];
}

export interface AdhkarItemWithGroup extends AdhkarItem {
  groupId: string;
  groupTitle: string;
}

export interface AdhkarConfig {
  enabled: boolean;
  intervalMinutes: number;
  displayDurationSeconds: number;
  enabledIds: string[];
}

export const ADHKAR_GROUPS: AdhkarGroup[];
export const ALL_ADHKAR_ITEMS: AdhkarItemWithGroup[];
export const ALL_ADHKAR_IDS: string[];
export const DEFAULT_ADHKAR_INTERVAL_MINUTES: number;
export const MIN_ADHKAR_INTERVAL_MINUTES: number;
export const MAX_ADHKAR_INTERVAL_MINUTES: number;
export const DEFAULT_ADHKAR_DISPLAY_SECONDS: number;
export const MIN_ADHKAR_DISPLAY_SECONDS: number;
export const MAX_ADHKAR_DISPLAY_SECONDS: number;
export const DEFAULT_ADHKAR_CONFIG: AdhkarConfig;

export function getAdhkarStorageKey(workspaceOwnerId?: string): string;
export function clampIntervalMinutes(value: number | string): number;
export function clampDisplaySeconds(value: number | string): number;
export function normalizeAdhkarConfig(raw: unknown): AdhkarConfig;
export function toggleDhikrItem(config: AdhkarConfig, itemId: string): AdhkarConfig;
export function toggleAdhkarGroup(
  config: AdhkarConfig,
  groupId: string,
  enableAll?: boolean
): AdhkarConfig;
export function pickNextDhikr(
  config: AdhkarConfig,
  lastId?: string,
  randomFn?: () => number
): AdhkarItemWithGroup | null;
