import { describe, expect, it } from 'vitest';
import { validateManifest } from '../src';

const minimal = {
  format: 'rose-game/1',
  id: 'demo',
  version: 1,
  title: 'Demo',
  entry: 'main',
};

describe('validateManifest', () => {
  it('accepts a minimal manifest', () => {
    const result = validateManifest(minimal);
    expect(result.manifest).not.toBeNull();
    expect(result.diagnostics).toEqual([]);
  });

  it('rejects a non-object payload', () => {
    const result = validateManifest([1, 2, 3]);
    expect(result.manifest).toBeNull();
    expect(result.diagnostics.map((d) => d.code)).toEqual(['E_MANIFEST']);
  });

  it('requires format, id, version, title, and entry', () => {
    const result = validateManifest({ format: 'nope' });
    const codes = result.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    expect(codes).toEqual(
      expect.arrayContaining(['E_FORMAT', 'E_ID', 'E_VERSION', 'E_TITLE', 'E_ENTRY']),
    );
    expect(result.manifest).toBeNull();
  });

  it('validates design dimensions', () => {
    const bad = validateManifest({ ...minimal, design: { width: 0, height: 100 } });
    expect(bad.diagnostics.map((d) => d.code)).toContain('E_DESIGN');

    const good = validateManifest({ ...minimal, design: { width: 1280, height: 720 } });
    expect(good.manifest?.design).toEqual({ width: 1280, height: 720 });
  });

  it('validates characters', () => {
    const bad = validateManifest({ ...minimal, characters: { hero: { color: '#fff' } } });
    expect(bad.diagnostics.map((d) => d.code)).toContain('E_CHARACTERS');

    const good = validateManifest({
      ...minimal,
      characters: { hero: { name: '主角', color: '#fff' } },
    });
    expect(good.manifest?.characters?.hero?.name).toBe('主角');
  });

  it('validates asset sections', () => {
    const bad = validateManifest({ ...minimal, assets: { images: { bg: '' } } });
    expect(bad.diagnostics.map((d) => d.code)).toContain('E_ASSETS');

    const good = validateManifest({
      ...minimal,
      assets: { images: { bg: 'images/bg.svg' }, audio: {} },
    });
    expect(good.manifest?.assets?.images?.bg).toBe('images/bg.svg');
  });

  it('validates theme values are strings', () => {
    const bad = validateManifest({ ...minimal, theme: { accentColor: 3 } });
    expect(bad.diagnostics.map((d) => d.code)).toContain('E_THEME');
  });

  it('validates titleScreen specs and warns on unknown keys', () => {
    const missingHeading = validateManifest({ ...minimal, titleScreen: { eyebrow: 'x' } });
    expect(missingHeading.diagnostics.map((d) => d.code)).toContain('E_TITLE_SCREEN');

    const unknownKey = validateManifest({
      ...minimal,
      titleScreen: { heading: 'H', bogus: 1 },
    });
    expect(unknownKey.manifest).not.toBeNull();
    expect(unknownKey.diagnostics.map((d) => d.code)).toEqual(['W_TITLE_SCREEN_KEY']);

    const falseSpec = validateManifest({ ...minimal, titleScreen: false });
    expect(falseSpec.manifest?.titleScreen).toBe(false);
  });

  it('validates expr, storage, and story sections', () => {
    const bad = validateManifest({ ...minimal, expr: 'rust' });
    expect(bad.diagnostics.map((d) => d.code)).toContain('E_EXPR');

    const badStorage = validateManifest({ ...minimal, storage: { databaseName: '' } });
    expect(badStorage.diagnostics.map((d) => d.code)).toContain('E_STORAGE');

    const badStory = validateManifest({ ...minimal, story: { scenesDir: '  ' } });
    expect(badStory.diagnostics.map((d) => d.code)).toContain('E_STORY');

    const good = validateManifest({
      ...minimal,
      expr: 'wasm',
      storage: { databaseName: 'custom-db' },
      story: { scenesDir: 'scenes' },
    });
    expect(good.manifest?.expr).toBe('wasm');
  });

  it('warns on unknown top-level keys but still parses', () => {
    const result = validateManifest({ ...minimal, oops: true });
    expect(result.manifest).not.toBeNull();
    expect(result.diagnostics).toEqual([
      { severity: 'warning', code: 'W_UNKNOWN_KEY', message: expect.stringContaining('oops') },
    ]);
  });
});
