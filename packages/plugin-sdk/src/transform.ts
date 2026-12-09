/**
 * Text pipeline extension point.
 *
 * Transformers registered here rewrite a `DialogueLine` before it becomes
 * pending work. The runtime applies them in registration order inside the
 * `say` instruction, after the speaker lookup, before hooks see the line —
 * so `say:show` and the presenter, history, and saves all observe the
 * transformed text.
 *
 * Typical uses: `{var}` interpolation, translation lookup, ruby annotations,
 * and profanity filtering. Transformers run inside the interpreter step, so
 * they must be synchronous and cheap; heavy work belongs in plugin commands.
 */

import type { DialogueLine } from './state';

/** The scene context a line belongs to; fields are copied, not live. */
export interface TextTransformContext {
  readonly sceneId: string;
  /** Instruction index of the say inside the scene. */
  readonly pc: number;
  /** Story variables, read-only. */
  readonly vars: Readonly<Record<string, import('./json').JsonValue>>;
}

export type TextTransformer = (line: DialogueLine, context: TextTransformContext) => DialogueLine;

/** Ordered text transformer registry shared by plugins. */
export interface TextTransformRegistry {
  /**
   * Appends a transformer. The returned function removes it again. Running
   * order is registration order; re-registering moves nothing else.
   */
  register(transformer: TextTransformer): () => void;
}

/** Nothing outside the runtime kernel constructs the registry itself. */
export interface TextTransformRegistryImpl extends TextTransformRegistry {
  /** Applies every transformer in order; errors fall back to the input line. */
  apply(line: DialogueLine, context: TextTransformContext): DialogueLine;
  clear(): void;
}

export function createTextTransformRegistry(): TextTransformRegistryImpl {
  const transformers: TextTransformer[] = [];
  return {
    register(transformer) {
      transformers.push(transformer);
      return () => {
        const index = transformers.indexOf(transformer);
        if (index >= 0) transformers.splice(index, 1);
      };
    },
    apply(line, context) {
      let current = line;
      for (const transformer of transformers) {
        try {
          const next = transformer(current, context);
          // Ignore non-object returns so a sloppy transformer cannot wipe text.
          if (next && typeof next === 'object' && typeof next.text === 'string') {
            current = next;
          }
        } catch {
          // A failing transformer must never break the run; skip it.
        }
      }
      return current;
    },
    clear() {
      transformers.length = 0;
    },
  };
}
