import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { IndexedDbStorage } from '../../src/adapters/storage';

function databaseName(): string {
  return `rose-test-${Math.random().toString(36).slice(2)}`;
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('IndexedDbStorage', () => {
  it('writes, reads, overwrites, and removes string values', async () => {
    const storage = new IndexedDbStorage({ databaseName: databaseName() });
    expect(await storage.read('missing')).toBeNull();

    await storage.write('key', 'first');
    expect(await storage.read('key')).toBe('first');

    await storage.write('key', 'second');
    expect(await storage.read('key')).toBe('second');

    await storage.remove('key');
    expect(await storage.read('key')).toBeNull();
    await expect(storage.remove('key')).resolves.toBeUndefined();
    storage.close();
  });

  it('lists keys with an optional prefix', async () => {
    const storage = new IndexedDbStorage({ databaseName: databaseName() });
    await storage.write('save:1', 'one');
    await storage.write('save:2', 'two');
    await storage.write('other', 'three');

    expect((await storage.keys()).toSorted()).toEqual(['other', 'save:1', 'save:2']);
    expect(await storage.keys('save:')).toEqual(['save:1', 'save:2']);
    expect(await storage.keys('none')).toEqual([]);
    storage.close();
  });

  it('persists values across close and reopen', async () => {
    const name = databaseName();
    const first = new IndexedDbStorage({ databaseName: name });
    await first.write('persisted', 'value');
    first.close();
    await settle();

    const second = new IndexedDbStorage({ databaseName: name });
    expect(await second.read('persisted')).toBe('value');
    second.close();
  });

  it('supports custom store names and versions', async () => {
    const name = databaseName();
    const storage = new IndexedDbStorage({ databaseName: name, storeName: 'custom', version: 3 });
    await storage.write('key', 'value');
    expect(await storage.read('key')).toBe('value');
    expect(await storage.keys()).toEqual(['key']);
    storage.close();
  });

  it('can be closed more than once', () => {
    const storage = new IndexedDbStorage({ databaseName: databaseName() });
    expect(() => {
      storage.close();
      storage.close();
    }).not.toThrow();
  });
});
