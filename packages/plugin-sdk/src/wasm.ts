/**
 * Optional WebAssembly bridge contract.
 *
 * V1 only defines the interface and a basic web adapter; no Rust module is
 * shipped yet. `unsupportedWasmBridge` is used when no bridge is configured.
 */

import type { JsonValue } from './json';
import type { CancellationToken } from './ports';

export type WasmSource =
  | { kind: 'url'; url: string }
  | { kind: 'bytes'; bytes: ArrayBuffer }
  | { kind: 'module'; module: unknown };

export interface WasmInstance {
  invoke<T = JsonValue>(
    exportName: string,
    payload: JsonValue,
    options?: { token?: CancellationToken; timeoutMs?: number },
  ): Promise<T>;
  /**
   * Synchronous variant of `invoke`. WASM exports are synchronous; hot paths
   * such as expression evaluation use this to avoid promise overhead.
   */
  invokeSync<T = JsonValue>(exportName: string, payload: JsonValue): T;
  dispose(): Promise<void>;
}

export interface WasmBridge {
  instantiate(source: WasmSource, imports?: Record<string, unknown>): Promise<WasmInstance>;
}

export class WasmUnsupportedError extends Error {
  readonly code = 'E_WASM_UNSUPPORTED';

  constructor() {
    super('WebAssembly bridge is not available in this runtime.');
  }
}

/** Bridge that always rejects; use it when WASM is not configured. */
export function unsupportedWasmBridge(): WasmBridge {
  return {
    async instantiate() {
      throw new WasmUnsupportedError();
    },
  };
}
