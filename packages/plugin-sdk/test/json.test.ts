import { describe, expect, it } from 'vitest';
import { cloneJson, isJsonValue, type JsonValue } from '../src/json';

describe('isJsonValue', () => {
  it('accepts JSON primitives', () => {
    expect(isJsonValue(null)).toBe(true);
    expect(isJsonValue('text')).toBe(true);
    expect(isJsonValue(42)).toBe(true);
    expect(isJsonValue(false)).toBe(true);
  });

  it('accepts nested arrays and objects', () => {
    expect(isJsonValue([1, 'two', null, { three: [3, { four: true }] }])).toBe(true);
  });

  it('rejects values JSON cannot represent', () => {
    expect(isJsonValue(undefined)).toBe(false);
    expect(isJsonValue(() => {})).toBe(false);
    expect(isJsonValue(Symbol('x'))).toBe(false);
    expect(isJsonValue({ value: undefined })).toBe(false);
    expect(isJsonValue([1, () => {}])).toBe(false);
  });
});

describe('cloneJson', () => {
  it('deep clones nested structures', () => {
    const source: JsonValue = { list: [1, { flag: true }], text: 'hello' };
    const copy = cloneJson(source);
    expect(copy).toEqual(source);
    expect(copy).not.toBe(source);
    expect(copy.list).not.toBe(source.list);
  });

  it('round-trips scalar values', () => {
    expect(cloneJson(null)).toBeNull();
    expect(cloneJson('value')).toBe('value');
    expect(cloneJson(12.5)).toBe(12.5);
  });
});
