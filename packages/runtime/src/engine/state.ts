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

/** Work that blocks the run until the presenter or clock settles it. */
export type Pending = PendingSay | PendingChoice | PendingWait;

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
