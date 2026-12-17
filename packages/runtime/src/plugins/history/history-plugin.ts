/**
 * Built-in history plugin (order 40).
 *
 * Keeps the most recent spoken lines for the history panel and stores them in
 * save data. New runs start with an empty history; loads restore the saved one.
 */

import type { Clock, HistoryEntry, HistoryService, JsonValue, Plugin } from '@rose/plugin-sdk';
import { HistoryServiceToken, schema } from '@rose/plugin-sdk';

const MAX_ENTRIES = 200;

class HistoryServiceImpl implements HistoryService {
  private readonly clock: Clock;
  private entries: HistoryEntry[] = [];
  private listeners = new Set<(entries: readonly HistoryEntry[]) => void>();

  constructor(clock: Clock) {
    this.clock = clock;
  }

  add(entry: HistoryEntry): void {
    this.entries.push(entry);
    // Keep memory bounded on very long sessions.
    if (this.entries.length > MAX_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    }
    this.notify();
  }

  list(): readonly HistoryEntry[] {
    return this.entries;
  }

  clear(): void {
    if (this.entries.length === 0) return;
    this.entries = [];
    this.notify();
  }

  subscribe(callback: (entries: readonly HistoryEntry[]) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  capture(): JsonValue {
    return this.entries.map((entry) => ({
      text: entry.text,
      ...(entry.speaker === undefined ? {} : { speaker: entry.speaker }),
      at: entry.at,
    })) as unknown as JsonValue;
  }

  /** Invalid entries are dropped instead of failing the whole restore. */
  restore(data: JsonValue): void {
    if (!Array.isArray(data)) return;
    this.entries = data
      .filter(
        (item): item is { [key: string]: JsonValue } => typeof item === 'object' && item !== null,
      )
      .filter((item) => typeof item.text === 'string')
      .map((item) => ({
        text: item.text as string,
        ...(typeof item.speaker === 'string' ? { speaker: item.speaker } : {}),
        at: typeof item.at === 'number' ? item.at : this.clock.now(),
      }));
    this.notify();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener(this.entries);
  }
}

export function createHistoryPlugin(): Plugin {
  let service: HistoryServiceImpl | null = null;

  return {
    id: 'history',
    order: 40,
    setup(context) {
      service = new HistoryServiceImpl(context.host.clock);
      const history = service;
      context.services.provide(HistoryServiceToken, history);
      context.hooks.on('say:show', (payload) => {
        const line = payload as { speaker?: unknown; text?: unknown; at?: unknown };
        if (typeof line.text !== 'string') return;
        history.add({
          text: line.text,
          ...(typeof line.speaker === 'string' ? { speaker: line.speaker } : {}),
          at: typeof line.at === 'number' ? line.at : context.host.clock.now(),
        });
      });
      // Fresh runs start with an empty history; restores keep the saved one.
      context.onFreshRun(() => {
        history.clear();
      });
    },
    collectSaveData() {
      return service?.capture();
    },
    // Fail-open gate matching this plugin's own lenient restore: entries
    // must be objects with a text string; `at` is optional (the plugin
    // fills it with the clock) and unknown fields pass through.
    saveDataSchema: schema.array(
      schema.object(
        {
          text: schema.string(),
          speaker: schema.optional(schema.string()),
          at: schema.optional(schema.number()),
        },
        { allowUnknownFields: true },
      ),
    ),
    restoreSaveData(data) {
      service?.restore(data);
    },
  };
}
