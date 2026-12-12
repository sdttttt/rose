/**
 * WebGL2 stage implementation.
 *
 * Backgrounds and characters render to a canvas placed below the DOM layers;
 * fades stay in the DOM (see TransitionOverlay). The state machine mirrors
 * DomStage: semantic snapshots for saves, generation counters to cancel
 * superseded background transitions, and non-blocking character loads.
 */

import type {
  CancellationToken,
  CharacterOptions,
  CharacterSnapshot,
  FadeOptions,
  StagePort,
  StageSnapshot,
  TransitionSpec,
} from '@rose/plugin-sdk';
import type { StageFactoryDeps } from '@rose/presentation-core';
import { animate, computeStageScale } from '@rose/presentation-core';
import { backgroundDrawRect, characterDrawRect } from './layout';
import type { SpriteDraw } from './renderer';
import { GlRenderer } from './renderer';
import { TextureCache, type ImageLoader, type TextureEntry } from './textures';
import { TransitionOverlay } from './transition-overlay';
import { createStageCanvas } from './webgl';

const BG_FALLBACK_MS = 520;
const CHARACTER_FALLBACK_MS = 420;
/** Matches the DOM stage's dark placeholder (`#0b1022`). */
const PLACEHOLDER_TINT: [number, number, number] = [11 / 255, 16 / 255, 34 / 255];
/**
 * Canvas z *within the scene wrapper*: below every visual layer (bg starts
 * at 10). Deliberately not `SCENE_LAYER_Z` — that constant ranks the wrapper
 * itself within the stage; this ranks the canvas within the wrapper. The
 * values coincidentally match.
 */
const GL_CANVAS_Z = 5;

interface BgSlotState {
  assetId: string | null;
  entry: TextureEntry | null;
  alpha: number;
}

interface CharacterSprite {
  snapshot: CharacterSnapshot;
  entry: TextureEntry;
  alpha: number;
  /** Monotonic insertion counter; ties with z keep DOM append order. */
  seq: number;
}

export interface GlStageOptions extends StageFactoryDeps {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  /** Test seam: overrides how images are fetched and decoded. */
  loadImage?: ImageLoader;
}

export class GlStage implements StagePort {
  private bgModel: string | null = null;
  private readonly bgSlots: [BgSlotState, BgSlotState] = [
    { assetId: null, entry: null, alpha: 0 },
    { assetId: null, entry: null, alpha: 0 },
  ];
  private activeBg: 0 | 1 = 0;
  private bgGeneration = 0;
  /** Texture acquired for a transition but not yet swapped into a slot. */
  private bgTx: TextureEntry | null = null;
  private readonly characters = new Map<string, CharacterSprite>();
  private readonly ghosts: CharacterSprite[] = [];
  private seq = 0;
  private readonly overlay: TransitionOverlay;
  private readonly renderer: GlRenderer;
  private readonly cache: TextureCache;
  private readonly canvas: HTMLCanvasElement;
  private frameScheduled = false;
  private frameId = 0;
  private disposed = false;
  private readonly offResize: () => void;

  constructor(private readonly options: GlStageOptions) {
    this.canvas = options.canvas ?? createStageCanvas();
    this.canvas.style.position = 'absolute';
    this.canvas.style.width = `${options.design.width}px`;
    this.canvas.style.height = `${options.design.height}px`;
    this.canvas.style.zIndex = String(GL_CANVAS_Z);
    // Inside the scene wrapper so camera effects move the GL canvas too.
    options.layers.scene.appendChild(this.canvas);

    this.renderer = new GlRenderer({
      canvas: this.canvas,
      gl: options.gl,
      design: options.design,
    });
    this.cache = new TextureCache(options.gl, options.loadImage);
    this.overlay = new TransitionOverlay(
      options.layers.get('transition'),
      options.clock,
      options.env,
    );
    this.resize();
    this.offResize = options.env.onResize(() => this.resize());
    this.requestRedraw();
  }

  /** Applies a saved semantic snapshot; restore always lands on final states. */
  async apply(snapshot: StageSnapshot, _options?: { instant?: boolean }): Promise<void> {
    this.overlay.clearFade();
    this.bgGeneration += 1;
    this.releasePendingTexture();
    this.bgModel = snapshot.background?.assetId ?? null;

    for (const slot of this.bgSlots) {
      if (slot.entry) this.cache.release(slot.entry.assetId);
      slot.entry = null;
      slot.assetId = null;
      slot.alpha = 0;
    }
    this.clearCharacters();

    if (this.bgModel !== null) {
      const entry = this.acquire(this.bgModel);
      await entry.ready;
      const slot = this.bgSlots[0];
      this.assignSlot(slot, entry, this.bgModel);
      slot.alpha = 1;
      this.activeBg = 0;
    }

    for (const [slotName, character] of Object.entries(snapshot.characters)) {
      if (!character) continue;
      const entry = this.acquire(character.assetId);
      const sprite: CharacterSprite = {
        snapshot: { ...character },
        entry,
        alpha: 1,
        seq: this.seq++,
      };
      this.characters.set(slotName, sprite);
    }
    this.requestRedraw();
  }

  async background(
    assetId: string,
    transition?: TransitionSpec,
    token?: CancellationToken,
  ): Promise<void> {
    if (this.bgModel === assetId) return;
    this.bgModel = assetId;
    const duration = this.durationOf(transition, BG_FALLBACK_MS);
    if (duration <= 0) {
      await this.setBackgroundInstant(assetId);
      return;
    }

    // Bump the generation so an older fade can detect it has been superseded.
    const generation = (this.bgGeneration += 1);
    this.releasePendingTexture();
    const current = this.bgSlots[this.activeBg];
    const nextIndex: 0 | 1 = this.activeBg === 0 ? 1 : 0;
    const next = this.bgSlots[nextIndex];

    const entry = this.acquire(assetId);
    this.bgTx = entry;
    await entry.ready;
    if (generation !== this.bgGeneration) return;
    this.bgTx = null;
    this.assignSlot(next, entry, assetId);
    next.alpha = 0;
    this.activeBg = nextIndex;

    const animation = animate(
      {
        durationMs: duration,
        clock: this.options.clock,
        ...(token === undefined ? {} : { token }),
      },
      (progress) => {
        if (generation !== this.bgGeneration) return;
        current.alpha = 1 - progress;
        next.alpha = progress;
        this.requestRedraw();
      },
    ).then(() => {
      if (generation !== this.bgGeneration) return;
      next.alpha = 1;
      current.alpha = 0;
      this.retireSlot(current);
      this.requestRedraw();
    });

    if (transition?.wait === false) {
      void animation;
      return;
    }
    await animation;
  }

  async showCharacter(
    slot: string,
    assetId: string,
    options: CharacterOptions = {},
    token?: CancellationToken,
  ): Promise<void> {
    const snapshot: CharacterSnapshot = {
      assetId,
      at: options.at ?? 'center',
      ...(options.scale === undefined ? {} : { scale: options.scale }),
      ...(options.flip === undefined ? {} : { flip: options.flip }),
      ...(options.z === undefined ? {} : { z: options.z }),
    };
    const existing = this.characters.get(slot);
    if (existing) this.characters.delete(slot);

    // Acquire before releasing: replacing a sprite with the same asset keeps
    // its texture alive. Delete+set keeps insertion order (newer draws on top).
    const entry = this.acquire(assetId);
    const sprite: CharacterSprite = { snapshot, entry, alpha: 0, seq: this.seq++ };
    this.characters.set(slot, sprite);
    if (existing) this.cache.release(existing.entry.assetId);
    this.requestRedraw();

    const duration = this.durationOf(options.transition, CHARACTER_FALLBACK_MS);
    if (duration <= 0) {
      sprite.alpha = 1;
      this.requestRedraw();
      return;
    }
    await animate(
      {
        durationMs: duration,
        clock: this.options.clock,
        ...(token === undefined ? {} : { token }),
      },
      (progress) => {
        sprite.alpha = progress;
        this.requestRedraw();
      },
    );
  }

  async hideCharacter(
    slot: string,
    transition?: TransitionSpec,
    token?: CancellationToken,
  ): Promise<void> {
    const sprite = this.characters.get(slot);
    if (!sprite) return;
    // The snapshot stops including the slot immediately; the sprite fades out
    // as a ghost and its texture is freed once the fade completes.
    this.characters.delete(slot);
    this.requestRedraw();
    const duration = this.durationOf(transition, CHARACTER_FALLBACK_MS);
    if (duration <= 0) {
      this.cache.release(sprite.entry.assetId);
      this.requestRedraw();
      return;
    }
    this.ghosts.push(sprite);
    await animate(
      {
        durationMs: duration,
        clock: this.options.clock,
        ...(token === undefined ? {} : { token }),
      },
      (progress) => {
        sprite.alpha = 1 - progress;
        this.requestRedraw();
      },
    );
    const index = this.ghosts.indexOf(sprite);
    if (index >= 0) {
      this.ghosts.splice(index, 1);
      this.cache.release(sprite.entry.assetId);
      this.requestRedraw();
    }
  }

  fade(to: 'cover' | 'clear', options?: FadeOptions, token?: CancellationToken): Promise<void> {
    return this.overlay.fade(to, options, token);
  }

  capture(): StageSnapshot {
    const characters: Record<string, CharacterSnapshot | null> = {};
    for (const [slot, sprite] of this.characters) {
      characters[slot] = { ...sprite.snapshot };
    }
    return {
      background: this.bgModel === null ? null : { assetId: this.bgModel },
      characters,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.offResize();
    if (this.frameScheduled) this.options.clock.cancelFrame(this.frameId);
    this.frameScheduled = false;
    for (const slot of this.bgSlots) {
      if (slot.entry) this.cache.release(slot.entry.assetId);
    }
    this.releasePendingTexture();
    this.clearCharacters();
    this.cache.dispose();
    this.renderer.dispose();
    this.overlay.dispose();
    this.canvas.remove();
  }

  /** Resizes the backing store to the scaled viewport; projection stays fixed. */
  private resize(): void {
    if (this.disposed) return;
    const scale = computeStageScale(this.options.env.viewport(), this.options.design);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(this.options.design.width * scale * dpr));
    this.canvas.height = Math.max(1, Math.round(this.options.design.height * scale * dpr));
    this.requestRedraw();
  }

  private requestRedraw(): void {
    if (this.frameScheduled || this.disposed) return;
    this.frameScheduled = true;
    this.frameId = this.options.clock.requestFrame(() => {
      this.frameScheduled = false;
      this.draw();
    });
  }

  private draw(): void {
    if (this.disposed) return;
    this.renderer.render(this.composeDrawList());
  }

  private composeDrawList(): SpriteDraw[] {
    const design = this.options.design;
    const sprites: SpriteDraw[] = [];
    for (const slot of this.bgSlots) {
      const entry = slot.entry;
      if (slot.alpha <= 0 || !entry || entry.width <= 0) continue;
      sprites.push({
        texture: entry.texture,
        tint: entry.texture ? undefined : PLACEHOLDER_TINT,
        rect: backgroundDrawRect(entry.width / entry.height, design),
        alpha: slot.alpha,
      });
    }
    const ordered = [...this.ghosts, ...this.characters.values()].toSorted(
      (left, right) => (left.snapshot.z ?? 0) - (right.snapshot.z ?? 0) || left.seq - right.seq,
    );
    for (const sprite of ordered) {
      if (sprite.alpha <= 0 || sprite.entry.width <= 0) continue;
      sprites.push({
        texture: sprite.entry.texture,
        tint: sprite.entry.texture ? undefined : PLACEHOLDER_TINT,
        rect: characterDrawRect(sprite.snapshot, sprite.entry.width / sprite.entry.height, design),
        alpha: sprite.alpha,
        flip: sprite.snapshot.flip ?? false,
      });
    }
    return sprites;
  }

  private clearCharacters(): void {
    for (const sprite of this.characters.values()) {
      this.cache.release(sprite.entry.assetId);
    }
    this.characters.clear();
    for (const sprite of this.ghosts) {
      this.cache.release(sprite.entry.assetId);
    }
    this.ghosts.length = 0;
  }

  private async setBackgroundInstant(assetId: string): Promise<void> {
    const generation = (this.bgGeneration += 1);
    this.releasePendingTexture();
    const entry = this.acquire(assetId);
    this.bgTx = entry;
    await entry.ready;
    if (generation !== this.bgGeneration) return;
    this.bgTx = null;
    const nextIndex: 0 | 1 = this.activeBg === 0 ? 1 : 0;
    const next = this.bgSlots[nextIndex];
    const current = this.bgSlots[this.activeBg];
    this.assignSlot(next, entry, assetId);
    next.alpha = 1;
    current.alpha = 0;
    this.retireSlot(current);
    this.activeBg = nextIndex;
    this.requestRedraw();
  }

  /** Frees a pending transition texture that a newer call has superseded. */
  private releasePendingTexture(): void {
    if (!this.bgTx) return;
    this.cache.release(this.bgTx.assetId);
    this.bgTx = null;
  }

  /** Puts an entry into a slot, releasing whatever the slot still holds. */
  private assignSlot(slot: BgSlotState, entry: TextureEntry, assetId: string): void {
    if (slot.entry && slot.entry !== entry) this.cache.release(slot.entry.assetId);
    slot.entry = entry;
    slot.assetId = assetId;
  }

  /** Releases a slot's entry after it has fully faded out. */
  private retireSlot(slot: BgSlotState): void {
    if (!slot.entry) return;
    this.cache.release(slot.entry.assetId);
    slot.entry = null;
  }

  private acquire(assetId: string): TextureEntry {
    return this.cache.acquire(assetId, this.options.assets.url(assetId) || '', () =>
      this.requestRedraw(),
    );
  }

  /** Resolves a transition duration, honoring reduced-motion preferences. */
  private durationOf(transition: TransitionSpec | undefined, fallback: number): number {
    if (transition?.type === 'none') return 0;
    if (this.options.env.prefersReducedMotion()) return 0;
    return transition?.durationMs ?? fallback;
  }
}
