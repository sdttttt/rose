/**
 * Minimal zero-dependency schema builder for plugin boundaries.
 *
 * Schemas describe JSON shapes at plugin edges — command arguments at
 * compile time and `collectSaveData` payloads at restore time. They are
 * plain validators with a phantom type parameter, so handler code still
 * infers concrete argument types without any runtime cost:
 *
 * ```ts
 * const argsSchema = schema.object({
 *   asset: schema.string({ minLength: 1 }),
 *   fadeMs: schema.optional(schema.number({ min: 0 })),
 * });
 * type Args = InferSchema<typeof argsSchema>; // { asset: string; fadeMs?: number }
 * ```
 *
 * Deliberately not a general-purpose validation library: no transforms, no
 * recursion, no async. Anything richer belongs in a plugin.
 */

export interface SchemaIssue {
  /** Location inside the validated value; empty array means the root. */
  path: Array<string | number>;
  message: string;
}

/**
 * A validator for values of type `A`. The type parameter is a phantom: it
 * exists purely for inference at call sites; nothing reads it at runtime.
 */
export interface Schema<A> {
  __validate(value: unknown, path: Array<string | number>, issues: SchemaIssue[]): void;
  readonly __type?: A;
}

/** Infers the value type a schema validates. */
export type InferSchema<S> = S extends Schema<infer T> ? T : never;

/** Brand for `schema.optional` fields so object inference can drop the key. */
interface OptionalBrand {
  readonly __optional: true;
}

export interface OptionalSchema<A> extends Schema<A | undefined>, OptionalBrand {}

type IsOptional<S> = S extends OptionalSchema<infer _T> ? true : false;

type RequiredFields<M> = {
  [K in keyof M as IsOptional<M[K]> extends true ? never : K]: InferSchema<M[K]>;
};
type OptionalFields<M> = {
  [K in keyof M as IsOptional<M[K]> extends true ? K : never]?: InferSchema<M[K]>;
};

export type InferObject<M> = RequiredFields<M> & OptionalFields<M>;

export interface SchemaStringOptions {
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
}

export interface SchemaNumberOptions {
  min?: number;
  max?: number;
  integer?: boolean;
}

export interface SchemaArrayOptions {
  minLength?: number;
  maxLength?: number;
}

export interface SchemaObjectOptions {
  /**
   * Unknown keys are validation issues by default so author typos surface
   * at compile time. Pass `true` for payloads that must stay forward
   * compatible across versions (save data, for example) — the runtime's
   * "ignore unknown fields" policy then applies as usual.
   */
  allowUnknownFields?: boolean;
}

/** Human-readable location for error messages; `value` at the root. */
function formatPath(path: Array<string | number>): string {
  let label = '';
  for (const segment of path) {
    label += typeof segment === 'number' ? `[${segment}]` : (label === '' ? '' : '.') + segment;
  }
  return label === '' ? 'value' : label;
}

function makeSchema<A>(
  validate: (value: unknown, path: Array<string | number>, issues: SchemaIssue[]) => void,
): Schema<A> {
  return { __validate: validate };
}

export const schema = {
  string(options: SchemaStringOptions = {}): Schema<string> {
    return makeSchema((value, path, issues) => {
      const label = formatPath(path);
      if (typeof value !== 'string') {
        issues.push({ path, message: `${label} must be a string` });
        return;
      }
      if (options.minLength !== undefined && value.length < options.minLength) {
        issues.push({
          path,
          message: `${label} must be at least ${options.minLength} character(s)`,
        });
      }
      if (options.maxLength !== undefined && value.length > options.maxLength) {
        issues.push({
          path,
          message: `${label} must be at most ${options.maxLength} character(s)`,
        });
      }
      if (options.pattern !== undefined && !options.pattern.test(value)) {
        issues.push({ path, message: `${label} must match ${String(options.pattern)}` });
      }
    });
  },

  number(options: SchemaNumberOptions = {}): Schema<number> {
    return makeSchema((value, path, issues) => {
      const label = formatPath(path);
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        issues.push({ path, message: `${label} must be a finite number` });
        return;
      }
      if (options.integer && !Number.isInteger(value)) {
        issues.push({ path, message: `${label} must be an integer` });
      }
      if (options.min !== undefined && value < options.min) {
        issues.push({ path, message: `${label} must be at least ${options.min}` });
      }
      if (options.max !== undefined && value > options.max) {
        issues.push({ path, message: `${label} must be at most ${options.max}` });
      }
    });
  },

  boolean(): Schema<boolean> {
    return makeSchema((value, path, issues) => {
      if (typeof value !== 'boolean') {
        issues.push({ path, message: `${formatPath(path)} must be a boolean` });
      }
    });
  },

  stringUnion<const V extends readonly string[]>(values: V): Schema<V[number]> {
    return makeSchema((value, path, issues) => {
      if (typeof value !== 'string' || !values.includes(value)) {
        issues.push({
          path,
          message: `${formatPath(path)} must be one of: ${values.join(', ')}`,
        });
      }
    });
  },

  array<A>(items: Schema<A>, options: SchemaArrayOptions = {}): Schema<A[]> {
    return makeSchema((value, path, issues) => {
      const label = formatPath(path);
      if (!Array.isArray(value)) {
        issues.push({ path, message: `${label} must be an array` });
        return;
      }
      if (options.minLength !== undefined && value.length < options.minLength) {
        issues.push({
          path,
          message: `${label} must contain at least ${options.minLength} item(s)`,
        });
      }
      if (options.maxLength !== undefined && value.length > options.maxLength) {
        issues.push({
          path,
          message: `${label} must contain at most ${options.maxLength} item(s)`,
        });
      }
      for (let index = 0; index < value.length; index += 1) {
        items.__validate(value[index], [...path, index], issues);
      }
    });
  },

  object<M extends Record<string, Schema<unknown>>>(
    fields: M,
    options: SchemaObjectOptions = {},
  ): Schema<InferObject<M>> {
    return makeSchema((value, path, issues) => {
      const label = formatPath(path);
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        issues.push({ path, message: `${label} must be an object` });
        return;
      }
      const record = value as Record<string, unknown>;
      for (const [key, field] of Object.entries(fields)) {
        const fieldPath = [...path, key];
        if (record[key] === undefined) {
          if ((field as OptionalSchema<unknown>).__optional) continue;
          issues.push({ path: fieldPath, message: `${key} is required` });
          continue;
        }
        field.__validate(record[key], fieldPath, issues);
      }
      if (!options.allowUnknownFields) {
        for (const key of Object.keys(record)) {
          if (!(key in fields)) {
            issues.push({
              path: [...path, key],
              message: `${formatPath([...path, key])} is not a known field`,
            });
          }
        }
      }
    });
  },

  optional<A>(inner: Schema<A>): OptionalSchema<A> {
    // The optional brand must exist at runtime: object validation checks it
    // to skip missing keys.
    return {
      __optional: true,
      __validate: (value, path, issues) => {
        if (value === undefined) return;
        inner.__validate(value, path, issues);
      },
    };
  },
};

/** Validates a value; an empty result means valid. */
export function validateSchema<A>(target: Schema<A>, value: unknown): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  target.__validate(value, [], issues);
  return issues;
}
