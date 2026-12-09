/**
 * WebAssetLoader tests.
 *
 * happy-dom never fires real `load`/`error` events on Image elements, so the
 * tests install a deterministic Image stub whose elements can be settled by
 * dispatching plain events through the loader's own listeners.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebAssetLoader } from '../../src/adapters/asset-loader';
import { WebAssets } from '../../src/adapters/assets';

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

interface StubElement {
  readonly listeners: Map<string, Array<() => void>>;
  src: string;
  fire(type: 'load' | 'error'): void;
}

let stubs: StubElement[] = [];
const originalImage = globalThis.Image;

function installImageStub(): void {
  stubs = [];
  const Stub = vi.fn(function (this: unknown) {
    const element: StubElement = {
      listeners: new Map(),
      src: '',
      fire(type) {
        for (const handler of element.listeners.get(type) ?? []) handler();
      },
    };
    element.addEventListener = (type: string, handler: () => void): void => {
      const list = element.listeners.get(type) ?? [];
      list.push(handler);
      element.listeners.set(type, list);
    };
    element.removeEventListener = (type: string, handler: () => void): void => {
      const list = element.listeners.get(type) ?? [];
      element.listeners.set(
        type,
        list.filter((entry) => entry !== handler),
      );
    };
    stubs.push(element);
    return element;
  });
  globalThis.Image = Stub as unknown as typeof Image;
}

function makeLoader(images: Record<string, string>): WebAssetLoader {
  return new WebAssetLoader({ assets: new WebAssets({ manifest: { images } }) });
}

afterEach(() => {
  globalThis.Image = originalImage;
  stubs = [];
});

describe('WebAssetLoader', () => {
  it('loads image assets and reports progress', async () => {
    installImageStub();
    const loader = makeLoader({ dot: PNG_DATA_URL });
    const progress: Array<{ completed: number; total: number; assetId: string; error: unknown }> =
      [];
    const preload = loader.preload(['dot'], { onProgress: (p) => progress.push({ ...p }) });
    expect(stubs).toHaveLength(1);
    stubs[0]?.fire('load');
    await preload;
    expect(progress).toEqual([{ completed: 1, total: 1, assetId: 'dot', error: null }]);
    expect(stubs[0]?.src).toBe(PNG_DATA_URL);
  });

  it('deduplicates ids and skips already-loaded assets', async () => {
    installImageStub();
    const loader = makeLoader({ dot: PNG_DATA_URL });
    const preload = loader.preload(['dot']);
    stubs[0]?.fire('load');
    await preload;

    const progress: Array<{ total: number }> = [];
    await loader.preload(['dot', 'dot'], { onProgress: (p) => progress.push(p) });
    expect(progress).toEqual([]);
    expect(stubs).toHaveLength(1);
  });

  it('resolves with per-asset errors instead of rejecting the batch', async () => {
    installImageStub();
    const loader = makeLoader({ good: PNG_DATA_URL, bad: 'https://invalid.example/x.png' });
    const progress: Array<{ assetId: string; error: unknown }> = [];
    const preload = loader.preload(['good', 'bad'], { onProgress: (p) => progress.push(p) });
    expect(stubs).toHaveLength(2);
    stubs[0]?.fire('load');
    stubs[1]?.fire('error');
    await preload;
    expect(progress).toHaveLength(2);
    expect(progress.find((entry) => entry.assetId === 'good')?.error).toBeNull();
    expect(progress.find((entry) => entry.assetId === 'bad')?.error).toBeInstanceOf(Error);
  });

  it('rejects unknown ids immediately', async () => {
    const loader = makeLoader({});
    const progress: Array<{ assetId: string; error: unknown }> = [];
    await loader.preload(['missing'], { onProgress: (p) => progress.push(p) });
    expect(String(progress[0]?.error)).toContain('Unknown asset');
  });

  it('unloads single ids so a later preload runs again', async () => {
    installImageStub();
    const loader = makeLoader({ dot: PNG_DATA_URL });
    const preload = loader.preload(['dot']);
    stubs[0]?.fire('load');
    await preload;

    loader.unload(['dot']);
    const reload = loader.preload(['dot']);
    expect(stubs).toHaveLength(2);
    stubs[1]?.fire('load');
    await reload;
  });

  it('unloads everything and clears the cache', async () => {
    installImageStub();
    const loader = makeLoader({ a: PNG_DATA_URL, b: PNG_DATA_URL });
    const preload = loader.preload(['a', 'b']);
    for (const stub of stubs) stub.fire('load');
    await preload;

    loader.unload();
    const reload = loader.preload(['a', 'b']);
    expect(stubs).toHaveLength(4);
    for (const stub of stubs.slice(2)) stub.fire('load');
    await reload;
  });

  it('times out assets that never settle', async () => {
    installImageStub();
    const loader = new WebAssetLoader({
      assets: new WebAssets({ manifest: { images: { slow: PNG_DATA_URL } } }),
      timeoutMs: 5,
    });
    const progress: Array<{ error: unknown }> = [];
    await loader.preload(['slow'], { onProgress: (p) => progress.push(p) });
    expect(String(progress[0]?.error)).toContain('Timed out');
  });
});
