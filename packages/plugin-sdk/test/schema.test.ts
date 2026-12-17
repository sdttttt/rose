import { describe, expect, expectTypeOf, it } from 'vitest';
import { InferSchema, validateSchema, schema } from '../src/schema';
import type { SchemaIssue } from '../src/schema';

function messages(issues: SchemaIssue[]): string[] {
  return issues.map((issue) => issue.message);
}

describe('mini schema', () => {
  it('validates strings with length and pattern rules', () => {
    const s = schema.string({ minLength: 2, pattern: /^a/ });
    expect(validateSchema(s, 'abc')).toEqual([]);
    expect(messages(validateSchema(s, 3))).toEqual(['value must be a string']);
    // Independent rules all report: 'b' fails both length and pattern.
    expect(messages(validateSchema(s, 'b'))).toEqual([
      'value must be at least 2 character(s)',
      'value must match /^a/',
    ]);
    expect(messages(validateSchema(s, 'bc'))).toEqual(['value must match /^a/']);
  });

  it('validates numbers with range and integer rules', () => {
    const s = schema.number({ min: 0, max: 10, integer: true });
    expect(validateSchema(s, 5)).toEqual([]);
    expect(messages(validateSchema(s, 'x'))).toEqual(['value must be a finite number']);
    expect(messages(validateSchema(s, -1))).toEqual(['value must be at least 0']);
    expect(messages(validateSchema(s, 11))).toEqual(['value must be at most 10']);
    expect(messages(validateSchema(s, 1.5))).toEqual(['value must be an integer']);
    expect(validateSchema(s, Number.NaN)).toHaveLength(1);
  });

  it('validates unions, booleans, and arrays with indexed paths', () => {
    const channel = schema.stringUnion(['bgm', 'se'] as const);
    expect(validateSchema(channel, 'bgm')).toEqual([]);
    expect(messages(validateSchema(channel, 'voice'))).toEqual(['value must be one of: bgm, se']);
    expect(messages(validateSchema(schema.boolean(), 'yes'))).toEqual(['value must be a boolean']);

    const list = schema.array(schema.number(), { maxLength: 2 });
    expect(validateSchema(list, [1, 2])).toEqual([]);
    // Length rule and per-item rule report independently.
    const issues = validateSchema(list, [1, 'x', 3]);
    expect(issues.map((issue) => issue.path)).toEqual([[], [1]]);
    expect(messages(validateSchema(list, [1, 2, 3]))).toEqual([
      'value must contain at most 2 item(s)',
    ]);
  });

  it('validates objects with required, optional, and unknown fields', () => {
    const s = schema.object({
      asset: schema.string({ minLength: 1 }),
      fadeMs: schema.optional(schema.number({ min: 0 })),
    });
    expect(validateSchema(s, { asset: 'a' })).toEqual([]);
    expect(validateSchema(s, { asset: 'a', fadeMs: 300 })).toEqual([]);
    // Missing required field vs missing optional field.
    expect(messages(validateSchema(s, {}))).toEqual(['asset is required']);
    // Unknown fields are issues by default (typo protection).
    const unknown = validateSchema(s, { asset: 'a', fadeMS: 300 });
    expect(unknown.map((issue) => issue.path)).toEqual([['fadeMS']]);
    expect(messages(unknown)).toEqual(['fadeMS is not a known field']);
    expect(validateSchema(s, { asset: 'a', fadeMs: 'x' }).map((i) => i.path)).toEqual([['fadeMs']]);
  });

  it('allows unknown fields when declared forward compatible', () => {
    const s = schema.object({ v: schema.number() }, { allowUnknownFields: true });
    expect(validateSchema(s, { v: 1, extra: 'future' })).toEqual([]);
  });

  it('rejects non-objects and arrays as object values', () => {
    const s = schema.object({ v: schema.number() });
    expect(messages(validateSchema(s, null))).toEqual(['value must be an object']);
    expect(messages(validateSchema(s, [1]))).toEqual(['value must be an object']);
    expect(messages(validateSchema(s, 'x'))).toEqual(['value must be an object']);
  });

  it('formats nested paths into messages', () => {
    const s = schema.object({
      items: schema.array(schema.object({ text: schema.string() })),
    });
    const issues = validateSchema(s, { items: [{ text: 'ok' }, { text: 3 }] });
    expect(issues.map((issue) => issue.path)).toEqual([['items', 1, 'text']]);
    expect(messages(issues)).toEqual(['items[1].text must be a string']);
  });

  it('infers concrete value types from the schema shape', () => {
    const s = schema.object({
      asset: schema.string({ minLength: 1 }),
      fadeMs: schema.optional(schema.number()),
      loop: schema.optional(schema.boolean()),
    });
    type Args = InferSchema<typeof s>;
    expectTypeOf<Args>().toEqualTypeOf<{
      asset: string;
      fadeMs?: number | undefined;
      loop?: boolean | undefined;
    }>();
    const value: Args = { asset: 'a' };
    expect(value.fadeMs).toBeUndefined();
  });
});
