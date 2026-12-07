import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  loadProject,
  runDesktopExport,
  locateShellTemplate,
  renderTauriConfig,
  resolveTauriCli,
  collectBundles,
  sanitizeIdentifier,
  slugifyProductName,
  DesktopShellNotFoundError,
  TauriCliNotFoundError,
} from '../src';
import { createTempProject, manifestOf, recordingIo } from './helpers';

/** Minimal RoseProject via a real temp project load. */
async function makeProject(): Promise<Awaited<ReturnType<typeof loadProject>>> {
  const dir = await createTempProject({
    'game.json': manifestOf({ id: 'little-prince', title: '小王子', version: 2 }),
    'story/scenes/main.json': JSON.stringify([{ op: 'say', text: '你好' }, { op: 'end' }]),
  });
  return loadProject(dir);
}

/** Fake shell template with build artifacts that must never be copied. */
function makeFakeShell(): string {
  const shell = mkdtempSync(path.join(os.tmpdir(), 'rose-desktop-shell-'));
  writeFileSync(
    path.join(shell, 'tauri.conf.json'),
    JSON.stringify({
      productName: 'rose-demo',
      version: '0.1.0',
      identifier: 'cc.sdttttt.rose.demo',
      build: { frontendDist: '../../demo/dist', devUrl: 'http://localhost:5173' },
      app: { windows: [{ title: 'Rose Demo', width: 1280, height: 720 }] },
      bundle: { active: true, icon: [] },
    }),
  );
  writeFileSync(path.join(shell, 'Cargo.toml'), '[package]\nname = "fake"\n');
  mkdirSync(path.join(shell, 'src'), { recursive: true });
  writeFileSync(path.join(shell, 'src', 'main.rs'), 'fn main() {}\n');
  mkdirSync(path.join(shell, 'target', 'release'), { recursive: true });
  writeFileSync(path.join(shell, 'target', 'junk.txt'), 'build artifact');
  mkdirSync(path.join(shell, 'gen', 'schemas'), { recursive: true });
  writeFileSync(path.join(shell, 'gen', 'schemas', 'x.json'), '{}');
  return shell;
}

describe('sanitizeIdentifier', () => {
  it('keeps reverse-DNS-safe ids and degrades unusable ones', () => {
    expect(sanitizeIdentifier('little-prince')).toBe('little-prince');
    expect(sanitizeIdentifier('My Game!')).toBe('my-game');
    expect(sanitizeIdentifier('中文游戏')).toBe('game');
    expect(sanitizeIdentifier('a..b')).toBe('a.b');
    expect(sanitizeIdentifier('..x..')).toBe('x');
  });
});

describe('slugifyProductName', () => {
  it('prefers the title slug, then the id slug, then the fallback', () => {
    expect(slugifyProductName('小王子', 'little-prince')).toBe('little-prince');
    expect(slugifyProductName('My Game!', 'zzz')).toBe('my-game');
    expect(slugifyProductName('测试', '中文-id')).toBe('id');
    expect(slugifyProductName('测试', '测试')).toBe('rose-game');
  });

  it('caps length and trims trailing dashes', () => {
    expect(slugifyProductName('a'.repeat(60), 'x')).toBe('a'.repeat(40));
    expect(slugifyProductName(`${'x'.repeat(39)}-y`, 'z')).toBe('x'.repeat(39));
  });
});

describe('locateShellTemplate', () => {
  it('finds the repository shell', () => {
    const shell = locateShellTemplate();
    expect(existsSync(path.join(shell, 'tauri.conf.json'))).toBe(true);
    expect(shell).toContain(path.join('apps', 'desktop', 'src-tauri'));
  });

  it('throws a guided error when no checkout is visible', () => {
    const missing = path.join(os.tmpdir(), 'rose-missing-shell');
    expect(() => locateShellTemplate([missing])).toThrow(DesktopShellNotFoundError);
    try {
      locateShellTemplate([missing]);
    } catch (cause) {
      expect((cause as Error).message).toContain('完整的仓库 checkout');
      expect((cause as Error).message).toContain(missing);
    }
  });
});

describe('renderTauriConfig', () => {
  it('rewrites the real template config for a game export', () => {
    const template = JSON.parse(
      readFileSync(path.join(locateShellTemplate(), 'tauri.conf.json'), 'utf8'),
    ) as Record<string, unknown>;
    const config = renderTauriConfig(template, {
      productName: 'little-prince',
      identifier: 'cc.sdttttt.rose.little-prince',
      version: '2.0.0',
      windowTitle: '小王子',
      frontendDist: '../../dist',
    });
    expect(config['productName']).toBe('little-prince');
    expect(config['identifier']).toBe('cc.sdttttt.rose.little-prince');
    expect(config['version']).toBe('2.0.0');
    const build = config['build'] as Record<string, unknown>;
    expect(build['frontendDist']).toBe('../../dist');
    expect(build['devUrl']).toBeUndefined();
    const app = config['app'] as Record<string, unknown>;
    const window = (app['windows'] as unknown[])[0] as Record<string, unknown>;
    expect(window['title']).toBe('小王子');
  });
});

describe('resolveTauriCli', () => {
  it('resolves the CLI installed next to the shell package', () => {
    const entry = resolveTauriCli([path.dirname(locateShellTemplate())]);
    expect(existsSync(entry)).toBe(true);
    expect(entry.endsWith('tauri.js')).toBe(true);
  });

  it('throws a guided error when the package is missing', () => {
    const missing = mkdtempSync(path.join(os.tmpdir(), 'rose-no-tauri-'));
    try {
      expect(() => resolveTauriCli([missing])).toThrow(TauriCliNotFoundError);
    } finally {
      rmSync(missing, { recursive: true, force: true });
    }
  });
});

describe('collectBundles', () => {
  it('collects dmg and .app on darwin', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'rose-bundle-'));
    try {
      const dmg = path.join(root, 'dmg');
      const app = path.join(root, 'macos', 'game.app');
      mkdirSync(dmg, { recursive: true });
      mkdirSync(app, { recursive: true });
      writeFileSync(path.join(dmg, 'game_1.0.0_aarch64.dmg'), 'dmg');
      writeFileSync(path.join(app, 'Main'), 'bin');
      const artifacts = collectBundles(root, 'darwin');
      expect(artifacts.map((artifact) => artifact.name).sort()).toEqual([
        'game.app',
        'game_1.0.0_aarch64.dmg',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('collects the NSIS installer on win32 and nothing elsewhere', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'rose-bundle-'));
    try {
      const nsis = path.join(root, 'nsis');
      mkdirSync(nsis, { recursive: true });
      writeFileSync(path.join(nsis, 'game_1.0.0_x64-setup.exe'), 'exe');
      writeFileSync(path.join(nsis, 'uninstall.exe'), 'exe');
      expect(collectBundles(root, 'win32').map((a) => a.name)).toEqual([
        'game_1.0.0_x64-setup.exe',
      ]);
      expect(collectBundles(root, 'linux')).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('runDesktopExport', () => {
  it('assembles, rewrites, invokes, and collects bundles', { timeout: 30_000 }, async () => {
    const project = await makeProject();
    const shellDir = makeFakeShell();
    const { io, logs, errors } = recordingIo();
    const invocations: Array<{ bin: string; cwd: string }> = [];
    const distDir = path.join(project.dir, 'dist');

    const code = await runDesktopExport({
      project,
      distDir,
      io,
      shellDir,
      platform: 'darwin',
      resolveCli: () => '/fake/tauri.js',
      spawnTauri: async ({ bin, cwd }) => {
        invocations.push({ bin, cwd });
        const bundle = path.join(cwd, 'src-tauri', 'target', 'release', 'bundle');
        mkdirSync(path.join(bundle, 'dmg'), { recursive: true });
        writeFileSync(path.join(bundle, 'dmg', 'little-prince_2.0.0_aarch64.dmg'), 'dmg');
        mkdirSync(path.join(bundle, 'macos', 'little-prince.app'), { recursive: true });
        writeFileSync(path.join(bundle, 'macos', 'little-prince.app', 'Main'), 'bin');
        return 0;
      },
    });

    expect(code).toBe(0);
    expect(errors).toEqual([]);
    expect(invocations).toEqual([
      { bin: '/fake/tauri.js', cwd: path.join(project.dir, '.rose-desktop') },
    ]);

    const copiedConfig = path.join(project.dir, '.rose-desktop', 'src-tauri', 'tauri.conf.json');
    const config = JSON.parse(readFileSync(copiedConfig, 'utf8')) as Record<string, unknown>;
    expect(config['productName']).toBe('little-prince');
    expect(config['identifier']).toBe('cc.sdttttt.rose.little-prince');
    expect(config['version']).toBe('2.0.0');
    const build = config['build'] as Record<string, unknown>;
    expect(build['frontendDist']).toBe('../../dist');
    expect(build['devUrl']).toBeUndefined();

    // Template copies exclude build artifacts.
    expect(existsSync(path.join(project.dir, '.rose-desktop', 'src-tauri', 'src', 'main.rs'))).toBe(
      true,
    );
    expect(existsSync(path.join(project.dir, '.rose-desktop', 'src-tauri', 'gen'))).toBe(false);
    expect(
      existsSync(path.join(project.dir, '.rose-desktop', 'src-tauri', 'target', 'junk.txt')),
    ).toBe(false);

    const distDesktop = path.join(project.dir, 'dist-desktop');
    expect(readFileSync(path.join(distDesktop, 'little-prince_2.0.0_aarch64.dmg'), 'utf8')).toBe(
      'dmg',
    );
    expect(readFileSync(path.join(distDesktop, 'little-prince.app', 'Main'), 'utf8')).toBe('bin');
    expect(logs.some((line) => line.startsWith('✔ 桌面导出完成'))).toBe(true);

    rmSync(project.dir, { recursive: true, force: true });
    rmSync(shellDir, { recursive: true, force: true });
  });

  it('reports toolchain guidance when tauri build fails', { timeout: 30_000 }, async () => {
    const project = await makeProject();
    const shellDir = makeFakeShell();
    const { io, errors } = recordingIo();

    const code = await runDesktopExport({
      project,
      distDir: path.join(project.dir, 'dist'),
      io,
      shellDir,
      resolveCli: () => '/fake/tauri.js',
      spawnTauri: async () => 1,
    });

    expect(code).toBe(1);
    expect(errors.some((line) => line.includes('退出码 1'))).toBe(true);
    expect(errors.some((line) => line.includes('Rust stable'))).toBe(true);

    rmSync(project.dir, { recursive: true, force: true });
    rmSync(shellDir, { recursive: true, force: true });
  });

  it('reports spawn errors and missing bundles', { timeout: 30_000 }, async () => {
    const project = await makeProject();
    const shellDir = makeFakeShell();
    const { io, errors } = recordingIo();

    const spawnCode = await runDesktopExport({
      project,
      distDir: path.join(project.dir, 'dist'),
      io,
      shellDir,
      resolveCli: () => '/fake/tauri.js',
      spawnTauri: async () => {
        throw new Error('bun 未找到');
      },
    });
    expect(spawnCode).toBe(1);
    expect(errors.some((line) => line.includes('bun 未找到'))).toBe(true);

    const emptyCode = await runDesktopExport({
      project,
      distDir: path.join(project.dir, 'dist'),
      io,
      shellDir,
      platform: 'darwin',
      resolveCli: () => '/fake/tauri.js',
      spawnTauri: async () => 0,
    });
    expect(emptyCode).toBe(1);
    expect(errors.some((line) => line.includes('未找到打包产物'))).toBe(true);

    rmSync(project.dir, { recursive: true, force: true });
    rmSync(shellDir, { recursive: true, force: true });
  });

  it('surfaces CLI resolution errors as clean failures', { timeout: 30_000 }, async () => {
    const project = await makeProject();
    const shellDir = makeFakeShell();
    const { io, errors } = recordingIo();

    const code = await runDesktopExport({
      project,
      distDir: path.join(project.dir, 'dist'),
      io,
      shellDir,
      resolveCli: () => {
        throw new TauriCliNotFoundError(['/tmp/nowhere']);
      },
    });

    expect(code).toBe(1);
    expect(errors[0]).toContain('bun install');

    rmSync(project.dir, { recursive: true, force: true });
    rmSync(shellDir, { recursive: true, force: true });
  });
});
