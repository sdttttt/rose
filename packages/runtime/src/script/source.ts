/**
 * Author-facing story format.
 *
 * Stories are plain JSON/TypeScript objects. Nested `if` and `choice` blocks
 * are allowed here; `compileStory` flattens them into the runtime IR.
 */

import type { TransitionSpec } from '@rose/plugin-sdk';

/**
 * Jump target syntax:
 * - `scene` jumps to the first instruction of a scene;
 * - `scene#label` jumps to a label in another scene;
 * - `#label` jumps to a label in the current scene.
 */
export type Target = string;

export interface CharacterDef {
  name: string;
  color?: string;
}

/** Optional asset manifest used for compile-time reference checks. */
export interface AssetManifest {
  images?: Record<string, string>;
  audio?: Record<string, string>;
}

export type BinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | '&&'
  | '||';

/** Small expression language used by `set`, `if`, and conditional choices. */
export type Expr =
  | { kind: 'lit'; value: string | number | boolean | null }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '!' | '-'; expr: Expr }
  | { kind: 'binary'; op: BinaryOp; left: Expr; right: Expr };

export interface ChoiceOptionSource {
  /** Stable id used by `once` and save data. A generated id is used if omitted. */
  id?: string;
  text: string;
  /** Option is only shown while this expression is truthy. */
  if?: Expr;
  /** Hides the option after it has been selected once. */
  once?: boolean;
  body: SourceCommand[];
}

/**
 * One authoring command. Commands are intentionally data-only so entire
 * stories can be type-checked and compiled ahead of time.
 */
export type SourceCommand =
  | { op: 'say'; speaker?: string; text: string; voice?: string }
  | { op: 'bg'; asset: string; transition?: TransitionSpec }
  | {
      op: 'show';
      slot: string;
      asset: string;
      at?: 'left' | 'center' | 'right';
      transition?: TransitionSpec;
    }
  | { op: 'hide'; slot: string; transition?: TransitionSpec }
  | { op: 'wait'; ms: number }
  | { op: 'set'; variable: string; value: Expr }
  | { op: 'if'; cond: Expr; then: SourceCommand[]; else?: SourceCommand[] }
  | { op: 'choice'; prompt?: string; options: ChoiceOptionSource[] }
  | { op: 'jump'; to: Target }
  | { op: 'call'; to: Target }
  | { op: 'return' }
  | { op: 'label'; name: string }
  | { op: 'fade'; to: 'cover' | 'clear'; color?: string; durationMs?: number }
  | { op: 'end' }
  | { op: 'audio.bgm'; asset: string; fadeMs?: number; loop?: boolean }
  | { op: 'audio.se'; asset: string; volume?: number }
  | { op: 'audio.voice'; asset: string }
  | { op: 'audio.stop'; channel: 'bgm' | 'se' | 'voice'; fadeMs?: number }
  | { op: 'command'; name: string; args?: unknown };

export interface SceneSource {
  title?: string;
  commands: SourceCommand[];
}

export interface StorySource {
  /** Format marker checked by the compiler. */
  format: 'lp-story-source';
  id: string;
  version: number;
  title: string;
  /** Design resolution used by the stage. Defaults to 1920x1080. */
  design?: { width: number; height: number };
  /** Scene id used by `Runtime.start()` when no scene is passed. */
  entry: string;
  variables?: Record<string, import('@rose/plugin-sdk').JsonValue>;
  characters?: Record<string, CharacterDef>;
  assets?: AssetManifest;
  scenes: Record<string, SceneSource>;
}

export interface CompileOptions {
  /** Extra `command` names that plugins will handle at runtime. */
  customCommands?: string[];
  /** Downgrade unknown command names to warnings instead of errors. */
  allowUnknownCommands?: boolean;
}

/** Identity helper that keeps literal types and editor autocomplete for stories. */
export function defineStory<const S extends StorySource>(source: S): S {
  return source;
}
