import { describe, expect, it } from 'vitest';
import { CancellationSource } from '../src/engine/cancellation';

describe('CancellationSource', () => {
  it('starts active and reports aborts with a reason', () => {
    const source = new CancellationSource();
    expect(source.token.aborted).toBe(false);
    expect(source.token.reason).toBeUndefined();

    source.cancel('because');
    expect(source.token.aborted).toBe(true);
    expect(source.token.reason).toBe('because');
  });

  it('notifies listeners once and clears them', () => {
    const source = new CancellationSource();
    const calls: number[] = [];
    source.token.onAbort(() => calls.push(1));
    source.token.onAbort(() => calls.push(2));

    source.cancel();
    source.cancel();
    expect(calls).toEqual([1, 2]);
  });

  it('invokes late listeners immediately', () => {
    const source = new CancellationSource();
    source.cancel();
    const callback = { fired: false };
    const off = source.token.onAbort(() => {
      callback.fired = true;
    });
    expect(callback.fired).toBe(true);
    off();
  });

  it('stops calling unsubscribed listeners', () => {
    const source = new CancellationSource();
    const calls: number[] = [];
    const off = source.token.onAbort(() => calls.push(1));
    off();
    source.cancel();
    expect(calls).toEqual([]);
  });
});
