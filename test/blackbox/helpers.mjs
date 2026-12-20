import { createHarness } from '../../testkit/index.mjs';

/** A 1.x mod: mod-info.json with a loader range plus the given files. */
export const v1 = (info = {}, files = {}) => ({ 'mod-info.json': { loader: '^0.4 || ^1.0', version: '1.0.0', ...info }, ...files });

/** Creates a harness, emits app ready, and closes it when the test ends. */
export async function boot(t, options) {
  const h = await createHarness(options);
  t.after(() => h.close());
  await h.ready();
  return h;
}

export const problemsOf = h => h.status().problems.map(p => `${p.id}: ${p.message}`);
