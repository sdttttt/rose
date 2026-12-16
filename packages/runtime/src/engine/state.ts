/**
 * Internal interpreter state.
 *
 * `ExecutionState` must stay JSON-serializable: it is copied into save records
 * and restored later without replaying the story.
 */

import type { DialogueLine, JsonValue, PendingChoiceView } from '@rose/plugin-sdk';

export interface PendingSay {
  kind: 'say';
  line: DialogueLine;
  /** Restored lines are shown fully instead of replaying the typewriter. */
  instant: boolean;
  /**
   * False when a `policy:skip-line` verdict spared this line from skip mode;
   * decided once at creation and persisted so restores replay the same
   * presentation. Absent means skippable.
   */
  allowSkip?: boolean;
}

export interface PendingChoice {
  kind: 'choice';
  prompt?: string;
  options: PendingChoiceView[];
}

export interface PendingWait {
  kind: 'wait';
  remainingMs: number;
}

/** A parked plugin interaction; settling re-runs its registered handler. */
export interface PendingPluginInteraction {
  kind: 'plugin';
  /** The command name the interaction handler is registered under. */
  name: string;
  /** The instruction args (already JSON); delivered to the handler as-is. */
  data: JsonValue;
}

/** Work that blocks the run until the presenter or clock settles it. */
export type Pending = PendingSay | PendingChoice | PendingWait | PendingPluginInteraction;

export interface ExecutionState {
  sceneId: string;
  /** Program counter; always an index into the scene's instruction array. */
  pc: number;
  /** Return addresses for `call`/`return`. Cleared by cross-scene jumps. */
  callStack: Array<{ sceneId: string; pc: number }>;
  vars: Record<string, JsonValue>;
  /** Choice option ids already selected (used by `once` options). */
  usedChoices: string[];
  visitedScenes: Record<string, number>;
  pending: Pending | null;
  finished: boolean;
}
