import type { AssetManifest, CharacterDef, Expr, SceneSource, StorySource } from './source';
import type { JsonValue, TransitionSpec } from '@rose/plugin-sdk';

export interface ResolvedTarget {
  scene: string;
  pc: number;
}

export interface CompiledChoiceOption {
  id: string;
  text: string;
  when?: Expr;
  once: boolean;
  target: ResolvedTarget;
}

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
  fingerprint: string;
  title: string;
  design: { width: number; height: number };
  entry: string;
  variables: Record<string, JsonValue>;
  characters: Record<string, CharacterDef>;
  assets: AssetManifest;
  scenes: Record<string, CompiledScene>;
}

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  sceneId?: string;
  path?: Array<string | number>;
}

export class StoryCompileError extends Error {
  readonly diagnostics: Diagnostic[];

  constructor(diagnostics: Diagnostic[]) {
    const errors = diagnostics.filter((d) => d.severity === 'error');
    super(errors.map((d) => `[${d.code}] ${d.message}`).join('\n'));
    this.name = 'StoryCompileError';
    this.diagnostics = diagnostics;
  }
}

export type StoryInput = StorySource | CompiledStory;
export type SceneInput = SceneSource;
