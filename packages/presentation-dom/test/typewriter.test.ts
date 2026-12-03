import { describe, expect, it, vi } from 'vitest';
import { Typewriter } from '../src/presenter/typewriter';
import { TestClock } from './helpers';

function callbacks() {
  return {
    onUpdate: vi.fn(),
    onComplete: vi.fn(),
  };
}

describe('Typewriter', () => {
  it('shows all text immediately in instant mode', () => {
    const clock = new TestClock();
    const typewriter = new Typewriter(clock);
    const handlers = callbacks();
    typewriter.play('hello', 10, true, handlers);
    expect(handlers.onUpdate).toHaveBeenLastCalledWith('hello', true);
    expect(handlers.onComplete).toHaveBeenCalledTimes(1);
    expect(clock.pendingFrames).toBe(0);
  });

  it('handles empty text and non-positive speeds as instant', () => {
    const clock = new TestClock();
    const typewriter = new Typewriter(clock);

    const empty = callbacks();
    typewriter.play('', 10, false, empty);
    expect(empty.onUpdate).toHaveBeenLastCalledWith('', true);
    expect(empty.onComplete).toHaveBeenCalledTimes(1);

    const slow = callbacks();
    typewriter.play('text', 0, false, slow);
    expect(slow.onUpdate).toHaveBeenLastCalledWith('text', true);
    expect(slow.onComplete).toHaveBeenCalledTimes(1);
  });

  it('reveals characters over time', () => {
    const clock = new TestClock();
    const typewriter = new Typewriter(clock);
    const handlers = callbacks();
    typewriter.play('abcd', 10, false, handlers);

    clock.flushFrames();
    expect(handlers.onUpdate).toHaveBeenLastCalledWith('', false);

    clock.advance(250);
    clock.flushFrames();
    expect(handlers.onUpdate).toHaveBeenLastCalledWith('ab', false);

    clock.advance(250);
    clock.flushFrames();
    expect(handlers.onUpdate).toHaveBeenLastCalledWith('abcd', true);
    expect(handlers.onComplete).toHaveBeenCalledTimes(1);
    expect(clock.pendingFrames).toBe(0);
  });

  it('completes immediately when completeNow is called', () => {
    const clock = new TestClock();
    const typewriter = new Typewriter(clock);
    const handlers = callbacks();
    typewriter.play('hello', 10, false, handlers);
    clock.flushFrames();

    typewriter.completeNow();
    expect(handlers.onUpdate).toHaveBeenLastCalledWith('hello', true);
    expect(handlers.onComplete).toHaveBeenCalledTimes(1);
    expect(clock.pendingFrames).toBe(0);

    typewriter.completeNow();
    expect(handlers.onComplete).toHaveBeenCalledTimes(1);
  });

  it('stops delivering updates after cancel', () => {
    const clock = new TestClock();
    const typewriter = new Typewriter(clock);
    const handlers = callbacks();
    typewriter.play('hello', 10, false, handlers);
    clock.flushFrames();
    const callsAfterStart = handlers.onUpdate.mock.calls.length;

    typewriter.cancel();
    expect(clock.pendingFrames).toBe(0);
    clock.advance(1000);
    clock.flushFrames();
    expect(handlers.onUpdate).toHaveBeenCalledTimes(callsAfterStart);
    expect(handlers.onComplete).not.toHaveBeenCalled();
  });
});
