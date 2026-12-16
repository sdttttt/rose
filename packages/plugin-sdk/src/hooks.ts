/**
 * Simple event bus used for runtime lifecycle and plugin notifications.
 *
 * Handlers run synchronously and errors are isolated by the implementation.
 *
 * Event names and payload shapes are catalogued in `RuntimeEventPayloads`
 * (`./events`). The registry also accepts unknown strings so plugins can use
 * private event namespaces, but only catalogued events are a stable contract.
 */

import type {
  RuntimeEventName,
  RuntimeEventPayloads,
  RuntimePolicyName,
  RuntimePolicyResults,
} from './events';

export type HookHandler = (payload: unknown) => void;

/**
 * Subscribes to runtime events. Catalogued events (`RuntimeEventName`) get a
 * typed payload; any other string is allowed but carries no contract. Policy
 * events (`RuntimePolicyName`) are dispatched with `bail`, so handlers may
 * return a verdict.
 */
export interface HookRegistry {
  on<K extends RuntimeEventName>(
    event: K,
    handler: (payload: RuntimeEventPayloads[K]) => void,
  ): () => void;
  on(event: string, handler: HookHandler): () => void;
  emit(event: string, payload?: unknown): void;
  /** Typed variant for the catalogued policy events; see `RuntimePolicyResults`. */
  bail<K extends RuntimePolicyName>(
    event: K,
    payload: RuntimeEventPayloads[K],
  ): RuntimePolicyResults[K] | undefined;
  /**
   * Policy dispatch for plugin-namespace events: handlers run in
   * registration order and the first handler returning a value other than
   * `undefined` short-circuits the dispatch, which returns that value
   * (`undefined` when every handler passes). Synchronous, with the same
   * per-handler error isolation as `emit`. Catalogued runtime events are
   * broadcast-only and never short-circuit.
   */
  bail(event: string, payload?: unknown): unknown;
}
