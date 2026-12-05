/**
 * `rose dev` — start a Vite dev server for a project.
 *
 * Loads and compiles the project first so authors see manifest and story
 * errors in the terminal instead of only in the browser. Config, scene, and
 * asset changes trigger a full reload through the rose Vite plugin.
 *
 * Vite is imported lazily so commands that never serve or build (`rose
 * check`, `rose new`) stay usable in environments without vite installed
 * (e.g. the compiled standalone binary).
 */

import type { ViteDevServer } from 'vite';
import { consoleIo, checkProjectOrReport, type CheckIo } from './run';
import { delegateToSourceCli } from './delegate';
import { createViteConfig } from './vite-config';
import { importVite, ViteNotFoundError } from './vite-loader';
import type { RoseProject } from './project';

export interface DevOptions {
  port?: number;
}

/** Creates and listens to the dev server for an already-loaded project. */
export async function startDevServer(
  project: RoseProject,
  options: DevOptions = {},
): Promise<ViteDevServer> {
  const { createServer } = await importVite();
  const config = await createViteConfig({
    projectDir: project.dir,
    mode: 'dev',
    ...(options.port === undefined ? {} : { port: options.port }),
  });
  const server = await createServer(config);
  await server.listen();
  return server;
}

/**
 * Loads and compiles the project, then starts the dev server. Resolves once
 * the server is listening; the server keeps the process alive until closed.
 */
export async function runDev(
  projectDir: string,
  options: DevOptions = {},
  io: CheckIo = consoleIo,
): Promise<number> {
  const checked = await checkProjectOrReport(projectDir, io);
  if (!checked) return 1;

  let server: ViteDevServer;
  try {
    server = await startDevServer(checked.project, options);
  } catch (cause) {
    if (cause instanceof ViteNotFoundError) {
      const flags = options.port === undefined ? [] : ['--port', String(options.port)];
      const delegated = await delegateToSourceCli(['dev', projectDir, ...flags]);
      if (delegated !== null) return delegated;
      io.error(`启动失败：${cause.message}`);
      return 1;
    }
    throw cause;
  }
  io.log(`✔ ${checked.project.manifest.title}`);
  for (const url of server.resolvedUrls?.local ?? []) io.log(`  开发服务器已启动：${url}`);
  for (const url of server.resolvedUrls?.network ?? []) io.log(`  局域网访问：${url}`);
  return 0;
}
