/**
 * Vite loader.
 *
 * When the CLI runs as a compiled standalone binary, vite must stay
 * external: it pulls in rolldown's native `.node` binding, which cannot be
 * embedded (and whose loader probes at module top level). Bundled module
 * resolution is no help either — a compiled binary's `require.resolve` /
 * bare `import('vite')` only look at the embedded filesystem — so this
 * loader locates `node_modules/vite` on disk itself: it climbs directories
 * from the executable's location (then the cwd), resolves the package's
 * `exports` entry by hand, and imports it by absolute file URL.
 *
 * When running from source, the final plain `import('vite')` uses normal
 * node resolution.
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isRecord } from './diagnostic';

type ViteModule = typeof import('vite');

let cached: ViteModule | undefined;

export class ViteNotFoundError extends Error {
  constructor(attempts: string[] = []) {
    const detail = attempts.length > 0 ? `\n尝试过的位置：\n  ${attempts.join('\n  ')}` : '';
    super(
      '无法加载 vite：rose dev / rose build 需要一个能解析到 vite 的环境' +
        '（例如把二进制放在仓库内运行，或在含 node_modules 的环境中使用）。' +
        detail,
    );
    this.name = 'ViteNotFoundError';
  }
}

/** Walks up from `baseDir` looking for `node_modules/<name>/package.json`. */
export function findNodeModule(baseDir: string, name: string): string | null {
  let dir = path.resolve(baseDir);
  for (let depth = 0; depth < 20; depth += 1) {
    const candidate = path.join(dir, 'node_modules', name);
    if (existsSync(path.join(candidate, 'package.json'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/**
 * Resolves the `.` export of a package manifest to an entry file path.
 * Handles string exports, condition objects (recursively), and the
 * main/index.js fallback.
 */
export function resolveEntryFile(packageDir: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  let dot: unknown = parsed.exports;
  if (typeof dot === 'string') return path.resolve(packageDir, dot);
  if (isRecord(dot)) dot = dot['.'];

  const pick = (value: unknown): string | null => {
    if (typeof value === 'string') return value;
    if (isRecord(value)) {
      for (const condition of ['node', 'import', 'default', 'require']) {
        const hit = pick(value[condition]);
        if (hit !== null) return hit;
      }
    }
    return null;
  };
  const target = pick(dot);
  if (target !== null) return path.resolve(packageDir, target);

  // No exports map: fall back to main / index.js.
  const main = typeof parsed.main === 'string' ? parsed.main : 'index.js';
  return path.resolve(packageDir, main);
}

/**
 * Locates and imports vite purely from disk: climbs from each base looking
 * for `node_modules/vite`, resolves its entry by hand, and imports it by
 * absolute file URL. Throws `ViteNotFoundError` when nothing resolves.
 */
export async function loadViteFromDisk(bases?: string[]): Promise<ViteModule> {
  const candidates = bases ?? [
    ...(process.execPath !== undefined && process.execPath !== ''
      ? [path.dirname(process.execPath)]
      : []),
    process.cwd(),
  ];

  const attempts: string[] = [];
  for (const base of candidates) {
    const packageDir = findNodeModule(base, 'vite');
    if (packageDir === null) {
      attempts.push(`${base} -> node_modules/vite 不存在`);
      continue;
    }
    try {
      const entry = resolveEntryFile(packageDir);
      if (entry === null) {
        attempts.push(`${base} -> 无法解析 vite 的入口文件`);
        continue;
      }
      // Resolve symlinks (bun's isolated layout links into its store) so
      // vite's own dependencies resolve from their real location.
      const mod = (await import(pathToFileURL(realpathSync(entry)).href)) as ViteModule;
      cached = mod;
      return mod;
    } catch (cause) {
      attempts.push(`${base} -> ${(cause as Error).message.split('\n')[0]}`);
    }
  }
  throw new ViteNotFoundError(attempts);
}

/**
 * Imports the vite module. A plain import is tried first (fast path when
 * running from source); compiled binaries fall back to disk resolution.
 */
export async function importVite(): Promise<ViteModule> {
  if (cached) return cached;

  try {
    const mod = (await import('vite')) as ViteModule;
    cached = mod;
    return mod;
  } catch {
    // Compiled binary: bare resolution only sees the embedded filesystem.
  }

  cached = await loadViteFromDisk();
  return cached;
}
