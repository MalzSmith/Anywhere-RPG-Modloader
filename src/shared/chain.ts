import { isThenable } from './format.ts';

export interface ChainEntry { owner: string }

/**
 * Runs middleware around a final call. A middleware that throws is skipped (and reported):
 * if it had not called next yet, the chain continues without it; if it had, the result from
 * further down is kept. Errors that come from further down (other middleware or the final
 * call itself) are never swallowed, so the game still sees its own failures. Works for sync
 * and async middleware alike.
 */
export function runAround<E extends ChainEntry, A extends unknown[], R>(
  entries: readonly E[],
  invoke: (entry: E, next: (args: A) => R, args: A) => R,
  final: (args: A) => R,
  args: A,
  onError: (entry: E, error: unknown) => void,
): R {
  const dispatch = (i: number, a: A): R => {
    if (i >= entries.length) return final(a);
    const entry = entries[i];
    let called = false;
    let failed = false;
    let out: R;
    let downstream: unknown;
    const next = (na: A): R => {
      called = true;
      try {
        out = dispatch(i + 1, na);
      } catch (e) {
        failed = true;
        downstream = e;
        throw e;
      }
      if (isThenable(out)) {
        out = Promise.resolve(out).catch(e => {
          failed = true;
          downstream = e;
          throw e;
        }) as R;
      }
      return out;
    };
    const recover = (e: unknown): R => {
      if (failed && e === downstream) throw e;
      onError(entry, e);
      if (failed) throw downstream;
      return called ? out : dispatch(i + 1, a);
    };
    let result: R;
    try {
      result = invoke(entry, next, a);
    } catch (e) {
      return recover(e);
    }
    if (isThenable(result)) return Promise.resolve(result).catch(recover) as R;
    return result;
  };
  return dispatch(0, args);
}
