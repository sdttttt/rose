import { afterEach, describe, expect, it } from 'vitest';
import { createGlStage, pump } from './helpers';

afterEach(() => {
  document.body.replaceChildren();
});

describe('GlStage fades', () => {
  it('styles the transition layer like the DOM stage', () => {
    const { stage, layers } = createGlStage();
    const transition = layers.get('transition');
    expect(transition.className).toBe('lp-transition');
    expect(transition.hidden).toBe(true);
    expect(transition.style.opacity).toBe('0');
    stage.dispose();
  });

  it('covers instantly and blocks input', async () => {
    const { stage, layers } = createGlStage();
    await stage.fade('cover', { durationMs: 0 });
    const transition = layers.get('transition');
    expect(transition.hidden).toBe(false);
    expect(transition.style.opacity).toBe('1');
    expect(transition.style.pointerEvents).toBe('auto');

    await stage.fade('clear', { durationMs: 0 });
    expect(transition.hidden).toBe(true);
    expect(transition.style.pointerEvents).toBe('none');
    stage.dispose();
  });

  it('animates and resumes from the current opacity', async () => {
    const { stage, layers, clock } = createGlStage();
    const cover = stage.fade('cover', { durationMs: 100 });
    clock.advance(50);
    pump(clock, 1);
    expect(Number(layers.get('transition').style.opacity)).toBeCloseTo(0.875);

    const clear = stage.fade('clear', { durationMs: 100 });
    clock.advance(50);
    pump(clock, 1);
    expect(Number(layers.get('transition').style.opacity)).toBeCloseTo(0.109375, 3);

    clock.advance(50);
    pump(clock);
    await Promise.all([cover, clear]);
    expect(layers.get('transition').hidden).toBe(true);
    stage.dispose();
  });

  it('lets a newer fade supersede an older one', async () => {
    const { stage, layers, clock } = createGlStage();
    const first = stage.fade('cover', { durationMs: 100 });
    clock.advance(50);
    pump(clock, 1);
    await stage.fade('cover', { durationMs: 0 });
    clock.advance(100);
    pump(clock);
    await first;
    expect(layers.get('transition').style.opacity).toBe('1');
    expect(layers.get('transition').style.pointerEvents).toBe('auto');
    stage.dispose();
  });

  it('passes the fade color through', () => {
    const { stage, layers } = createGlStage();
    void stage.fade('cover', { durationMs: 100, color: '#ff0000' });
    expect(layers.get('transition').style.backgroundColor).toBe('#ff0000');
    stage.dispose();
  });

  it('apply clears the overlay', async () => {
    const { stage, layers, clock } = createGlStage();
    await stage.fade('cover', { durationMs: 0 });
    expect(layers.get('transition').hidden).toBe(false);

    const done = stage.apply({ background: null, characters: {} });
    await done;
    pump(clock);
    const transition = layers.get('transition');
    expect(transition.hidden).toBe(true);
    expect(transition.style.opacity).toBe('0');
    expect(transition.style.pointerEvents).toBe('none');
    stage.dispose();
  });
});
