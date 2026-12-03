import { describe, expect, it } from 'vitest';
import { evaluateExpr, ExpressionError, truthy } from '../src/script/expr';
import type { Expr } from '../src/script/source';

const vars = { flag: true, name: 'rose', count: 3, zero: 0 };

function evaluate(expr: Expr, values = vars): unknown {
  return evaluateExpr(expr, values);
}

describe('evaluateExpr', () => {
  it('evaluates literals and variables', () => {
    expect(evaluate({ kind: 'lit', value: null })).toBeNull();
    expect(evaluate({ kind: 'lit', value: 'x' })).toBe('x');
    expect(evaluate({ kind: 'var', name: 'name' })).toBe('rose');
    expect(evaluate({ kind: 'var', name: 'missing' })).toBeNull();
  });

  it('evaluates unary operators', () => {
    expect(evaluate({ kind: 'unary', op: '!', expr: { kind: 'var', name: 'flag' } })).toBe(false);
    expect(evaluate({ kind: 'unary', op: '-', expr: { kind: 'lit', value: 4 } })).toBe(-4);
  });

  it('evaluates arithmetic', () => {
    expect(
      evaluate({
        kind: 'binary',
        op: '+',
        left: { kind: 'lit', value: 2 },
        right: { kind: 'lit', value: 3 },
      }),
    ).toBe(5);
    expect(
      evaluate({
        kind: 'binary',
        op: '%',
        left: { kind: 'lit', value: 7 },
        right: { kind: 'lit', value: 4 },
      }),
    ).toBe(3);
  });

  it('returns zero for division and modulo by zero', () => {
    const divide = (op: '/' | '%'): unknown =>
      evaluate({
        kind: 'binary',
        op,
        left: { kind: 'lit', value: 1 },
        right: { kind: 'lit', value: 0 },
      });
    expect(divide('/')).toBe(0);
    expect(divide('%')).toBe(0);
  });

  it('compares numbers and strings', () => {
    const compare = (op: '<' | '<=' | '>' | '>=', left: string | number, right: string | number) =>
      evaluate({
        kind: 'binary',
        op,
        left: { kind: 'lit', value: left },
        right: { kind: 'lit', value: right },
      });
    expect(compare('<', 1, 2)).toBe(true);
    expect(compare('<=', 2, 2)).toBe(true);
    expect(compare('>', 'a', 'b')).toBe(false);
    expect(compare('>=', 'b', 'a')).toBe(true);
    expect(compare('<', 'a', 1)).toBe(false);
  });

  it('uses strict equality', () => {
    expect(
      evaluate({
        kind: 'binary',
        op: '==',
        left: { kind: 'lit', value: 1 },
        right: { kind: 'lit', value: '1' },
      }),
    ).toBe(false);
    expect(
      evaluate({
        kind: 'binary',
        op: '!=',
        left: { kind: 'var', name: 'zero' },
        right: { kind: 'lit', value: 0 },
      }),
    ).toBe(false);
  });

  it('short-circuits logical operators', () => {
    const exploding: Expr = {
      kind: 'binary',
      op: '/',
      left: { kind: 'lit', value: 'not a number' },
      right: { kind: 'lit', value: 1 },
    };
    expect(
      evaluate({ kind: 'binary', op: '&&', left: { kind: 'lit', value: false }, right: exploding }),
    ).toBe(false);
    expect(
      evaluate({ kind: 'binary', op: '||', left: { kind: 'lit', value: true }, right: exploding }),
    ).toBe(true);
    expect(
      evaluate({
        kind: 'binary',
        op: '&&',
        left: { kind: 'lit', value: 1 },
        right: { kind: 'lit', value: 'text' },
      }),
    ).toBe(true);
  });

  it('rejects non-numeric arithmetic operands', () => {
    expect(() =>
      evaluate({
        kind: 'binary',
        op: '*',
        left: { kind: 'lit', value: 'two' },
        right: { kind: 'lit', value: 2 },
      }),
    ).toThrow(ExpressionError);
    expect(() => evaluate({ kind: 'unary', op: '-', expr: { kind: 'lit', value: 'x' } })).toThrow(
      ExpressionError,
    );
  });
});

describe('truthy', () => {
  it('follows JavaScript truthiness', () => {
    expect(truthy(true)).toBe(true);
    expect(truthy(false)).toBe(false);
    expect(truthy(0)).toBe(false);
    expect(truthy(1)).toBe(true);
    expect(truthy('')).toBe(false);
    expect(truthy('x')).toBe(true);
    expect(truthy(null)).toBe(false);
    expect(truthy(undefined)).toBe(false);
  });
});
