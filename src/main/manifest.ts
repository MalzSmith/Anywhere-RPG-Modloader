import fs from 'node:fs';
import path from 'node:path';
import { validRange } from '../shared/semver.ts';

export interface Requirement { id: string; range?: string; optional: boolean }

export interface Manifest {
  id: string;
  dir: string;
  info: Record<string, unknown>;
  title: string;
  version?: string;
  loaderRange?: string;
  requires: Requirement[];
  mainFile?: string;
  rendererFile?: string;
  errors: string[];
}

const MAIN_CANDIDATES = ['main.js', 'main.mjs', 'main.cjs'];

// A missing mod-info.json is allowed; one that cannot be read must not run the mod without its declared limits.
function readInfo(file: string, errors: string[]): Record<string, unknown> {
  if (!fs.existsSync(file)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
    errors.push('mod-info.json must contain a JSON object');
  } catch (e) {
    errors.push(`mod-info.json is not valid JSON: ${(e as Error).message}`);
  }
  return {};
}

function entry(dir: string, declared: unknown, candidates: string[], errors: string[], field: string): string | undefined {
  if (declared !== undefined) {
    if (typeof declared !== 'string' || !declared) {
      errors.push(`"${field}" in mod-info.json must be a file name`);
      return undefined;
    }
    const file = path.resolve(dir, declared);
    if (path.relative(dir, file).startsWith('..') || path.isAbsolute(path.relative(dir, file))) {
      errors.push(`"${field}" in mod-info.json points outside the mod folder`);
      return undefined;
    }
    if (!fs.existsSync(file)) errors.push(`"${field}" file not found: ${declared}`);
    return file;
  }
  for (const c of candidates) {
    const file = path.join(dir, c);
    if (fs.existsSync(file)) return file;
  }
  return undefined;
}

export function parseRequires(raw: unknown, errors: string[]): Requirement[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    errors.push('"requires" in mod-info.json must be a list');
    return [];
  }
  const out: Requirement[] = [];
  for (const r of raw) {
    if (typeof r === 'string' && r) out.push({ id: r, optional: false });
    else if (r && typeof r === 'object' && typeof r.id === 'string' && r.id) {
      if (r.version !== undefined && !validRange(r.version)) errors.push(`"requires": version range of ${r.id} is not valid: ${String(r.version)}`);
      else out.push({ id: r.id, range: r.version, optional: r.optional === true });
    } else errors.push(`"requires" has an entry that is neither a mod id nor { "id": ... }: ${JSON.stringify(r)}`);
  }
  return out;
}

export function readManifest(modsDir: string, id: string): Manifest | null {
  if (id !== path.basename(id) || id === '.' || id === '..') return null;
  const dir = path.join(modsDir, id);
  if (!fs.existsSync(dir)) return null;
  const errors: string[] = [];
  const info = readInfo(path.join(dir, 'mod-info.json'), errors);
  let loaderRange: string | undefined;
  if (info.loader !== undefined) {
    if (typeof info.loader === 'string' && validRange(info.loader)) loaderRange = info.loader;
    else errors.push(`"loader" in mod-info.json is not a valid version range: ${String(info.loader)}`);
  }
  return {
    id,
    dir,
    info,
    title: typeof info.title === 'string' && info.title ? info.title : id,
    version: typeof info.version === 'string' ? info.version : undefined,
    loaderRange,
    requires: parseRequires(info.requires, errors),
    mainFile: entry(dir, info.main, MAIN_CANDIDATES, errors, 'main'),
    rendererFile: entry(dir, info.renderer, ['renderer.js'], errors, 'renderer'),
    errors,
  };
}

export function isInstalled(modsDir: string, id: string): boolean {
  return id === path.basename(id) && fs.existsSync(path.join(modsDir, id, 'mod-info.json'));
}
