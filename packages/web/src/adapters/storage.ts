/**
 * IndexedDB implementation of StorageAdapter.
 *
 * Values are stored as strings (JSON produced by callers). A single object
 * store is created on first open; `keys(prefix)` supports save-slot listing.
 */

import type { StorageAdapter } from '@rose/plugin-sdk';

export interface IndexedDbStorageOptions {
  databaseName?: string;
  storeName?: string;
  version?: number;
}

export class IndexedDbStorage implements StorageAdapter {
  private readonly databaseName: string;
  private readonly storeName: string;
  private readonly version: number;
  private databasePromise: Promise<IDBDatabase> | null = null;

  constructor(options: IndexedDbStorageOptions = {}) {
    this.databaseName = options.databaseName ?? 'lp-runtime';
    this.storeName = options.storeName ?? 'kv';
    this.version = options.version ?? 1;
  }

  /** Opens the database lazily and caches the connection. */
  private open(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise;
    this.databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.databaseName, this.version);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(this.storeName)) {
          database.createObjectStore(this.storeName);
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          this.databasePromise = null;
        };
        resolve(database);
      };
      request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
      request.onblocked = () => reject(new Error('IndexedDB open was blocked.'));
    });
    return this.databasePromise;
  }

  /** Runs one request in its own transaction and waits for commit. */
  private async transaction<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const database = await this.open();
    return new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(this.storeName, mode);
      const request = action(transaction.objectStore(this.storeName));
      let result: T;
      request.onsuccess = () => {
        result = request.result as T;
      };
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () =>
        reject(transaction.error ?? new Error('IndexedDB transaction failed.'));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('IndexedDB transaction aborted.'));
    });
  }

  async read(key: string): Promise<string | null> {
    const value = await this.transaction<unknown>('readonly', (store) => store.get(key));
    return typeof value === 'string' ? value : null;
  }

  async write(key: string, value: string): Promise<void> {
    await this.transaction<IDBValidKey>('readwrite', (store) => store.put(value, key));
  }

  async remove(key: string): Promise<void> {
    await this.transaction<undefined>('readwrite', (store) => store.delete(key));
  }

  async keys(prefix?: string): Promise<string[]> {
    const keys = await this.transaction<IDBValidKey[]>('readonly', (store) => store.getAllKeys());
    return keys
      .filter((key): key is string => typeof key === 'string')
      .filter((key) => (prefix ? key.startsWith(prefix) : true));
  }

  close(): void {
    void this.databasePromise?.then((database) => database.close());
    this.databasePromise = null;
  }
}
