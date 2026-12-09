import { afterEach, describe, expect, it } from 'vitest';
import type { AssetSource } from '@rose/plugin-sdk';
import { DomStage } from '../src/stage/stage';
import { LayerStack } from '@rose/presentation-core';
import { createStageRoot, TestClock, TestEnv } from './helpers';

const assets: AssetSource = {
  url(assetId: string): string {
    return `fake://${assetId}`;
  },
};

function setup() {
  const clock = new TestClock();
  const env = new TestEnv();
  const { root, stage } = createStageRoot();
  const layers = new LayerStack(root, stage);
  const domStage = new DomStage({ layers, clock, env, assets });
  return { clock, env, root, stage, layers, domStage };
}

async function settleAsync(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('DomStage backgrounds', () => {
  it('starts with an empty capture', () => {
    const { domStage } = setup();
    expect(domStage.capture()).toEqual({ background: null, characters: {} });
  });

  it('switches backgrounds instantly', async () => {
    const { domStage, layers } = setup();
    await domStage.background('bg1', { type: 'none' });
    expect(domStage.capture().background).toEqual({ assetId: 'bg1' });

    const images = layers.get('bg').querySelectorAll('img');
    expect([...images].some((image) => image.src.endsWith('fake://bg1'))).toBe(true);
  });

  it('fades between backgrounds and updates the model', async () => {
    const { domStage, clock } = setup();
    await domStage.background('bg1', { type: 'none' });

    const done = domStage.background('bg2', { type: 'fade', durationMs: 100 });
    await settleAsync();
    clock.flushFrames();
    clock.advance(100);
    clock.flushFrames();
    await done;

    expect(domStage.capture().background).toEqual({ assetId: 'bg2' });
  });

  it('skips waiting when the transition asks for it', async () => {
    const { domStage, clock } = setup();
    const done = domStage.background('bg1', {
      type: 'fade',
      durationMs: 100,
      wait: false,
    });
    await settleAsync();
    await done;
    expect(domStage.capture().background).toEqual({ assetId: 'bg1' });
    clock.advance(200);
    clock.flushFrames();
  });

  it('ignores repeated background updates for the same asset', async () => {
    const { domStage } = setup();
    await domStage.background('bg1', { type: 'none' });
    await domStage.background('bg1', { type: 'fade', durationMs: 100 });
    expect(domStage.capture().background).toEqual({ assetId: 'bg1' });
  });
});

describe('DomStage characters', () => {
  it('shows characters with slot placement and transforms', async () => {
    const { domStage, layers } = setup();
    await domStage.showCharacter('hero', 'prince', {
      at: 'right',
      scale: 1.2,
      flip: true,
      z: 3,
      transition: { type: 'none' },
    });

    expect(domStage.capture().characters.hero).toEqual({
      assetId: 'prince',
      at: 'right',
      scale: 1.2,
      flip: true,
      z: 3,
    });
    const container = layers.get('chars').querySelector<HTMLElement>('.lp-character');
    expect(container?.dataset.slot).toBe('hero');
    expect(container?.style.left).toBe('74%');
    expect(container?.style.zIndex).toBe('3');
    expect(container?.style.transform).toContain('scale(1.2)');
    expect(container?.style.transform).toContain('scaleX(-1)');
    expect(container?.style.opacity).toBe('1');
  });

  it('replaces an existing character in the same slot', async () => {
    const { domStage, layers } = setup();
    await domStage.showCharacter('hero', 'prince', { at: 'left', transition: { type: 'none' } });
    await domStage.showCharacter('hero', 'rose', { at: 'center', transition: { type: 'none' } });

    expect(layers.get('chars').querySelectorAll('.lp-character')).toHaveLength(1);
    expect(domStage.capture().characters.hero).toMatchObject({ assetId: 'rose', at: 'center' });
  });

  it('hides characters', async () => {
    const { domStage, layers } = setup();
    await domStage.showCharacter('hero', 'prince', { transition: { type: 'none' } });
    await domStage.hideCharacter('hero', { type: 'none' });
    expect(domStage.capture().characters).toEqual({});
    expect(layers.get('chars').querySelectorAll('.lp-character')).toHaveLength(0);
  });

  it('ignores hiding an unknown slot', async () => {
    const { domStage } = setup();
    await expect(domStage.hideCharacter('missing', { type: 'none' })).resolves.toBeUndefined();
  });

  it('animates character fades with the clock', async () => {
    const { domStage, clock, layers } = setup();
    const shown = domStage.showCharacter('hero', 'prince', {
      transition: { type: 'fade', durationMs: 100 },
    });
    const container = layers.get('chars').querySelector<HTMLElement>('.lp-character');
    expect(container?.style.opacity).toBe('0');

    clock.flushFrames();
    clock.advance(50);
    clock.flushFrames();
    const mid = Number(container?.style.opacity);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);

    clock.advance(60);
    clock.flushFrames();
    await shown;
    expect(container?.style.opacity).toBe('1');

    const hidden = domStage.hideCharacter('hero', { type: 'fade', durationMs: 100 });
    clock.flushFrames();
    clock.advance(100);
    clock.flushFrames();
    await hidden;
    expect(layers.get('chars').querySelectorAll('.lp-character')).toHaveLength(0);
  });
});

describe('DomStage fades and snapshots', () => {
  it('covers and clears the transition layer', async () => {
    const { domStage, layers } = setup();
    const transition = layers.get('transition');
    expect(transition.hidden).toBe(true);

    await domStage.fade('cover', { durationMs: 0, color: '#112233' });
    expect(transition.hidden).toBe(false);
    expect(transition.style.opacity).toBe('1');
    expect(transition.style.pointerEvents).toBe('auto');
    expect(transition.style.backgroundColor).not.toBe('');

    await domStage.fade('clear', { durationMs: 0 });
    expect(transition.hidden).toBe(true);
    expect(transition.style.opacity).toBe('0');
    expect(transition.style.pointerEvents).toBe('none');
  });

  it('animates transition fades', async () => {
    const { domStage, clock, layers } = setup();
    const transition = layers.get('transition');
    const done = domStage.fade('cover', { durationMs: 100 });
    expect(transition.style.opacity).toBe('0');

    clock.flushFrames();
    clock.advance(50);
    clock.flushFrames();
    const mid = Number(transition.style.opacity);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);

    clock.advance(60);
    clock.flushFrames();
    await done;
    expect(transition.style.opacity).toBe('1');
    expect(transition.style.pointerEvents).toBe('auto');
  });

  it('applies a full snapshot instantly and clears fades', async () => {
    const { domStage, layers } = setup();
    await domStage.fade('cover', { durationMs: 0 });
    await domStage.apply({
      background: { assetId: 'bg' },
      characters: {
        hero: { assetId: 'prince', at: 'center', scale: 1.1, flip: false, z: 2 },
        friend: { assetId: 'fox', at: 'left' },
      },
    });

    expect(domStage.capture()).toEqual({
      background: { assetId: 'bg' },
      characters: {
        hero: { assetId: 'prince', at: 'center', scale: 1.1, flip: false, z: 2 },
        friend: { assetId: 'fox', at: 'left' },
      },
    });
    expect(layers.get('transition').hidden).toBe(true);
    for (const container of layers.get('chars').querySelectorAll<HTMLElement>('.lp-character')) {
      expect(container.style.opacity).toBe('1');
    }
  });

  it('disposes DOM nodes idempotently', () => {
    const { domStage, layers } = setup();
    domStage.dispose();
    domStage.dispose();
    expect(layers.get('bg').querySelectorAll('.lp-bg-slot')).toHaveLength(0);
    expect(layers.get('transition').isConnected).toBe(false);
  });
});
