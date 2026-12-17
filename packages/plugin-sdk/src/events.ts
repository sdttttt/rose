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
 * not mutate the payload they receive. The `policy:*` events are the one
 * exception — they are dispatched with `bail`, and a handler's return value
 * is the verdict; see `RuntimePolicyResults`.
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

  /** A plugin finished installing at runtime (see `RuntimeFacade.installPlugin`). */
  'plugin:installed': { id: string };
  /**
   * A plugin finished uninstalling (see `RuntimeFacade.uninstallPlugin`).
   * `cascaded` lists the ids of dependent plugins removed together with it
   * when the caller passed `cascade: true`.
   */
  'plugin:uninstalled': { id: string; cascaded: string[] };

  /**
   * A tap or Space/Enter is about to advance the current line. Dispatched
   * with `bail`: returning `false` vetoes this single advance attempt.
   */
  'policy:advance': { source: 'pointer' | 'keyboard'; x?: number; y?: number; speakerId?: string };
  /**
   * Skip mode is about to fast-forward a line. Dispatched with `bail` when
   * skip mode is on: returning `false` presents the line normally instead.
   */
  'policy:skip-line': { sceneId: string; pc: number; speaker?: string; text: string };
  /**
   * A choice is about to be shown, after `when`/`once` filtering.
   * Dispatched with `bail`: returning a string array of visible option ids
   * reorders/filters the set (synthetic options are rejected).
   */
  'policy:choice-filter': { prompt?: string; options: ChoiceView[] };
}

/** Union of every catalogued event name. */
export type RuntimeEventName = keyof RuntimeEventPayloads & string;

/** The catalogued events that are dispatched as policies (via `bail`). */
export type RuntimePolicyName = 'policy:advance' | 'policy:skip-line' | 'policy:choice-filter';

/**
 * The short-circuit value each policy may return; `undefined` means "no
 * opinion, keep the default behavior". See the policy docs for the exact
 * verdict semantics per event.
 */
export interface RuntimePolicyResults {
  'policy:advance': boolean;
  'policy:skip-line': boolean;
  'policy:choice-filter': string[];
}
