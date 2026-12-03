import { afterEach, describe, expect, it } from 'vitest';
import type { AssetSource } from '@rose/plugin-sdk';
import { DomPresentation } from '../src/presentation';
import { TestClock, TestEnv } from './helpers';

const assets: AssetSource = { url: (assetId: string) => `fake://${assetId}` };

function setup(options: { design?: { width: number; height: number } } = {}) {
  const clock = new TestClock();
  const env = new TestEnv();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const presentation = new DomPresentation({
    root,
    clock,
    env,
    assets,
    ...(options.design === undefined ? {} : { design: options.design }),
    theme: { accentColor: '#ff0000' },
  });
  return { root, clock, env, presentation };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('DomPresentation', () => {
  it('builds the viewport, stage, layers, presenter, and input', () => {
    const { root, presentation } = setup();

    expect(root.querySelector('.lp-viewport')).not.toBeNull();
    expect(presentation.viewport.parentElement).toBe(root);
    expect(presentation.stageElement.style.width).toBe('1920px');
    expect(presentation.stageElement.style.height).toBe('1080px');
    expect(presentation.stageElement.style.getPropertyValue('--lp-accent')).toBe('#ff0000');
    expect(presentation.layers.get('bg')).toBeDefined();
    expect(presentation.stage).toBeDefined();
    expect(presentation.presenter).toBeDefined();
    expect(typeof presentation.input.setEnabled).toBe('function');
  });

  it('scales the stage to the viewport and reacts to resizes', () => {
    const { env, presentation } = setup();
    env.setSize(960, 540);
    expect(presentation.stageElement.style.getPropertyValue('--lp-scale')).toBe('0.5');

    env.setSize(1920, 1080);
    expect(presentation.stageElement.style.getPropertyValue('--lp-scale')).toBe('1');

    env.setSize(3840, 1080);
    expect(presentation.stageElement.style.getPropertyValue('--lp-scale')).toBe('1');
  });

  it('uses a custom design size', () => {
    const { env, presentation } = setup({ design: { width: 1280, height: 720 } });
    expect(presentation.stageElement.style.width).toBe('1280px');
    expect(presentation.stageElement.style.height).toBe('720px');

    env.setSize(1280, 720);
    expect(presentation.stageElement.style.getPropertyValue('--lp-scale')).toBe('1');
  });

  it('disposes the viewport and unsubscribes from env callbacks', () => {
    const { root, env, presentation } = setup();
    const viewport = presentation.viewport;
    presentation.dispose();
    expect(viewport.isConnected).toBe(false);
    expect(root.childNodes).toHaveLength(0);
    expect(() => env.setSize(800, 600)).not.toThrow();
  });
});
