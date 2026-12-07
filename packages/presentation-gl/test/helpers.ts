/**
 * Test helpers for the GL package.
 *
 * The WebGL2 mock records every call so tests can assert uniforms, draw
 * counts, and resource lifetimes without a real GL context (happy-dom has
 * none). Clock/env/cancellation helpers mirror presentation-dom's.
 */

import { expect } from 'vitest';
import type {
  AssetSource,
  CancellationToken,
  Clock,
  EnvPort,
  ViewportSize,
} from '@rose/plugin-sdk';
import { LayerStack } from '@rose/presentation-dom';
import { GlStage } from '../src/gl/gl-stage';
import type { ImageLoader, Loaded } from '../src/gl/textures';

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

export interface MockHandle {
  readonly kind: 'shader' | 'program' | 'buffer' | 'vao' | 'texture';
  readonly id: number;
}

interface MockLocation {
  readonly name: string;
}

export interface MockGlOptions {
  compileOk?: boolean;
  linkOk?: boolean;
  failCreateTexture?: boolean;
}

/** Recording WebGL2 stub; cast with `as unknown as WebGL2RenderingContext`. */
export class MockGl {
  readonly canvas: HTMLCanvasElement = document.createElement('canvas');
  readonly calls: Array<[string, ...unknown[]]> = [];
  readonly createdTextures: MockHandle[] = [];
  readonly deletedTextures: MockHandle[] = [];
  readonly deletedShaders: MockHandle[] = [];
  readonly uniforms = new Map<string, number[]>();
  draws = 0;
  compileOk: boolean;
  linkOk: boolean;
  failCreateTexture: boolean;
  private nextId = 1;

  constructor(options: MockGlOptions = {}) {
    this.compileOk = options.compileOk ?? true;
    this.linkOk = options.linkOk ?? true;
    this.failCreateTexture = options.failCreateTexture ?? false;
  }

  // GL enum constants (values are opaque; only identity matters to the code).
  VERTEX_SHADER = 1;
  FRAGMENT_SHADER = 2;
  COMPILE_STATUS = 3;
  LINK_STATUS = 4;
  ARRAY_BUFFER = 5;
  STATIC_DRAW = 6;
  FLOAT = 7;
  TRIANGLE_STRIP = 8;
  COLOR_BUFFER_BIT = 9;
  BLEND = 10;
  SRC_ALPHA = 11;
  ONE_MINUS_SRC_ALPHA = 12;
  TEXTURE0 = 13;
  TEXTURE_2D = 14;
  RGBA = 15;
  UNSIGNED_BYTE = 16;
  TEXTURE_MIN_FILTER = 17;
  TEXTURE_MAG_FILTER = 18;
  TEXTURE_WRAP_S = 19;
  TEXTURE_WRAP_T = 20;
  LINEAR = 21;
  CLAMP_TO_EDGE = 22;

  callsOf(name: string): Array<[string, ...unknown[]]> {
    return this.calls.filter(([op]) => op === name);
  }

  lastUniform(name: string): number[] | undefined {
    return this.uniforms.get(name);
  }

  createShader(_type: number): MockHandle {
    this.calls.push(['createShader', _type]);
    return this.handle('shader');
  }

  shaderSource(shader: MockHandle, source: string): void {
    this.calls.push(['shaderSource', shader, source]);
  }

  compileShader(shader: MockHandle): void {
    this.calls.push(['compileShader', shader]);
  }

  getShaderParameter(_shader: MockHandle, _pname: number): boolean {
    return this.compileOk;
  }

  getShaderInfoLog(_shader: MockHandle): string | null {
    return this.compileOk ? null : 'mock compile error';
  }

  deleteShader(shader: MockHandle): void {
    this.deletedShaders.push(shader);
  }

  createProgram(): MockHandle {
    this.calls.push(['createProgram']);
    return this.handle('program');
  }

  attachShader(program: MockHandle, shader: MockHandle): void {
    this.calls.push(['attachShader', program, shader]);
  }

  linkProgram(program: MockHandle): void {
    this.calls.push(['linkProgram', program]);
  }

  getProgramParameter(_program: MockHandle, _pname: number): boolean {
    return this.linkOk;
  }

  useProgram(program: MockHandle | null): void {
    this.calls.push(['useProgram', program]);
  }

  createBuffer(): MockHandle {
    this.calls.push(['createBuffer']);
    return this.handle('buffer');
  }

  bindBuffer(target: number, buffer: MockHandle | null): void {
    this.calls.push(['bindBuffer', target, buffer]);
  }

  bufferData(...args: unknown[]): void {
    this.calls.push(['bufferData', ...args]);
  }

  createVertexArray(): MockHandle {
    this.calls.push(['createVertexArray']);
    return this.handle('vao');
  }

  bindVertexArray(vao: MockHandle | null): void {
    this.calls.push(['bindVertexArray', vao]);
  }

  enableVertexAttribArray(index: number): void {
    this.calls.push(['enableVertexAttribArray', index]);
  }

  vertexAttribPointer(...args: unknown[]): void {
    this.calls.push(['vertexAttribPointer', ...args]);
  }

  deleteBuffer(buffer: MockHandle): void {
    this.calls.push(['deleteBuffer', buffer]);
  }

  deleteVertexArray(vao: MockHandle): void {
    this.calls.push(['deleteVertexArray', vao]);
  }

  deleteProgram(program: MockHandle): void {
    this.calls.push(['deleteProgram', program]);
  }

  getUniformLocation(_program: MockHandle, name: string): MockLocation {
    this.calls.push(['getUniformLocation', name]);
    return { name };
  }

  viewport(...args: unknown[]): void {
    this.calls.push(['viewport', ...args]);
  }

  clear(mask: number): void {
    this.calls.push(['clear', mask]);
  }

  clearColor(...args: unknown[]): void {
    this.calls.push(['clearColor', ...args]);
  }

  enable(cap: number): void {
    this.calls.push(['enable', cap]);
  }

  blendFunc(...args: unknown[]): void {
    this.calls.push(['blendFunc', ...args]);
  }

  activeTexture(unit: number): void {
    this.calls.push(['activeTexture', unit]);
  }

  bindTexture(target: number, texture: MockHandle | null): void {
    this.calls.push(['bindTexture', target, texture]);
  }

  createTexture(): MockHandle | null {
    this.calls.push(['createTexture']);
    if (this.failCreateTexture) return null;
    const texture = this.handle('texture');
    this.createdTextures.push(texture);
    return texture;
  }

  texImage2D(...args: unknown[]): void {
    this.calls.push(['texImage2D', ...args]);
  }

  texParameteri(...args: unknown[]): void {
    this.calls.push(['texParameteri', ...args]);
  }

  deleteTexture(texture: MockHandle): void {
    this.calls.push(['deleteTexture', texture]);
    this.deletedTextures.push(texture);
  }

  drawArrays(...args: unknown[]): void {
    this.calls.push(['drawArrays', ...args]);
    this.draws += 1;
  }

  uniform1i(location: MockLocation | null, value: number): void {
    this.setUniform(location, [value]);
  }

  uniform1f(location: MockLocation | null, value: number): void {
    this.setUniform(location, [value]);
  }

  uniform2f(location: MockLocation | null, x: number, y: number): void {
    this.setUniform(location, [x, y]);
  }

  uniform3f(location: MockLocation | null, x: number, y: number, z: number): void {
    this.setUniform(location, [x, y, z]);
  }

  uniform4f(location: MockLocation | null, x: number, y: number, z: number, w: number): void {
    this.setUniform(location, [x, y, z, w]);
  }

  private setUniform(location: MockLocation | null, values: number[]): void {
    if (!location) return;
    this.calls.push(['uniform', location.name, ...values]);
    this.uniforms.set(location.name, values);
  }

  private handle(kind: MockHandle['kind']): MockHandle {
    return { kind, id: this.nextId++ };
  }
}

/** Loader with manually settled promises, including a rejection path. */
export class FakeLoader {
  readonly urls: string[] = [];
  private readonly pending = new Map<string, (image: Loaded | null) => void>();
  private readonly rejected = new Map<string, (reason: unknown) => void>();

  load: ImageLoader = (url) => {
    this.urls.push(url);
    return new Promise((resolve, reject) => {
      this.pending.set(url, resolve);
      this.rejected.set(url, reject);
    });
  };

  resolve(url: string, image: Loaded | null): void {
    const resolve = this.pending.get(url);
    if (!resolve) throw new Error(`no pending load for ${url}`);
    this.pending.delete(url);
    this.rejected.delete(url);
    resolve(image);
  }

  reject(url: string, reason: unknown = new Error('mock load failure')): void {
    const reject = this.rejected.get(url);
    if (!reject) throw new Error(`no pending load for ${url}`);
    this.pending.delete(url);
    this.rejected.delete(url);
    reject(reason);
  }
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
