import { afterEach, describe, expect, it } from 'vitest';
import { LayerStack } from '@rose/presentation-core';
import { DomPresentation, DomStage } from '@rose/presentation-dom';
import { createGlPresentationFactory, GlStage, GlUnavailableError } from '../src';
import { GL_ASSETS, GL_DESIGN, MockGl, pump, TestClock, TestEnv } from './helpers';

afterEach(() => {
  document.body.replaceChildren();
});

describe('createGlPresentationFactory', () => {
  it('throws GlUnavailableError when WebGL2 is unavailable', () => {
    const warnings: string[] = [];
    const factory = createGlPresentationFactory({
      logger: {
        debug() {},
        info() {},
        warn: (message) => warnings.push(String(message)),
        error() {},
      },
    });
    const root = document.createElement('div');
    document.body.appendChild(root);

    // happy-dom cannot create a WebGL2 context, and the GL presentation is
    // an explicit choice: the factory fails loudly instead of downgrading.
    expect(() =>
      factory({
        root,
        clock: new TestClock(),
        env: new TestEnv(),
        assets: GL_ASSETS,
      }),
    ).toThrow(GlUnavailableError);
    expect(warnings).toHaveLength(1);
    // The stage canvas was never mounted.
    expect(root.querySelector('canvas')).toBeNull();
  });
});

describe('DomPresentation with a GL stage factory', () => {
  it('mounts the canvas below the layers, rescales, and cleans up', () => {
    const mock = new MockGl();
    const clock = new TestClock();
    const env = new TestEnv();
    const root = document.createElement('div');
    document.body.appendChild(root);

    const presentation = new DomPresentation({
      root,
      clock,
      env,
      assets: GL_ASSETS,
      stageFactory: (deps) =>
        new GlStage({
          ...deps,
          canvas: document.createElement('canvas'),
          gl: mock as unknown as WebGL2RenderingContext,
        }),
    });

    const canvas = root.querySelector('canvas');
    expect(canvas).not.toBeNull();
    // The GL canvas mounts inside the scene wrapper (the camera target),
    // below the bg layer (canvas z 5 < bg z 10 within the wrapper).
    const scene = presentation.layers.scene;
    expect(scene.contains(canvas)).toBe(true);
    const canvasZ = Number(canvas.style.zIndex);
    const bgZ = Number(scene.querySelector('[data-layer="bg"]')?.style.zIndex ?? '10');
    expect(canvasZ).toBeLessThan(bgZ);

    env.setSize(960, 540);
    expect(presentation.stageElement.style.getPropertyValue('--lp-scale')).toBe('0.5');
    pump(clock);
    expect(canvas?.width).toBe(960);

    presentation.dispose();
    expect(root.querySelector('canvas')).toBeNull();
  });

  it('GlStage creates its own canvas when none is provided', () => {
    const mock = new MockGl();
    const clock = new TestClock();
    const env = new TestEnv();
    const root = document.createElement('div');
    const stageElement = document.createElement('div');
    root.appendChild(stageElement);
    document.body.appendChild(root);
    const layers = new LayerStack(root, stageElement);

    const stage = new GlStage({
      layers,
      assets: GL_ASSETS,
      clock,
      env,
      design: GL_DESIGN,
      gl: mock as unknown as WebGL2RenderingContext,
    });

    expect(stage.capture()).toEqual({ background: null, characters: {} });
    const canvas = layers.scene.querySelector('canvas');
    expect(canvas).not.toBeNull();
    expect(canvas?.className).toBe('lp-gl-canvas');
    stage.dispose();
    expect(layers.scene.querySelector('canvas')).toBeNull();
  });

  it('DomStage remains available from presentation-dom for hosts that want it', () => {
    const root = document.createElement('div');
    const stageElement = document.createElement('div');
    root.appendChild(stageElement);
    document.body.appendChild(root);
    const layers = new LayerStack(root, stageElement);

    const stage = new DomStage({
      layers,
      assets: GL_ASSETS,
      clock: new TestClock(),
      env: new TestEnv(),
      design: GL_DESIGN,
    });
    expect(stage.capture()).toEqual({ background: null, characters: {} });
    stage.dispose();
  });
});
