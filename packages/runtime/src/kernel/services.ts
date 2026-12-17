/**
 * Service registry keyed by `Symbol.for` tokens.
 *
 * Duplicate providers are rejected so plugin ordering bugs fail loudly.
 * `provide` returns a disposer; plugins get that disposer collected
 * automatically by the plugin host. `watch` listeners are notified
 * synchronously after each provide, and also fire once immediately when the
 * service already exists at subscription time.
 */

import type { ServiceRegistry, ServiceToken } from '@rose/plugin-sdk';

interface ServiceEntry {
  value: unknown;
  name: string;
}

export class ServiceRegistryImpl implements ServiceRegistry {
  private values = new Map<symbol, ServiceEntry>();
  private watchers = new Map<symbol, Set<(value: unknown) => void>>();

  constructor(private readonly onWatchError?: (error: unknown) => void) {}

  provide<T>(token: ServiceToken<T>, value: T): () => void {
    if (this.values.has(token.key)) {
      throw new Error(`Service already provided: ${token.name}`);
    }
    this.values.set(token.key, { value, name: token.name });
    this.notifyWatchers(token, value);
    return () => {
      // Only remove if the value was not replaced.
      if (this.values.get(token.key)?.value === value) {
        this.values.delete(token.key);
      }
    };
  }

  get<T>(token: ServiceToken<T>): T {
    const entry = this.values.get(token.key);
    if (entry === undefined) {
      throw new Error(`Service not provided: ${token.name}`);
    }
    return entry.value as T;
  }

  tryGet<T>(token: ServiceToken<T>): T | undefined {
    return this.values.get(token.key)?.value as T | undefined;
  }

  watch<T>(token: ServiceToken<T>, listener: (value: T) => void): () => void {
    let set = this.watchers.get(token.key);
    if (!set) {
      set = new Set();
      this.watchers.set(token.key, set);
    }
    set.add(listener as (value: unknown) => void);
    // Late subscribers learn the current value immediately.
    const entry = this.values.get(token.key);
    if (entry !== undefined) {
      this.dispatch(listener as (value: unknown) => void, entry.value);
    }
    return () => {
      const current = this.watchers.get(token.key);
      if (!current) return;
      current.delete(listener as (value: unknown) => void);
      if (current.size === 0) this.watchers.delete(token.key);
    };
  }

  /** Names of every provided service; used by teardown leak checks. */
  providedNames(): string[] {
    return [...this.values.values()].map((entry) => entry.name);
  }

  /** Keys of every provided service; used to compute install availability. */
  providedKeys(): symbol[] {
    return [...this.values.keys()];
  }

  /** True when the token currently has a value; used by uninstall leak checks. */
  hasKey(key: symbol): boolean {
    return this.values.has(key);
  }

  clear(): void {
    this.values.clear();
    this.watchers.clear();
  }

  /** Notifies watchers; one failing listener never blocks the others. */
  private notifyWatchers<T>(token: ServiceToken<T>, value: T): void {
    const set = this.watchers.get(token.key);
    if (!set) return;
    for (const listener of [...set]) {
      this.dispatch(listener, value);
    }
  }

  private dispatch(listener: (value: unknown) => void, value: unknown): void {
    try {
      listener(value);
    } catch (error) {
      this.onWatchError?.(error);
    }
  }
}
