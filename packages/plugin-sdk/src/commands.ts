/**
 * Story command handlers registered by plugins.
 *
 * A compiled `command` instruction looks up its handler by name at runtime.
 * Handlers may carry metadata: a `validateArgs` function is used by the
 * compiler (`rose check` / `compileStory`) to reject malformed arguments at
 * build time instead of discovering them mid-run.
 */

import type { JsonValue } from './json';
import type { Schema } from './schema';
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
  /**
   * Runs background work as a tracked task. The callback receives a signal
   * aborted when the command's signal aborts (stop/restore/destroy), so the
   * task settles deterministically instead of hanging the run loop. A handler
   * that awaits its tasks therefore cannot deadlock stop/destroy: the abort
   * chain settles the tasks, which settles the handler. Spawned promises that
   * outlive the handler must go through `task()` — fire-and-forget async work
   * is the anti-pattern behind the "handler must honor the signal" rule.
   */
  task<T>(run: (signal: CancellationToken) => T | Promise<T>): Promise<T>;
}

export type CommandHandler<A = JsonValue> = (
  args: A,
  context: CommandContext,
) => void | Promise<void>;

/** Compile-time description of a command's arguments. */
export interface CommandMetadata {
  /**
   * Validates one command's `args`. Report problems through the supplied
   * callback; each report becomes a compiler diagnostic. `path` locates the
   * problem inside the args object (for example `['amount']`). Runs
   * together with `schema` when both are declared.
   */
  validateArgs?(args: JsonValue, report: CommandArgReport): void;
  /**
   * Declarative alternative to `validateArgs`: every schema issue becomes a
   * compile-time `E_COMMAND_ARGS` diagnostic with the issue's path. Unknown
   * fields are issues by default so author typos surface at build time.
   */
  schema?: Schema<unknown>;
  /** Optional human-readable summary used by tooling. */
  summary?: string;
  /**
   * Marks the command as a savable blocking interaction instead of an atomic
   * checkpoint: the interpreter parks it as a pending snapshot and saves are
   * allowed while it waits. Restoring such a save re-runs the handler with
   * the same args, so the handler must build its UI idempotently and honor
   * the cancellation signal (same discipline as atomic commands). Interaction
   * handlers must not long-wait on external IO before committing state —
   * write `setVar` results on the way out, exactly like atomic commands.
   */
  interact?: boolean;
}

export interface CommandArgReport {
  /** Reports a problem; `severity` defaults to `error`. */
  (
    message: string,
    options?: { path?: Array<string | number>; severity?: 'error' | 'warning' },
  ): void;
}

export interface CommandRegistry {
  /**
   * Registers a handler. The returned function unregisters it again.
   * Duplicate names throw. Metadata feeds compile-time args validation.
   */
  register<A = JsonValue>(
    name: string,
    handler: CommandHandler<A>,
    metadata?: CommandMetadata,
  ): () => void;
  get(name: string): CommandHandler | undefined;
  /** Returns the metadata for a command, or undefined for unknown names. */
  getMetadata(name: string): CommandMetadata | undefined;
}
