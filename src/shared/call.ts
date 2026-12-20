/**
 * Every call from the loader into mod code goes through one of these, tagged with the
 * owning mod and what is being called. Today it just calls; it exists so cross-cutting
 * concerns (a profiler, call counts) can wrap one function instead of every call site.
 */
export type CallMod = <T>(owner: string, label: string, fn: () => T) => T;

export const callDirect: CallMod = (_owner, _label, fn) => fn();
