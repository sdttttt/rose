import type { AssetSource } from '@rose/plugin-sdk';

export interface WebAssetManifest {
  images?: Record<string, string>;
  audio?: Record<string, string>;
}

export interface WebAssetsOptions {
  manifest?: WebAssetManifest;
  baseUrl?: string;
}

export class WebAssets implements AssetSource {
  private readonly manifest: WebAssetManifest;
  private readonly baseUrl: string;

  constructor(options: WebAssetsOptions = {}) {
    this.manifest = options.manifest ?? {};
    this.baseUrl = options.baseUrl ?? '';
  }

  url(assetId: string): string {
    const raw = this.manifest.images?.[assetId] ?? this.manifest.audio?.[assetId];
    if (!raw) return '';
    if (/^(?:[a-z]+:)?\/\//i.test(raw) || raw.startsWith('data:') || raw.startsWith('/')) {
      return raw;
    }
    if (!this.baseUrl) return raw;
    return `${this.baseUrl.replace(/\/$/, '')}/${raw.replace(/^\//, '')}`;
  }
}
