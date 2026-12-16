/**
 * Deterministic test doubles and a ready-to-use runtime harness.
 *
 * These fakes implement the host ports without touching the DOM, real timers,
 * or storage. They are exported from `@rose/runtime/testing` for other packages.
 */

import {
  nullLogger,
  type AssetSource,
  type AudioBackend,
  type AudioBus,
  type AudioSnapshot,
  type CancellationToken,
  type CharacterOptions,
  type ChoiceView,
  type Clock,
  type DialogueLine,
  type EnvPort,
  type FadeOptions,
  type Logger,
  type PresenterPort,
  type SayOutcome,
  type StagePort,
  type StageSnapshot,
  type StorageAdapter,
  type TransitionSpec,
  type ViewportSize,
} from '@rose/plugin-sdk';
import { createRuntime, type Runtime } from '../public/runtime';
import type { CreateRuntimeOptions } from '../public/options';
import type { StoryInput } from '../script/ir';

export class FakeClock implements Clock {
  private value = 0;
  private nextId = 1;
  private readonly timers = new Map<number, () => void>();
  private readonly frames = new Map<number, (time: number) => void>();

  now(): number {
    return this.value;
  }

  setTimeout(callback: () => void, _ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, callback);
    return id;
  }

  clearTimeout(id: number): void {
    this.timers.delete(id);
  }

  requestFrame(callback: (time: number) => void): number {
    const id = this.nextId++;
    this.frames.set(id, callback);
    return id;
  }

  cancelFrame(id: number): void {
    this.frames.delete(id);
  }

  /** Fires every pending timer regardless of its due time. Tests stay simple. */
  advance(ms: number): void {
    this.value += ms;
    for (const [id, callback] of [...this.timers]) {
      this.timers.delete(id);
      callback();
    }
  }

  flushFrames(): void {
    for (const [id, callback] of [...this.frames]) {
      this.frames.delete(id);
      callback(this.value);
    }
  }
}

export class MemoryStorage implements StorageAdapter {
  private readonly values = new Map<string, string>();

  async read(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  has(key: string): boolean {
    return this.values.has(key);
  }

  async write(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async remove(key: string): Promise<void> {
    this.values.delete(key);
  }

  async keys(prefix?: string): Promise<string[]> {
    return [...this.values.keys()].filter((key) => (prefix ? key.startsWith(prefix) : true));
  }
}

export class FakeAssets implements AssetSource {
  url(assetId: string): string {
    return `fake://${assetId}`;
  }
}

export class FakeEnv implements EnvPort {
  hidden = false;
  reducedMotion = false;
  private readonly gestures = new Set<() => void>();
  private readonly visibility = new Set<(hidden: boolean) => void>();
  private readonly resizes = new Set<() => void>();

  viewport(): ViewportSize {
    return { width: 1920, height: 1080 };
  }

  onResize(callback: () => void): () => void {
    this.resizes.add(callback);
    return () => this.resizes.delete(callback);
  }

  isHidden(): boolean {
    return this.hidden;
  }

  onVisibilityChange(callback: (hidden: boolean) => void): () => void {
    this.visibility.add(callback);
    return () => this.visibility.delete(callback);
  }

  onFirstUserGesture(callback: () => void): () => void {
    this.gestures.add(callback);
    return () => this.gestures.delete(callback);
  }

  prefersReducedMotion(): boolean {
    return this.reducedMotion;
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    for (const callback of [...this.visibility]) callback(hidden);
  }

  gesture(): void {
    for (const callback of [...this.gestures]) callback();
  }

  resize(): void {
    for (const callback of [...this.resizes]) callback();
  }
}

export class FakePresenter implements PresenterPort {
  readonly says: DialogueLine[] = [];
  readonly sayInstants: boolean[] = [];
  readonly sayAllowSkips: Array<boolean | undefined> = [];
  readonly choices: Array<{ prompt?: string; options: ChoiceView[] }> = [];
  readonly choiceAnswers: string[] = [];
  modes = { auto: false, skip: false };
  cancelled = false;

  say(
    line: DialogueLine,
    options?: { token: CancellationToken; instant?: boolean; allowSkip?: boolean },
  ): Promise<SayOutcome> {
    this.says.push(line);
    this.sayInstants.push(options?.instant ?? false);
    this.sayAllowSkips.push(options?.allowSkip);
    return Promise.resolve('advance');
  }

  choose(prompt: string | undefined, options: readonly ChoiceView[]): Promise<string> {
    this.choices.push({
      ...(prompt === undefined ? {} : { prompt }),
      options: [...options],
    });
    return Promise.resolve(this.choiceAnswers.shift() ?? options[0]?.id ?? '');
  }

  wait(): Promise<void> {
    return Promise.resolve();
  }

  setModes(modes: { auto: boolean; skip: boolean }): void {
    this.modes = { ...modes };
  }

  cancel(): void {
    this.cancelled = true;
  }
}

export class FakeStage implements StagePort {
  snapshot: StageSnapshot = { background: null, characters: {} };
  fadedTo: 'cover' | 'clear' | null = null;
  disposed = false;

  async apply(snapshot: StageSnapshot): Promise<void> {
    this.snapshot = {
      background: snapshot.background ? { ...snapshot.background } : null,
      characters: Object.fromEntries(
        Object.entries(snapshot.characters).map(([slot, value]) => [
          slot,
          value ? { ...value } : null,
        ]),
      ),
    };
  }

  async background(assetId: string): Promise<void> {
    this.snapshot.background = { assetId };
  }

  async showCharacter(
    slot: string,
    assetId: string,
    options: CharacterOptions = {},
  ): Promise<void> {
    this.snapshot.characters[slot] = {
      assetId,
      at: options.at ?? 'center',
      ...(options.scale === undefined ? {} : { scale: options.scale }),
      ...(options.flip === undefined ? {} : { flip: options.flip }),
      ...(options.z === undefined ? {} : { z: options.z }),
    };
  }

  async hideCharacter(slot: string): Promise<void> {
    this.snapshot.characters[slot] = null;
  }

  async fade(to: 'cover' | 'clear', _options?: FadeOptions): Promise<void> {
    this.fadedTo = to;
  }

  capture(): StageSnapshot {
    return JSON.parse(JSON.stringify(this.snapshot)) as StageSnapshot;
  }

  dispose(): void {
    this.disposed = true;
  }
}

export class FakeAudio implements AudioBackend {
  bgm: AudioSnapshot['bgm'] = null;
  playCalls: string[] = [];
  stopped = false;
  unlocked = false;
  muted = false;
  readonly volumes: Record<AudioBus, number> = { master: 1, bgm: 1, se: 1, voice: 1 };

  async unlock(): Promise<void> {
    this.unlocked = true;
  }

  async playBgm(assetId: string): Promise<void> {
    this.playCalls.push(assetId);
    this.bgm = { assetId, positionMs: 0, loop: true };
  }

  async stopBgm(): Promise<void> {
    this.bgm = null;
  }

  async playSe(assetId: string): Promise<void> {
    this.playCalls.push(assetId);
  }

  async playVoice(assetId: string): Promise<void> {
    this.playCalls.push(assetId);
  }

  stopSe(): void {}

  stopVoice(): void {}

  setBusVolume(bus: AudioBus, value: number): void {
    this.volumes[bus] = value;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  capture(): AudioSnapshot {
    return { bgm: this.bgm ? { ...this.bgm } : null };
  }

  async restore(snapshot: AudioSnapshot): Promise<void> {
    this.bgm = snapshot.bgm ? { ...snapshot.bgm } : null;
  }

  dispose(): void {
    this.stopped = true;
  }
}

export interface TestHarnessOptions {
  story: StoryInput;
  presenter?: PresenterPort;
  plugins?: CreateRuntimeOptions['plugins'];
  disableBuiltins?: string[];
  storage?: StorageAdapter;
  logger?: Logger;
}

export interface TestHarness {
  runtime: Runtime;
  presenter: PresenterPort;
  stage: FakeStage;
  audio: FakeAudio;
  storage: StorageAdapter;
  clock: FakeClock;
  env: FakeEnv;
}

export function createTestHarness(options: TestHarnessOptions): TestHarness {
  const clock = new FakeClock();
  const env = new FakeEnv();
  const stage = new FakeStage();
  const audio = new FakeAudio();
  const storage = options.storage ?? new MemoryStorage();
  const presenter = options.presenter ?? new FakePresenter();
  const runtime = createRuntime({
    story: options.story,
    ports: {
      clock,
      env,
      storage,
      audio,
      assets: new FakeAssets(),
      stage,
      presenter,
    },
    ...(options.plugins === undefined ? {} : { plugins: options.plugins }),
    ...(options.disableBuiltins === undefined ? {} : { disableBuiltins: options.disableBuiltins }),
    logger: options.logger ?? nullLogger,
  });
  return { runtime, presenter, stage, audio, storage, clock, env };
}

export type { CancellationToken, TransitionSpec };
