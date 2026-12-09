/**
 * Command registry used by plugin commands and built-in audio commands.
 *
 * Names must be unique. Unregistering is safe and only removes the handler
 * that was registered by this call. Metadata is kept separate so the
 * compiler can validate args without holding handler references.
 */

import type { CommandHandler, CommandMetadata, CommandRegistry } from '@rose/plugin-sdk';

interface CommandEntry {
  handler: CommandHandler;
  metadata?: CommandMetadata;
}

export class CommandRegistryImpl implements CommandRegistry {
  private entries = new Map<string, CommandEntry>();

  register<A = import('@rose/plugin-sdk').JsonValue>(
    name: string,
    handler: CommandHandler<A>,
    metadata?: CommandMetadata,
  ): () => void {
    if (this.entries.has(name)) {
      throw new Error(`Command already registered: ${name}`);
    }
    const entry: CommandEntry = {
      handler: handler as CommandHandler,
      ...(metadata === undefined ? {} : { metadata }),
    };
    this.entries.set(name, entry);
    return () => {
      // Only remove if it is still the same handler.
      if (this.entries.get(name)?.handler === entry.handler) {
        this.entries.delete(name);
      }
    };
  }

  get(name: string): CommandHandler | undefined {
    return this.entries.get(name)?.handler;
  }

  getMetadata(name: string): CommandMetadata | undefined {
    return this.entries.get(name)?.metadata;
  }

  clear(): void {
    this.entries.clear();
  }
}
