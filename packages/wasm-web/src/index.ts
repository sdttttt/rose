import type { WasmBridge, WasmInstance, WasmSource } from '@rose/plugin-sdk';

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

    return {
      async invoke<T>(exportName: string, payload: unknown): Promise<T> {
        const exported = instance.exports[exportName];
        if (typeof exported !== 'function') {
          throw new Error(`WASM export not found: ${exportName}`);
        }
        return (exported as (input: unknown) => T)(payload);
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
