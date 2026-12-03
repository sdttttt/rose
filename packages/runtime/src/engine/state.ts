import type { DialogueLine, JsonValue, PendingChoiceView } from '@rose/plugin-sdk';

export interface PendingSay {
  kind: 'say';
  line: DialogueLine;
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

export type Pending = PendingSay | PendingChoice | PendingWait;

export interface ExecutionState {
  sceneId: string;
  pc: number;
  callStack: Array<{ sceneId: string; pc: number }>;
  vars: Record<string, JsonValue>;
  usedChoices: string[];
  visitedScenes: Record<string, number>;
  pending: Pending | null;
  finished: boolean;
}
