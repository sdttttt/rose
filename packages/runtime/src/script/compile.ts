/**
 * Story compiler.
 *
 * The compiler validates authoring input, flattens nested control flow into a
 * single instruction array per scene, resolves jump/call targets, and records
 * a fingerprint for save compatibility checks.
 */

import { cloneJson, validateSchema, type CommandArgReport, type JsonValue } from '@rose/plugin-sdk';
import type {
  AssetManifest,
  CharacterDef,
  ChoiceOptionSource,
  CompileOptions,
  Expr,
  SceneSource,
  SourceCommand,
  StorySource,
  Target,
} from './source';
import type {
  CompiledChoiceOption,
  CompiledInstruction,
  CompiledScene,
  CompiledStory,
  Diagnostic,
  ResolvedTarget,
} from './ir';
import { StoryCompileError } from './ir';

// Audio commands are compiled to generic `command` instructions and handled by the audio plugin.
const BUILTIN_COMMANDS = new Set(['audio.bgm', 'audio.se', 'audio.voice', 'audio.stop']);

// Reject names that could interfere with object prototypes when used as variables.
const RESERVED_VARIABLES = new Set(['__proto__', 'prototype', 'constructor']);

type TargetRef = { kind: 'scene'; scene: string } | { kind: 'label'; scene: string; label: string };

// Jump targets are emitted with a placeholder and patched after all scenes are built.
interface TargetFixup {
  instruction: { target: ResolvedTarget };
  ref: TargetRef;
  sceneId: string;
  path: Array<string | number>;
}

interface SceneBuild {
  id: string;
  title?: string;
  instructions: CompiledInstruction[];
  labels: Record<string, number>;
  fixups: TargetFixup[];
}

interface CompileInternalResult {
  story: CompiledStory | null;
  diagnostics: Diagnostic[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidVariableName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !RESERVED_VARIABLES.has(name);
}

/** Serializes with sorted keys so logically equal sources get equal fingerprints. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).toSorted();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

/** FNV-1a hash used only to warn when a save was made with a different story. */
function fingerprint(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function cloneCharacters(source: Record<string, unknown>): Record<string, CharacterDef> {
  const result: Record<string, CharacterDef> = {};
  for (const [id, value] of Object.entries(source)) {
    if (!isRecord(value) || typeof value.name !== 'string') continue;
    result[id] = {
      name: value.name,
      ...(typeof value.color === 'string' ? { color: value.color } : {}),
    };
  }
  return result;
}

/**
 * Compiles a story source and throws `StoryCompileError` if any error
 * diagnostics are produced. Use `checkStory` when you only want diagnostics.
 */
export function compileStory(source: StorySource, options: CompileOptions = {}): CompiledStory {
  const result = compileInternal(source, options);
  const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  if (errors.length > 0 || !result.story) {
    throw new StoryCompileError(result.diagnostics);
  }
  return result.story;
}

/** Runs the same checks without throwing, for editor/tooling use. */
export function checkStory(source: StorySource, options: CompileOptions = {}): Diagnostic[] {
  return compileInternal(source, options).diagnostics;
}

function compileInternal(source: StorySource, options: CompileOptions): CompileInternalResult {
  const diagnostics: Diagnostic[] = [];
  const customCommands = new Set(options.customCommands ?? []);
  const usedChoiceIds = new Set<string>();

  // Diagnostics are collected instead of thrown so tooling can report all problems at once.
  const report = (
    code: string,
    message: string,
    severity: 'error' | 'warning' = 'error',
    sceneId?: string,
    path?: Array<string | number>,
  ): void => {
    diagnostics.push({
      code,
      severity,
      message,
      ...(sceneId === undefined ? {} : { sceneId }),
      ...(path === undefined ? {} : { path }),
    });
  };

  const checkExpr = (expr: Expr, sceneId: string, path: Array<string | number>): void => {
    if (!isRecord(expr)) {
      report('E_EXPR', 'Expression must be an object.', 'error', sceneId, path);
      return;
    }
    const kind = expr.kind;
    if (kind === 'lit') {
      const value = (expr as { value?: unknown }).value;
      if (
        value !== null &&
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'boolean'
      ) {
        report('E_EXPR', 'Literal expression has an unsupported value.', 'error', sceneId, path);
      }
      return;
    }
    if (kind === 'var') {
      const name = (expr as { name?: unknown }).name;
      if (typeof name !== 'string' || !isValidVariableName(name)) {
        report('E_VARIABLE', `Invalid variable name: ${String(name)}`, 'error', sceneId, path);
      }
      return;
    }
    if (kind === 'unary') {
      const unary = expr as { op?: unknown; expr?: Expr };
      if (unary.op !== '!' && unary.op !== '-') {
        report('E_EXPR', `Unknown unary operator: ${String(unary.op)}`, 'error', sceneId, path);
      }
      if (unary.expr) checkExpr(unary.expr, sceneId, [...path, 'expr']);
      else report('E_EXPR', 'Unary expression is missing operand.', 'error', sceneId, path);
      return;
    }
    if (kind === 'binary') {
      const binary = expr as { op?: unknown; left?: Expr; right?: Expr };
      const operators = new Set([
        '+',
        '-',
        '*',
        '/',
        '%',
        '==',
        '!=',
        '<',
        '<=',
        '>',
        '>=',
        '&&',
        '||',
      ]);
      if (typeof binary.op !== 'string' || !operators.has(binary.op)) {
        report('E_EXPR', `Unknown binary operator: ${String(binary.op)}`, 'error', sceneId, path);
      }
      if (binary.left) checkExpr(binary.left, sceneId, [...path, 'left']);
      else report('E_EXPR', 'Binary expression is missing left operand.', 'error', sceneId, path);
      if (binary.right) checkExpr(binary.right, sceneId, [...path, 'right']);
      else report('E_EXPR', 'Binary expression is missing right operand.', 'error', sceneId, path);
      return;
    }
    report('E_EXPR', `Unknown expression kind: ${String(kind)}`, 'error', sceneId, path);
  };

  if (!isRecord(source)) {
    report('E_SOURCE', 'Story source must be an object.');
    return { story: null, diagnostics };
  }
  if (source.format !== 'lp-story-source') {
    report('E_FORMAT', 'Story source format must be "lp-story-source".');
  }
  if (typeof source.id !== 'string' || source.id.trim() === '') {
    report('E_STORY_ID', 'Story id must be a non-empty string.');
  }
  if (typeof source.title !== 'string' || source.title.trim() === '') {
    report('E_STORY_TITLE', 'Story title must be a non-empty string.');
  }
  if (typeof source.version !== 'number' || !Number.isFinite(source.version)) {
    report('E_STORY_VERSION', 'Story version must be a finite number.');
  }

  const design = source.design ?? { width: 1920, height: 1080 };
  if (
    typeof design.width !== 'number' ||
    typeof design.height !== 'number' ||
    !(design.width > 0) ||
    !(design.height > 0)
  ) {
    report('E_DESIGN', 'Story design must have positive width and height.');
  }

  const scenes = isRecord(source.scenes) ? source.scenes : {};
  const sceneIds = Object.keys(scenes);
  if (sceneIds.length === 0) report('E_SCENES', 'Story must contain at least one scene.');
  if (typeof source.entry !== 'string' || !sceneIds.includes(source.entry)) {
    report('E_ENTRY', `Entry scene is missing: ${String(source.entry)}`);
  }

  const characters = isRecord(source.characters) ? source.characters : {};
  const assets: AssetManifest = {
    ...(isRecord(source.assets?.images) ? { images: source.assets.images } : {}),
    ...(isRecord(source.assets?.audio) ? { audio: source.assets.audio } : {}),
  };

  const checkAsset = (
    kind: 'images' | 'audio',
    assetId: unknown,
    sceneId: string,
    path: Array<string | number>,
  ): void => {
    if (typeof assetId !== 'string' || assetId.trim() === '') {
      report('E_ASSET', 'Asset id must be a non-empty string.', 'error', sceneId, path);
      return;
    }
    const manifest = assets[kind];
    if (manifest && !(assetId in manifest)) {
      report('E_ASSET', `Unknown ${kind} asset: ${assetId}`, 'error', sceneId, path);
    }
  };

  /** Converts a target string into a scene/label reference for later resolution. */
  const parseTarget = (
    target: Target,
    currentScene: string,
    sceneId: string,
    path: Array<string | number>,
  ): TargetRef | null => {
    if (typeof target !== 'string' || target.trim() === '') {
      report('E_TARGET', 'Target must be a non-empty string.', 'error', sceneId, path);
      return null;
    }
    if (target.startsWith('#')) {
      const label = target.slice(1);
      if (!label) {
        report('E_TARGET', 'Target label must not be empty.', 'error', sceneId, path);
        return null;
      }
      return { kind: 'label', scene: currentScene, label };
    }
    const hash = target.indexOf('#');
    if (hash >= 0) {
      const scene = target.slice(0, hash);
      const label = target.slice(hash + 1);
      if (!scene || !label) {
        report('E_TARGET', `Malformed target: ${target}`, 'error', sceneId, path);
        return null;
      }
      return { kind: 'label', scene, label };
    }
    return { kind: 'scene', scene: target };
  };

  const builds: SceneBuild[] = [];

  // Build every scene independently, then resolve cross-scene targets below.
  for (const sceneId of sceneIds) {
    const sceneValue = scenes[sceneId];
    if (!isRecord(sceneValue)) {
      report('E_SCENE', `Scene ${sceneId} must be an object.`, 'error', sceneId);
      continue;
    }
    const scene = sceneValue as unknown as SceneSource;
    const instructions: CompiledInstruction[] = [];
    const labels: Record<string, number> = {};
    const fixups: TargetFixup[] = [];
    const labelsByPc = new Map<string, number>();

    const emit = <T extends CompiledInstruction>(instruction: T): T => {
      instructions.push(instruction);
      return instruction;
    };

    const emitCommands = (commands: SourceCommand[], path: Array<string | number>): void => {
      if (!Array.isArray(commands)) {
        report('E_COMMANDS', 'Commands must be an array.', 'error', sceneId, path);
        return;
      }
      commands.forEach((command, index) => {
        emitCommand(command, [...path, index]);
      });
    };

    const emitCommand = (command: SourceCommand, path: Array<string | number>): void => {
      if (!isRecord(command)) {
        report('E_COMMAND', 'Command must be an object.', 'error', sceneId, path);
        return;
      }
      const op = command.op;
      switch (op) {
        case 'label': {
          const name = command.name;
          if (typeof name !== 'string' || name.trim() === '') {
            report('E_LABEL', 'Label name must be a non-empty string.', 'error', sceneId, path);
            return;
          }
          if (labelsByPc.has(name)) {
            report('E_DUP_LABEL', `Duplicate label: ${name}`, 'error', sceneId, path);
            return;
          }
          labelsByPc.set(name, instructions.length);
          labels[name] = instructions.length;
          return;
        }
        case 'say': {
          if (typeof command.text !== 'string') {
            report('E_SAY', 'Say text must be a string.', 'error', sceneId, path);
          }
          if (command.speaker !== undefined) {
            if (typeof command.speaker !== 'string' || command.speaker.trim() === '') {
              report('E_SAY', 'Speaker must be a non-empty string.', 'error', sceneId, path);
            } else if (!(command.speaker in characters)) {
              report(
                'W_UNKNOWN_SPEAKER',
                `Speaker is not declared in characters: ${command.speaker}`,
                'warning',
                sceneId,
                path,
              );
            }
          }
          if (command.voice !== undefined) {
            checkAsset('audio', command.voice, sceneId, [...path, 'voice']);
          }
          emit({
            op: 'say',
            ...(command.speaker === undefined ? {} : { speaker: command.speaker }),
            text: command.text,
            ...(command.voice === undefined ? {} : { voice: command.voice }),
          });
          return;
        }
        case 'bg': {
          checkAsset('images', command.asset, sceneId, [...path, 'asset']);
          emit({
            op: 'bg',
            asset: command.asset,
            ...(command.transition === undefined ? {} : { transition: command.transition }),
          });
          return;
        }
        case 'show': {
          if (typeof command.slot !== 'string' || command.slot.trim() === '') {
            report('E_SHOW', 'Character slot must be a non-empty string.', 'error', sceneId, path);
          }
          checkAsset('images', command.asset, sceneId, [...path, 'asset']);
          emit({
            op: 'show',
            slot: command.slot,
            asset: command.asset,
            ...(command.at === undefined ? {} : { at: command.at }),
            ...(command.transition === undefined ? {} : { transition: command.transition }),
          });
          return;
        }
        case 'hide': {
          if (typeof command.slot !== 'string' || command.slot.trim() === '') {
            report('E_HIDE', 'Character slot must be a non-empty string.', 'error', sceneId, path);
          }
          emit({
            op: 'hide',
            slot: command.slot,
            ...(command.transition === undefined ? {} : { transition: command.transition }),
          });
          return;
        }
        case 'wait': {
          if (typeof command.ms !== 'number' || !Number.isFinite(command.ms) || command.ms < 0) {
            report(
              'E_WAIT',
              'Wait duration must be a non-negative number.',
              'error',
              sceneId,
              path,
            );
          }
          emit({ op: 'wait', ms: command.ms });
          return;
        }
        case 'set': {
          if (typeof command.variable !== 'string' || !isValidVariableName(command.variable)) {
            report(
              'E_VARIABLE',
              `Invalid variable name: ${String(command.variable)}`,
              'error',
              sceneId,
              path,
            );
          }
          checkExpr(command.value, sceneId, [...path, 'value']);
          emit({ op: 'set', variable: command.variable, value: command.value });
          return;
        }
        case 'if': {
          checkExpr(command.cond, sceneId, [...path, 'cond']);
          // Layout: branch | then-body | jump-over-else | else-body.
          // The two targets are patched once the block length is known.
          const branch = emit({
            op: 'branch',
            cond: command.cond,
            elseTarget: { scene: sceneId, pc: 0 },
          });
          emitCommands(command.then, [...path, 'then']);
          const jump = emit({ op: 'jump', target: { scene: sceneId, pc: 0 } });
          const elseStart = instructions.length;
          if (command.else) emitCommands(command.else, [...path, 'else']);
          const after = instructions.length;
          branch.elseTarget = { scene: sceneId, pc: command.else ? elseStart : after };
          jump.target = { scene: sceneId, pc: after };
          return;
        }
        case 'choice': {
          if (!Array.isArray(command.options) || command.options.length === 0) {
            report('E_CHOICE', 'Choice must contain at least one option.', 'error', sceneId, path);
            emit({ op: 'end' });
            return;
          }
          // Option bodies are inlined right after the choice instruction.
          // Each body ends with a jump to endPc so control never falls through.
          const choicePc = instructions.length;
          const choice = emit({
            op: 'choice',
            ...(command.prompt === undefined ? {} : { prompt: command.prompt }),
            endPc: 0,
            options: [] as CompiledChoiceOption[],
          });
          const jumps: Array<{ op: 'jump'; target: ResolvedTarget }> = [];
          command.options.forEach((option: ChoiceOptionSource, index) => {
            const optionPath = [...path, 'options', index];
            if (!isRecord(option)) {
              report('E_CHOICE', 'Choice option must be an object.', 'error', sceneId, optionPath);
              return;
            }
            if (typeof option.text !== 'string' || option.text.trim() === '') {
              report(
                'E_CHOICE',
                'Choice option text must be non-empty.',
                'error',
                sceneId,
                optionPath,
              );
            }
            if (
              option.id !== undefined &&
              (typeof option.id !== 'string' || option.id.trim() === '')
            ) {
              report(
                'E_CHOICE',
                'Choice option id must be a non-empty string.',
                'error',
                sceneId,
                optionPath,
              );
            }
            const id = option.id ?? `${sceneId}:${choicePc}:${index}`;
            if (usedChoiceIds.has(id)) {
              report(
                'E_DUP_CHOICE_ID',
                `Duplicate choice option id: ${id}`,
                'error',
                sceneId,
                optionPath,
              );
            }
            usedChoiceIds.add(id);
            if (option.if) checkExpr(option.if, sceneId, [...optionPath, 'if']);
            const target: ResolvedTarget = { scene: sceneId, pc: instructions.length };
            choice.options.push({
              id,
              text: option.text,
              ...(option.if === undefined ? {} : { when: option.if }),
              once: option.once ?? false,
              target,
            });
            emitCommands(option.body ?? [], [...optionPath, 'body']);
            jumps.push(emit({ op: 'jump', target: { scene: sceneId, pc: 0 } }));
          });
          const endPc = instructions.length;
          choice.endPc = endPc;
          for (const jump of jumps) jump.target = { scene: sceneId, pc: endPc };
          return;
        }
        case 'jump':
        case 'call': {
          // Targets may point at scenes or labels in other scenes, so resolution is deferred.
          const ref = parseTarget(command.to, sceneId, sceneId, [...path, 'to']);
          if (!ref) return;
          if (ref.kind === 'label' && ref.scene === sceneId) {
            // same-scene labels are resolved below with the other fixups
          }
          if (op === 'jump') {
            const instruction = emit({ op: 'jump', target: { scene: '', pc: 0 } });
            fixups.push({ instruction, ref, sceneId, path: [...path, 'to'] });
          } else {
            const instruction = emit({ op: 'call', target: { scene: '', pc: 0 } });
            fixups.push({ instruction, ref, sceneId, path: [...path, 'to'] });
          }
          return;
        }
        case 'return':
          emit({ op: 'return' });
          return;
        case 'end':
          emit({ op: 'end' });
          return;
        case 'fade': {
          if (command.to !== 'cover' && command.to !== 'clear') {
            report('E_FADE', 'Fade target must be "cover" or "clear".', 'error', sceneId, path);
          }
          if (
            command.durationMs !== undefined &&
            (typeof command.durationMs !== 'number' ||
              !Number.isFinite(command.durationMs) ||
              command.durationMs < 0)
          ) {
            report(
              'E_FADE',
              'Fade duration must be a non-negative number.',
              'error',
              sceneId,
              path,
            );
          }
          emit({
            op: 'fade',
            to: command.to,
            ...(command.color === undefined ? {} : { color: command.color }),
            ...(command.durationMs === undefined ? {} : { durationMs: command.durationMs }),
          });
          return;
        }
        case 'audio.bgm': {
          checkAsset('audio', command.asset, sceneId, [...path, 'asset']);
          emit({
            op: 'command',
            name: 'audio.bgm',
            args: {
              asset: command.asset,
              ...(command.fadeMs === undefined ? {} : { fadeMs: command.fadeMs }),
              ...(command.loop === undefined ? {} : { loop: command.loop }),
            },
          });
          return;
        }
        case 'audio.se': {
          checkAsset('audio', command.asset, sceneId, [...path, 'asset']);
          emit({
            op: 'command',
            name: 'audio.se',
            args: {
              asset: command.asset,
              ...(command.volume === undefined ? {} : { volume: command.volume }),
            },
          });
          return;
        }
        case 'audio.voice': {
          checkAsset('audio', command.asset, sceneId, [...path, 'asset']);
          emit({ op: 'command', name: 'audio.voice', args: { asset: command.asset } });
          return;
        }
        case 'audio.stop': {
          emit({
            op: 'command',
            name: 'audio.stop',
            args: {
              channel: command.channel,
              ...(command.fadeMs === undefined ? {} : { fadeMs: command.fadeMs }),
            },
          });
          return;
        }
        case 'command': {
          if (typeof command.name !== 'string' || command.name.trim() === '') {
            report('E_COMMAND', 'Plugin command name must be non-empty.', 'error', sceneId, path);
          } else {
            if (!BUILTIN_COMMANDS.has(command.name) && !customCommands.has(command.name)) {
              const severity = options.allowUnknownCommands ? 'warning' : 'error';
              report(
                options.allowUnknownCommands ? 'W_UNKNOWN_COMMAND' : 'E_UNKNOWN_COMMAND',
                `Unknown plugin command: ${command.name}`,
                severity,
                sceneId,
                path,
              );
            }
            const metadata = options.commandMetadata?.[command.name];
            if (metadata?.validateArgs) {
              const rawArgs: unknown = command.args ?? null;
              const validate: CommandArgReport = (message, reportOptions) => {
                const argsPath: Array<string | number> = [
                  ...path,
                  'args',
                  ...(reportOptions?.path ?? []),
                ];
                report(
                  'E_COMMAND_ARGS',
                  `${command.name}: ${message}`,
                  reportOptions?.severity ?? 'error',
                  sceneId,
                  argsPath,
                );
              };
              metadata.validateArgs(
                (typeof rawArgs === 'object' || rawArgs === null ? rawArgs : null) as JsonValue,
                validate,
              );
            }
            if (metadata?.schema) {
              const rawArgs: unknown = command.args ?? null;
              for (const issue of validateSchema(
                metadata.schema,
                typeof rawArgs === 'object' || rawArgs === null ? rawArgs : null,
              )) {
                report('E_COMMAND_ARGS', `${command.name}: ${issue.message}`, 'error', sceneId, [
                  ...path,
                  'args',
                  ...issue.path,
                ]);
              }
            }
          }
          emit({ op: 'command', name: command.name, args: command.args ?? null });
          return;
        }
        default: {
          report('E_COMMAND', `Unknown command op: ${String(op)}`, 'error', sceneId, path);
        }
      }
    };

    emitCommands(scene.commands, ['scenes', sceneId, 'commands']);
    builds.push({
      id: sceneId,
      ...(scene.title === undefined ? {} : { title: scene.title }),
      instructions,
      labels,
      fixups,
    });
  }

  const sceneMap: Record<string, CompiledScene> = {};
  for (const build of builds) {
    sceneMap[build.id] = {
      id: build.id,
      ...(build.title === undefined ? {} : { title: build.title }),
      instructions: build.instructions,
      labels: build.labels,
    };
  }

  const labelLookup = new Map<string, Record<string, number>>();
  for (const build of builds) labelLookup.set(build.id, build.labels);

  // Second pass: every scene now exists, so cross-scene labels can be resolved.
  for (const build of builds) {
    for (const fixup of build.fixups) {
      const ref = fixup.ref;
      if (ref.kind === 'scene') {
        if (!sceneMap[ref.scene]) {
          report(
            'E_UNRESOLVED_TARGET',
            `Unknown scene: ${ref.scene}`,
            'error',
            build.id,
            fixup.path,
          );
          continue;
        }
        fixup.instruction.target = { scene: ref.scene, pc: 0 };
        continue;
      }
      if (!sceneMap[ref.scene]) {
        report('E_UNRESOLVED_TARGET', `Unknown scene: ${ref.scene}`, 'error', build.id, fixup.path);
        continue;
      }
      const labels = labelLookup.get(ref.scene);
      const pc = labels?.[ref.label];
      if (pc === undefined) {
        report(
          'E_UNRESOLVED_TARGET',
          `Unknown label: ${ref.label} in scene ${ref.scene}`,
          'error',
          build.id,
          fixup.path,
        );
        continue;
      }
      fixup.instruction.target = { scene: ref.scene, pc };
    }
  }

  for (const sceneId of Object.keys(sceneMap)) {
    const scene = sceneMap[sceneId];
    if (!scene) continue;
    for (const [label, pc] of Object.entries(scene.labels)) {
      if (pc < 0 || pc > scene.instructions.length) {
        report('E_LABEL', `Label ${label} has an invalid position.`, 'error', sceneId);
      }
    }
  }

  const story: CompiledStory = {
    format: 'lp-story-ir/1',
    id: source.id,
    version: source.version,
    // The fingerprint covers the whole source, including assets and metadata.
    fingerprint: fingerprint(stableStringify(source)),
    title: source.title,
    design,
    entry: source.entry,
    variables: cloneJson(source.variables ?? {}),
    characters: cloneCharacters(characters),
    assets: cloneJson(assets as JsonValue) as unknown as AssetManifest,
    scenes: sceneMap,
  };

  return {
    story,
    diagnostics,
  };
}
