/**
 * Compiled story IR.
 *
 * A compiled scene is a flat instruction array. `pc` is simply the index into
 * that array; labels only record positions and never emit instructions.
 */

import type { AssetManifest, CharacterDef, Expr, SceneSource, StorySource } from './source';
import type { JsonValue, TransitionSpec } from '@rose/plugin-sdk';

/** Fully resolved jump destination. */
export interface ResolvedTarget {
  scene: string;
  pc: number;
}

export interface CompiledChoiceOption {
  id: string;
  text: string;
  /** Visibility expression, copied from `if`. */
  when?: Expr;
  once: boolean;
  target: ResolvedTarget;
}

/**
 * Runtime instructions. Logical blocks from the source are flattened:
 * - `if` becomes `branch` + `jump`;
 * - choice bodies are emitted inline after the `choice` instruction.
 */
export type CompiledInstruction =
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
  | { op: 'branch'; cond: Expr; elseTarget: ResolvedTarget }
  | { op: 'jump'; target: ResolvedTarget }
  | { op: 'call'; target: ResolvedTarget }
  | { op: 'return' }
  | { op: 'choice'; prompt?: string; endPc: number; options: CompiledChoiceOption[] }
  | { op: 'fade'; to: 'cover' | 'clear'; color?: string; durationMs?: number }
  | { op: 'end' }
  | { op: 'command'; name: string; args: unknown };

export interface CompiledScene {
  id: string;
  title?: string;
  instructions: CompiledInstruction[];
  labels: Record<string, number>;
}

export interface CompiledStory {
  format: 'lp-story-ir/1';
  id: string;
  version: number;
  /** FNV-1a hash of the source; used to warn about save compatibility. */
  fingerprint: string;
  title: string;
  design: { width: number; height: number };
  entry: string;
  variables: Record<string, JsonValue>;
  characters: Record<string, CharacterDef>;
  assets: AssetManifest;
  scenes: Record<string, CompiledScene>;
}

/** Compile-time message with a stable code and optional source path. */
export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  sceneId?: string;
  path?: Array<string | number>;
}

/** Thrown by `compileStory` when any error diagnostic is produced. */
export class StoryCompileError extends Error {
  readonly diagnostics: Diagnostic[];

  constructor(diagnostics: Diagnostic[]) {
    const errors = diagnostics.filter((d) => d.severity === 'error');
    super(errors.map((d) => `[${d.code}] ${d.message}`).join('\n'));
    this.name = 'StoryCompileError';
    this.diagnostics = diagnostics;
  }
}

/** The runtime accepts either source or an already compiled story. */
export type StoryInput = StorySource | CompiledStory;
export type SceneInput = SceneSource;
