/**
 * WASM-backed expression engine for @rose/runtime.
 *
 * Loads expr.wasm through the web bridge and exposes it as an ExprEngine.
 * The Rust implementation mirrors script/expr.ts semantics; a parity test
 * suite keeps the two implementations honest.
 */

import type { JsonValue, WasmInstance, WasmSource } from '@rose/plugin-sdk';
import type { Expr, ExprEngine } from '@rose/runtime';
import { createWebWasmBridge } from './bridge/web-bridge';

export class WasmExprEngine implements ExprEngine {
  private constructor(private readonly instance: WasmInstance) {}

  /** Instantiates the evaluator module. Throws when it cannot be loaded. */
  static async create(source: WasmSource): Promise<WasmExprEngine> {
    const bridge = createWebWasmBridge();
    const instance = await bridge.instantiate(source);
    return new WasmExprEngine(instance);
  }

  evaluate(expr: Expr, vars: Readonly<Record<string, JsonValue>>): JsonValue {
    return this.instance.invokeSync<JsonValue>('rose_eval', { expr, vars } as JsonValue);
  }

  /**
   * Evaluates many expressions against one variable set in a single boundary
   * crossing. Any failed expression throws, matching evaluate()'s semantics.
   */
  evaluateBatch(exprs: Expr[], vars: Readonly<Record<string, JsonValue>>): JsonValue[] {
    const result = this.instance.invokeSync<JsonValue>('rose_eval_batch', {
      exprs,
      vars,
    } as JsonValue);
    if (!Array.isArray(result)) {
      throw new Error('WASM batch evaluation returned a non-array result.');
    }
    return result.map((item) => {
      if (
        item !== null &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        typeof (item as { error?: unknown }).error === 'string'
      ) {
        throw new Error(`WASM evaluation failed: ${(item as { error: string }).error}`);
      }
      return item;
    });
  }
}

/** Convenience factory. Callers should fall back to the JS engine on rejection. */
export function createWasmExprEngine(source: WasmSource): Promise<ExprEngine> {
  return WasmExprEngine.create(source);
}
