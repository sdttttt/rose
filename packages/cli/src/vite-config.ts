/**
 * Vite integration for rose projects.
 *
 * Nothing is generated into the user's project: the entry module, the entry
 * config, and the assembled story are provided as virtual modules and the
 * workspace packages are resolved through their `exports` maps straight to
 * package sources (the same source-based consumption the repo uses).
 *
 * Virtual modules:
 * - `virtual:rose-entry`   — generated page entry (imports bootstrap-web).
 * - `virtual:rose-config`  — title screen / theme / storage / expr config.
 * - `virtual:rose-story`   — the compiled story IR.
 *
 * Modules are re-read from disk on every load, so a dev-server full reload
 * after a file change always sees fresh data.
 */

import { existsSync, readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { compileStory, type CompiledStory } from '@rose/runtime';
import type { Alias, Plugin, UserConfig } from 'vite';
import { isRecord } from './diagnostic';
import { loadProject, MANIFEST_FILE_NAME, type RoseProject } from './project';
import { materializeTemplateRoot } from './template';
import type { TitleScreenManifest } from './manifest';

export const ROSE_ENTRY_ID = 'virtual:rose-entry';
export const ROSE_CONFIG_ID = 'virtual:rose-config';
export const ROSE_STORY_ID = 'virtual:rose-story';

/** Data injected into the generated entry via `virtual:rose-config`. */
export interface RoseEntryConfig {
  databaseName: string;
  theme?: Record<string, string>;
  titleScreen?: TitleScreenManifest | false;
  expr: 'wasm' | 'js';
}

export function toEntryConfig(project: RoseProject): RoseEntryConfig {
  const { manifest } = project;
  return {
    databaseName: manifest.storage?.databaseName ?? `rose-${manifest.id}`,
    ...(manifest.theme ? { theme: { ...manifest.theme } } : {}),
    ...(manifest.titleScreen !== undefined ? { titleScreen: manifest.titleScreen } : {}),
    expr: manifest.expr ?? 'js',
  };
}

/**
 * Renders the generated page entry as plain JavaScript (virtual modules are
 * not TypeScript-transformed). When `titleScreen` is set the
 * `createWebRuntime` title screen option owns starting the story; otherwise
 * the story starts immediately and boot failures render into the page.
 */
export function renderEntrySource(entry: RoseEntryConfig): string {
  const lines: string[] = [
    "import '@rose/presentation-dom/style.css';",
    "import { createWebRuntime, createWasmExprEngine } from '@rose/bootstrap-web';",
    "import story from 'virtual:rose-story';",
    "import entry from 'virtual:rose-config';",
  ];
  if (entry.expr === 'wasm') {
    lines.push("import wasmUrl from '@rose/wasm-expr/wasm/expr.wasm?url';");
  }
  lines.push(
    '',
    "const root = document.querySelector('#app');",
    "if (!root) throw new Error('Missing #app element.');",
    '',
  );
  if (entry.expr === 'wasm') {
    lines.push(
      'let exprEngine;',
      'try {',
      "  exprEngine = await createWasmExprEngine({ kind: 'url', url: wasmUrl });",
      '} catch {',
      "  console.warn('[rose] WASM expression engine unavailable, falling back to JavaScript.');",
      '}',
      '',
    );
  }
  lines.push(
    'const runtime = createWebRuntime({',
    '  root,',
    '  story,',
    '  databaseName: entry.databaseName,',
    '  ...(entry.theme ? { theme: entry.theme } : {}),',
    '  ...(entry.titleScreen ? { titleScreen: entry.titleScreen } : {}),',
    ...(entry.expr === 'wasm' ? ['  ...(exprEngine ? { exprEngine } : {}),'] : []),
    '});',
    '',
  );
  if (!entry.titleScreen) {
    lines.push(
      'void runtime.start().catch((error) => {',
      '  console.error(error);',
      "  const box = document.createElement('div');",
      "  box.className = 'lp-boot-error';",
      '  box.textContent = error instanceof Error',
      "    ? '启动失败：' + error.message",
      "    : '启动失败，请查看控制台。';",
      '  root.appendChild(box);',
      '});',
    );
  }
  return lines.join('\n') + '\n';
}

function escapeHtml(value: string): string {
  return value
    .split('&')
    .join('&amp;')
    .split('<')
    .join('&lt;')
    .split('>')
    .join('&gt;')
    .split('"')
    .join('&quot;');
}

async function serializeVirtualModule(projectDir: string, id: string): Promise<string> {
  const project = await loadProject(projectDir);
  if (id === ROSE_CONFIG_ID) {
    return `export default ${JSON.stringify(toEntryConfig(project))};\n`;
  }
  const compiled: CompiledStory = compileStory(project.story);
  return `export default ${JSON.stringify(compiled)};\n`;
}

/** The Vite plugin backing the three virtual modules and dev watching. */
export function rosePlugin(projectDir: string): Plugin {
  const dir = path.resolve(projectDir);
  const manifestFile = path.join(dir, MANIFEST_FILE_NAME);
  return {
    name: 'rose-project',
    resolveId(id) {
      if (id === ROSE_ENTRY_ID || id === ROSE_CONFIG_ID || id === ROSE_STORY_ID) return id;
      return null;
    },
    async load(id) {
      if (id === ROSE_ENTRY_ID) return renderEntrySource(toEntryConfig(await loadProject(dir)));
      if (id === ROSE_CONFIG_ID || id === ROSE_STORY_ID) {
        return serializeVirtualModule(dir, id);
      }
      return null;
    },
    async transformIndexHtml(html) {
      const project = await loadProject(dir);
      return html.split('%ROSE_TITLE%').join(escapeHtml(project.manifest.title));
    },
    configureServer(server) {
      const watched = [manifestFile];
      for (const extra of ['story', 'assets']) {
        const candidate = path.join(dir, extra);
        if (existsSync(candidate)) watched.push(candidate);
      }
      server.watcher.add(watched);
      const reload = (): void => {
        for (const id of [ROSE_CONFIG_ID, ROSE_STORY_ID]) {
          const mod = server.moduleGraph.getModuleById(id);
          if (mod) void server.moduleGraph.invalidateModule(mod);
        }
        server.ws.send({ type: 'full-reload' });
      };
      const onChange = (file: string): void => {
        if (file === manifestFile || file.startsWith(dir + path.sep)) reload();
      };
      server.watcher.on('change', onChange);
      server.watcher.on('add', onChange);
      server.watcher.on('unlink', onChange);
    },
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Internal packages the generated entry (and its imports) may reference. */
const WORKSPACE_PACKAGES = [
  'assets-web',
  'audio-web',
  'bootstrap-web',
  'clock-web',
  'env-web',
  'plugin-sdk',
  'presentation-dom',
  'runtime',
  'storage-web',
  'wasm-expr',
  'wasm-web',
];

interface PackageExports {
  name: string;
  packageDir: string;
  exportsMap: Record<string, unknown>;
}

function buildAliases(packages: PackageExports[]): Alias[] {
  const resolved: Array<{ request: string; replacement: string }> = [];
  for (const { name, packageDir, exportsMap } of packages) {
    for (const [subPath, target] of Object.entries(exportsMap)) {
      if (typeof target !== 'string') continue;
      const rest = subPath === '.' ? '' : subPath.slice(1);
      resolved.push({
        request: `@rose/${name}${rest}`,
        replacement: path.resolve(packageDir, target),
      });
    }
  }
  const sorted = resolved.toSorted((a, b) => b.request.length - a.request.length);
  return sorted.map(({ request, replacement }) => ({
    find: new RegExp(`^${escapeRegExp(request)}(\\?.*)?$`),
    replacement: `${replacement}$1`,
  }));
}

async function readExportsMap(packageDir: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(
      await readFile(path.join(packageDir, 'package.json'), 'utf8'),
    );
    return isRecord(parsed) && isRecord(parsed.exports) ? parsed.exports : null;
  } catch {
    return null;
  }
}

/**
 * Scans the workspace `packages/*` directories next to the CLI source and
 * builds aliases from their `exports` maps. This is the fast path when the
 * CLI runs from a repository checkout; it yields nothing for a compiled
 * binary, whose `import.meta.url` points into the embedded filesystem.
 */
async function scanWorkspaceAliases(): Promise<Alias[]> {
  let packagesDir: string;
  try {
    packagesDir = fileURLToPath(new URL('../../', import.meta.url));
    const entries = await readdir(packagesDir, { withFileTypes: true });
    const packages: PackageExports[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const packageDir = path.join(packagesDir, entry.name);
      const exportsMap = await readExportsMap(packageDir);
      if (exportsMap) packages.push({ name: entry.name, packageDir, exportsMap });
    }
    return packages.length > 0 ? buildAliases(packages) : [];
  } catch {
    return [];
  }
}

/** Walks up from a resolved file until it finds its package directory. */
function findPackageDir(resolvedFile: string): string | null {
  let dir = path.dirname(resolvedFile);
  for (let depth = 0; depth < 10; depth += 1) {
    if (existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/**
 * Resolves `@rose/*` through the node module graph instead of a sibling
 * `packages/` scan. This is what a compiled standalone binary uses: it has
 * no source tree, so packages are located via the module system, starting
 * from the binary's own directory (which sits inside the workspace, where
 * `node_modules/@rose/*` links exist), then the project, then the cwd.
 */
function resolveWorkspaceAliases(projectDir?: string): Alias[] {
  const candidates = [fileURLToPath(import.meta.url), process.execPath, projectDir, process.cwd()]
    .filter((candidate): candidate is string => typeof candidate === 'string' && candidate !== '')
    .map((candidate) => path.dirname(candidate));

  const seen = new Set<string>();
  for (const base of candidates) {
    if (seen.has(base)) continue;
    seen.add(base);
    let req: ReturnType<typeof createRequire>;
    try {
      req = createRequire(path.join(base, 'package.json'));
    } catch {
      continue;
    }
    const packages: PackageExports[] = [];
    for (const name of WORKSPACE_PACKAGES) {
      try {
        const packageDir = findPackageDir(req.resolve(`@rose/${name}`));
        if (!packageDir) continue;
        const exportsMap = readExportsMapSync(packageDir);
        if (exportsMap) packages.push({ name, packageDir, exportsMap });
      } catch {
        continue;
      }
    }
    if (packages.length >= WORKSPACE_PACKAGES.length) return buildAliases(packages);
  }
  return [];
}

function readExportsMapSync(packageDir: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
    return isRecord(parsed) && isRecord(parsed.exports) ? parsed.exports : null;
  } catch {
    return null;
  }
}

/**
 * Builds Vite resolve aliases so every internal package and subpath export
 * resolves to its source. Each alias is a regex that tolerates a Vite query
 * suffix (`?url`), and longer keys are ordered first: `@rose/x/style.css`
 * must win over `@rose/x`.
 *
 * Resolution strategy: scan the repository layout when running from source;
 * fall back to node module resolution (compiled binaries, or checkouts where
 * the packages live in a different location).
 */
export async function createWorkspaceAliases(projectDir?: string): Promise<Alias[]> {
  const scanned = await scanWorkspaceAliases();
  if (scanned.length > 0) return scanned;
  const resolved = resolveWorkspaceAliases(projectDir);
  if (resolved.length > 0) return resolved;
  return scanWorkspaceAliases();
}

export interface RoseViteOptions {
  projectDir: string;
  mode: 'dev' | 'build';
  /** Dev server port; Vite picks a free port when omitted. */
  port?: number;
  /** Build output directory; defaults to `<projectDir>/dist`. */
  outDir?: string;
}

/** The shared Vite configuration for `rose dev` and `rose build`. */
export async function createViteConfig(options: RoseViteOptions): Promise<UserConfig> {
  const { projectDir, mode } = options;
  const config: UserConfig = {
    // Materialized from string templates so a compiled binary works without
    // package-relative files on disk.
    root: await materializeTemplateRoot(),
    base: './',
    publicDir: existsSync(path.join(projectDir, 'assets'))
      ? path.join(projectDir, 'assets')
      : false,
    // Stable cache location: the materialized root is a fresh temp dir per
    // process, so the default (root/node_modules/.vite) would never be reused.
    cacheDir: path.join(os.tmpdir(), 'rose-vite-cache'),
    clearScreen: false,
    plugins: [rosePlugin(projectDir)],
    resolve: { alias: await createWorkspaceAliases(projectDir) },
  };
  if (mode === 'dev') {
    config.server = options.port === undefined ? {} : { port: options.port };
  } else {
    config.build = {
      outDir: options.outDir ?? path.join(projectDir, 'dist'),
      emptyOutDir: true,
      sourcemap: true,
    };
  }
  return config;
}
