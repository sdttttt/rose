import type { TransitionSpec } from '@rose/plugin-sdk';

export type Target = string;

export interface CharacterDef {
  name: string;
  color?: string;
}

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

export type Expr =
  | { kind: 'lit'; value: string | number | boolean | null }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '!' | '-'; expr: Expr }
  | { kind: 'binary'; op: BinaryOp; left: Expr; right: Expr };

export interface ChoiceOptionSource {
  id?: string;
  text: string;
  if?: Expr;
  once?: boolean;
  body: SourceCommand[];
}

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
  format: 'lp-story-source';
  id: string;
  version: number;
  title: string;
  design?: { width: number; height: number };
  entry: string;
  variables?: Record<string, import('@rose/plugin-sdk').JsonValue>;
  characters?: Record<string, CharacterDef>;
  assets?: AssetManifest;
  scenes: Record<string, SceneSource>;
}

export interface CompileOptions {
  customCommands?: string[];
  allowUnknownCommands?: boolean;
}

export function defineStory<const S extends StorySource>(source: S): S {
  return source;
}
