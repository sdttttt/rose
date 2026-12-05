/**
 * Source delegation for compiled binaries.
 *
 * `rose check` / `rose new` are fully standalone in a compiled binary, but
 * `rose dev` / `rose build` need vite, whose rolldown native binding cannot
 * be embedded into the executable. When vite cannot be loaded and the
 * binary is running inside a repository checkout, the command delegates to
 * the source CLI through a `bun` subprocess so the binary stays fully
 * functional in the development environment it ships from.
 */

import { existsSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Locates the source CLI entry by walking up from `startDir` (default: the
 * executable's directory), looking for a repository checkout
 * (`packages/cli/src/bin.ts`).
 */
export function findSourceCliEntry(startDir?: string): string | null {
  const origin =
    startDir ??
    (process.execPath !== undefined && process.execPath !== ''
      ? path.dirname(path.resolve(process.execPath))
      : null);
  if (origin === null) return null;
  let dir = origin;
  for (let depth = 0; depth < 20; depth += 1) {
    const candidate = path.join(dir, 'packages', 'cli', 'src', 'bin.ts');
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/**
 * Runs the source CLI with the given arguments in a bun subprocess with
 * inherited stdio. Returns the subprocess exit code, or null when there is
 * no source tree (or no bun on PATH) to delegate to. `startDir` overrides
 * the climb origin for tests.
 */
export async function delegateToSourceCli(
  args: string[],
  startDir?: string,
): Promise<number | null> {
  const entry = findSourceCliEntry(startDir);
  if (entry === null) return null;
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync('bun', [entry, ...args], { stdio: 'inherit' });
  if (result.error !== undefined) return null;
  return result.status ?? 1;
}
