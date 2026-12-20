export function isThenable(v: unknown): v is PromiseLike<unknown> {
  return v != null && (typeof v === 'object' || typeof v === 'function') && typeof (v as { then?: unknown }).then === 'function';
}

export function errorMessage(e: unknown): string {
  return String((e && (e as Error).message) || e);
}

export function safeStringify(v: unknown): string {
  try { return JSON.stringify(v) ?? String(v); } catch { return String(v); }
}

export function formatArgs(args: unknown[]): string {
  return args.map(a => (a instanceof Error ? a.stack || String(a) : typeof a === 'string' ? a : safeStringify(a))).join(' ');
}
