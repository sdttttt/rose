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
