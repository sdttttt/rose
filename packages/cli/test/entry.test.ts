import { describe, expect, it } from 'vitest';
import {
  createWorkspaceAliases,
  renderEntrySource,
  ROSE_CONFIG_ID,
  ROSE_STORY_ID,
  toEntryConfig,
  type RoseEntryConfig,
} from '../src';
import type { RoseProject } from '../src';

const project = (overrides: Record<string, unknown> = {}): RoseProject =>
  ({
    dir: '/proj',
    manifest: {
      format: 'rose-game/1',
      id: 'demo',
      version: 1,
      title: 'Demo',
      entry: 'main',
      ...overrides,
    },
    manifestFile: '/proj/game.json',
    scenesDir: '/proj/story/scenes',
    assetsDir: '/proj/assets',
    sceneFiles: {},
    story: {
      format: 'lp-story-source',
      id: 'demo',
      version: 1,
      title: 'Demo',
      entry: 'main',
      assets: {},
      scenes: {},
    },
    diagnostics: [],
  }) as RoseProject;

describe('toEntryConfig', () => {
  it('derives the database name and defaults expr to js', () => {
    const config = toEntryConfig(project());
    expect(config).toEqual({ databaseName: 'rose-demo', expr: 'js' });
  });

  it('passes through theme, titleScreen, storage, and expr overrides', () => {
    const config = toEntryConfig(
      project({
        theme: { accentColor: '#fff' },
        titleScreen: { heading: 'Hi' },
        storage: { databaseName: 'custom' },
        expr: 'wasm',
      }),
    );
    expect(config.databaseName).toBe('custom');
    expect(config.theme).toEqual({ accentColor: '#fff' });
    expect(config.titleScreen).toEqual({ heading: 'Hi' });
    expect(config.expr).toBe('wasm');
  });
});

describe('renderEntrySource', () => {
  const base: RoseEntryConfig = { databaseName: 'rose-demo', expr: 'js' };

  it('auto-starts and renders a boot error box without a title screen', () => {
    const source = renderEntrySource(base);
    expect(source).toContain("import '@rose/presentation-dom/style.css';");
    expect(source).toContain("import story from 'virtual:rose-story';");
    expect(source).toContain('runtime.start()');
    expect(source).toContain('lp-boot-error');
    expect(source).not.toContain('wasm');
  });

  it('includes the wasm engine and title screen when configured', () => {
    const source = renderEntrySource({
      ...base,
      expr: 'wasm',
      titleScreen: { heading: '标题' },
    });
    expect(source).toContain('@rose/wasm-expr/wasm/expr.wasm?url');
    expect(source).toContain('createWasmExprEngine');
    expect(source).toContain('exprEngine');
    expect(source).toContain('titleScreen: entry.titleScreen');
    expect(source).not.toContain('runtime.start()');
    expect(source).not.toContain('lp-boot-error');
  });
});

describe('virtual module ids', () => {
  it('exposes the config and story ids', () => {
    expect(ROSE_CONFIG_ID).toBe('virtual:rose-config');
    expect(ROSE_STORY_ID).toBe('virtual:rose-story');
  });
});

describe('createWorkspaceAliases', () => {
  it('resolves every workspace export to source, longest keys first', async () => {
    const aliases = await createWorkspaceAliases();
    const find = (request: string): string | undefined =>
      aliases.find((alias) =>
        alias.find instanceof RegExp ? alias.find.test(request) : alias.find === request,
      )?.replacement;

    expect(find('@rose/cli')).toContain('packages/cli/src/index.ts');
    expect(find('@rose/runtime/testing')).toContain('packages/runtime/src/testing/index.ts');
    expect(find('@rose/presentation-dom/style.css')).toContain('runtime.css');
    expect(find('@rose/wasm-expr/wasm/expr.wasm')).toContain('expr.wasm');
    expect(find('@rose/bootstrap-web')).toContain('packages/bootstrap-web/src/index.ts');

    // Longer requests must come first so `@rose/x/style.css` wins over `@rose/x`.
    const matches = (request: string): number =>
      aliases.findIndex((alias) =>
        alias.find instanceof RegExp ? alias.find.test(request) : alias.find === request,
      );
    const wasmFile = matches('@rose/wasm-expr/wasm/expr.wasm');
    const wasmPackage = matches('@rose/wasm-expr');
    expect(wasmFile).toBeGreaterThanOrEqual(0);
    expect(wasmPackage).toBeGreaterThanOrEqual(0);
    expect(wasmFile).toBeLessThan(wasmPackage);
    const style = matches('@rose/presentation-dom/style.css');
    const dom = matches('@rose/presentation-dom');
    expect(style).toBeLessThan(dom);

    // Queries such as `?url` must survive alias resolution.
    const wasmEntry = aliases[wasmFile];
    if (!(wasmEntry?.find instanceof RegExp)) throw new Error('missing wasm alias');
    expect(wasmEntry.find.test('@rose/wasm-expr/wasm/expr.wasm?url')).toBe(true);
    expect(wasmEntry.replacement.endsWith('expr.wasm$1')).toBe(true);
  });
});
