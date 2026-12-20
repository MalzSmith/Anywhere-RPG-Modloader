import fs from 'node:fs';
import path from 'node:path';
import type { Logger } from './log.ts';

export interface GameInfo { root: string; build: string | null; bundle: string | null; version: string | null }

/**
 * The game's version number never changes between Steam builds, but the bundle's content
 * hash does, so the hash in index-<hash>.js is what identifies a build.
 */
export function detectGame(appRoot: string): GameInfo {
  let bundle: string | null = null;
  try {
    const html = fs.readFileSync(path.join(appRoot, 'dist', 'index.html'), 'utf8');
    const m = /<script[^>]*\bsrc="\.?\/?(assets\/index-[^"/]+\.js)"/.exec(html);
    if (m) bundle = `dist/${m[1]}`;
  } catch {}
  if (!bundle) {
    try {
      const f = fs.readdirSync(path.join(appRoot, 'dist', 'assets')).find(n => /^index-[^.]+\.js$/.test(n));
      if (f) bundle = `dist/assets/${f}`;
    } catch {}
  }
  let version: string | null = null;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
    if (typeof pkg.version === 'string') version = pkg.version;
  } catch {}
  const build = bundle ? /index-([^/.]+)\.js$/.exec(bundle)![1] : null;
  return { root: appRoot, build, bundle, version };
}

interface Report { loader: string; builds: Record<string, { lastSeen: string; mods: Record<string, { version?: string; groups: Record<string, { status: string; reason?: string }> }> }> }

const MAX_BUILDS = 10;

/** Remembers, per game build, which patch groups applied, so "worked before the update" can be checked later. */
export function createCompatReport(file: string, loaderVersion: string, log: Logger) {
  let report: Report = { loader: loaderVersion, builds: {} };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && typeof raw.builds === 'object') report = { loader: loaderVersion, builds: raw.builds };
  } catch {}

  function record(build: string | null, modId: string, modVersion: string | undefined, group: string, status: string, reason?: string) {
    const key = build || 'unknown';
    const b = (report.builds[key] ||= { lastSeen: '', mods: {} });
    b.lastSeen = new Date().toISOString();
    const m = (b.mods[modId] ||= { groups: {} });
    m.version = modVersion;
    m.groups[group] = reason ? { status, reason } : { status };
    const keys = Object.keys(report.builds).sort((x, y) => report.builds[y].lastSeen.localeCompare(report.builds[x].lastSeen));
    for (const k of keys.slice(MAX_BUILDS)) delete report.builds[k];
    try { fs.writeFileSync(file, JSON.stringify(report, null, 2)); } catch (e) { log.at('warn', 'loader', 'could not write the compatibility report:', e); }
  }

  return { record };
}
