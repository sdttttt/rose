/**
 * Test helpers for the GL package. The WebGL mocks live in `src/testing`
 * (shared with bootstrap-web integration tests); this file adds the local
 * clock/env/stage rigs. Mocks are excluded from coverage like
 * `@rose/runtime/testing`.
 */

import { expect } from 'vitest';
import type {
  AssetSource,
  CancellationToken,
  Clock,
  EnvPort,
  ViewportSize,
} from '@rose/plugin-sdk';
import { LayerStack } from '@rose/presentation-core';
import { GlStage } from '../src/gl/gl-stage';
import type { Loaded } from '../src/gl/textures';
import { FakeLoader, MockGl } from '../src/testing';

export { FakeLoader, MockGl };
export type { Loaded, MockGlOptions, MockHandle } from '../src/testing';

export class TestClock implements Clock {
  private value = 0;
  private nextId = 1;
  private readonly timers = new Map<number, { at: number; callback: () => void }>();
  private readonly frames = new Map<number, (time: number) => void>();

  now(): number {
    return this.value;
  }

  setTimeout(callback: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.value + ms, callback });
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

  advance(ms: number): void {
    this.value += ms;
    const due = [...this.timers.entries()]
      .filter(([, timer]) => timer.at <= this.value)
      .toSorted((left, right) => left[1].at - right[1].at);
    for (const [id, timer] of due) {
      if (!this.timers.has(id)) continue;
      this.timers.delete(id);
      timer.callback();
    }
  }

  flushFrames(): void {
    for (const [id, callback] of [...this.frames]) {
      this.frames.delete(id);
      callback(this.value);
    }
  }

  get pendingTimers(): number {
    return this.timers.size;
  }

  get pendingFrames(): number {
    return this.frames.size;
  }
}

export class TestEnv implements EnvPort {
  size: ViewportSize = { width: 1920, height: 1080 };
  hidden = false;
  reducedMotion = false;
  private readonly resizeListeners = new Set<() => void>();
  private readonly visibilityListeners = new Set<(hidden: boolean) => void>();
  private readonly gestureListeners = new Set<() => void>();

  viewport(): ViewportSize {
    return { ...this.size };
  }

  onResize(callback: () => void): () => void {
    this.resizeListeners.add(callback);
    return () => this.resizeListeners.delete(callback);
  }

  isHidden(): boolean {
    return this.hidden;
  }

  onVisibilityChange(callback: (hidden: boolean) => void): () => void {
    this.visibilityListeners.add(callback);
    return () => this.visibilityListeners.delete(callback);
  }

  onFirstUserGesture(callback: () => void): () => void {
    this.gestureListeners.add(callback);
    return () => this.gestureListeners.delete(callback);
  }

  prefersReducedMotion(): boolean {
    return this.reducedMotion;
  }

  setSize(width: number, height: number): void {
    this.size = { width, height };
    for (const listener of [...this.resizeListeners]) listener();
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    for (const listener of [...this.visibilityListeners]) listener(hidden);
  }

  gesture(): void {
    for (const listener of [...this.gestureListeners]) listener();
  }
}

export interface TestCancellation {
  token: CancellationToken;
  abort(reason?: unknown): void;
}

export function createCancellation(): TestCancellation {
  let aborted = false;
  let reason: unknown;
  const listeners = new Set<() => void>();
  return {
    token: {
      get aborted() {
        return aborted;
      },
      get reason() {
        return reason;
      },
      onAbort(callback) {
        if (aborted) {
          callback();
          return () => {};
        }
        listeners.add(callback);
        return () => {
          listeners.delete(callback);
        };
      },
    },
    abort(nextReason?: unknown) {
      if (aborted) return;
      aborted = true;
      reason = nextReason;
      const current = [...listeners];
      listeners.clear();
      for (const listener of current) listener();
    },
  };
}

/** Runs pending frame callbacks; animations re-register, so pump a few rounds. */
export function pump(clock: TestClock, rounds = 3): void {
  for (let round = 0; round < rounds; round += 1) clock.flushFrames();
}

/** Yields enough microtask turns for texture loads to settle and animations to register. */
export async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

export const GL_ASSETS: AssetSource = {
  url(assetId: string): string {
    return `fake://${assetId}`;
  },
};

export const IMAGE_4_3: Loaded = { source: {}, width: 800, height: 600 };
export const IMAGE_3_4: Loaded = { source: {}, width: 600, height: 800 };
export const GL_DESIGN = { width: 1920, height: 1080 };

export function createStageRoot(): { root: HTMLElement; stage: HTMLElement } {
  const root = document.createElement('div');
  const stage = document.createElement('div');
  root.appendChild(stage);
  document.body.appendChild(root);
  return { root, stage };
}

export interface GlStageRig {
  stage: GlStage;
  mock: MockGl;
  clock: TestClock;
  env: TestEnv;
  loader: FakeLoader;
  canvas: HTMLCanvasElement;
  layers: LayerStack;
  root: HTMLElement;
  stageElement: HTMLElement;
}

export function createGlStage(reducedMotion = false): GlStageRig {
  const mock = new MockGl();
  const clock = new TestClock();
  const env = new TestEnv();
  env.reducedMotion = reducedMotion;
  const { root, stage } = createStageRoot();
  const layers = new LayerStack(root, stage);
  const loader = new FakeLoader();
  const canvas = document.createElement('canvas');
  const stagePort = new GlStage({
    layers,
    assets: GL_ASSETS,
    clock,
    env,
    design: GL_DESIGN,
    canvas,
    gl: mock as unknown as WebGL2RenderingContext,
    loadImage: loader.load,
  });
  return { stage: stagePort, mock, clock, env, loader, canvas, layers, root, stageElement: stage };
}

/** Number of sprites drawn in the most recent frame. */
export function lastFrameDraws(mock: MockGl): number {
  let count = 0;
  for (let i = mock.calls.length - 1; i >= 0; i -= 1) {
    const call = mock.calls[i];
    if (!call) break;
    if (call[0] === 'clear') break;
    if (call[0] === 'drawArrays') count += 1;
  }
  return count;
}

/** u_rect values of the sprites drawn in the most recent frame, in draw order. */
export function lastFrameRects(mock: MockGl): number[][] {
  let start = 0;
  for (let i = 0; i < mock.calls.length; i += 1) {
    if (mock.calls[i]?.[0] === 'clear') start = i;
  }
  const rects: number[][] = [];
  for (let i = start; i < mock.calls.length; i += 1) {
    const call = mock.calls[i];
    if (call?.[0] === 'uniform' && call[1] === 'u_rect') {
      rects.push([call[2] as number, call[3] as number, call[4] as number, call[5] as number]);
    }
  }
  return rects;
}

export function expectRect(actual: number[] | undefined, expected: number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => {
    expect(actual?.[index]).toBeCloseTo(value, 3);
  });
}
