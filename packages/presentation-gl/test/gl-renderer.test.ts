import { describe, expect, it } from 'vitest';
import type { SpriteDraw } from '../src/gl/renderer';
import { GlRenderer } from '../src/gl/renderer';
import { MockGl } from './helpers';

const DESIGN = { width: 1920, height: 1080 };
const RECT = { x: 10, y: 20, width: 300, height: 200 };

function setup(options: ConstructorParameters<typeof MockGl>[0] = {}) {
  const mock = new MockGl(options);
  const renderer = new GlRenderer({
    canvas: mock.canvas,
    gl: mock as unknown as WebGL2RenderingContext,
    design: DESIGN,
  });
  return { mock, canvas: mock.canvas, renderer };
}

describe('GlRenderer', () => {
  it('creates exactly one program, quad buffer, vertex array, and white texture', () => {
    const { mock } = setup();
    expect(mock.callsOf('createProgram')).toHaveLength(1);
    expect(mock.callsOf('createBuffer')).toHaveLength(1);
    expect(mock.callsOf('createVertexArray')).toHaveLength(1);
    expect(mock.createdTextures).toHaveLength(1);
    expect(mock.callsOf('clearColor')).toEqual([['clearColor', 0, 0, 0, 1]]);
    expect(mock.callsOf('blendFunc')).toEqual([
      ['blendFunc', mock.SRC_ALPHA, mock.ONE_MINUS_SRC_ALPHA],
    ]);
  });

  it('throws when shader compilation fails', () => {
    expect(() => setup({ compileOk: false })).toThrow(/shader compile failed/);
  });

  it('throws when program linking fails', () => {
    const mock = new MockGl({ linkOk: false });
    expect(
      () =>
        new GlRenderer({
          canvas: mock.canvas,
          gl: mock as unknown as WebGL2RenderingContext,
          design: DESIGN,
        }),
    ).toThrow(/failed to link program/);
  });

  it('renders one draw call per visible sprite with correct uniforms', () => {
    const { mock, canvas, renderer } = setup();
    canvas.width = 1280;
    canvas.height = 720;
    const first: SpriteDraw = { texture: null, rect: RECT, alpha: 0.5 };
    const second: SpriteDraw = {
      texture: null,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      alpha: 1,
      flip: true,
      tint: [0.5, 0.6, 0.7],
    };
    renderer.render([first, second]);

    expect(mock.draws).toBe(2);
    expect(mock.lastUniform('u_design')).toEqual([1920, 1080]);
    expect(mock.lastUniform('u_rect')).toEqual([0, 0, 1920, 1080]);
    expect(mock.lastUniform('u_alpha')).toEqual([1]);
    expect(mock.lastUniform('u_flip')).toEqual([1]);
    expect(mock.lastUniform('u_tint')).toEqual([0.5, 0.6, 0.7]);
    const viewport = mock.callsOf('viewport');
    expect(viewport.at(-1)).toEqual(['viewport', 0, 0, 1280, 720]);
  });

  it('skips fully transparent sprites', () => {
    const { mock, renderer } = setup();
    renderer.render([
      { texture: null, rect: RECT, alpha: 0 },
      { texture: null, rect: RECT, alpha: 1 },
    ]);
    expect(mock.draws).toBe(1);
  });

  it('binds the white texture when a sprite has none', () => {
    const { mock, renderer } = setup();
    const white = mock.createdTextures[0];
    renderer.render([{ texture: null, rect: RECT, alpha: 1 }]);
    const bind = mock.callsOf('bindTexture').at(-1);
    expect(bind?.[2]).toBe(white);
  });

  it('binds the provided texture when present', () => {
    const { mock, renderer } = setup();
    const texture = { kind: 'texture' as const, id: 99 };
    renderer.render([{ texture: texture as unknown as WebGLTexture, rect: RECT, alpha: 1 }]);
    const bind = mock.callsOf('bindTexture').at(-1);
    expect(bind?.[2]).toBe(texture);
  });

  it('dispose deletes every resource and stops rendering', () => {
    const { mock, renderer } = setup();
    const white = mock.createdTextures[0];
    renderer.dispose();
    expect(mock.deletedTextures).toEqual([white]);
    expect(mock.callsOf('deleteBuffer')).toHaveLength(1);
    expect(mock.callsOf('deleteVertexArray')).toHaveLength(1);
    expect(mock.callsOf('deleteProgram')).toHaveLength(1);

    const drawsBefore = mock.draws;
    renderer.render([{ texture: null, rect: RECT, alpha: 1 }]);
    expect(mock.draws).toBe(drawsBefore);
  });
});
