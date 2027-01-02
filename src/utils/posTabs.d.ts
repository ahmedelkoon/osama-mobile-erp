export interface PosTabSummary {
  customerName: string;
  itemCount: number;
  hasContent: boolean;
}

export function isPosTabKey(tabKey: string): boolean;
export function getPosDraftStorageKey(workspaceOwnerId: string, tabKey?: string): string;
export function getNextPosTabKey(openTabs: string[]): string;
export function getPosTabLabel(
  tabKey: string,
  summary?: PosTabSummary,
  posTabCount?: number
): string;
export function insertNextPosTab(openTabs: string[], newTabKey: string): string[];
