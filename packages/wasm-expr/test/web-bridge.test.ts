import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebWasmBridge, WebWasmBridge } from '../src/bridge/web-bridge';
import { unsupportedWasmBridge, WasmUnsupportedError } from '@rose/plugin-sdk';

const EMPTY_MODULE = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]).buffer;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WebWasmBridge', () => {
  it('instantiates modules from bytes and reports missing exports', async () => {
    const bridge = createWebWasmBridge();
    const instance = await bridge.instantiate({ kind: 'bytes', bytes: EMPTY_MODULE });
    await expect(instance.invoke('run', null)).rejects.toThrow('WASM export not found: run');
    await expect(instance.dispose()).resolves.toBeUndefined();
  });

  it('instantiates precompiled modules', async () => {
    const bridge = new WebWasmBridge();
    const module = new WebAssembly.Module(EMPTY_MODULE);
    const instance = await bridge.instantiate({ kind: 'module', module });
    await expect(instance.invoke('missing', null)).rejects.toThrow('WASM export not found');
  });

  it('fetches modules from URLs', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => EMPTY_MODULE,
    }));
    vi.stubGlobal('fetch', fetchMock);

    const bridge = createWebWasmBridge();
    const instance = await bridge.instantiate({ kind: 'url', url: 'https://example.com/a.wasm' });
    expect(fetchMock).toHaveBeenCalledWith('https://example.com/a.wasm');
    await expect(instance.invoke('run', null)).rejects.toThrow('WASM export not found');
  });

  it('rejects failed URL responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404 })),
    );
    const bridge = createWebWasmBridge();
    await expect(
      bridge.instantiate({ kind: 'url', url: 'https://example.com/missing.wasm' }),
    ).rejects.toThrow('Failed to fetch WASM');
  });

  it('propagates network failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    const bridge = createWebWasmBridge();
    await expect(
      bridge.instantiate({ kind: 'url', url: 'https://example.com/a.wasm' }),
    ).rejects.toThrow('offline');
  });
});

describe('unsupportedWasmBridge', () => {
  it('throws a typed unsupported error', async () => {
    const bridge = unsupportedWasmBridge();
    let caught: unknown;
    try {
      await bridge.instantiate({ kind: 'bytes', bytes: EMPTY_MODULE });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WasmUnsupportedError);
    expect((caught as WasmUnsupportedError).code).toBe('E_WASM_UNSUPPORTED');
  });
});
