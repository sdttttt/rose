/**
 * Synchronous hook registry.
 *
 * One failing handler must not stop the others, so emit catches each error and
 * forwards it to the logger supplied by the plugin host.
 */

import type { HookHandler, HookRegistry } from '@rose/plugin-sdk';

export class HookRegistryImpl implements HookRegistry {
  private handlers = new Map<string, Set<HookHandler>>();

  constructor(private readonly onError?: (error: unknown) => void) {}

  on(event: string, handler: HookHandler): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => {
      const current = this.handlers.get(event);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) this.handlers.delete(event);
    };
  }

  emit(event: string, payload?: unknown): void {
    const set = this.handlers.get(event);
    if (!set) return;
    // Copy the set so handlers may unsubscribe while being called.
    for (const handler of [...set]) {
      try {
        handler(payload);
      } catch (error) {
        this.onError?.(error);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}
