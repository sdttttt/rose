/**
 * Shared data shapes for saves, presentation, and plugin services.
 *
 * Everything here is plain data. Stage and audio snapshots describe the final
 * semantic state only; DOM nodes, animation frames, and audio objects never
 * belong in a save record.
 */

import type { JsonValue } from './json';

/** One character on stage. `at` is a named slot or a percentage from the left. */
export interface CharacterSnapshot {
  assetId: string;
  at: 'left' | 'center' | 'right' | number;
  scale?: number;
  flip?: boolean;
  z?: number;
}

/** Semantic stage state used by saves and by instant restore. */
export interface StageSnapshot {
  background: { assetId: string } | null;
  characters: Record<string, CharacterSnapshot | null>;
  /**
   * Plugin-contributed visual state keyed by plugin id (see
   * `Plugin.collectStageState` / `applyStageState`). The core copies it
   * verbatim; each plugin applies its own slice after the stage snapshot
   * during a restore. Parsers must ignore unknown keys.
   */
  pluginStage?: Record<string, JsonValue>;
}

/** Background music state, including playback position for restore. */
export interface AudioSnapshot {
  bgm: { assetId: string; positionMs: number; loop: boolean } | null;
}

/** A line of dialogue ready for the presenter. */
export interface DialogueLine {
  speakerId?: string;
  speakerName?: string;
  speakerColor?: string;
  text: string;
  voice?: string;
}

/** A choice option shown to the player. */
export interface ChoiceView {
  id: string;
  text: string;
}

/** How a say request ended. `auto` and `skip` come from runtime modes. */
export type SayOutcome = 'advance' | 'auto' | 'skip' | 'abort';

/** Visual transition requested by the story. */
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

/** Choice option as stored inside a pending snapshot (target is resolved). */
export interface PendingChoiceView extends ChoiceView {
  target: { scene: string; pc: number };
}

/** Pending work that the presenter or clock must settle before the run continues. */
export type PendingSnapshot =
  | {
      kind: 'say';
      line: DialogueLine;
      /** False when a skip-line policy verdict spared this line; absent means skippable. */
      allowSkip?: boolean;
    }
  | { kind: 'choice'; prompt?: string; options: PendingChoiceView[] }
  | { kind: 'wait'; remainingMs: number }
  | {
      /**
       * A parked plugin interaction (a command registered with
       * `interact: true`). Settling re-runs the registered handler with
       * `data`; saves are allowed while it waits.
       */
      kind: 'plugin';
      name: string;
      data: JsonValue;
    };

/** Fully serializable interpreter state. */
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

/** Version 1 save format. Story metadata is kept for validation and UI lists. */
export interface SaveRecordV1 {
  format: 'lp-save';
  schemaVersion: 1;
  savedAt: number;
  story: { id: string; version: number; fingerprint: string; title: string };
  execution: ExecutionSnapshot;
  stage: StageSnapshot;
  audio: AudioSnapshot;
  /** Per-plugin state keyed by plugin id. Each entry should carry its own version. */
  pluginData?: Record<string, JsonValue>;
  /**
   * Host-level extras the core never reads or writes: screenshots/thumbnails,
   * chapter names, player notes, in-game clocks. Parsers must ignore unknown
   * fields, so this is additive and safe for older runtimes to skip.
   */
  meta?: Record<string, JsonValue>;
}

/** Summary shown in the save/load menu. */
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
