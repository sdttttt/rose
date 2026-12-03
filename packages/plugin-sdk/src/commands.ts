/**
 * Story command handlers registered by plugins.
 *
 * A compiled `command` instruction looks up its handler by name at runtime.
 */

import type { JsonValue } from './json';
import type { CancellationToken, StagePort } from './ports';
import type { ServiceRegistry } from './services';

/** Extra context passed to a command handler. */
export interface CommandContext {
  readonly signal: CancellationToken;
  readonly vars: Readonly<Record<string, JsonValue>>;
  setVar(name: string, value: JsonValue): void;
  readonly services: ServiceRegistry;
  readonly stage: StagePort;
  /** Waits using the host clock and respects the cancellation token. */
  wait(ms: number): Promise<void>;
}

export type CommandHandler<A = JsonValue> = (
  args: A,
  context: CommandContext,
) => void | Promise<void>;

export interface CommandRegistry {
  /** Throws when the name is already taken. */
  register<A = JsonValue>(name: string, handler: CommandHandler<A>): () => void;
  get(name: string): CommandHandler | undefined;
}
