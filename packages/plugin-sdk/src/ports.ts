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

export interface CancellationToken {
  readonly aborted: boolean;
  readonly reason?: unknown;
  onAbort(callback: () => void): () => void;
}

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

export interface EnvPort {
  viewport(): ViewportSize;
  onResize(callback: () => void): () => void;
  isHidden(): boolean;
  onVisibilityChange(callback: (hidden: boolean) => void): () => void;
  onFirstUserGesture(callback: () => void): () => void;
  prefersReducedMotion(): boolean;
}

export interface StorageAdapter {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
}

export interface AssetSource {
  url(assetId: string): string;
}

export type AudioBus = 'master' | 'bgm' | 'se' | 'voice';

export interface AudioBackend {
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

export interface StagePort {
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

export interface PresenterPort {
  say(
    line: DialogueLine,
    options: { token: CancellationToken; instant?: boolean },
  ): Promise<SayOutcome>;
  choose(
    prompt: string | undefined,
    options: readonly ChoiceView[],
    settings: { token: CancellationToken },
  ): Promise<string>;
  wait(ms: number, token: CancellationToken): Promise<void>;
  setModes(modes: { auto: boolean; skip: boolean }): void;
  cancel(): void;
}
