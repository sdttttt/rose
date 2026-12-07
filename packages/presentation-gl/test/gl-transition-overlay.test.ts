import { afterEach, describe, expect, it } from 'vitest';
import { TransitionOverlay } from '../src/gl/transition-overlay';
import { createCancellation, pump, TestClock, TestEnv } from './helpers';

function setup(reducedMotion = false) {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const clock = new TestClock();
  const env = new TestEnv();
  env.reducedMotion = reducedMotion;
  const overlay = new TransitionOverlay(element, clock, env);
  return { element, clock, env, overlay };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('TransitionOverlay', () => {
  it('styles the element like the DOM stage does on construction', () => {
    const { element } = setup();
    expect(element.className).toBe('lp-transition');
    expect(element.hidden).toBe(true);
    expect(element.style.opacity).toBe('0');
  });

  it('applies cover instantly when duration is zero', async () => {
    const { element, overlay } = setup();
    await overlay.fade('cover', { durationMs: 0 });
    expect(element.hidden).toBe(false);
    expect(element.style.opacity).toBe('1');
    expect(element.style.pointerEvents).toBe('auto');
  });

  it('hides and clears pointer events when cleared instantly', async () => {
    const { element, overlay } = setup();
    await overlay.fade('cover', { durationMs: 0 });
    await overlay.fade('clear', { durationMs: 0 });
    expect(element.hidden).toBe(true);
    expect(element.style.opacity).toBe('0');
    expect(element.style.pointerEvents).toBe('none');
  });

  it('animates with the ease-out curve from the current opacity', async () => {
    const { element, clock, overlay } = setup();
    const promise = overlay.fade('cover', { durationMs: 100 });
    clock.advance(50);
    pump(clock, 1);
    // easeOutCubic(0.5) = 0.875
    expect(Number(element.style.opacity)).toBeCloseTo(0.875);
    clock.advance(50);
    pump(clock, 3);
    await promise;
    expect(element.style.opacity).toBe('1');
    expect(element.style.pointerEvents).toBe('auto');
  });

  it('resumes from the current opacity instead of restarting at zero', async () => {
    const { element, clock, overlay } = setup();
    const cover = overlay.fade('cover', { durationMs: 100 });
    clock.advance(50);
    pump(clock, 1);
    const coverPromise = overlay.fade('clear', { durationMs: 100 });
    clock.advance(50);
    pump(clock, 1);
    // 0.875 -> eases halfway toward 0: 0.875 * (1 - 0.875) = 0.109375
    expect(Number(element.style.opacity)).toBeCloseTo(0.109375, 4);
    clock.advance(50);
    pump(clock, 3);
    await Promise.all([cover, coverPromise]);
    expect(element.style.opacity).toBe('0');
  });

  it('lets a newer fade supersede an older in-flight one', async () => {
    const { element, clock, overlay } = setup();
    const first = overlay.fade('cover', { durationMs: 100 });
    clock.advance(50);
    pump(clock, 1);
    await overlay.fade('cover', { durationMs: 0 });
    clock.advance(100);
    pump(clock, 3);
    await first;
    // The superseded fade must not overwrite the instant result.
    expect(element.style.opacity).toBe('1');
    expect(element.style.pointerEvents).toBe('auto');
  });

  it('honors a custom fade color', () => {
    const { element, overlay } = setup();
    void overlay.fade('cover', { durationMs: 100, color: '#ff0000' });
    expect(element.style.backgroundColor).toBe('#ff0000');
  });

  it('uses zero duration by default under reduced motion', async () => {
    const { element, clock, overlay } = setup(true);
    const promise = overlay.fade('cover');
    await promise;
    expect(element.style.opacity).toBe('1');
    expect(clock.pendingFrames).toBe(0);
  });

  it('applies the final frame when the token aborts', async () => {
    const { element, clock, overlay } = setup();
    const cancellation = createCancellation();
    const promise = overlay.fade('cover', { durationMs: 100 }, cancellation.token);
    cancellation.abort();
    await promise;
    expect(element.style.opacity).toBe('1');
    expect(clock.pendingFrames).toBe(0);
  });

  it('clearFade resets the overlay and supersedes in-flight fades', async () => {
    const { element, clock, overlay } = setup();
    const promise = overlay.fade('cover', { durationMs: 100 });
    clock.advance(50);
    pump(clock, 1);
    overlay.clearFade();
    clock.advance(100);
    pump(clock, 3);
    await promise;
    expect(element.hidden).toBe(true);
    expect(element.style.opacity).toBe('0');
    expect(element.style.pointerEvents).toBe('none');
  });

  it('dispose removes the element', () => {
    const { element, overlay } = setup();
    overlay.dispose();
    expect(element.isConnected).toBe(false);
    overlay.dispose();
    expect(element.isConnected).toBe(false);
  });
});
