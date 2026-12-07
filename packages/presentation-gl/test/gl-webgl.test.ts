import { describe, expect, it } from 'vitest';
import { createStageCanvas, detectWebGL2 } from '../src/gl/webgl';
import { MockGl } from './helpers';

describe('createStageCanvas', () => {
  it('creates an unattached canvas with the gl class', () => {
    const canvas = createStageCanvas();
    expect(canvas.tagName).toBe('CANVAS');
    expect(canvas.className).toBe('lp-gl-canvas');
    expect(canvas.isConnected).toBe(false);
  });
});

describe('detectWebGL2', () => {
  it('returns the context a canvas provides', () => {
    const mock = new MockGl();
    const canvas = {
      getContext: () => mock,
    } as unknown as HTMLCanvasElement;
    expect(detectWebGL2(canvas)).toBe(mock);
  });

  it('returns null when the context is unavailable', () => {
    expect(detectWebGL2(document.createElement('canvas'))).toBeNull();
  });

  it('returns null when context creation throws', () => {
    const canvas = {
      getContext: () => {
        throw new Error('mock context failure');
      },
    } as unknown as HTMLCanvasElement;
    expect(detectWebGL2(canvas)).toBeNull();
  });
});
