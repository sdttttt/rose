/**
 * Minimal WebAssembly bridge for browsers.
 *
 * Accepts a URL, raw bytes, or an already compiled module. Modules exporting
 * the JSON ABI convention (`rose_alloc`, `rose_free`, `rose_eval`, `memory`)
 * get automatic JSON encode/decode across the linear-memory boundary; any
 * other module is called directly with the payload as-is.
 */

import type { JsonValue, WasmBridge, WasmInstance, WasmSource } from '@rose/plugin-sdk';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Export functions required by the JSON ABI convention. */
interface JsonAbiExports {
  rose_alloc(len: number): number;
  rose_free(ptr: number, len: number): void;
  /** Returns the packed result block: (ptr: u32) | (len: u32) << 32. */
  rose_eval(ptr: number, len: number): bigint;
  memory: WebAssembly.Memory;
}

function detectJsonAbi(exports: WebAssembly.Exports): JsonAbiExports | null {
  const record = exports as unknown as Record<string, unknown>;
  if (
    typeof record['rose_alloc'] !== 'function' ||
    typeof record['rose_free'] !== 'function' ||
    typeof record['rose_eval'] !== 'function' ||
    !(record['memory'] instanceof WebAssembly.Memory)
  ) {
    return null;
  }
  return record as unknown as JsonAbiExports;
}

// Allocator exports are managed by the bridge itself; calling them through
// invoke() would double-encode the payload. rose_eval / rose_eval_batch are
// the module's business entry points and stay callable.
const ABI_MANAGED_EXPORTS = new Set(['rose_alloc', 'rose_free']);

/**
 * Serializes the payload into linear memory, calls the named export, and
 * decodes the packed result block back into a JSON value. An `{"error": "..."}`
 * result is turned into a thrown error.
 */
function callJsonAbi(abi: JsonAbiExports, exportName: string, payload: JsonValue): JsonValue {
  if (ABI_MANAGED_EXPORTS.has(exportName)) {
    throw new Error(`Export ${exportName} is part of the JSON ABI itself.`);
  }
  const handler = (abi as unknown as Record<string, unknown>)[exportName];
  if (typeof handler !== 'function') {
    throw new Error(`WASM export not found: ${exportName}`);
  }
  const bytes = encoder.encode(JSON.stringify(payload ?? null));
  const inputPtr = abi.rose_alloc(bytes.length);
  if (!inputPtr) {
    throw new Error('WASM rose_alloc failed.');
  }
  let outputPtr = 0;
  let outputLen = 0;
  let decoded: string;
  try {
    new Uint8Array(abi.memory.buffer, inputPtr, bytes.length).set(bytes);
    const packed = BigInt.asUintN(
      64,
      (handler as (ptr: number, len: number) => bigint)(inputPtr, bytes.length),
    );
    outputPtr = Number(packed & 0xffffffffn);
    outputLen = Number(packed >> 32n);
    if (outputLen <= 0 || outputPtr <= 0) {
      throw new Error(`WASM ${exportName} returned no result.`);
    }
    decoded = decoder.decode(new Uint8Array(abi.memory.buffer, outputPtr, outputLen));
  } finally {
    if (outputLen > 0 && outputPtr > 0) abi.rose_free(outputPtr, outputLen);
    abi.rose_free(inputPtr, bytes.length);
  }
  const parsed: unknown = JSON.parse(decoded);
  if (
    parsed !== null &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    typeof (parsed as { error?: unknown }).error === 'string'
  ) {
    throw new Error(`WASM evaluation failed: ${(parsed as { error: string }).error}`);
  }
  return parsed as JsonValue;
}

export interface WebWasmOptions {
  imports?: Record<string, unknown>;
}

export class WebWasmBridge implements WasmBridge {
  constructor(private readonly options: WebWasmOptions = {}) {}

  async instantiate(source: WasmSource, imports?: Record<string, unknown>): Promise<WasmInstance> {
    let instance: WebAssembly.Instance;
    if (source.kind === 'url') {
      const response = await fetch(source.url);
      if (!response.ok) {
        throw new Error(`Failed to fetch WASM: ${source.url}`);
      }
      const bytes = await response.arrayBuffer();
      const result = await WebAssembly.instantiate(bytes, {
        ...this.options.imports,
        ...imports,
      } as WebAssembly.Imports);
      instance = result.instance;
    } else if (source.kind === 'bytes') {
      const result = await WebAssembly.instantiate(source.bytes, {
        ...this.options.imports,
        ...imports,
      } as WebAssembly.Imports);
      instance = result.instance;
    } else {
      const module = source.module as WebAssembly.Module;
      instance = await WebAssembly.instantiate(module, {
        ...this.options.imports,
        ...imports,
      } as WebAssembly.Imports);
    }

    const jsonAbi = detectJsonAbi(instance.exports);

    const invokeSync = <T>(exportName: string, payload: JsonValue): T => {
      if (jsonAbi) {
        return callJsonAbi(jsonAbi, exportName, payload) as T;
      }
      const exported = instance.exports[exportName];
      if (typeof exported !== 'function') {
        throw new Error(`WASM export not found: ${exportName}`);
      }
      return (exported as (input: unknown) => T)(payload);
    };

    return {
      /** Synchronous call; used by hot paths such as expression evaluation. */
      invokeSync<T>(exportName: string, payload: JsonValue): T {
        return invokeSync<T>(exportName, payload);
      },
      /** Calls an exported function synchronously and wraps it in a promise. */
      async invoke<T>(exportName: string, payload: JsonValue): Promise<T> {
        return invokeSync<T>(exportName, payload);
      },
      async dispose() {
        // WebAssembly instances are garbage collected; no explicit disposal.
      },
    };
  }
}

export function createWebWasmBridge(options: WebWasmOptions = {}): WebWasmBridge {
  return new WebWasmBridge(options);
}
