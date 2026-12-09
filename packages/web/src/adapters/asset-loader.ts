/**
 * Browser asset preloader.
 *
 * Warms `Image` and `HTMLAudioElement` caches for asset ids so stages and
 * audio backends hit the browser cache instead of the network mid-scene.
 * Progress is reported per asset; individual failures resolve instead of
 * rejecting the whole batch, because a missing optional asset must not
 * block a scene.
 */

import type { AssetLoadProgress, AssetLoader, AssetSource } from '@rose/plugin-sdk';

export interface WebAssetLoaderOptions {
  assets: AssetSource;
  /** How to load an id; defaults to sniffing the manifest-independent URL. */
  kind?: (assetId: string) => 'image' | 'audio';
  /** Per-asset timeout in milliseconds. Defaults to 30s. */
  timeoutMs?: number;
}

/** Audio extensions used when the manifest cannot disambiguate. */
const AUDIO_EXTENSIONS = /\.(?:mp3|ogg|wav|m4a|aac|flac|weba|webm)(?:[?#]|$)/i;

function defaultKind(assetId: string): 'image' | 'audio' {
  return AUDIO_EXTENSIONS.test(assetId) ? 'audio' : 'image';
}

export class WebAssetLoader implements AssetLoader {
  private readonly assets: AssetSource;
  private readonly kind: (assetId: string) => 'image' | 'audio';
  private readonly timeoutMs: number;
  // Live elements kept for unload(); images are released by dropping refs.
  private readonly loaded = new Map<string, HTMLImageElement | HTMLAudioElement>();

  constructor(options: WebAssetLoaderOptions) {
    this.assets = options.assets;
    this.kind = options.kind ?? defaultKind;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async preload(
    assetIds: readonly string[],
    options: { onProgress?: (progress: AssetLoadProgress) => void } = {},
  ): Promise<void> {
    const ids = [...new Set(assetIds)].filter((id) => !this.loaded.has(id));
    let completed = 0;
    const total = ids.length;
    if (total === 0) return;

    const settle = (assetId: string, error: unknown): void => {
      completed += 1;
      options.onProgress?.({ completed, total, assetId, error });
    };

    await Promise.all(
      ids.map(async (assetId) => {
        try {
          await this.loadOne(assetId);
          settle(assetId, null);
        } catch (error) {
          settle(assetId, error);
        }
      }),
    );
  }

  unload(assetIds?: readonly string[]): void {
    if (assetIds === undefined) {
      for (const element of this.loaded.values()) {
        element.src = '';
      }
      this.loaded.clear();
      return;
    }
    for (const assetId of assetIds) {
      const element = this.loaded.get(assetId);
      if (!element) continue;
      element.src = '';
      this.loaded.delete(assetId);
    }
  }

  /** Loads one element; rejects on error or timeout. */
  private loadOne(assetId: string): Promise<HTMLImageElement | HTMLAudioElement> {
    const url = this.assets.url(assetId);
    if (!url) return Promise.reject(new Error(`Unknown asset: ${assetId}`));

    const kind = this.kind(assetId);
    const element =
      kind === 'audio' ? (new Audio() as HTMLAudioElement) : (new Image() as HTMLImageElement);

    return new Promise((resolve, reject) => {
      let timer = 0;
      const cleanup = (): void => {
        if (timer) window.clearTimeout(timer);
        element.removeEventListener('load', handleLoad);
        element.removeEventListener('error', handleError);
      };
      const handleLoad = (): void => {
        cleanup();
        this.loaded.set(assetId, element);
        resolve(element);
      };
      const handleError = (): void => {
        cleanup();
        reject(new Error(`Failed to load ${kind}: ${assetId}`));
      };
      timer = window.setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out loading ${kind}: ${assetId}`));
      }, this.timeoutMs);
      element.addEventListener('load', handleLoad);
      element.addEventListener('error', handleError);
      element.src = url;
    });
  }
}
