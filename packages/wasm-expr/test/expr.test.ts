/**
 * Parity tests: the WASM evaluator must match the JavaScript evaluator.
 *
 * Fixed cases pin every operator's type edge cases; a seeded random sweep
 * then compares outcomes (value or error) across both implementations.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { JsonValue } from '@rose/plugin-sdk';
import { evaluateExpr, type Expr, type ExprEngine } from '@rose/runtime';
import { createWasmExprEngine } from '../src/index';

const ALL_BINARY_OPS = ['+', '-', '*', '/', '%', '==', '!=', '<', '<=', '>', '>=', '&&', '||'];
const VAR_NAMES = ['a', 'b', 'c', 'x', 'y', 'missing'];

let engine: ExprEngine;

beforeAll(async () => {
  const wasmPath = fileURLToPath(new URL('../wasm/expr.wasm', import.meta.url));
  const buffer = readFileSync(wasmPath);
  const bytes = new Uint8Array(buffer);
  engine = await createWasmExprEngine({
    kind: 'bytes',
    bytes: bytes.buffer as ArrayBuffer,
  });
});

type Outcome = { ok: true; value: JsonValue } | { ok: false };

function runJs(expr: Expr, vars: Record<string, JsonValue>): Outcome {
  try {
    return { ok: true, value: evaluateExpr(expr, vars) };
  } catch {
    return { ok: false };
  }
}

function runWasm(expr: Expr, vars: Record<string, JsonValue>): Outcome {
  try {
    return { ok: true, value: engine.evaluate(expr, vars) };
  } catch {
    return { ok: false };
  }
}

function expectParity(expr: Expr, vars: Record<string, JsonValue>): void {
  const js = runJs(expr, vars);
  const wasm = runWasm(expr, vars);
  expect(wasm).toEqual(js);
}

describe('WASM expression engine parity', () => {
  it('loads the evaluator module', () => {
    expect(engine).toBeDefined();
  });

  describe('arithmetic operators', () => {
    it.each([
      ['+', { kind: 'lit', value: 1 }, { kind: 'lit', value: 2 }, 3],
      ['-', { kind: 'lit', value: 10 }, { kind: 'lit', value: 4 }, 6],
      ['*', { kind: 'lit', value: -3 }, { kind: 'lit', value: 5 }, -15],
      ['/', { kind: 'lit', value: 7 }, { kind: 'lit', value: 2 }, 3.5],
      ['/', { kind: 'lit', value: 7 }, { kind: 'lit', value: 0 }, 0],
      ['%', { kind: 'lit', value: 7 }, { kind: 'lit', value: 3 }, 1],
      ['%', { kind: 'lit', value: 7 }, { kind: 'lit', value: 0 }, 0],
      ['%', { kind: 'lit', value: -7 }, { kind: 'lit', value: 3 }, -1],
    ])('%s evaluates numerically', (op, left, right, expected) => {
      const expr: Expr = { kind: 'binary', op, left, right };
      expect(runWasm(expr, {})).toEqual({ ok: true, value: expected });
    });

    it.each([
      ['+', "'a' + 'b'"],
      ['-', "1 - 'x'"],
      ['*', 'true * 2'],
    ])('%s rejects non-numbers', (op) => {
      const expr: Expr = {
        kind: 'binary',
        op,
        left: { kind: 'lit', value: typeof op === 'string' ? 1 : 1 },
        right: { kind: 'lit', value: 'a' },
      };
      expect(runWasm(expr, {}).ok).toBe(false);
    });

    it('negates numbers and rejects strings', () => {
      expectParity({ kind: 'unary', op: '-', expr: { kind: 'lit', value: 5 } }, {});
      expectParity({ kind: 'unary', op: '-', expr: { kind: 'lit', value: '5' } }, {});
    });

    it('negation keeps the sign of zero intact across JSON', () => {
      expectParity({ kind: 'unary', op: '-', expr: { kind: 'lit', value: 0 } }, {});
    });
  });

  describe('comparison operators', () => {
    it.each([
      ['==', 1, 1, true],
      ['==', '1', 1, false],
      ['==', 1, true, false],
      ['==', null, null, true],
      ['!=', 1, 2, true],
      ['!=', 'a', 'a', false],
      ['<', 2, 10, true],
      ['<', 'b', 'abc', false],
      ['<', 'abc', 'abd', true],
      ['<=', 3, 3, true],
      ['>', '星', '中', true],
      ['>', '中文', '星', false],
      ['>=', 5, 5, true],
      ['<', 1, '3', false],
    ])('%s (%j vs %j) -> %j', (op, left, right, expected) => {
      const expr: Expr = {
        kind: 'binary',
        op,
        left: { kind: 'lit', value: left as JsonValue },
        right: { kind: 'lit', value: right as JsonValue },
      };
      expect(runWasm(expr, {})).toEqual({ ok: true, value: expected });
    });
  });

  describe('logical operators', () => {
    it.each([
      ['&&', '', 'ignored', false],
      ['&&', 'a', 0, false],
      ['&&', 1, 'x', true],
      ['||', '', 0, false],
      ['||', '', 'value', true],
      ['||', 1, '', true],
    ])('%s (%j, %j) -> %j', (op, left, right, expected) => {
      const expr: Expr = {
        kind: 'binary',
        op,
        left: { kind: 'lit', value: left as JsonValue },
        right: { kind: 'lit', value: right as JsonValue },
      };
      expect(runWasm(expr, {})).toEqual({ ok: true, value: expected });
    });
  });

  describe('unary not and variables', () => {
    it.each([
      ['!', 0, true],
      ['!', '', true],
      ['!', null, true],
      ['!', 'a', false],
      ['!', false, true],
    ])('!%j -> %j', (op, operand, expected) => {
      const expr: Expr = { kind: 'unary', op, expr: { kind: 'lit', value: operand as JsonValue } };
      expect(runWasm(expr, {})).toEqual({ ok: true, value: expected });
    });

    it('missing variables read as null', () => {
      expectParity({ kind: 'var', name: 'missing' }, { a: 1 });
    });

    it('reads variables of every type', () => {
      expectParity({ kind: 'var', name: 'a' }, { a: 42 });
      expectParity({ kind: 'var', name: 'a' }, { a: '文本' });
      expectParity({ kind: 'var', name: 'a' }, { a: false });
      expectParity({ kind: 'var', name: 'a' }, { a: null });
    });
  });

  describe('nesting', () => {
    it('evaluates nested trees', () => {
      expectParity(
        {
          kind: 'binary',
          op: '*',
          left: {
            kind: 'binary',
            op: '+',
            left: { kind: 'var', name: 'a' },
            right: { kind: 'lit', value: 2 },
          },
          right: { kind: 'lit', value: 3 },
        },
        { a: 1 },
      );
    });

    it('handles large numbers without overflow', () => {
      expectParity(
        {
          kind: 'binary',
          op: '+',
          left: { kind: 'lit', value: 1e20 },
          right: { kind: 'lit', value: 1 },
        },
        {},
      );
    });
  });

  describe('batch evaluation', () => {
    it('evaluates many expressions in one crossing', () => {
      const wasmEngine = engine as import('../src/index').WasmExprEngine;
      const exprs: Expr[] = [
        {
          kind: 'binary',
          op: '+',
          left: { kind: 'var', name: 'a' },
          right: { kind: 'lit', value: 1 },
        },
        {
          kind: 'binary',
          op: '*',
          left: { kind: 'var', name: 'a' },
          right: { kind: 'lit', value: 3 },
        },
        { kind: 'unary', op: '!', expr: { kind: 'var', name: 'flag' } },
      ];
      expect(wasmEngine.evaluateBatch(exprs, { a: 5, flag: false })).toEqual([6, 15, true]);
    });

    it('throws when any batch entry fails', () => {
      const wasmEngine = engine as import('../src/index').WasmExprEngine;
      const exprs: Expr[] = [
        { kind: 'lit', value: 1 },
        {
          kind: 'binary',
          op: '+',
          left: { kind: 'lit', value: 'a' },
          right: { kind: 'lit', value: 1 },
        },
      ];
      expect(() => wasmEngine.evaluateBatch(exprs, {})).toThrow();
    });
  });

  describe('seeded random sweep', () => {
    function makeRng(seed: number): () => number {
      let state = seed >>> 0 || 1;
      return () => {
        state ^= state << 13;
        state >>>= 0;
        state ^= state >> 17;
        state ^= state << 5;
        state >>>= 0;
        return state / 0xffffffff;
      };
    }

    const pick = <T>(items: T[], rng: () => number): T => items[Math.floor(rng() * items.length)]!;

    const LITERALS: JsonValue[] = [0, 1, -3.5, 1000, -1000, true, false, '', 'a', '星星', null];

    function genExpr(depth: number, rng: () => number): Expr {
      if (depth <= 0) {
        return rng() < 0.5
          ? { kind: 'lit', value: pick(LITERALS, rng) }
          : { kind: 'var', name: pick(VAR_NAMES, rng) };
      }
      if (rng() < 0.18) {
        return { kind: 'unary', op: pick(['!', '-'], rng), expr: genExpr(depth - 1, rng) };
      }
      return {
        kind: 'binary',
        op: pick(ALL_BINARY_OPS, rng),
        left: genExpr(depth - 1, rng),
        right: genExpr(depth - 1, rng),
      };
    }

    function genVars(rng: () => number): Record<string, JsonValue> {
      const vars: Record<string, JsonValue> = {};
      for (const name of VAR_NAMES) {
        if (name === 'missing' || rng() < 0.2) continue;
        const roll = rng();
        if (roll < 0.4) vars[name] = Math.round((rng() * 2000 - 1000) * 100) / 100;
        else if (roll < 0.6) vars[name] = pick(['', 'a', 'bb', '星星', '文本'], rng);
        else if (roll < 0.8) vars[name] = rng() < 0.5;
        else vars[name] = null;
      }
      return vars;
    }

    it('matches the JavaScript evaluator on random expressions', () => {
      const rng = makeRng(0x5eed);
      let errors = 0;
      let values = 0;
      for (let index = 0; index < 300; index += 1) {
        const expr = genExpr(1 + Math.floor(rng() * 4), rng);
        const vars = genVars(rng);
        const js = runJs(expr, vars);
        const wasm = runWasm(expr, vars);
        expect(wasm).toEqual(js);
        if (js.ok) values += 1;
        else errors += 1;
      }
      // The sweep must exercise both outcomes, or it proves nothing.
      expect(values).toBeGreaterThan(50);
      expect(errors).toBeGreaterThan(50);
    });
  });
});
