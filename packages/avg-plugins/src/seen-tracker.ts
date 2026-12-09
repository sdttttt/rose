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
 * queries and counters. The runtime's skip mode does not consult seen state
 * yet — that is a core-side TODO; this plugin only owns the data layer.
 *
 * Architecture note (pressure-test): `say:show` carries `sceneId` but not
 * `pc`, so the read key must be content-based (speaker + text) rather than
 * position-based. Two identical lines at different positions collapse into
 * one entry, which matches how skip-read works in most engines.
 */

import type { JsonValue, Plugin } from '@rose/plugin-sdk';
import { createServiceToken } from '@rose/plugin-sdk';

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

export function createSeenTrackerPlugin(): Plugin {
  const state: SeenState = emptyState();

  return {
    id: 'avg.seen-tracker',
    order: 61,
    setup(context) {
      const wire = (say: (payload: { speaker?: string; text: string }) => void): void => {
        context.track(context.hooks.on('say:show', (payload) => say(payload)));
      };

      // Record seen lines and choices; keys are stable across sessions.
      wire((payload) => {
        const key = lineKey(payload.speaker, payload.text);
        if (!state.lines.includes(key)) state.lines.push(key);
      });
      context.track(
        context.hooks.on('choice:select', (payload) => {
          if (!state.choices.includes(payload.id)) state.choices.push(payload.id);
        }),
      );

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
      context.track(context.services.provide(SeenServiceToken, service));
    },

    collectSaveData(): JsonValue {
      return { v: 1, lines: [...state.lines], choices: [...state.choices] };
    },

    restoreSaveData(data: JsonValue): void {
      const restored = parseState(data);
      state.lines = restored.lines;
      state.choices = restored.choices;
    },
  };
}
