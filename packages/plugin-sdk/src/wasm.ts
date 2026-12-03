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

export function unsupportedWasmBridge(): WasmBridge {
  return {
    async instantiate() {
      throw new WasmUnsupportedError();
    },
  };
}
