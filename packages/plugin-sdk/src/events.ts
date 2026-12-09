/**
 * Runtime event catalog.
 *
 * Every event the runtime and its built-in plugins emit, with the payload
 * shape plugins may rely on. This catalog is the contract between the runtime
 * and plugin authors: names and payload shapes listed here are stable, and
 * `test/event-catalog.test.ts` in `@rose/runtime` pins the list so accidental
 * additions or removals fail the build. Anything not listed here is an
 * implementation detail.
 *
 * Emission is a synchronous broadcast: handlers must not block, return values
 * are ignored, one failing handler never stops the others, and handlers must
 * not mutate the payload they receive.
 */

import type { JsonValue } from './json';
import type { RuntimeModes } from './plugin';
import type { ChoiceView, GameSettings } from './state';

/**
 * Payloads by event name. `undefined` means the event carries no payload;
 * `unknown` means the value is passed through untouched (currently only the
 * raw error of `runtime:error`).
 */
export interface RuntimeEventPayloads {
  /** Emitted after every plugin finished `setup()`, before the first run. */
  'runtime:ready': undefined;
  /** Emitted before plugin teardown starts; the runtime is unusable after. */
  'runtime:destroy': undefined;
  /** A run failed. The payload is the thrown error; `start()` rethrows it. */
  'runtime:error': unknown;

  /** A run started. `restore` is true when resumed from a save record. */
  'story:start': { sceneId: string; restore: boolean };
  /** The run reached `end` or the last instruction of the entry scene. */
  'story:end': { sceneId: string };
  /** The interpreter moved into a scene. Not emitted for restores. */
  'scene:enter': { sceneId: string };
  /** The interpreter left a scene through a cross-scene jump. */
  'scene:exit': { sceneId: string };

  /** A say line is about to be handed to the presenter. */
  'say:show': { sceneId: string; speaker?: string; text: string; at: number };
  /** Choices are about to be shown; `when`/`once` filtering already ran. */
  'choice:show': { prompt?: string; options: ChoiceView[] };
  /** The player picked a choice. */
  'choice:select': { id: string; text: string };

  /** A plugin command is about to run; the run is blocked until it settles. */
  'command:before': { name: string; args: unknown };
  /** A plugin command finished without throwing. */
  'command:after': { name: string; args: unknown };

  /** Auto/skip modes changed. */
  'mode:change': RuntimeModes;
  /** A save record is about to be validated and applied. */
  'load:before': { storyId: string };
  /** Stage, audio, and plugin data were restored; the run is resuming. */
  'load:after': { storyId: string };

  /** A save record is about to be written to a slot. */
  'save:before': { slot: string };
  /** The save record was written to storage. */
  'save:after': { slot: string };

  /** Game settings changed (settings plugin). */
  'settings:change': GameSettings;

  /** The debug gate paused the run at a breakpoint or after a step. */
  'debug:paused': { sceneId: string; pc: number };
  /** The debug service wrote a story variable. */
  'debug:vars': { name: string; value: JsonValue };
}

/** Union of every catalogued event name. */
export type RuntimeEventName = keyof RuntimeEventPayloads & string;
