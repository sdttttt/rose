/**
 * Command registry used by plugin commands and built-in audio commands.
 *
 * Names must be unique. Unregistering is safe and only removes the handler
 * that was registered by this call.
 */

import type { CommandHandler, CommandRegistry } from '@rose/plugin-sdk';

export class CommandRegistryImpl implements CommandRegistry {
  private handlers = new Map<string, CommandHandler>();

  register<A = import('@rose/plugin-sdk').JsonValue>(
    name: string,
    handler: CommandHandler<A>,
  ): () => void {
    if (this.handlers.has(name)) {
      throw new Error(`Command already registered: ${name}`);
    }
    const stored = handler as CommandHandler;
    this.handlers.set(name, stored);
    return () => {
      // Only remove if it is still the same handler.
      if (this.handlers.get(name) === stored) {
        this.handlers.delete(name);
      }
    };
  }

  get(name: string): CommandHandler | undefined {
    return this.handlers.get(name);
  }

  clear(): void {
    this.handlers.clear();
  }
}
