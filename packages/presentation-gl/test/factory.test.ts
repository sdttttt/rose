import { afterEach, describe, expect, it } from 'vitest';
import { DomPresentation, DomStage, LayerStack } from '@rose/presentation-dom';
import { createGlPresentationFactory, GlStage } from '../src';
import { GL_ASSETS, GL_DESIGN, MockGl, pump, TestClock, TestEnv } from './helpers';

afterEach(() => {
  document.body.replaceChildren();
});

describe('createGlPresentationFactory', () => {
  it('falls back to the DOM stage and warns when WebGL2 is unavailable', () => {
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
    const presentation = factory({
      root,
      clock: new TestClock(),
      env: new TestEnv(),
      assets: GL_ASSETS,
    });

    expect(presentation.stage).toBeInstanceOf(DomStage);
    expect(warnings).toHaveLength(1);
    expect(root.querySelector('canvas')).toBeNull();
    presentation.dispose();
    expect(root.childNodes).toHaveLength(0);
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
    expect(presentation.stageElement.firstElementChild).toBe(canvas);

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
    expect(stageElement.firstElementChild?.tagName).toBe('CANVAS');
    expect(stageElement.firstElementChild?.className).toBe('lp-gl-canvas');
    stage.dispose();
    expect(stageElement.querySelector('canvas')).toBeNull();
  });
});
