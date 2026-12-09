/**
 * Simple event bus used for runtime lifecycle and plugin notifications.
 *
 * Handlers run synchronously and errors are isolated by the implementation.
 *
 * Event names and payload shapes are catalogued in `RuntimeEventPayloads`
 * (`./events`). The registry also accepts unknown strings so plugins can use
 * private event namespaces, but only catalogued events are a stable contract.
 */

import type { RuntimeEventName, RuntimeEventPayloads } from './events';

export type HookHandler = (payload: unknown) => void;

/**
 * Subscribes to runtime events. Catalogued events (`RuntimeEventName`) get a
 * typed payload; any other string is allowed but carries no contract.
 */
export interface HookRegistry {
  on<K extends RuntimeEventName>(
    event: K,
    handler: (payload: RuntimeEventPayloads[K]) => void,
  ): () => void;
  on(event: string, handler: HookHandler): () => void;
  emit(event: string, payload?: unknown): void;
}
