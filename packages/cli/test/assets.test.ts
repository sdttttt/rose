import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { isExternalAssetPath, listAssetFiles, scanAssets } from '../src';

async function tempAssets(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rose-assets-'));
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(dir, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return dir;
}

describe('scanAssets', () => {
  it('derives ids from file names and sorts keys', async () => {
    const dir = await tempAssets({
      'images/desert-night.svg': '<svg/>',
      'images/planets/king.svg': '<svg/>',
      'audio/bgm-a.wav': 'RIFF',
      'audio/se-choice.wav': 'RIFF',
    });
    const result = await scanAssets(dir);
    expect(result.diagnostics).toEqual([]);
    expect(result.manifest.images).toEqual({
      'desert-night': 'images/desert-night.svg',
      'planets/king': 'images/planets/king.svg',
    });
    expect(Object.keys(result.manifest.audio)).toEqual(['bgm-a', 'se-choice']);
    expect(result.files).toEqual([
      'audio/bgm-a.wav',
      'audio/se-choice.wav',
      'images/desert-night.svg',
      'images/planets/king.svg',
    ]);
  });

  it('is deterministic across runs', async () => {
    const dir = await tempAssets({
      'images/b.svg': '<svg/>',
      'images/a.svg': '<svg/>',
    });
    const first = JSON.stringify((await scanAssets(dir)).manifest);
    const second = JSON.stringify((await scanAssets(dir)).manifest);
    expect(first).toBe(second);
  });

  it('warns on files outside images/ or audio/', async () => {
    const dir = await tempAssets({ 'images/a.svg': '<svg/>', 'notes.txt': 'hello' });
    const result = await scanAssets(dir);
    expect(result.diagnostics.map((d) => d.code)).toEqual(['W_ASSET_IGNORED']);
    expect(result.manifest.images).toEqual({ a: 'images/a.svg' });
  });

  it('warns on unknown extensions inside kind directories', async () => {
    const dir = await tempAssets({ 'images/a.txt': 'nope' });
    const result = await scanAssets(dir);
    expect(result.diagnostics.map((d) => d.code)).toEqual(['W_ASSET_EXT']);
    expect(result.manifest.images).toEqual({});
  });

  it('reports collisions when two extensions share an id', async () => {
    const dir = await tempAssets({ 'images/same.svg': '<svg/>', 'images/same.png': '<png/>' });
    const result = await scanAssets(dir);
    expect(result.diagnostics.map((d) => d.code)).toEqual(['E_ASSET_COLLISION']);
  });

  it('returns an empty manifest for a missing directory', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rose-empty-'));
    const result = await scanAssets(path.join(dir, 'does-not-exist'));
    expect(result.manifest).toEqual({ images: {}, audio: {} });
    expect(result.diagnostics).toEqual([]);
  });

  it('skips dotfiles', async () => {
    const dir = await tempAssets({ 'images/.DS_Store': 'junk', 'images/a.svg': '<svg/>' });
    const result = await scanAssets(dir);
    expect(result.diagnostics).toEqual([]);
    expect(result.manifest.images).toEqual({ a: 'images/a.svg' });
  });
});

describe('listAssetFiles', () => {
  it('lists only files under kind directories', async () => {
    const dir = await tempAssets({
      'images/a.svg': '<svg/>',
      'audio/b.wav': 'RIFF',
      'other/c.dat': 'x',
    });
    expect(await listAssetFiles(dir)).toEqual(['audio/b.wav', 'images/a.svg']);
  });
});

describe('isExternalAssetPath', () => {
  it('detects URLs, data URLs, and root-relative paths', () => {
    expect(isExternalAssetPath('https://example.com/bg.png')).toBe(true);
    expect(isExternalAssetPath('//cdn.example.com/bg.png')).toBe(true);
    expect(isExternalAssetPath('data:image/png;base64,AAAA')).toBe(true);
    expect(isExternalAssetPath('/root-relative.png')).toBe(true);
  });

  it('treats project-relative paths as files', () => {
    expect(isExternalAssetPath('images/bg.svg')).toBe(false);
    expect(isExternalAssetPath('audio/bgm.wav')).toBe(false);
  });
});
