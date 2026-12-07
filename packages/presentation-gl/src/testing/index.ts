/**
 * Test doubles for the GL presentation, exported for sibling packages
 * (bootstrap-web integration tests). Excluded from coverage, mirroring
 * `@rose/runtime/testing`.
 */

import type { Loaded } from '../gl/textures';

export type { Loaded } from '../gl/textures';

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

  load: (url: string) => Promise<Loaded | null> = (url) => {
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
