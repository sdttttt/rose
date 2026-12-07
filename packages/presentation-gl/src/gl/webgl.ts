/**
 * WebGL2 context helpers.
 *
 * Detection is separated from rendering so hosts can probe availability
 * before committing to the GL stage (the factory falls back to DOM otherwise).
 */

/** Creates the canvas element that backs the GL stage. */
export function createStageCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.className = 'lp-gl-canvas';
  return canvas;
}

/** Returns a WebGL2 context, or null when unavailable (caller decides fallback). */
export function detectWebGL2(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  try {
    return canvas.getContext('webgl2', { alpha: false, antialias: true });
  } catch {
    return null;
  }
}
