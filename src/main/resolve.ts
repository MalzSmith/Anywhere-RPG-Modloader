import { parseVersion, satisfies } from '../shared/semver.ts';
import type { Manifest } from './manifest.ts';

export interface Problem { id: string; title: string; message: string }

/**
 * Orders the enabled mods so that each one comes after everything it requires, so a
 * dependency's exports exist when the dependent starts. Data-only mods take part too:
 * requiring a content pack is as valid as requiring a code mod. Anything unresolvable is
 * skipped with a reason instead of being half-loaded.
 */
// 1.0 is the 0.4 API made stable, so mods written for 0.4 run on any 1.x loader.
const LAST_04 = `0.4.${Number.MAX_SAFE_INTEGER}`;

export function loaderFits(version: string, range: string): boolean {
  return satisfies(version, range) || (parseVersion(version)?.major === 1 && satisfies(LAST_04, range));
}

export function resolveLoadOrder(input: {
  enabled: string[];
  manifests: Map<string, Manifest>;
  isInstalled: (id: string) => boolean;
  loaderVersion: string;
}): { ordered: Manifest[]; problems: Problem[] } {
  const { manifests } = input;
  const problems: Problem[] = [];
  const ordered: Manifest[] = [];
  const state = new Map<string, 'visiting' | 'done' | 'failed'>();
  const enabledSet = new Set(input.enabled);
  const fail = (m: Manifest, message: string) => {
    if (!problems.some(p => p.id === m.id)) problems.push({ id: m.id, title: m.title, message });
    state.set(m.id, 'failed');
    return false;
  };

  function visit(id: string, stack: string[]): boolean {
    const st = state.get(id);
    if (st === 'done') return true;
    if (st === 'failed') return false;
    const m = manifests.get(id)!;
    if (st === 'visiting') {
      problems.push({ id, title: m.title, message: `dependency cycle: ${[...stack.slice(stack.indexOf(id)), id].join(' → ')}` });
      return false;
    }
    if (m.errors.length) return fail(m, m.errors.join('; '));
    if (m.loaderRange && !loaderFits(input.loaderVersion, m.loaderRange)) {
      return fail(m, `needs mod loader ${m.loaderRange}, this is ${input.loaderVersion}`);
    }
    state.set(id, 'visiting');
    const missing: string[] = [];
    for (const req of m.requires) {
      const dep = manifests.get(req.id);
      if (!dep) {
        if (req.optional) continue;
        missing.push(`${req.id} (${!input.isInstalled(req.id) ? 'not installed' : enabledSet.has(req.id) ? 'not loadable' : 'disabled'})`);
      } else if (req.range && !satisfies(dep.version ?? '', req.range)) {
        missing.push(`${req.id} ${req.range} (installed: ${dep.version ?? 'no version'})`);
      } else if (!visit(req.id, [...stack, id])) {
        if (!req.optional) missing.push(`${req.id} (failed to load)`);
      }
    }
    if (state.get(id) === 'failed') return false;
    if (missing.length) return fail(m, `needs: ${missing.join(', ')}`);
    state.set(id, 'done');
    ordered.push(m);
    return true;
  }

  for (const id of input.enabled) if (manifests.has(id)) visit(id, []);
  return { ordered, problems };
}
