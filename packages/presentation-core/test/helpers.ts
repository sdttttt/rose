/**
 * Test doubles for the presentation-core package: a deterministic clock and
 * a manual cancellation source. Kept self-contained per repository
 * convention (each package's tests own their fakes).
 */

import type { CancellationToken, Clock } from '@rose/plugin-sdk';

export class TestClock implements Clock {
  private value = 0;
  private nextId = 1;
  private readonly timers = new Map<number, () => void>();
  private readonly frames = new Map<number, (time: number) => void>();

  now(): number {
    return this.value;
  }

  setTimeout(callback: () => void, _ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, callback);
    return id;
  }

  clearTimeout(id: number): void {
    this.timers.delete(id);
  }

  requestFrame(callback: (time: number) => void): number {
    const id = this.nextId++;
    this.frames.set(id, callback);
    return id;
  }

  cancelFrame(id: number): void {
    this.frames.delete(id);
  }

  /** Fires every pending timer regardless of its due time. */
  advance(ms: number): void {
    this.value += ms;
    for (const [id, callback] of [...this.timers]) {
      this.timers.delete(id);
      callback();
    }
  }

  flushFrames(): void {
    for (const [id, callback] of [...this.frames]) {
      this.frames.delete(id);
      callback(this.value);
    }
  }

  get pendingTimers(): number {
    return this.timers.size;
  }

  get pendingFrames(): number {
    return this.frames.size;
  }
}

export interface TestCancellation {
  token: CancellationToken;
  abort(reason?: unknown): void;
}
export function createCancellation(): TestCancellation {
  let aborted = false;
  let reason: unknown;
  const listeners = new Set<() => void>();
  return {
    token: {
      get aborted() {
        return aborted;
      },
      get reason() {
        return reason;
      },
      onAbort(callback) {
        if (aborted) {
          callback();
          return () => {};
        }
        listeners.add(callback);
        return () => {
          listeners.delete(callback);
        };
      },
    },
    abort(nextReason?: unknown) {
      if (aborted) return;
      aborted = true;
      reason = nextReason;
      const current = [...listeners];
      listeners.clear();
      for (const listener of current) listener();
    },
  };
}

/** Creates a detached root + stage element pair appended to the document body. */
export function createStageRoot(): { root: HTMLElement; stage: HTMLElement } {
  const root = document.createElement('div');
  const stage = document.createElement('div');
  root.appendChild(stage);
  document.body.appendChild(root);
  return { root, stage };
}
