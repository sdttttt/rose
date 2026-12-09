import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebClock } from '../../src/adapters/clock';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('WebClock', () => {
  it('reports a finite monotonic timestamp', () => {
    const clock = new WebClock();
    const first = clock.now();
    const second = clock.now();
    expect(Number.isFinite(first)).toBe(true);
    expect(second).toBeGreaterThanOrEqual(first);
  });

  it('falls back to Date.now when performance is unavailable', () => {
    vi.stubGlobal('performance', undefined);
    const before = Date.now();
    const value = new WebClock().now();
    const after = Date.now();
    expect(value).toBeGreaterThanOrEqual(before);
    expect(value).toBeLessThanOrEqual(after);
  });

  it('schedules and clears timeouts', () => {
    vi.useFakeTimers();
    const clock = new WebClock();
    const callback = vi.fn();
    clock.setTimeout(callback, 100);
    vi.advanceTimersByTime(99);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);

    const cancelled = vi.fn();
    const id = clock.setTimeout(cancelled, 50);
    clock.clearTimeout(id);
    vi.advanceTimersByTime(100);
    expect(cancelled).not.toHaveBeenCalled();
  });

  it('falls back to timers when requestAnimationFrame is unavailable', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', undefined);
    vi.stubGlobal('cancelAnimationFrame', undefined);
    const clock = new WebClock();
    const callback = vi.fn();
    clock.requestFrame(callback);
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(16);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(typeof callback.mock.calls[0]?.[0]).toBe('number');

    const cancelled = vi.fn();
    const id = clock.requestFrame(cancelled);
    clock.cancelFrame(id);
    vi.advanceTimersByTime(32);
    expect(cancelled).not.toHaveBeenCalled();
  });

  it('uses requestAnimationFrame and cancelAnimationFrame when available', () => {
    const raf = vi.fn((callback: (time: number) => void) => {
      callback(123);
      return 7;
    });
    const caf = vi.fn();
    vi.stubGlobal('requestAnimationFrame', raf);
    vi.stubGlobal('cancelAnimationFrame', caf);

    const clock = new WebClock();
    const callback = vi.fn();
    expect(clock.requestFrame(callback)).toBe(7);
    expect(callback).toHaveBeenCalledWith(123);

    clock.cancelFrame(7);
    expect(caf).toHaveBeenCalledWith(7);
  });
});
