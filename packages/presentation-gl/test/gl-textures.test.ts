import { describe, expect, it } from 'vitest';
import { TextureCache } from '../src/gl/textures';
import { FakeLoader, MockGl } from './helpers';

function setup() {
  const mock = new MockGl();
  const loader = new FakeLoader();
  const cache = new TextureCache(mock as unknown as WebGL2RenderingContext, loader.load);
  return { mock, loader, cache };
}

const IMAGE = { source: {}, width: 800, height: 600 };

describe('TextureCache', () => {
  it('starts pending, uploads on settle, and reports ready', async () => {
    const { mock, loader, cache } = setup();
    let settled = false;
    const entry = cache.acquire('bg', 'fake://bg', () => {
      settled = true;
    });

    expect(loader.urls).toEqual(['fake://bg']);
    expect(entry.texture).toBeNull();
    expect(entry.refCount).toBe(1);

    loader.resolve('fake://bg', IMAGE);
    await expect(entry.ready).resolves.toBe('loaded');
    expect(settled).toBe(true);
    expect(entry.texture).toBe(mock.createdTextures[0]);
    expect(entry.width).toBe(800);
    expect(entry.height).toBe(600);
    expect(mock.callsOf('texImage2D')).toHaveLength(1);
    expect(mock.callsOf('texParameteri')).toHaveLength(4);
  });

  it('shares one entry across acquires of the same asset', async () => {
    const { loader, cache } = setup();
    const first = cache.acquire('bg', 'fake://bg');
    const second = cache.acquire('bg', 'fake://bg');
    expect(second).toBe(first);
    expect(first.refCount).toBe(2);
    expect(loader.urls).toEqual(['fake://bg']);
    loader.resolve('fake://bg', IMAGE);
    await first.ready;
  });

  it('keeps the texture until the last reference is released', async () => {
    const { mock, loader, cache } = setup();
    const entry = cache.acquire('bg', 'fake://bg');
    cache.acquire('bg', 'fake://bg');
    loader.resolve('fake://bg', IMAGE);
    await entry.ready;

    cache.release('bg');
    expect(mock.deletedTextures).toHaveLength(0);
    expect(entry.refCount).toBe(1);

    cache.release('bg');
    expect(mock.deletedTextures).toHaveLength(1);
    expect(mock.deletedTextures[0]).toBe(entry.texture);
    cache.release('bg');
    expect(mock.deletedTextures).toHaveLength(1);
  });

  it('treats loader failure as a 16:9 placeholder without uploading', async () => {
    const { mock, loader, cache } = setup();
    const entry = cache.acquire('bg', 'fake://bg');
    loader.resolve('fake://bg', null);
    await expect(entry.ready).resolves.toBe('failed');
    expect(entry.texture).toBeNull();
    expect(entry.width).toBe(16);
    expect(entry.height).toBe(9);
    expect(mock.callsOf('texImage2D')).toHaveLength(0);
  });

  it('treats zero-sized images as failures', async () => {
    const { mock, loader, cache } = setup();
    const entry = cache.acquire('bg', 'fake://bg');
    loader.resolve('fake://bg', { source: {}, width: 0, height: 0 });
    await expect(entry.ready).resolves.toBe('failed');
    expect(mock.createdTextures).toHaveLength(0);
    expect(entry.width).toBe(16);
  });

  it('treats a rejected load as a failure', async () => {
    const { loader, cache } = setup();
    const entry = cache.acquire('bg', 'fake://bg');
    loader.reject('fake://bg');
    await expect(entry.ready).resolves.toBe('failed');
  });

  it('falls back to a placeholder when createTexture fails', async () => {
    const { mock, loader, cache } = setup();
    mock.failCreateTexture = true;
    const entry = cache.acquire('bg', 'fake://bg');
    loader.resolve('fake://bg', IMAGE);
    await expect(entry.ready).resolves.toBe('failed');
    expect(mock.callsOf('texImage2D')).toHaveLength(0);
    expect(entry.width).toBe(16);
  });

  it('frees a texture released while its load was in flight', async () => {
    const { mock, loader, cache } = setup();
    const entry = cache.acquire('bg', 'fake://bg');
    cache.release('bg');
    loader.resolve('fake://bg', IMAGE);
    await entry.ready;
    expect(entry.texture).toBeNull();
    expect(mock.deletedTextures).toEqual(mock.createdTextures);
  });

  it('dispose deletes every remaining texture', async () => {
    const { mock, loader, cache } = setup();
    const first = cache.acquire('a', 'fake://a');
    const second = cache.acquire('b', 'fake://b');
    loader.resolve('fake://a', IMAGE);
    loader.resolve('fake://b', IMAGE);
    await Promise.all([first.ready, second.ready]);

    cache.dispose();
    expect(mock.deletedTextures).toHaveLength(2);
    cache.dispose();
    expect(mock.deletedTextures).toHaveLength(2);
  });
});
