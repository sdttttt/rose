/**
 * seen-tracker: read-state tracking for text and choices.
 *
 * Feeds:
 * - `say:show`      — hashes `speaker + text` into the read set
 * - `choice:select` — records the chosen option id
 *
 * Persistence: the whole set lives in pluginData, so it syncs with saves
 * automatically; loading a save restores exactly that run's read state.
 * Independent session-wide history (unlock galleries) should provide its own
 * storage usage instead of piggybacking on save data.
 *
 * Service: `SeenService` (token `SeenServiceToken`) exposes membership
 * queries and counters. With `skipUnread` enabled the plugin also subscribes
 * the runtime's `policy:skip-line` verdict: unseen lines are presented
 * normally in skip mode, seen lines fast-forward as usual.
 *
 * Architecture note (pressure-test): `say:show` carries `sceneId` but not
 * `pc`, so the read key must be content-based (speaker + text) rather than
 * position-based. Two identical lines at different positions collapse into
 * one entry, which matches how skip-read works in most engines.
 */

import type { JsonValue, Plugin } from '@rose/plugin-sdk';
import { createServiceToken, schema } from '@rose/plugin-sdk';

export interface SeenTrackerOptions {
  /**
   * Subscribes the runtime's `policy:skip-line` verdict so skip mode only
   * fast-forwards lines that have been seen before.
   */
  skipUnread?: boolean;
}

export interface SeenService {
  /** True when this exact speaker+text pair has been shown before. */
  isLineSeen(speaker: string | undefined, text: string): boolean;
  /** True when this choice option id has ever been selected. */
  isChoiceSeen(id: string): boolean;
  /** Number of distinct lines and choices seen (for completion UIs). */
  stats(): { lines: number; choices: number };
}

export const SeenServiceToken = createServiceToken<SeenService>('avg.seen');

interface SeenState {
  lines: string[];
  choices: string[];
}

function emptyState(): SeenState {
  return { lines: [], choices: [] };
}

function lineKey(speaker: string | undefined, text: string): string {
  return `${speaker ?? ''}\u0000${text}`;
}

function parseState(data: JsonValue): SeenState {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return emptyState();
  const record = data as Record<string, JsonValue>;
  const lines = Array.isArray(record['lines'])
    ? record['lines'].filter((v): v is string => typeof v === 'string')
    : [];
  const choices = Array.isArray(record['choices'])
    ? record['choices'].filter((v): v is string => typeof v === 'string')
    : [];
  return { lines, choices };
}

export function createSeenTrackerPlugin(options: SeenTrackerOptions = {}): Plugin {
  const state: SeenState = emptyState();

  return {
    id: 'avg.seen-tracker',
    order: 61,
    setup(context) {
      const wire = (say: (payload: { speaker?: string; text: string }) => void): void => {
        context.hooks.on('say:show', (payload) => say(payload));
      };

      // Record seen lines and choices; keys are stable across sessions.
      wire((payload) => {
        const key = lineKey(payload.speaker, payload.text);
        if (!state.lines.includes(key)) state.lines.push(key);
      });
      context.hooks.on('choice:select', (payload) => {
        if (!state.choices.includes(payload.id)) state.choices.push(payload.id);
      });

      // Skip-read: spare unseen lines from fast-forwarding.
      if (options.skipUnread) {
        context.hooks.on('policy:skip-line', (payload) =>
          state.lines.includes(lineKey(payload.speaker, payload.text)) ? undefined : false,
        );
      }

      const service: SeenService = {
        isLineSeen(speaker, text) {
          return state.lines.includes(lineKey(speaker, text));
        },
        isChoiceSeen(id) {
          return state.choices.includes(id);
        },
        stats() {
          return { lines: state.lines.length, choices: state.choices.length };
        },
      };
      context.services.provide(SeenServiceToken, service);
    },

    collectSaveData(): JsonValue {
      return { v: 1, lines: [...state.lines], choices: [...state.choices] };
    },
    // Unknown fields stay allowed so newer save versions remain loadable.
    saveDataSchema: schema.object(
      {
        v: schema.number(),
        lines: schema.array(schema.string()),
        choices: schema.array(schema.string()),
      },
      { allowUnknownFields: true },
    ),

    restoreSaveData(data: JsonValue): void {
      const restored = parseState(data);
      state.lines = restored.lines;
      state.choices = restored.choices;
    },
  };
}
