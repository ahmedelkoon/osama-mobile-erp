export type CustomFieldScope = 'product' | 'customer' | 'invoice' | 'invoiceItem';

export interface CustomFieldUsageSource {
  source: string;
  label: string;
  count: number;
}

export interface CustomFieldUsageResult {
  blocked: boolean;
  count: number;
  sources: CustomFieldUsageSource[];
}

export interface CustomFieldDataSources {
  products?: Array<{ customFields?: Record<string, string> }>;
  customers?: Array<{ customFields?: Record<string, string> }>;
  sales?: Array<{
    customFields?: Record<string, string>;
    items?: Array<{ customFields?: Record<string, string> }>;
  }>;
  purchases?: Array<{
    customFields?: Record<string, string>;
    items?: Array<{ customFields?: Record<string, string> }>;
  }>;
  repairs?: Array<{
    customFields?: Record<string, string>;
    partsLog?: readonly object[];
  }>;
  stocktakes?: Array<{
    customFields?: Record<string, string>;
    items?: readonly object[];
    lines?: readonly object[];
  }>;
}

export function findCustomFieldUsage(
  scope: CustomFieldScope,
  label: string,
  data?: CustomFieldDataSources
): CustomFieldUsageResult;

export function formatCustomFieldUsageMessage(
  action: 'delete' | 'rename',
  label: string,
  usage: CustomFieldUsageResult
): string;

export function validateCustomFieldsConfigChange(
  prevConfig: Record<string, unknown> | undefined,
  nextConfig: Record<string, unknown> | undefined,
  data?: CustomFieldDataSources
):
  | { allowed: true }
  | {
      allowed: false;
      fieldKey: string;
      label: string;
      usage: CustomFieldUsageResult;
      message: string;
    };
