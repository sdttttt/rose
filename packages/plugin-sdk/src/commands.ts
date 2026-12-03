import type { JsonValue } from './json';
import type { CancellationToken, StagePort } from './ports';
import type { ServiceRegistry } from './services';

export interface CommandContext {
  readonly signal: CancellationToken;
  readonly vars: Readonly<Record<string, JsonValue>>;
  setVar(name: string, value: JsonValue): void;
  readonly services: ServiceRegistry;
  readonly stage: StagePort;
  wait(ms: number): Promise<void>;
}

export type CommandHandler<A = JsonValue> = (
  args: A,
  context: CommandContext,
) => void | Promise<void>;

export interface CommandRegistry {
  register<A = JsonValue>(name: string, handler: CommandHandler<A>): () => void;
  get(name: string): CommandHandler | undefined;
}
