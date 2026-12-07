/**
 * `rose build` — produce a deployable static site from a project.
 *
 * The pipeline is identical to `rose dev`; the output lands in
 * `<projectDir>/dist` (or `--out-dir`) with relative asset URLs, so the
 * built game can be served from any static file host.
 *
 * Vite is imported lazily so commands that never build stay usable in
 * environments without vite installed (e.g. the compiled binary).
 */

import * as path from 'node:path';
import { consoleIo, checkProjectOrReport, type CheckIo } from './run';
import { delegateToSourceCli } from './delegate';
import { createViteConfig } from './vite-config';
import { importVite, ViteNotFoundError } from './vite-loader';

export interface BuildOptions {
  outDir?: string;
  /** Additionally export the game as a desktop application (Tauri 2). */
  desktop?: boolean;
}

/** Runs the production build. Returns 0 on success. */
export async function runBuild(
  projectDir: string,
  options: BuildOptions = {},
  io: CheckIo = consoleIo,
): Promise<number> {
  const checked = await checkProjectOrReport(projectDir, io);
  if (!checked) return 1;

  const config = await createViteConfig({
    projectDir: checked.project.dir,
    mode: 'build',
    ...(options.outDir === undefined ? {} : { outDir: options.outDir }),
  });
  try {
    const { build } = await importVite();
    await build(config);
  } catch (cause) {
    if (cause instanceof ViteNotFoundError) {
      const flags = options.outDir === undefined ? [] : ['--out-dir', options.outDir];
      if (options.desktop) flags.push('--desktop');
      const delegated = await delegateToSourceCli(['build', projectDir, ...flags]);
      if (delegated !== null) return delegated;
      io.error(`构建失败：${cause.message}`);
      return 1;
    }
    io.error(`构建失败：${cause instanceof Error ? cause.message : String(cause)}`);
    return 1;
  }
  const distDir = path.resolve(options.outDir ?? path.join(checked.project.dir, 'dist'));
  io.log(`✔ 构建完成：${distDir}`);
  if (options.desktop) {
    const { runDesktopExport } = await import('./desktop');
    return runDesktopExport({ project: checked.project, distDir, io });
  }
  return 0;
}
