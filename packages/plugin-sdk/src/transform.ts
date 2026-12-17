/**
 * Text pipeline extension point.
 *
 * Transformers registered here rewrite a `DialogueLine` before it becomes
 * pending work. The runtime applies them in registration order inside the
 * `say` instruction, after the speaker lookup, before hooks see the line —
 * so `say:show` and the presenter, history, and saves all observe the
 * transformed text.
 *
 * Two shapes exist:
 *
 * - `register(transformer)` is the classic append form: each transformer
 *   receives the line produced so far and returns the next one.
 * - `cascade(transformer)` is the onion form: the transformer wraps the rest
 *   of the pipeline through `next(line)`, so it can transform the line both
 *   before and after later transformers run, or short-circuit them by never
 *   calling `next`.
 *
 * Transformers run inside the interpreter step, so they must be synchronous
 * and cheap; heavy work belongs in plugin commands.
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

/**
 * Onion-style transformer. `next` runs the remaining pipeline on the given
 * line and returns its result; skipping `next` short-circuits every later
 * transformer for this line — use deliberately.
 */
export type TextCascadeTransformer = (
  line: DialogueLine,
  context: TextTransformContext,
  next: (line: DialogueLine) => DialogueLine,
) => DialogueLine;

/** Ordered text transformer registry shared by plugins. */
export interface TextTransformRegistry {
  /**
   * Appends a classic transformer. The returned function removes it again.
   * Running order is registration order; re-registering moves nothing else.
   */
  register(transformer: TextTransformer): () => void;
  /**
   * Appends an onion-style transformer. Registration order is onion order:
   * the first registered transformer is the outermost wrapper.
   */
  cascade(transformer: TextCascadeTransformer): () => void;
}

/** Nothing outside the runtime kernel constructs the registry itself. */
export interface TextTransformRegistryImpl extends TextTransformRegistry {
  /** Applies every transformer in order; errors fall back to the input line. */
  apply(line: DialogueLine, context: TextTransformContext): DialogueLine;
  clear(): void;
}

/**
 * True when the result of a transformer can safely replace the line. Guards
 * the legacy contract: a sloppy transformer cannot wipe the text.
 */
function isValidLine(value: unknown): value is DialogueLine {
  return (
    Boolean(value) && typeof value === 'object' && typeof (value as DialogueLine).text === 'string'
  );
}

export function createTextTransformRegistry(
  onError?: (error: unknown) => void,
): TextTransformRegistryImpl {
  const transformers: TextCascadeTransformer[] = [];

  /** Runs the pipeline from `index` onward on `current`. */
  const runFrom = (
    index: number,
    current: DialogueLine,
    context: TextTransformContext,
  ): DialogueLine => {
    if (index >= transformers.length) return current;
    const transformer = transformers[index]!;
    let result: DialogueLine;
    try {
      result = transformer(current, context, (line) => runFrom(index + 1, line, context));
    } catch (error) {
      // A failing transformer must never break the run; skip it and keep
      // the line it received so later transformers still see stable input.
      onError?.(error);
      return runFrom(index + 1, current, context);
    }
    if (isValidLine(result)) return result;
    // Non-line results are ignored: continue with the untransformed input.
    return runFrom(index + 1, current, context);
  };

  return {
    register(transformer) {
      return this.cascade((line, context, next) => {
        const result = transformer(line, context);
        // Legacy semantics: invalid results pass the original line onward.
        return next(isValidLine(result) ? result : line);
      });
    },
    cascade(transformer) {
      transformers.push(transformer);
      return () => {
        const index = transformers.indexOf(transformer);
        if (index >= 0) transformers.splice(index, 1);
      };
    },
    apply(line, context) {
      return runFrom(0, line, context);
    },
    clear() {
      transformers.length = 0;
    },
  };
}
