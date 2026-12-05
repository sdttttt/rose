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

import { consoleIo, checkProjectOrReport, type CheckIo } from './run';
import { delegateToSourceCli } from './delegate';
import { createViteConfig } from './vite-config';
import { importVite, ViteNotFoundError } from './vite-loader';

export interface BuildOptions {
  outDir?: string;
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
      const delegated = await delegateToSourceCli(['build', projectDir, ...flags]);
      if (delegated !== null) return delegated;
      io.error(`构建失败：${cause.message}`);
      return 1;
    }
    io.error(`构建失败：${cause instanceof Error ? cause.message : String(cause)}`);
    return 1;
  }
  io.log(`✔ 构建完成：${options.outDir ?? `${checked.project.dir}/dist`}`);
  return 0;
}
