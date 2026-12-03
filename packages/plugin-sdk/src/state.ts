import type { JsonValue } from './json';

export interface CharacterSnapshot {
  assetId: string;
  at: 'left' | 'center' | 'right' | number;
  scale?: number;
  flip?: boolean;
  z?: number;
}

export interface StageSnapshot {
  background: { assetId: string } | null;
  characters: Record<string, CharacterSnapshot | null>;
}

export interface AudioSnapshot {
  bgm: { assetId: string; positionMs: number; loop: boolean } | null;
}

export interface DialogueLine {
  speakerId?: string;
  speakerName?: string;
  speakerColor?: string;
  text: string;
  voice?: string;
}

export interface ChoiceView {
  id: string;
  text: string;
}

export type SayOutcome = 'advance' | 'auto' | 'skip' | 'abort';

export interface TransitionSpec {
  type: 'none' | 'fade' | 'dissolve';
  durationMs?: number;
  color?: string;
  wait?: boolean;
}

export interface CharacterOptions {
  at?: 'left' | 'center' | 'right' | number;
  scale?: number;
  flip?: boolean;
  z?: number;
  transition?: TransitionSpec;
}

export interface FadeOptions {
  durationMs?: number;
  color?: string;
}

export interface PendingChoiceView extends ChoiceView {
  target: { scene: string; pc: number };
}

export type PendingSnapshot =
  | { kind: 'say'; line: DialogueLine }
  | { kind: 'choice'; prompt?: string; options: PendingChoiceView[] }
  | { kind: 'wait'; remainingMs: number };

export interface ExecutionSnapshot {
  sceneId: string;
  pc: number;
  callStack: Array<{ sceneId: string; pc: number }>;
  vars: Record<string, JsonValue>;
  usedChoices: string[];
  visitedScenes: Record<string, number>;
  pending: PendingSnapshot | null;
  finished: boolean;
}

export interface SaveRecordV1 {
  format: 'lp-save';
  schemaVersion: 1;
  savedAt: number;
  story: { id: string; version: number; fingerprint: string; title: string };
  execution: ExecutionSnapshot;
  stage: StageSnapshot;
  audio: AudioSnapshot;
  pluginData?: Record<string, JsonValue>;
}

export interface SaveSlotInfo {
  slot: string;
  title: string;
  savedAt: number;
  sceneId?: string;
  auto: boolean;
}

export interface HistoryEntry {
  speaker?: string;
  text: string;
  at: number;
}

export interface GameSettings {
  textSpeed: number;
  autoDelayMs: number;
  masterVolume: number;
  bgmVolume: number;
  seVolume: number;
  voiceVolume: number;
  muted: boolean;
}

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  textSpeed: 36,
  autoDelayMs: 900,
  masterVolume: 0.85,
  bgmVolume: 0.55,
  seVolume: 0.8,
  voiceVolume: 1,
  muted: false,
};
