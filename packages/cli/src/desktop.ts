/**
 * `rose build --desktop` — export the built game as a desktop application.
 *
 * Copies the Tauri 2 shell template (`apps/desktop/src-tauri`) into
 * `<projectDir>/.rose-desktop/`, rewrites `tauri.conf.json` for the game,
 * runs `tauri build` through the `@tauri-apps/cli` installed in the
 * repository checkout, and collects the bundle artifacts into
 * `<projectDir>/dist-desktop/`. The Rust target directory lives inside the
 * project so repeated exports reuse compiled artifacts.
 *
 * Requirements: a full repository checkout (for the shell template), a
 * Rust stable toolchain, and a repository `bun install` (provides
 * `@tauri-apps/cli`).
 */

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CheckIo } from './run';
import { isRecord } from './diagnostic';
import { findSourceCliEntry } from './delegate';
import type { RoseProject } from './project';
import { findNodeModule } from './vite-loader';

export class DesktopShellNotFoundError extends Error {
  constructor(attempts: string[]) {
    const detail = attempts.length > 0 ? `\n尝试过的位置：\n  ${attempts.join('\n  ')}` : '';
    super(
      '无法定位桌面壳模板（apps/desktop/src-tauri）：桌面导出需要完整的仓库 checkout。' + detail,
    );
    this.name = 'DesktopShellNotFoundError';
  }
}

export class TauriCliNotFoundError extends Error {
  constructor(attempts: string[]) {
    const detail = attempts.length > 0 ? `\n尝试过的位置：\n  ${attempts.join('\n  ')}` : '';
    super(
      '无法加载 @tauri-apps/cli：桌面导出需要在仓库 checkout 内运行，并先执行 bun install。' +
        detail,
    );
    this.name = 'TauriCliNotFoundError';
  }
}

/** Tauri identifiers only allow reverse-DNS characters; empty input degrades to "game". */
export function sanitizeIdentifier(id: string): string {
  const segments = id
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, '-')
    .split('.')
    .map((segment) => segment.replace(/^-+|-+$/g, ''))
    .filter((segment) => segment.length > 0);
  return segments.length > 0 ? segments.join('.') : 'game';
}

const slugifyAscii = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * Bundle file names and the main binary name derive from productName, so it
 * must stay ASCII; CJK titles fall back to the id slug. The user-visible
 * CJK title goes to the window title instead.
 */
export function slugifyProductName(title: string, id: string): string {
  const slug = (slugifyAscii(title) || slugifyAscii(id) || 'rose-game').slice(0, 40);
  const trimmed = slug.replace(/-+$/g, '');
  return trimmed.length > 0 ? trimmed : 'rose-game';
}

/** Candidate shell locations: source-run resolution, then a checkout climb. */
function shellTemplateCandidates(): string[] {
  const candidates = [fileURLToPath(new URL('../../../apps/desktop/src-tauri', import.meta.url))];
  const sourceEntry = findSourceCliEntry();
  if (sourceEntry !== null) {
    candidates.push(path.resolve(sourceEntry, '../../../apps/desktop/src-tauri'));
  }
  return candidates;
}

export function locateShellTemplate(candidateOverride?: string[]): string {
  const candidates = candidateOverride ?? shellTemplateCandidates();
  const attempts: string[] = [];
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, 'tauri.conf.json'))) return candidate;
    attempts.push(candidate);
  }
  throw new DesktopShellNotFoundError(attempts);
}

export interface TauriConfigPatch {
  productName: string;
  identifier: string;
  version: string;
  windowTitle: string;
  frontendDist: string;
}

/**
 * Rewrites a parsed tauri.conf.json in place for one game export. The shell
 * template guarantees the `build` / `app.windows[0]` shapes.
 */
export function renderTauriConfig(
  config: Record<string, unknown>,
  patch: TauriConfigPatch,
): Record<string, unknown> {
  config['productName'] = patch.productName;
  config['identifier'] = patch.identifier;
  config['version'] = patch.version;
  const build = config['build'] as Record<string, unknown>;
  build['frontendDist'] = patch.frontendDist;
  // The exported shell is build-only.
  delete build['devUrl'];
  const window = (config['app'] as Record<string, unknown>)['windows'] as unknown[];
  (window[0] as Record<string, unknown>)['title'] = patch.windowTitle;
  return config;
}

function defaultCliBases(): string[] {
  return [
    ...(process.execPath !== undefined && process.execPath !== ''
      ? [path.dirname(process.execPath)]
      : []),
    process.cwd(),
  ];
}

/** Resolves the installed @tauri-apps/cli package's JS entry from disk. */
export function resolveTauriCli(bases?: string[]): string {
  const candidates = bases ?? defaultCliBases();
  const attempts: string[] = [];
  for (const base of candidates) {
    const packageDir = findNodeModule(base, '@tauri-apps/cli');
    if (packageDir === null) {
      attempts.push(`${base} -> node_modules/@tauri-apps/cli 不存在`);
      continue;
    }
    try {
      const manifest: unknown = JSON.parse(
        readFileSync(path.join(packageDir, 'package.json'), 'utf8'),
      );
      if (!isRecord(manifest)) throw new Error('package.json 不是对象');
      const bin = manifest['bin'];
      const binFile =
        typeof bin === 'string'
          ? bin
          : isRecord(bin) && typeof bin['tauri'] === 'string'
            ? bin['tauri']
            : null;
      if (binFile === null) throw new Error('无法解析 bin 入口');
      return path.join(packageDir, binFile);
    } catch (cause) {
      attempts.push(`${base} -> ${(cause as Error).message.split('\n')[0]}`);
    }
  }
  throw new TauriCliNotFoundError(attempts);
}

type TauriInvoker = (args: { bin: string; cwd: string }) => Promise<number>;

async function spawnTauriBuild({ bin, cwd }: { bin: string; cwd: string }): Promise<number> {
  const { spawnSync } = await import('node:child_process');
  // `process.execPath` is the bun binary, present in every rose CLI context.
  const result = spawnSync(process.execPath, [bin, 'build'], { cwd, stdio: 'inherit' });
  if (result.error !== undefined) {
    throw new Error(`无法运行 Tauri CLI：${result.error.message}`);
  }
  return result.status ?? 1;
}

export interface DesktopArtifact {
  /** Absolute source path inside the bundle tree. */
  source: string;
  /** File or directory name placed into dist-desktop/. */
  name: string;
}

function listDir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Collects the platform bundle outputs (dmg + .app, or the NSIS installer). */
export function collectBundles(bundleRoot: string, platform: NodeJS.Platform): DesktopArtifact[] {
  const artifacts: DesktopArtifact[] = [];
  if (platform === 'darwin') {
    for (const name of listDir(path.join(bundleRoot, 'dmg'))) {
      if (name.endsWith('.dmg'))
        artifacts.push({ source: path.join(bundleRoot, 'dmg', name), name });
    }
    for (const name of listDir(path.join(bundleRoot, 'macos'))) {
      if (name.endsWith('.app')) {
        artifacts.push({ source: path.join(bundleRoot, 'macos', name), name });
      }
    }
  } else if (platform === 'win32') {
    for (const name of listDir(path.join(bundleRoot, 'nsis'))) {
      if (name.endsWith('-setup.exe')) {
        artifacts.push({ source: path.join(bundleRoot, 'nsis', name), name });
      }
    }
  }
  return artifacts;
}

export interface DesktopExportOptions {
  project: RoseProject;
  /** Absolute static-site output produced by the vite build. */
  distDir: string;
  io: CheckIo;
  /** Test seams: shell template location, work root, CLI resolution, invocation, platform. */
  shellDir?: string;
  workRoot?: string;
  resolveCli?: (bases?: string[]) => string;
  spawnTauri?: TauriInvoker;
  platform?: NodeJS.Platform;
}

/** Assembles and builds the desktop shell for one game. Returns 0 on success. */
export async function runDesktopExport(options: DesktopExportOptions): Promise<number> {
  const { project, distDir, io } = options;

  let shell: string;
  let bin: string;
  try {
    shell = options.shellDir ?? locateShellTemplate();
    // Bun's isolated linker installs @tauri-apps/cli next to the shell's own
    // package (apps/desktop/node_modules), so resolve from there first.
    bin = (options.resolveCli ?? resolveTauriCli)([path.dirname(shell), ...defaultCliBases()]);
  } catch (cause) {
    if (cause instanceof DesktopShellNotFoundError || cause instanceof TauriCliNotFoundError) {
      io.error(cause.message);
      return 1;
    }
    throw cause;
  }

  const workRoot = options.workRoot ?? path.join(project.dir, '.rose-desktop');
  const srcTauri = path.join(workRoot, 'src-tauri');
  // Top-level target/ and gen/ are build artifacts; never copy them into a game project.
  cpSync(shell, srcTauri, {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(shell, source);
      if (relative === '') return true;
      const top = relative.split(path.sep)[0];
      return top !== 'target' && top !== 'gen';
    },
  });

  const configPath = path.join(srcTauri, 'tauri.conf.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>;
  const { manifest } = project;
  renderTauriConfig(config, {
    productName: slugifyProductName(manifest.title, manifest.id),
    identifier: `cc.sdttttt.rose.${sanitizeIdentifier(manifest.id)}`,
    version: `${manifest.version}.0.0`,
    windowTitle: manifest.title,
    frontendDist: path.relative(srcTauri, distDir).replaceAll('\\', '/'),
  });
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

  const invoke = options.spawnTauri ?? spawnTauriBuild;
  let code: number;
  try {
    code = await invoke({ bin, cwd: workRoot });
  } catch (cause) {
    io.error(`桌面导出失败：${cause instanceof Error ? cause.message : String(cause)}`);
    return 1;
  }
  if (code !== 0) {
    io.error(
      `桌面导出失败：tauri build 退出码 ${code}。桌面导出需要 Rust stable 工具链` +
        '（https://rustup.rs）：macOS 需要 Xcode Command Line Tools，Windows 需要 MSVC Build Tools。' +
        'Rust 编译错误见上方输出。',
    );
    return 1;
  }

  const distDesktop = path.join(project.dir, 'dist-desktop');
  mkdirSync(distDesktop, { recursive: true });
  const platform = options.platform ?? process.platform;
  const artifacts = collectBundles(path.join(srcTauri, 'target', 'release', 'bundle'), platform);
  for (const artifact of artifacts) {
    cpSync(artifact.source, path.join(distDesktop, artifact.name), { recursive: true });
  }
  if (artifacts.length === 0) {
    io.error(
      `桌面导出失败：未找到打包产物（当前平台 ${platform}）。` +
        `已检查：${path.join(srcTauri, 'target', 'release', 'bundle')}`,
    );
    return 1;
  }
  io.log(`✔ 桌面导出完成：${distDesktop}`);
  for (const artifact of artifacts) io.log(`  - ${artifact.name}`);
  return 0;
}
