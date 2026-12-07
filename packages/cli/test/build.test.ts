import { describe, expect, it, vi } from 'vitest';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFile, readdir, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { runBuild } from '../src';
import { createTempProject, manifestOf, recordingIo } from './helpers';

vi.mock('../src/desktop', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runDesktopExport: vi.fn(async () => 0),
}));

const FIXTURE = fileURLToPath(new URL('./fixtures/little-prince', import.meta.url));

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"></svg>';

function projectFiles(titleScreen: boolean): Record<string, string> {
  return {
    'game.json': manifestOf({
      id: 'build-e2e',
      title: '构建测试',
      ...(titleScreen ? { titleScreen: { heading: '构建测试', startLabel: '开始' } } : {}),
    }),
    'story/scenes/main.json': JSON.stringify([
      { op: 'bg', asset: 'bg' },
      { op: 'say', text: '第一句话' },
      { op: 'end' },
    ]),
    'assets/images/bg.svg': SVG,
  };
}

async function findBuiltScript(dist: string): Promise<string> {
  const assets = await readdir(path.join(dist, 'assets'));
  const script = assets.find((name) => name.endsWith('.js'));
  if (!script) throw new Error('no built script found');
  return readFile(path.join(dist, 'assets', script), 'utf8');
}

describe('runBuild', () => {
  it('builds a deployable static site from a bare project', { timeout: 120_000 }, async () => {
    const dir = await createTempProject(projectFiles(false));
    const outDir = path.join(dir, 'dist');
    const { io, errors } = recordingIo();

    expect(await runBuild(dir, {}, io)).toBe(0);
    expect(errors).toEqual([]);

    const html = await readFile(path.join(outDir, 'index.html'), 'utf8');
    expect(html).toContain('<title>构建测试</title>');
    expect(html).not.toContain('<base');
    await stat(path.join(outDir, 'images/bg.svg'));

    const script = await findBuiltScript(outDir);
    expect(script).toContain('lp-story-ir/1');
    expect(script).toContain('构建测试');
  });

  it('builds a title screen entry when configured', { timeout: 120_000 }, async () => {
    const dir = await createTempProject(projectFiles(true));
    const outDir = path.join(dir, 'dist');
    const { io } = recordingIo();

    expect(await runBuild(dir, {}, io)).toBe(0);
    const script = await findBuiltScript(outDir);
    expect(script).toContain('titleScreen');
    expect(script).toContain('lp-start');
  });

  it('fails with diagnostics when the story does not compile', async () => {
    const dir = await createTempProject({
      'game.json': manifestOf(),
      'story/scenes/main.json': '[{ "op": "bg", "asset": "missing" }]',
    });
    const { io, errors } = recordingIo();
    expect(await runBuild(dir, {}, io)).toBe(1);
    expect(errors.join('\n')).toContain('E_ASSET');
  });

  it(
    'builds the little-prince fixture with title screen, wasm, and assets',
    { timeout: 180_000 },
    async () => {
      const outDir = path.join(FIXTURE, 'dist');
      const { io, errors } = recordingIo();
      expect(await runBuild(FIXTURE, {}, io)).toBe(0);
      expect(errors).toEqual([]);

      const html = await readFile(path.join(outDir, 'index.html'), 'utf8');
      expect(html).toContain('<title>小王子 · 星之章</title>');
      await stat(path.join(outDir, 'images/desert-night.svg'));
      await stat(path.join(outDir, 'audio/bgm-desert.wav'));

      const builtAssets = await readdir(path.join(outDir, 'assets'));
      expect(builtAssets.some((name) => name.endsWith('.wasm'))).toBe(true);

      const script = await findBuiltScript(outDir);
      expect(script).toContain('lp-story-ir/1');
      expect(script).toContain('lp-start');
    },
  );
});

describe('runBuild --desktop', () => {
  it(
    'delegates to the desktop export with the resolved dist dir',
    { timeout: 120_000 },
    async () => {
      const { runDesktopExport } = await import('../src/desktop');
      const dir = await createTempProject({
        'game.json': manifestOf({ id: 'desktop-e2e', title: '桌面测试' }),
        'story/scenes/main.json': JSON.stringify([{ op: 'say', text: '第一句话' }, { op: 'end' }]),
      });
      const { io, errors } = recordingIo();

      expect(await runBuild(dir, { desktop: true }, io)).toBe(0);
      expect(errors).toEqual([]);
      expect(vi.mocked(runDesktopExport)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(runDesktopExport)).toHaveBeenCalledWith(
        expect.objectContaining({ distDir: path.join(dir, 'dist') }),
      );

      rmSync(dir, { recursive: true, force: true });
    },
  );

  it('short-circuits before the desktop export for broken projects', async () => {
    const { runDesktopExport } = await import('../src/desktop');
    vi.mocked(runDesktopExport).mockClear();
    const dir = await createTempProject({
      'game.json': '{ "format": "rose-game/1" }',
    });
    const { io } = recordingIo();

    expect(await runBuild(dir, { desktop: true }, io)).toBe(1);
    expect(vi.mocked(runDesktopExport)).not.toHaveBeenCalled();

    rmSync(dir, { recursive: true, force: true });
  });
});
