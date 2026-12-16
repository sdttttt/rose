/**
 * Host ports (interfaces) that keep the core runtime independent of the web.
 *
 * The runtime only knows these contracts. Browser implementations live in the
 * `*-web` packages and are injected by `bootstrap-web` (or by tests).
 */

import { createServiceToken } from './services';
import type {
  AudioSnapshot,
  CharacterOptions,
  ChoiceView,
  DialogueLine,
  FadeOptions,
  SayOutcome,
  StageSnapshot,
  TransitionSpec,
} from './state';

/** Cooperative cancellation used by start/stop/restore and every await. */
export interface CancellationToken {
  readonly aborted: boolean;
  readonly reason?: unknown;
  /** Registers a listener. Returns an unsubscribe function. */
  onAbort(callback: () => void): () => void;
}

/** Time source used for timers and frame-driven tweens. */
export interface Clock {
  now(): number;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
  requestFrame(callback: (time: number) => void): number;
  cancelFrame(id: number): void;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/** Environment and device signals (resize, visibility, first gesture, motion). */
export interface EnvPort {
  viewport(): ViewportSize;
  onResize(callback: () => void): () => void;
  isHidden(): boolean;
  onVisibilityChange(callback: (hidden: boolean) => void): () => void;
  /** Used to unlock browser audio on the first user gesture. */
  onFirstUserGesture(callback: () => void): () => void;
  prefersReducedMotion(): boolean;
}

/** String key-value storage. The web adapter is IndexedDB-backed. */
export interface StorageAdapter {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
}

/** Maps story asset ids to URLs. */
export interface AssetSource {
  url(assetId: string): string;
}

/** Progress reported by `AssetLoader.preload`. Counts are monotonic. */
export interface AssetLoadProgress {
  /** Assets finished (loaded or failed) so far. */
  completed: number;
  /** Total assets in the current request. */
  total: number;
  /** The asset id that just finished; check `error` to see how. */
  assetId: string;
  /** Null on success, otherwise the failure reason. */
  error: unknown;
}

/**
 * Optional asset preloading contract. Hosts may inject an implementation
 * (bootstrap-web wires a browser one) so scenes can warm their images and
 * audio before they are needed. The runtime never requires it; plugins that
 * need loading screens should `tryGet` and degrade gracefully.
 */
export interface AssetLoader {
  /** Loads every asset id; resolves once all settled (failures included). */
  preload(
    assetIds: readonly string[],
    options?: { onProgress?: (progress: AssetLoadProgress) => void },
  ): Promise<void>;
  /** Best-effort release of cached resources; ids may be empty for all. */
  unload(assetIds?: readonly string[]): void;
}

/** Service token for the optional loader, so plugins can look it up. */
export const AssetLoaderToken = createServiceToken<AssetLoader>('assets.loader');

export type AudioBus = 'master' | 'bgm' | 'se' | 'voice';

/** Audio playback contract. V1 uses one HTMLMediaElement per channel. */
export interface AudioBackend {
  /** Must be called from a user gesture before playback can start. */
  unlock(): Promise<void>;
  playBgm(assetId: string, options?: { fadeMs?: number; loop?: boolean }): Promise<void>;
  stopBgm(options?: { fadeMs?: number }): Promise<void>;
  playSe(assetId: string, options?: { volume?: number }): Promise<void>;
  playVoice(assetId: string): Promise<void>;
  stopSe(): void;
  stopVoice(): void;
  setBusVolume(bus: AudioBus, value: number, fadeMs?: number): void;
  setMuted(muted: boolean): void;
  capture(): AudioSnapshot;
  restore(snapshot: AudioSnapshot): Promise<void>;
  dispose(): void;
}

/** Visual stage contract. Snapshots are semantic, never DOM state. */
export interface StagePort {
  /** Applies a full snapshot. Restore uses `instant` to skip animation. */
  apply(snapshot: StageSnapshot, options?: { instant?: boolean }): Promise<void>;
  background(
    assetId: string,
    transition?: TransitionSpec,
    token?: CancellationToken,
  ): Promise<void>;
  showCharacter(
    slot: string,
    assetId: string,
    options?: CharacterOptions,
    token?: CancellationToken,
  ): Promise<void>;
  hideCharacter(
    slot: string,
    transition?: TransitionSpec,
    token?: CancellationToken,
  ): Promise<void>;
  fade(to: 'cover' | 'clear', options?: FadeOptions, token?: CancellationToken): Promise<void>;
  capture(): StageSnapshot;
  dispose(): void;
}

/** Dialogue, choice, and wait UI contract. */
export interface PresenterPort {
  say(
    line: DialogueLine,
    options: {
      token: CancellationToken;
      instant?: boolean;
      /**
       * False when a `policy:skip-line` verdict presented this line even in
       * skip mode: the presenter must not fast-forward it. Default true.
       */
      allowSkip?: boolean;
    },
  ): Promise<SayOutcome>;
  choose(
    prompt: string | undefined,
    options: readonly ChoiceView[],
    settings: { token: CancellationToken },
  ): Promise<string>;
  wait(ms: number, token: CancellationToken): Promise<void>;
  setModes(modes: { auto: boolean; skip: boolean }): void;
  /** Aborts any active say/choice and clears transient UI. */
  cancel(): void;
}
