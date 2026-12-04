/**
 * Microbenchmark: JavaScript vs WASM expression evaluation.
 *
 * Run with: bun packages/wasm-expr/bench.ts
 *
 * The interesting number is the boundary cost: each WASM call serializes
 * the whole expression tree and variable set to JSON, so small expressions
 * with large variable sets are where the JS engine wins or loses.
 */

import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { evaluateExpr, type Expr, type ExprEngine } from '@rose/runtime';
import type { JsonValue } from '@rose/plugin-sdk';
import { createWasmExprEngine } from './src/index';

const OPS = ['+', '-', '*', '/', '%', '==', '!=', '<', '<=', '>', '>=', '&&', '||'];
const VAR_NAMES = Array.from({ length: 64 }, (_, index) => `v${index}`);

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

function genExpr(depth: number, rng: () => number, namePool: string[]): Expr {
  if (depth <= 0) {
    return rng() < 0.5
      ? { kind: 'lit', value: Math.round(rng() * 100) }
      : { kind: 'var', name: namePool[Math.floor(rng() * namePool.length)]! };
  }
  return {
    kind: 'binary',
    op: OPS[Math.floor(rng() * OPS.length)]!,
    left: genExpr(depth - 1, rng, namePool),
    right: genExpr(depth - 1, rng, namePool),
  };
}

function genVars(count: number, rng: () => number): Record<string, JsonValue> {
  const vars: Record<string, JsonValue> = {};
  for (let index = 0; index < count; index += 1) {
    vars[VAR_NAMES[index]!] = Math.round(rng() * 1000);
  }
  return vars;
}

async function main(): Promise<void> {
  const wasmPath = fileURLToPath(new URL('./wasm/expr.wasm', import.meta.url));
  const buffer = readFileSync(wasmPath);
  const bytes = new Uint8Array(buffer);
  const engine: ExprEngine = await createWasmExprEngine({
    kind: 'bytes',
    bytes: bytes.buffer as ArrayBuffer,
  });

  const iterations = 20_000;
  const rng = makeRng(42);
  console.log(`iterations per cell: ${iterations}\n`);
  console.log('vars | expr depth | JS (ms) | WASM (ms) | ratio');

  for (const varCount of [10, 100, 1000]) {
    const namePool = VAR_NAMES.slice(0, Math.min(varCount, 64));
    for (const depth of [2, 5]) {
      const exprs: Expr[] = [];
      for (let index = 0; index < 50; index += 1) {
        exprs.push(genExpr(depth, rng, namePool));
      }
      const vars = genVars(varCount, rng);

      const run = (evaluate: (expr: Expr) => JsonValue): number => {
        let sink = 0;
        const start = performance.now();
        for (let iteration = 0; iteration < iterations; iteration += 1) {
          const expr = exprs[iteration % exprs.length]!;
          // Some random trees are type-invalid on purpose; both engines
          // reject them, so the error path is measured on both sides too.
          try {
            sink += String(evaluate(expr)).length;
          } catch {
            sink += 1;
          }
        }
        if (sink < 0) console.log(sink);
        return performance.now() - start;
      };

      // Warm up both paths, then measure.
      run((expr) => evaluateExpr(expr, vars));
      run((expr) => engine.evaluate(expr, vars));
      const jsMs = run((expr) => evaluateExpr(expr, vars));
      const wasmMs = run((expr) => engine.evaluate(expr, vars));

      // Batch mode: one boundary crossing per 50 expressions instead of one
      // per expression. Same total number of evaluations.
      const batchRun = (): number => {
        let sink = 0;
        const start = performance.now();
        for (let iteration = 0; iteration < iterations / exprs.length; iteration += 1) {
          try {
            const values = engine.evaluateBatch(exprs, vars);
            sink += String(values.length);
          } catch {
            sink += 1;
          }
        }
        if (sink < 0) console.log(sink);
        return performance.now() - start;
      };
      batchRun();
      const batchMs = batchRun();

      console.log(
        `${String(varCount).padStart(4)} | ${' '.repeat(5)}${depth} | ${jsMs
          .toFixed(1)
          .padStart(7)} | ${wasmMs.toFixed(1).padStart(9)} | ${(wasmMs / jsMs).toFixed(
          2,
        )}x (single) / ${jsMs.toFixed(1) === '0' ? '∞' : (batchMs / jsMs).toFixed(2)}x (batch)`,
      );
    }
  }
}

void main();
