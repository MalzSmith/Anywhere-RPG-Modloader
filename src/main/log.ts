import fs from 'node:fs';
import { formatArgs } from '../shared/format.ts';

export type Level = 'info' | 'warn' | 'error';
export interface Logger {
  (scope: string, ...args: unknown[]): void;
  at(level: Level, scope: string, ...args: unknown[]): void;
  readonly file: string;
}

// The previous session's log is kept: a crash is usually reported after the game was
// restarted, which would otherwise have wiped the evidence.
export function createLogger(file: string): Logger {
  try { if (fs.existsSync(file)) fs.renameSync(file, file.replace(/\.log$/, '') + '.prev.log'); } catch {}
  try { fs.writeFileSync(file, ''); } catch {}
  const at = (level: Level, scope: string, ...args: unknown[]) => {
    const tag = level === 'info' ? '' : `${level.toUpperCase()} `;
    try { fs.appendFileSync(file, `${new Date().toISOString()} [${scope}] ${tag}${formatArgs(args)}\n`); } catch {}
  };
  const log = ((scope: string, ...args: unknown[]) => at('info', scope, ...args)) as Logger;
  Object.defineProperty(log, 'at', { value: at });
  Object.defineProperty(log, 'file', { value: file });
  return log;
}

export interface ModLog {
  (...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export function modLogger(log: Logger, scope: string): ModLog {
  const fn = ((...args: unknown[]) => log.at('info', scope, ...args)) as ModLog;
  fn.warn = (...args: unknown[]) => log.at('warn', scope, ...args);
  fn.error = (...args: unknown[]) => log.at('error', scope, ...args);
  return Object.freeze(fn);
}
