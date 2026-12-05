#!/usr/bin/env bun
/**
 * Builds the rose CLI into a standalone executable with
 * `bun build --compile`.
 *
 * The version is injected via `--define process.ROSE_VERSION` so the binary
 * reports the package version without reading package.json at runtime.
 *
 * Vite stays external: it pulls in rolldown's native `.node` binding, which
 * cannot be embedded into a compiled binary (the binding loader also probes
 * at module top level). With vite resolved from disk at runtime:
 * - `rose version / help / new / check` are fully standalone;
 * - `rose dev / build` resolve vite from `node_modules` around the
 *   executable — running the binary from inside a checkout (or any
 *   environment with vite installed) keeps them working.
 *
 * An optional `--target <triple>` is forwarded for cross-compilation
 * (e.g. `bun-linux-x64`, `bun-windows-x64`).
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/** Vite pulls in native rolldown bindings; it resolves from disk at runtime. */
const EXTERNALS = ['vite'];

const targetArg = process.argv.indexOf('--target');
const target = targetArg >= 0 ? process.argv[targetArg + 1] : undefined;

const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'packages/cli/package.json'), 'utf8')) as {
  version?: string;
};
const version = pkg.version ?? '0.0.0-dev';

// Cross-compiled artifacts carry the platform in the file name so a release
// matrix can upload them side by side; the default keeps the bare `rose`.
const isWindowsTarget = target !== undefined && target.includes('windows');
const outfile =
  target === undefined || target.startsWith('-')
    ? path.join(repoRoot, 'packages/cli/dist/rose')
    : path.join(repoRoot, 'packages/cli/dist', `rose-${target}${isWindowsTarget ? '.exe' : ''}`);

const args = [
  'build',
  '--compile',
  '--define',
  `process.ROSE_VERSION="${version}"`,
  ...EXTERNALS.flatMap((name) => ['--external', name]),
  path.join(repoRoot, 'packages/cli/src/bin.ts'),
  '--outfile',
  outfile,
];
if (target !== undefined && !target.startsWith('-')) {
  args.push('--target', target);
}

console.log(`building rose v${version}${target ? ` for ${target}` : ''} -> ${outfile}`);
const result = spawnSync('bun', args, { stdio: 'inherit', cwd: repoRoot });
process.exitCode = result.status ?? 1;
