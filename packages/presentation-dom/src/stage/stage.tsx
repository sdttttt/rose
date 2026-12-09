/** @jsxImportSource ../dom */

/**
 * DOM stage implementation.
 *
 * Backgrounds use two slots so a new image can fade in above the old one.
 * Generation counters let a newer transition cancel an older async animation.
 * Character state is kept as semantic snapshots for saves. Elements are
 * built with the in-repo JSX runtime; tweens keep writing styles directly.
 */

import type {
  AssetSource,
  CancellationToken,
  CharacterOptions,
  CharacterSnapshot,
  Clock,
  EnvPort,
  FadeOptions,
  StagePort,
  StageSnapshot,
  TransitionSpec,
} from '@rose/plugin-sdk';
import { animate } from '@rose/presentation-core';
import { characterLeft } from '@rose/presentation-core';
import type { LayerService } from '@rose/presentation-core';

const PLACEHOLDER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9' fill='%230b1022'/%3E%3C/svg%3E";

interface BgSlot {
  container: HTMLDivElement;
  image: HTMLImageElement;
}

interface CharacterView {
  container: HTMLDivElement;
  image: HTMLImageElement;
  snapshot: CharacterSnapshot;
}

export interface DomStageOptions {
  layers: LayerService;
  assets: AssetSource;
  clock: Clock;
  env: EnvPort;
}

export class DomStage implements StagePort {
  // Two background slots are used for cross-fading.
  private readonly bgSlots: [BgSlot, BgSlot];
  private readonly characters = new Map<string, CharacterView>();
  private readonly transition: HTMLElement;
  private activeBg = 0;
  private bgModel: string | null = null;
  private bgGeneration = 0;
  private fadeGeneration = 0;
  private disposed = false;

  constructor(private readonly options: DomStageOptions) {
    const layer = options.layers.get('bg');
    const makeSlot = (): BgSlot => {
      const container = (<div class="lp-bg-slot" />) as HTMLDivElement;
      container.style.opacity = '0';
      const image = (<img class="lp-bg-image" alt="" draggable="false" />) as HTMLImageElement;
      container.appendChild(image);
      layer.appendChild(container);
      return { container, image };
    };
    this.bgSlots = [makeSlot(), makeSlot()] as [BgSlot, BgSlot];
    this.transition = options.layers.get('transition');
    this.transition.className = 'lp-transition';
    this.transition.hidden = true;
    this.transition.style.opacity = '0';
  }

  /** Applies a saved semantic snapshot. Used by restore. */
  async apply(snapshot: StageSnapshot, _options?: { instant?: boolean }): Promise<void> {
    this.clearFade();
    this.bgModel = snapshot.background?.assetId ?? null;
    await this.applyBackground(snapshot.background?.assetId ?? null);
    this.clearCharacters();
    for (const [slot, character] of Object.entries(snapshot.characters)) {
      if (character) await this.addCharacter(slot, character, true);
    }
  }

  async background(
    assetId: string,
    transition?: TransitionSpec,
    token?: CancellationToken,
  ): Promise<void> {
    if (this.bgModel === assetId) return;
    this.bgModel = assetId;
    const duration = this.durationOf(transition, 520);
    if (duration <= 0) {
      await this.setBackgroundInstant(assetId);
      return;
    }

    // Bump the generation so an older fade can detect it has been superseded.
    const generation = (this.bgGeneration += 1);
    const current = this.slotAt(this.activeBg);
    const nextIndex = this.activeBg === 0 ? 1 : 0;
    const next = this.slotAt(nextIndex);
    next.container.hidden = false;
    next.container.style.opacity = '0';
    await this.loadInto(next.image, assetId);
    if (generation !== this.bgGeneration) return;

    this.activeBg = nextIndex;
    const animation = animate(
      {
        durationMs: duration,
        clock: this.options.clock,
        ...(token === undefined ? {} : { token }),
      },
      (progress) => {
        if (generation !== this.bgGeneration) return;
        current.container.style.opacity = String(1 - progress);
        next.container.style.opacity = String(progress);
      },
    ).then(() => {
      if (generation !== this.bgGeneration) return;
      current.container.style.opacity = '0';
      next.container.style.opacity = '1';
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
    if (existing) {
      existing.container.remove();
      this.characters.delete(slot);
    }

    const view = this.createCharacterView(slot, snapshot);
    this.characters.set(slot, view);
    const duration = this.durationOf(options.transition, 420);
    if (duration <= 0) {
      view.container.style.opacity = '1';
      return;
    }
    await animate(
      {
        durationMs: duration,
        clock: this.options.clock,
        ...(token === undefined ? {} : { token }),
      },
      (progress) => {
        view.container.style.opacity = String(progress);
      },
    );
  }

  async hideCharacter(
    slot: string,
    transition?: TransitionSpec,
    token?: CancellationToken,
  ): Promise<void> {
    const view = this.characters.get(slot);
    if (!view) return;
    this.characters.delete(slot);
    const duration = this.durationOf(transition, 420);
    if (duration <= 0) {
      view.container.remove();
      return;
    }
    await animate(
      {
        durationMs: duration,
        clock: this.options.clock,
        ...(token === undefined ? {} : { token }),
      },
      (progress) => {
        view.container.style.opacity = String(1 - progress);
      },
    );
    view.container.remove();
  }

  async fade(
    to: 'cover' | 'clear',
    options: FadeOptions = {},
    token?: CancellationToken,
  ): Promise<void> {
    const generation = (this.fadeGeneration += 1);
    const duration = options.durationMs ?? (this.options.env.prefersReducedMotion() ? 0 : 600);
    this.transition.style.backgroundColor = options.color ?? '#000000';
    this.transition.hidden = false;
    const from = Number(this.transition.style.opacity || '0');
    const target = to === 'cover' ? 1 : 0;
    if (to === 'cover') this.transition.style.pointerEvents = 'auto';
    if (duration <= 0) {
      this.transition.style.opacity = String(target);
      this.transition.style.pointerEvents = to === 'cover' ? 'auto' : 'none';
      this.transition.hidden = to === 'clear';
      return;
    }
    await animate(
      {
        durationMs: duration,
        clock: this.options.clock,
        ...(token === undefined ? {} : { token }),
      },
      (progress) => {
        if (generation !== this.fadeGeneration) return;
        this.transition.style.opacity = String(from + (target - from) * progress);
      },
    );
    if (generation !== this.fadeGeneration) return;
    this.transition.style.opacity = String(target);
    this.transition.style.pointerEvents = to === 'cover' ? 'auto' : 'none';
    this.transition.hidden = to === 'clear';
  }

  capture(): StageSnapshot {
    const characters: Record<string, CharacterSnapshot | null> = {};
    for (const [slot, view] of this.characters) {
      characters[slot] = { ...view.snapshot };
    }
    return {
      background: this.bgModel === null ? null : { assetId: this.bgModel },
      characters,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearCharacters();
    for (const slot of this.bgSlots) {
      slot.image.removeAttribute('src');
      slot.container.remove();
    }
    this.transition.remove();
  }

  private clearCharacters(): void {
    for (const view of this.characters.values()) view.container.remove();
    this.characters.clear();
  }

  private clearFade(): void {
    this.fadeGeneration += 1;
    this.transition.hidden = true;
    this.transition.style.opacity = '0';
    this.transition.style.pointerEvents = 'none';
  }

  private async setBackgroundInstant(assetId: string): Promise<void> {
    const generation = (this.bgGeneration += 1);
    const current = this.slotAt(this.activeBg);
    const nextIndex = this.activeBg === 0 ? 1 : 0;
    const next = this.slotAt(nextIndex);
    await this.loadInto(next.image, assetId);
    if (generation !== this.bgGeneration) return;
    next.container.hidden = false;
    next.container.style.opacity = '1';
    current.container.style.opacity = '0';
    this.activeBg = nextIndex;
  }

  private async applyBackground(assetId: string | null): Promise<void> {
    this.bgGeneration += 1;
    if (!assetId) {
      for (const slot of this.bgSlots) {
        slot.image.removeAttribute('src');
        slot.container.style.opacity = '0';
      }
      return;
    }
    const slot = this.slotAt(0);
    slot.container.hidden = false;
    await this.loadInto(slot.image, assetId);
    slot.container.style.opacity = '1';
    this.slotAt(1).container.style.opacity = '0';
    this.activeBg = 0;
  }

  private async addCharacter(
    slot: string,
    snapshot: CharacterSnapshot,
    instant: boolean,
  ): Promise<void> {
    const view = this.createCharacterView(slot, snapshot);
    this.characters.set(slot, view);
    if (instant) {
      view.container.style.opacity = '1';
      return;
    }
    await animate({ durationMs: 420, clock: this.options.clock }, (progress) => {
      view.container.style.opacity = String(progress);
    });
  }

  private createCharacterView(slot: string, snapshot: CharacterSnapshot): CharacterView {
    const container = (<div class="lp-character" data-slot={slot} />) as HTMLDivElement;
    container.style.left = characterLeft(snapshot.at);
    container.style.zIndex = String(snapshot.z ?? 0);
    const scale = snapshot.scale ?? 1;
    const flip = snapshot.flip ? -1 : 1;
    container.style.transform = `translateX(-50%) scale(${scale}) scaleX(${flip})`;
    container.style.opacity = '0';
    const image = (<img class="lp-character-image" alt="" draggable="false" />) as HTMLImageElement;
    container.appendChild(image);
    this.options.layers.get('chars').appendChild(container);
    void this.loadInto(image, snapshot.assetId);
    return { container, image, snapshot };
  }

  /** Loads an image and resolves even on error, falling back to a dark placeholder. */
  private async loadInto(image: HTMLImageElement, assetId: string): Promise<void> {
    const url = this.options.assets.url(assetId) || PLACEHOLDER;
    image.alt = '';
    await new Promise<void>((resolve) => {
      const done = (): void => {
        image.removeEventListener('load', done);
        image.removeEventListener('error', done);
        resolve();
      };
      image.addEventListener('load', done);
      image.addEventListener('error', done);
      image.src = url;
      if (image.complete) done();
    });
  }

  /** Resolves a transition duration, honoring reduced-motion preferences. */
  private durationOf(transition: TransitionSpec | undefined, fallback: number): number {
    if (transition?.type === 'none') return 0;
    if (this.options.env.prefersReducedMotion()) return 0;
    return transition?.durationMs ?? fallback;
  }

  private slotAt(index: number): BgSlot {
    const slot = this.bgSlots[index];
    if (!slot) throw new Error(`Invalid background slot: ${index}`);
    return slot;
  }
}
