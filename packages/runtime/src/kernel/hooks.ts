/**
 * Synchronous hook registry.
 *
 * One failing handler must not stop the others, so emit catches each error and
 * forwards it to the logger supplied by the plugin host.
 */

import type {
  HookHandler,
  HookRegistry,
  RuntimeEventPayloads,
  RuntimePolicyName,
  RuntimePolicyResults,
} from '@rose/plugin-sdk';

export class HookRegistryImpl implements HookRegistry {
  private handlers = new Map<string, Set<HookHandler>>();

  constructor(private readonly onError?: (error: unknown, event: string) => void) {}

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
        this.onError?.(error, event);
      }
    }
  }

  bail<K extends RuntimePolicyName>(
    event: K,
    payload: RuntimeEventPayloads[K],
  ): RuntimePolicyResults[K] | undefined;
  bail(event: string, payload?: unknown): unknown;
  bail(event: string, payload?: unknown): unknown {
    const set = this.handlers.get(event);
    if (!set) return undefined;
    // Copy the set so handlers may unsubscribe while being called.
    for (const handler of [...set]) {
      let result: unknown;
      try {
        result = handler(payload);
      } catch (error) {
        this.onError?.(error, event);
        continue;
      }
      // Anything other than `undefined` settles the dispatch. This differs
      // from cordis on purpose: there, `undefined`/`null` mean "no opinion"
      // (v3 `isBailed` also treats `false` that way; v4 treats only nullish
      // values that way, so `false` settles). Here only `undefined` does,
      // because policy verdicts need `false` to mean "vetoed".
      if (result !== undefined) return result;
    }
    return undefined;
  }

  clear(): void {
    this.handlers.clear();
  }
}
