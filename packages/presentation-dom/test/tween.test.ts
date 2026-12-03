import { describe, expect, it, vi } from 'vitest';
import { animate, easeOutCubic, linear } from '../src/dom/tween';
import { createCancellation, TestClock } from './helpers';

describe('easing', () => {
  it('provides linear and cubic ease-out curves', () => {
    expect(linear(0)).toBe(0);
    expect(linear(0.5)).toBe(0.5);
    expect(linear(1)).toBe(1);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875);
    expect(easeOutCubic(1)).toBe(1);
  });
});

describe('animate', () => {
  it('updates immediately for zero-duration animations', async () => {
    const clock = new TestClock();
    const update = vi.fn();
    await animate({ durationMs: 0, clock }, update);
    expect(update).toHaveBeenCalledWith(1);
    expect(clock.pendingFrames).toBe(0);
  });

  it('drives progress with the clock until completion', async () => {
    const clock = new TestClock();
    const update = vi.fn();
    const done = animate({ durationMs: 100, clock, easing: linear }, update);

    clock.flushFrames();
    expect(update).toHaveBeenLastCalledWith(0);
    clock.advance(50);
    clock.flushFrames();
    expect(update).toHaveBeenLastCalledWith(0.5);
    clock.advance(60);
    clock.flushFrames();
    expect(update).toHaveBeenLastCalledWith(1);
    await done;
    expect(clock.pendingFrames).toBe(0);
  });

  it('finishes with progress 1 when aborted', async () => {
    const clock = new TestClock();
    const cancellation = createCancellation();
    const update = vi.fn();
    const done = animate({ durationMs: 1000, clock, token: cancellation.token }, update);
    clock.flushFrames();
    cancellation.abort('stop');
    await done;
    expect(update).toHaveBeenLastCalledWith(1);
    expect(clock.pendingFrames).toBe(0);
  });

  it('finishes immediately when the token is already aborted', async () => {
    const clock = new TestClock();
    const cancellation = createCancellation();
    cancellation.abort();
    const update = vi.fn();
    await animate({ durationMs: 1000, clock, token: cancellation.token }, update);
    expect(update).toHaveBeenCalledWith(1);
    expect(clock.pendingFrames).toBe(0);
  });

  it('uses a custom easing function', async () => {
    const clock = new TestClock();
    const update = vi.fn();
    const done = animate({ durationMs: 100, clock, easing: () => 0.25 }, update);
    clock.flushFrames();
    expect(update).toHaveBeenLastCalledWith(0.25);
    clock.advance(100);
    clock.flushFrames();
    await done;
    expect(update).toHaveBeenLastCalledWith(0.25);
  });
});
