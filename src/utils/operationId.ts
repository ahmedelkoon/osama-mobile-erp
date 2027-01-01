import { useRef } from 'react';

export function newOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

/** One idempotency key per submit attempt, retained until success. */
export function useOperationId() {
  const ref = useRef('');
  return {
    current(): string {
      if (!ref.current) ref.current = newOperationId();
      return ref.current;
    },
    reset(): void {
      ref.current = '';
    },
  };
}
