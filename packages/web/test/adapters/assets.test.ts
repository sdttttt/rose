import { describe, expect, it } from 'vitest';
import { WebAssets } from '../../src/adapters/assets';

const manifest = {
  images: {
    bg: 'images/bg.png',
    absolute: 'https://cdn.example.com/bg.png',
    protocol: '//cdn.example.com/bg.png',
    data: 'data:image/png;base64,AAAA',
    root: '/assets/bg.png',
  },
  audio: {
    theme: 'audio/theme.mp3',
    absolute: 'https://cdn.example.com/theme.mp3',
  },
};

describe('WebAssets', () => {
  it('resolves relative paths unchanged without a base URL', () => {
    const assets = new WebAssets({ manifest });
    expect(assets.url('bg')).toBe('images/bg.png');
    expect(assets.url('theme')).toBe('audio/theme.mp3');
  });

  it('joins relative paths to a base URL', () => {
    const assets = new WebAssets({ manifest, baseUrl: 'https://example.com/base/' });
    expect(assets.url('bg')).toBe('https://example.com/base/images/bg.png');
    expect(assets.url('theme')).toBe('https://example.com/base/audio/theme.mp3');
  });

  it('joins a base URL without a trailing slash', () => {
    const assets = new WebAssets({ manifest, baseUrl: 'https://example.com/base' });
    expect(assets.url('bg')).toBe('https://example.com/base/images/bg.png');
    expect(assets.url('root')).toBe('/assets/bg.png');
  });

  it('leaves absolute URLs, protocol-relative URLs, and data URLs untouched', () => {
    const assets = new WebAssets({ manifest, baseUrl: 'https://example.com' });
    expect(assets.url('absolute')).toBe('https://cdn.example.com/bg.png');
    expect(assets.url('protocol')).toBe('//cdn.example.com/bg.png');
    expect(assets.url('data')).toBe('data:image/png;base64,AAAA');
    expect(assets.url('root')).toBe('/assets/bg.png');
  });

  it('returns an empty string for unknown assets and empty manifests', () => {
    const assets = new WebAssets({ manifest });
    expect(assets.url('missing')).toBe('');
    expect(new WebAssets().url('bg')).toBe('');
  });
});
