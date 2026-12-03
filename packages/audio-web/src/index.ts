/**
 * HTMLMediaElement audio backend.
 *
 * Two BGM elements allow cross-fading. Volumes are a product of master, bus,
 * and local volume. Browsers block playback until `unlock()` runs from a user
 * gesture, so requests made earlier are queued.
 */

import type { AssetSource, AudioBackend, AudioBus, AudioSnapshot, Clock } from '@rose/plugin-sdk';

const SILENT_WAV =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

interface BgmState {
  assetId: string;
  loop: boolean;
}

interface PendingBgm extends BgmState {
  positionMs: number;
}

export interface HtmlAudioBackendOptions {
  assets: AssetSource;
  clock: Clock;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export class HtmlAudioBackend implements AudioBackend {
  // Two elements are used so one track can fade in while the other fades out.
  private readonly bgmElements: [HTMLAudioElement, HTMLAudioElement];
  private activeBgmIndex = 0;
  private currentBgm: BgmState | null = null;
  private pendingBgm: PendingBgm | null = null;
  private readonly buses: Record<AudioBus, number> = {
    master: 1,
    bgm: 1,
    se: 1,
    voice: 1,
  };
  private muted = false;
  private unlocked = false;
  private voiceElement: HTMLAudioElement | null = null;
  private readonly seElements = new Map<HTMLAudioElement, number>();
  private readonly ramps = new Map<HTMLAudioElement, number>();
  private generation = 0;
  private disposed = false;

  constructor(private readonly options: HtmlAudioBackendOptions) {
    const first = new Audio();
    first.preload = 'auto';
    const second = new Audio();
    second.preload = 'auto';
    this.bgmElements = [first, second];
  }

  /** Starts the queued BGM, if any, after the browser allows playback. */
  async unlock(): Promise<void> {
    if (this.unlocked || this.disposed) return;
    try {
      const probe = new Audio(SILENT_WAV);
      probe.volume = 0;
      await probe.play();
      probe.pause();
    } catch {
      // The browser may still refuse until a later gesture.
    }
    this.unlocked = true;
    const pending = this.pendingBgm;
    if (pending) {
      this.pendingBgm = null;
      await this.startBgm(pending, 400);
    }
  }

  async playBgm(assetId: string, options: { fadeMs?: number; loop?: boolean } = {}): Promise<void> {
    if (this.disposed) return;
    const loop = options.loop ?? true;
    const active = this.activeBgmElement();
    if (this.currentBgm?.assetId === assetId && active && !active.paused) return;

    this.currentBgm = { assetId, loop };
    this.pendingBgm = { assetId, loop, positionMs: 0 };
    if (!this.unlocked) return;
    const pending = this.pendingBgm;
    this.pendingBgm = null;
    await this.startBgm(pending, options.fadeMs ?? 600);
  }

  async stopBgm(options: { fadeMs?: number } = {}): Promise<void> {
    this.generation += 1;
    this.pendingBgm = null;
    this.currentBgm = null;
    const element = this.activeBgmElement();
    if (!element) return;
    const generation = this.generation;
    this.ramp(element, 0, options.fadeMs ?? 400, () => {
      if (generation === this.generation) {
        element.pause();
      }
    });
  }

  async playSe(assetId: string, options: { volume?: number } = {}): Promise<void> {
    if (this.disposed) return;
    const url = this.options.assets.url(assetId);
    if (!url) return;
    const volume = options.volume ?? 1;
    const element = new Audio(url);
    element.preload = 'auto';
    element.volume = this.effective('se', volume);
    this.seElements.set(element, volume);
    this.limitSe();
    element.onended = () => {
      this.seElements.delete(element);
    };
    try {
      await element.play();
    } catch {
      this.seElements.delete(element);
    }
  }

  async playVoice(assetId: string): Promise<void> {
    if (this.disposed) return;
    const url = this.options.assets.url(assetId);
    if (!url) return;
    this.stopVoice();
    const element = new Audio(url);
    element.preload = 'auto';
    element.volume = this.effective('voice', 1);
    this.voiceElement = element;
    element.onended = () => {
      if (this.voiceElement === element) this.voiceElement = null;
    };
    try {
      await element.play();
    } catch {
      if (this.voiceElement === element) this.voiceElement = null;
    }
  }

  stopSe(): void {
    for (const [element] of this.seElements) {
      element.pause();
    }
    this.seElements.clear();
  }

  stopVoice(): void {
    if (!this.voiceElement) return;
    this.voiceElement.pause();
    this.voiceElement = null;
  }

  setBusVolume(bus: AudioBus, value: number, fadeMs?: number): void {
    this.buses[bus] = clamp(value);
    const active = this.activeBgmElement();
    if (this.currentBgm && active) {
      const target = this.effective('bgm', 1);
      if (fadeMs !== undefined && fadeMs > 0) {
        this.ramp(active, target, fadeMs);
      } else {
        active.volume = target;
      }
    }
    for (const [element, local] of this.seElements) {
      element.volume = this.effective('se', local);
    }
    if (this.voiceElement) {
      this.voiceElement.volume = this.effective('voice', 1);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    const active = this.activeBgmElement();
    if (active) active.volume = this.effective('bgm', 1);
    for (const [element, local] of this.seElements) {
      element.volume = this.effective('se', local);
    }
    if (this.voiceElement) {
      this.voiceElement.volume = this.effective('voice', 1);
    }
  }

  capture(): AudioSnapshot {
    if (!this.currentBgm) return { bgm: null };
    const element = this.activeBgmElement();
    const positionMs = element
      ? Math.max(0, Math.round(element.currentTime * 1000))
      : (this.pendingBgm?.positionMs ?? 0);
    return {
      bgm: {
        assetId: this.currentBgm.assetId,
        positionMs,
        loop: this.currentBgm.loop,
      },
    };
  }

  async restore(snapshot: AudioSnapshot): Promise<void> {
    if (this.disposed) return;
    if (!snapshot.bgm) {
      await this.stopBgm({ fadeMs: 0 });
      return;
    }
    this.currentBgm = { assetId: snapshot.bgm.assetId, loop: snapshot.bgm.loop };
    const pending: PendingBgm = {
      assetId: snapshot.bgm.assetId,
      loop: snapshot.bgm.loop,
      positionMs: Math.max(0, snapshot.bgm.positionMs),
    };
    if (!this.unlocked) {
      this.pendingBgm = pending;
      return;
    }
    await this.startBgm(pending, 300);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    for (const [element, timer] of this.ramps) {
      this.options.clock.clearTimeout(timer);
      element.pause();
    }
    this.ramps.clear();
    for (const element of this.bgmElements) {
      element.pause();
    }
    this.stopSe();
    this.stopVoice();
    this.currentBgm = null;
    this.pendingBgm = null;
  }

  private activeBgmElement(): HTMLAudioElement {
    return this.bgmElements[this.activeBgmIndex] as HTMLAudioElement;
  }

  /** Starts a track with a fade. A newer call invalidates older async work. */
  private async startBgm(pending: PendingBgm, fadeMs: number): Promise<void> {
    if (this.disposed) return;
    const url = this.options.assets.url(pending.assetId);
    if (!url) {
      this.pendingBgm = pending;
      return;
    }

    const generation = (this.generation += 1);
    const oldElement = this.activeBgmElement();
    const nextIndex = this.activeBgmIndex === 0 ? 1 : 0;
    const nextElement = this.bgmElements[nextIndex] as HTMLAudioElement;
    nextElement.pause();
    nextElement.removeAttribute('src');
    nextElement.src = url;
    nextElement.loop = pending.loop;
    nextElement.volume = 0;

    try {
      await nextElement.play();
    } catch {
      this.pendingBgm = pending;
      return;
    }

    if (this.disposed || generation !== this.generation) {
      nextElement.pause();
      return;
    }

    if (pending.positionMs > 0) {
      try {
        nextElement.currentTime = pending.positionMs / 1000;
      } catch {
        // Some browsers reject seeking before metadata is ready.
      }
    }

    this.activeBgmIndex = nextIndex;
    this.currentBgm = { assetId: pending.assetId, loop: pending.loop };
    this.pendingBgm = null;

    if (!oldElement.paused) {
      this.ramp(oldElement, 0, fadeMs, () => {
        if (generation === this.generation) {
          oldElement.pause();
          oldElement.removeAttribute('src');
        }
      });
    }
    this.ramp(nextElement, this.effective('bgm', 1), fadeMs);
  }

  /** Computes the effective volume: master * bus * local, or 0 when muted. */
  private effective(bus: Exclude<AudioBus, 'master'>, local: number): number {
    if (this.muted) return 0;
    return clamp(this.buses.master * this.buses[bus] * local);
  }

  /** Frame-timer volume ramp. Duration 0 applies the target immediately. */
  private ramp(
    element: HTMLAudioElement,
    target: number,
    durationMs: number,
    done?: () => void,
  ): void {
    const existing = this.ramps.get(element);
    if (existing !== undefined) {
      this.options.clock.clearTimeout(existing);
      this.ramps.delete(element);
    }
    const from = element.volume;
    const clamped = clamp(target);
    if (durationMs <= 0 || Math.abs(clamped - from) < 0.001) {
      element.volume = clamped;
      done?.();
      return;
    }
    const start = this.options.clock.now();
    const step = (): void => {
      if (this.disposed) return;
      const progress = Math.min(1, (this.options.clock.now() - start) / durationMs);
      element.volume = clamp(from + (clamped - from) * progress);
      if (progress < 1) {
        const timer = this.options.clock.setTimeout(step, 16);
        this.ramps.set(element, timer);
      } else {
        this.ramps.delete(element);
        done?.();
      }
    };
    step();
  }

  private limitSe(): void {
    while (this.seElements.size > 8) {
      const first = this.seElements.keys().next().value as HTMLAudioElement | undefined;
      if (!first) return;
      first.pause();
      this.seElements.delete(first);
    }
  }
}
