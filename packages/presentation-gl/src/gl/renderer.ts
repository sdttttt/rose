/**
 * Minimal WebGL2 sprite renderer: one textured-quad program, one unit quad,
 * per-sprite uniforms. Solid fills (placeholders, fades) reuse a 1x1 white
 * texture multiplied by a tint, so no second program is needed.
 */

import type { DesignSize } from '@rose/presentation-core';
import type { Rect } from './layout';

export interface SpriteDraw {
  /** Texture to bind; null binds the internal white texture (placeholder / solid fill). */
  texture: WebGLTexture | null;
  /** RGB multiplier applied to the sampled texel; defaults to white. */
  tint?: [number, number, number];
  rect: Rect;
  alpha: number;
  /** Mirrors the sprite horizontally (UV flip), like `scaleX(-1)`. */
  flip?: boolean;
}

const VERT = `#version 300 es
in vec2 a_pos;
uniform vec2 u_design;
uniform vec4 u_rect;
uniform float u_flip;
out vec2 v_uv;
void main() {
  vec2 p = u_rect.xy + vec2(a_pos.x * u_rect.z, a_pos.y * u_rect.w);
  vec2 clip = vec2(p.x / u_design.x * 2.0 - 1.0, 1.0 - p.y / u_design.y * 2.0);
  float u = u_flip > 0.5 ? 1.0 - a_pos.x : a_pos.x;
  v_uv = vec2(u, a_pos.y);
  gl_Position = vec4(clip, 0.0, 1.0);
}
`;

const FRAG = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
uniform float u_alpha;
uniform vec3 u_tint;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = texture(u_tex, v_uv) * vec4(u_tint, u_alpha);
}
`;

// Unit quad as a triangle strip: (0,0) (1,0) (0,1) (1,1).
const QUAD = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);

interface UniformLocations {
  design: WebGLUniformLocation | null;
  rect: WebGLUniformLocation | null;
  flip: WebGLUniformLocation | null;
  tex: WebGLUniformLocation | null;
  alpha: WebGLUniformLocation | null;
  tint: WebGLUniformLocation | null;
}

export interface GlRendererOptions {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  design: DesignSize;
}

export class GlRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly design: DesignSize;
  private readonly program: WebGLProgram;
  private readonly quad: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private readonly white: WebGLTexture;
  private readonly uniforms: UniformLocations;
  private disposed = false;

  constructor(options: GlRendererOptions) {
    this.canvas = options.canvas;
    this.gl = options.gl;
    this.design = options.design;
    const gl = options.gl;

    const program = gl.createProgram();
    if (!program) throw new Error('presentation-gl: failed to create program');
    gl.attachShader(program, this.compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, this.compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error('presentation-gl: failed to link program');
    }
    this.program = program;

    const quad = gl.createBuffer();
    if (!quad) throw new Error('presentation-gl: failed to create quad buffer');
    this.quad = quad;
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('presentation-gl: failed to create vertex array');
    this.vao = vao;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, QUAD, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    const white = gl.createTexture();
    if (!white) throw new Error('presentation-gl: failed to create white texture');
    this.white = white;
    gl.bindTexture(gl.TEXTURE_2D, white);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255, 255]),
    );

    this.uniforms = {
      design: gl.getUniformLocation(program, 'u_design'),
      rect: gl.getUniformLocation(program, 'u_rect'),
      flip: gl.getUniformLocation(program, 'u_flip'),
      tex: gl.getUniformLocation(program, 'u_tex'),
      alpha: gl.getUniformLocation(program, 'u_alpha'),
      tint: gl.getUniformLocation(program, 'u_tint'),
    };

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 1);
  }

  /** Draws the sprite list; the canvas backing store must already be sized. */
  render(sprites: readonly SpriteDraw[]): void {
    if (this.disposed || sprites.length === 0) return;
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.uniforms.tex, 0);
    gl.uniform2f(this.uniforms.design, this.design.width, this.design.height);

    for (const sprite of sprites) {
      if (sprite.alpha <= 0) continue;
      gl.bindTexture(gl.TEXTURE_2D, sprite.texture ?? this.white);
      const tint = sprite.tint ?? [1, 1, 1];
      gl.uniform4f(
        this.uniforms.rect,
        sprite.rect.x,
        sprite.rect.y,
        sprite.rect.width,
        sprite.rect.height,
      );
      gl.uniform1f(this.uniforms.flip, sprite.flip ? 1 : 0);
      gl.uniform1f(this.uniforms.alpha, sprite.alpha);
      gl.uniform3f(this.uniforms.tint, tint[0] ?? 1, tint[1] ?? 1, tint[2] ?? 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    gl.deleteTexture(this.white);
    gl.deleteBuffer(this.quad);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }

  private compile(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error('presentation-gl: failed to create shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? '';
      gl.deleteShader(shader);
      throw new Error(`presentation-gl: shader compile failed: ${log}`);
    }
    return shader;
  }
}
