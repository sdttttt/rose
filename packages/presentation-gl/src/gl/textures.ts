/**
 * Reference-counted GL texture cache.
 *
 * Load failures and zero-sized images resolve to a placeholder entry
 * (null texture, 16:9 aspect) instead of rejecting — mirrors how the DOM
 * stage falls back to its dark placeholder. `ready` always settles so
 * callers can apply their own cancellation checks afterwards.
 */

export interface Loaded {
  source: TexImageSource;
  width: number;
  height: number;
}

export type ImageLoader = (url: string) => Promise<Loaded | null>;

export interface TextureEntry {
  readonly assetId: string;
  /** Null until the upload completes, or forever when load failed. */
  texture: WebGLTexture | null;
  /** 16:9 for failed loads, so placeholder rects keep a sane aspect. */
  width: number;
  height: number;
  refCount: number;
  readonly ready: Promise<'loaded' | 'failed'>;
}

const PLACEHOLDER_WIDTH = 16;
const PLACEHOLDER_HEIGHT = 9;

const defaultImageLoader: ImageLoader = (url) =>
  new Promise((resolve) => {
    const image = new Image();
    const finish = (): void => {
      image.removeEventListener('load', finish);
      image.removeEventListener('error', finish);
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (width <= 0 || height <= 0) {
        resolve(null);
        return;
      }
      resolve({ source: image, width, height });
    };
    image.addEventListener('load', finish);
    image.addEventListener('error', finish);
    image.src = url;
    if (image.complete) finish();
  });

export class TextureCache {
  private readonly entries = new Map<string, TextureEntry>();

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly loadImage: ImageLoader = defaultImageLoader,
  ) {}

  /** Acquires (and starts loading) a texture; `onSettled` runs after upload or failure. */
  acquire(assetId: string, url: string, onSettled: () => void = () => {}): TextureEntry {
    const existing = this.entries.get(assetId);
    if (existing) {
      existing.refCount += 1;
      return existing;
    }
    let settle: (result: 'loaded' | 'failed') => void = () => {};
    const ready = new Promise<'loaded' | 'failed'>((resolve) => {
      settle = resolve;
    });
    const entry: TextureEntry = {
      assetId,
      texture: null,
      width: 0,
      height: 0,
      refCount: 1,
      ready,
    };
    this.entries.set(assetId, entry);
    void this.loadImage(url).then(
      (image) => {
        this.settleEntry(entry, image, settle, onSettled);
      },
      () => {
        this.settleEntry(entry, null, settle, onSettled);
      },
    );
    return entry;
  }

  /** Decrements the reference count and frees the texture once it reaches zero. */
  release(assetId: string): void {
    const entry = this.entries.get(assetId);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount > 0) return;
    this.entries.delete(assetId);
    if (entry.texture) this.gl.deleteTexture(entry.texture);
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      if (entry.texture) this.gl.deleteTexture(entry.texture);
    }
    this.entries.clear();
  }

  private settleEntry(
    entry: TextureEntry,
    image: Loaded | null,
    settle: (result: 'loaded' | 'failed') => void,
    onSettled: () => void,
  ): void {
    const usable = image !== null && image.width > 0 && image.height > 0;
    const texture = usable ? this.gl.createTexture() : null;
    if (texture && usable) {
      this.upload(texture, image);
      entry.texture = texture;
      entry.width = image.width;
      entry.height = image.height;
      settle('loaded');
    } else {
      entry.width = PLACEHOLDER_WIDTH;
      entry.height = PLACEHOLDER_HEIGHT;
      settle('failed');
    }
    onSettled();
    // Released while the load was in flight: free the freshly made texture.
    if (entry.refCount <= 0 && entry.texture) {
      this.gl.deleteTexture(entry.texture);
      entry.texture = null;
    }
  }

  private upload(texture: WebGLTexture, image: Loaded): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image.source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
}
