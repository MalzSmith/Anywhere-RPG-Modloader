type AnyFn = (...args: unknown[]) => unknown;

// Data and escape hatches stay readable; only what can act on the game is cut off.
const KEEP = new Set(['id', 'version', 'dir', 'info', 'loaderVersion', 'game', 'paths', 'unsafe', 'experimental']);

const guard = (fn: AnyFn, check: () => void): AnyFn => {
  const g = (...args: unknown[]) => { check(); return fn(...args); };
  for (const k of Object.keys(fn)) (g as unknown as Record<string, unknown>)[k] = guard((fn as unknown as Record<string, AnyFn>)[k], check);
  return Object.freeze(g);
};

/**
 * Code of a failed mod can still be running (a timer, a start() that never finished).
 * Every api function then throws, so that code cannot register anything new.
 */
export function revocable<T extends object>(api: T, check: () => void): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(api)) {
    if (KEEP.has(k)) out[k] = v;
    else if (typeof v === 'function') out[k] = guard(v as AnyFn, check);
    else if (v && typeof v === 'object') {
      const inner: Record<string, unknown> = {};
      for (const [ik, iv] of Object.entries(v)) inner[ik] = typeof iv === 'function' ? guard(iv as AnyFn, check) : iv;
      out[k] = Object.freeze(inner);
    } else out[k] = v;
  }
  return Object.freeze(out) as T;
}
