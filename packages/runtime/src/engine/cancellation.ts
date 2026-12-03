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
