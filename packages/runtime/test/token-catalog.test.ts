/**
 * Token catalog audit (mirrors the event-catalog discipline).
 *
 * Service tokens are `Symbol.for` strings: a typo'd name or a missing
 * provider does not throw anywhere — the plugin just silently skips or the
 * lookup permanently misses. This audit moves those failure modes into the
 * test suite:
 *
 * 1. every `createServiceToken` call site in the repo is catalogued
 *    (no orphan tokens),
 * 2. every `requires:` reference resolves to a catalogued token,
 * 3. every catalogued non-optional, plugin-provided token has at least one
 *    `provide()` site in plugin sources,
 * 4. the built-in plugin set really provides the always-on services.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SERVICE_TOKEN_CATALOG,
  createServiceToken,
  HistoryServiceToken,
  SaveServiceToken,
  SettingsServiceToken,
  DebugServiceToken,
  type Plugin,
  type RuntimeFacade,
} from '@rose/plugin-sdk';
import { PluginHost } from '../src/kernel/plugin-host';
import { attachDebugChannel } from '../src/kernel/debug-channel';
import { createAudioPlugin } from '../src/plugins/audio/audio-plugin';
import { createDebugPlugin } from '../src/plugins/debug/debug-plugin';
import { createHistoryPlugin } from '../src/plugins/history/history-plugin';
import { createSavePlugin } from '../src/plugins/save/save-plugin';
import { createSettingsPlugin } from '../src/plugins/settings/settings-plugin';
import { FakeAssets, FakeAudio, FakeClock, FakeEnv, MemoryStorage } from '../src/testing';

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const PACKAGES_ROOT = join(REPO_ROOT, 'packages');

/** Recursively collects every source file under each package's src directory. */
function collectSourceFiles(): string[] {
  const files: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (entry === 'node_modules' || entry === 'dist') continue;
      if (statSync(full).isDirectory()) {
        visit(full);
        continue;
      }
      if (/\.tsx?$/.test(entry)) files.push(full);
    }
  };
  for (const pkg of readdirSync(PACKAGES_ROOT)) {
    const src = join(PACKAGES_ROOT, pkg, 'src');
    try {
      if (statSync(src).isDirectory()) visit(src);
    } catch {
      // Package without a src directory.
    }
  }
  return files;
}

/** Maps token identifiers (exported constant names) to their token names. */
function collectTokenDefinitions(files: string[]): Map<string, string> {
  const defs = new Map<string, string>();
  const pattern =
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*createServiceToken(?:<[^>]*>)?\(\s*['"]([^'"]+)['"]/;
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(new RegExp(pattern.source, 'g'))) {
      defs.set(match[1]!, match[2]!);
    }
  }
  return defs;
}

describe('service token catalog', () => {
  const files = collectSourceFiles();
  const catalogNames = new Set(SERVICE_TOKEN_CATALOG.map((info) => info.name));

  it('catalogues every createServiceToken call site (no orphan tokens)', () => {
    const definitions = collectTokenDefinitions(files);
    expect(definitions.size).toBeGreaterThan(0);
    const orphans = [...new Set(definitions.values())].filter((name) => !catalogNames.has(name));
    expect(orphans).toEqual([]);
  });

  it('catalogues every token referenced from Plugin.requires', () => {
    const definitions = collectTokenDefinitions(files);
    const unknown: string[] = [];
    const requiresBlock = /requires:\s*\{[^}]*\}|requires:\s*\[[^\]]*\]/gs;
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const block of source.matchAll(requiresBlock)) {
        for (const identifier of block[0].matchAll(/\b([A-Za-z_$][\w$]*Token)\b/g)) {
          const name = definitions.get(identifier[1]!);
          if (name === undefined || !catalogNames.has(name)) unknown.push(identifier[1]!);
        }
      }
    }
    expect(unknown).toEqual([]);
  });

  it('finds a provide site for every plugin-provided catalog entry', () => {
    const definitions = collectTokenDefinitions(files);
    const provided = new Set<string>();
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const call of source.matchAll(/provide\(\s*([A-Za-z_$][\w$]*Token)\b/g)) {
        const name = definitions.get(call[1]!);
        if (name !== undefined) provided.add(name);
      }
    }
    const missing = SERVICE_TOKEN_CATALOG.filter(
      (info) => !info.optional && !info.hostProvided && !provided.has(info.name),
    ).map((info) => info.name);
    expect(missing).toEqual([]);
  });

  it('provides the always-on services through the built-in plugin set', async () => {
    const host = new PluginHost({
      runtime: {} as RuntimeFacade,
      host: {
        clock: new FakeClock(),
        env: new FakeEnv(),
        storage: new MemoryStorage(),
        audio: new FakeAudio(),
        assets: new FakeAssets(),
        wasm: null,
      },
      plugins: [
        createSettingsPlugin(),
        createAudioPlugin(),
        createSavePlugin(),
        createHistoryPlugin(),
      ] satisfies Plugin[],
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    });
    await host.setup();
    expect(host.services.tryGet(SettingsServiceToken)).toBeDefined();
    expect(host.services.tryGet(SaveServiceToken)).toBeDefined();
    expect(host.services.tryGet(HistoryServiceToken)).toBeDefined();
  });

  it('provides the debug service through the opt-in debug plugin', async () => {
    // The debug plugin resolves its service over the runtime's side-channel;
    // attach a stub channel to the fake facade so setup can run.
    const runtime = {} as RuntimeFacade;
    attachDebugChannel(runtime, {
      jumpToLabel() {},
      setVar() {},
      step() {},
      resume() {},
      setBreakpoints() {},
      subscribe: () => () => {},
    });
    const host = new PluginHost({
      runtime,
      host: {
        clock: new FakeClock(),
        env: new FakeEnv(),
        storage: new MemoryStorage(),
        audio: new FakeAudio(),
        assets: new FakeAssets(),
        wasm: null,
      },
      plugins: [createDebugPlugin()],
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    });
    await host.setup();
    expect(host.services.tryGet(DebugServiceToken)).toBeDefined();
  });

  it('creates stable keys for the same token name', () => {
    const left = createServiceToken<string>('catalog-stability');
    const right = createServiceToken<string>('catalog-stability');
    expect(left.key).toBe(right.key);
  });
});
