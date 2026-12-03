/**
 * Service registry keyed by `Symbol.for` tokens.
 *
 * Duplicate providers are rejected so plugin ordering bugs fail loudly.
 * `provide` returns a disposer used by `PluginContext.track()`.
 */

import type { ServiceRegistry, ServiceToken } from '@rose/plugin-sdk';

export class ServiceRegistryImpl implements ServiceRegistry {
  private values = new Map<symbol, unknown>();

  provide<T>(token: ServiceToken<T>, value: T): () => void {
    if (this.values.has(token.key)) {
      throw new Error(`Service already provided: ${token.name}`);
    }
    this.values.set(token.key, value);
    return () => {
      // Only remove if the value was not replaced.
      if (this.values.get(token.key) === value) {
        this.values.delete(token.key);
      }
    };
  }

  get<T>(token: ServiceToken<T>): T {
    const value = this.values.get(token.key);
    if (value === undefined) {
      throw new Error(`Service not provided: ${token.name}`);
    }
    return value as T;
  }

  tryGet<T>(token: ServiceToken<T>): T | undefined {
    return this.values.get(token.key) as T | undefined;
  }

  clear(): void {
    this.values.clear();
  }
}
