/**
 * One-shot cancellation source.
 *
 * The runtime creates a fresh source for every run. Stopping or restoring
 * cancels the old source so stale async work cannot write into the new state.
 */

import type { CancellationToken } from '@rose/plugin-sdk';

export class CancellationSource {
  private readonly state = {
    aborted: false,
    reason: undefined as unknown,
    listeners: new Set<() => void>(),
  };
  readonly token: CancellationToken;

  constructor() {
    const state = this.state;
    this.token = {
      get aborted() {
        return state.aborted;
      },
      get reason() {
        return state.reason;
      },
      onAbort(callback) {
        // Late subscribers still learn that cancellation already happened.
        if (state.aborted) {
          callback();
          return () => {};
        }
        state.listeners.add(callback);
        return () => {
          state.listeners.delete(callback);
        };
      },
    };
  }

  /** Cancels once; later calls are ignored. Listeners run synchronously. */
  cancel(reason?: unknown): void {
    if (this.state.aborted) return;
    this.state.aborted = true;
    this.state.reason = reason;
    const listeners = [...this.state.listeners];
    this.state.listeners.clear();
    for (const listener of listeners) {
      listener();
    }
  }
}

/**
 * A token that aborts when any of its parent tokens aborts, and can also be
 * cancelled on its own. Used for tracked tasks: the task signal merges the
 * plugin/command signal with the task's own lifetime.
 */
export class MergedCancellationSource {
  private readonly state = {
    aborted: false,
    reason: undefined as unknown,
    listeners: new Set<() => void>(),
  };
  private readonly offs: Array<() => void> = [];
  readonly token: CancellationToken;

  constructor(parents: CancellationToken[]) {
    const state = this.state;
    this.token = {
      get aborted() {
        return state.aborted;
      },
      get reason() {
        return state.reason;
      },
      onAbort(callback) {
        if (state.aborted) {
          callback();
          return () => {};
        }
        state.listeners.add(callback);
        return () => {
          state.listeners.delete(callback);
        };
      },
    };
    for (const parent of parents) {
      this.offs.push(
        parent.onAbort(() => {
          this.cancel(parent.reason);
        }),
      );
    }
  }

  /** Cancels the merged token only; later calls are ignored. */
  cancel(reason?: unknown): void {
    if (this.state.aborted) return;
    this.state.aborted = true;
    this.state.reason = reason;
    const listeners = [...this.state.listeners];
    this.state.listeners.clear();
    for (const off of this.offs) off();
    for (const listener of listeners) {
      listener();
    }
  }
}
