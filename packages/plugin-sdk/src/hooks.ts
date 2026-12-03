/**
 * Simple event bus used for runtime lifecycle and plugin notifications.
 *
 * Handlers run synchronously and errors are isolated by the implementation.
 */

export type HookHandler = (payload: unknown) => void;

export interface HookRegistry {
  /** Subscribes to an event. Returns an unsubscribe function. */
  on(event: string, handler: HookHandler): () => void;
  emit(event: string, payload?: unknown): void;
}
