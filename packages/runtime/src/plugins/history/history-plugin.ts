import type { HistoryEntry, HistoryService, JsonValue } from '@rose/plugin-sdk';
import { HistoryServiceToken, type Plugin } from '@rose/plugin-sdk';

const MAX_ENTRIES = 200;

class HistoryServiceImpl implements HistoryService {
  private entries: HistoryEntry[] = [];
  private listeners = new Set<(entries: readonly HistoryEntry[]) => void>();

  add(entry: HistoryEntry): void {
    this.entries.push(entry);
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
        at: typeof item.at === 'number' ? item.at : Date.now(),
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
      service = new HistoryServiceImpl();
      const history = service;
      context.track(context.services.provide(HistoryServiceToken, history));
      context.track(
        context.hooks.on('say:show', (payload) => {
          const line = payload as { speaker?: unknown; text?: unknown; at?: unknown };
          if (typeof line.text !== 'string') return;
          history.add({
            text: line.text,
            ...(typeof line.speaker === 'string' ? { speaker: line.speaker } : {}),
            at: typeof line.at === 'number' ? line.at : Date.now(),
          });
        }),
      );
      context.track(
        context.hooks.on('story:start', (payload) => {
          const start = payload as { restore?: unknown } | undefined;
          if (!start?.restore) history.clear();
        }),
      );
    },
    collectSaveData() {
      return service?.capture();
    },
    restoreSaveData(data) {
      service?.restore(data);
    },
  };
}
