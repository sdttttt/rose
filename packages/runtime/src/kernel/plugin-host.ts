/**
 * Plugin host: setup/teardown lifecycle plus the registries plugins use.
 *
 * Built-in plugins are passed in by the runtime. Setup runs in ascending
 * `order`; teardown runs in reverse. Plugin storage is namespaced so two
 * plugins can safely reuse the same key names.
 */

import type {
  CancellationToken,
  HostServices,
  JsonValue,
  Logger,
  Plugin,
  PluginContext,
  RuntimeFacade,
  RuntimeStatus,
  ServiceToken,
  StorageAdapter,
} from '@rose/plugin-sdk';
import { CancellationSource } from '../engine/cancellation';
import { CommandRegistryImpl } from './commands';
import { HookRegistryImpl } from './hooks';
import { ServiceRegistryImpl } from './services';
import { createTextTransformRegistry, type TextTransformRegistryImpl } from '@rose/plugin-sdk';

interface PluginHostOptions {
  runtime: RuntimeFacade;
  host: HostServices;
  plugins: Plugin[];
  logger: Logger;
  extraServices?: Array<[ServiceToken<unknown>, unknown]>;
}

interface PluginState {
  plugin: Plugin;
  context: PluginContext;
  source: CancellationSource;
  disposables: Array<() => void>;
}

/** Wraps a storage adapter so every plugin gets its own key space. */
function namespacedStorage(storage: StorageAdapter, namespace: string): StorageAdapter {
  const prefix = `plugin:${namespace}:`;
  return {
    read(key) {
      return storage.read(prefix + key);
    },
    write(key, value) {
      return storage.write(prefix + key, value);
    },
    remove(key) {
      return storage.remove(prefix + key);
    },
    async keys(keyPrefix) {
      const search = prefix + (keyPrefix ?? '');
      const keys = await storage.keys(search);
      return keys.map((key) => key.slice(prefix.length));
    },
  };
}

/** The only plugin API version this runtime understands. */
export const SUPPORTED_PLUGIN_API_VERSION = 1;

export class PluginHost {
  // Shared registries live for the whole host lifetime.
  readonly services = new ServiceRegistryImpl();
  readonly commands = new CommandRegistryImpl();
  readonly textTransforms: TextTransformRegistryImpl = createTextTransformRegistry();
  readonly hooks = new HookRegistryImpl((error) => {
    this.options.logger.error('Hook error', error);
  });

  // Kept in setup order so teardown can walk the list backwards.
  private states: PluginState[] = [];
  private setupDone = false;

  constructor(private readonly options: PluginHostOptions) {}

  async setup(): Promise<void> {
    if (this.setupDone) return;
    // Extra services (for example DOM layers) must exist before plugins run.
    const services = this.options.extraServices ?? [];
    for (const [token, value] of services) {
      this.services.provide(token, value);
    }

    // Lower order starts first. Plugins without an order run last.
    const sorted = this.options.plugins.toSorted(
      (left, right) => (left.order ?? 100) - (right.order ?? 100),
    );
    const ids = new Set<string>();

    for (const plugin of sorted) {
      if (ids.has(plugin.id)) {
        throw new Error(`Duplicate plugin id: ${plugin.id}`);
      }
      ids.add(plugin.id);

      // Declared API versions must match; a mismatch means the plugin was
      // built against a different contract and must not run at all.
      if (plugin.apiVersion !== undefined && plugin.apiVersion !== SUPPORTED_PLUGIN_API_VERSION) {
        throw new Error(
          `Unsupported plugin apiVersion: ${plugin.id} declares ${plugin.apiVersion}, ` +
            `this runtime supports ${SUPPORTED_PLUGIN_API_VERSION}.`,
        );
      }

      // Each plugin gets its own cancellation signal and storage namespace.
      const source = new CancellationSource();
      const disposables: Array<() => void> = [];
      const context: PluginContext = {
        runtime: this.options.runtime,
        commands: this.commands,
        hooks: this.hooks,
        services: this.services,
        textTransforms: this.textTransforms,
        host: this.options.host,
        storage: namespacedStorage(this.options.host.storage, plugin.id),
        signal: source.token,
        log: this.options.logger,
        track(disposable) {
          disposables.push(disposable);
        },
      };

      const state: PluginState = { plugin, context, source, disposables };
      this.states.push(state);
      try {
        await plugin.setup(context);
      } catch (error) {
        this.options.logger.error(`Plugin setup failed: ${plugin.id}`, error);
        throw error;
      }
    }

    this.setupDone = true;
  }

  async teardown(): Promise<void> {
    // Tear down in reverse setup order. Cancel signals first so plugins can
    // stop background work before their own teardown runs.
    const states = this.states.toReversed();
    this.states = [];
    this.setupDone = false;
    for (const state of states) {
      state.source.cancel('teardown');
      try {
        await state.plugin.teardown?.();
      } catch (error) {
        this.options.logger.error(`Plugin teardown failed: ${state.plugin.id}`, error);
      }
      // Disposers are also reversed: last registered, first removed.
      for (const disposable of state.disposables.toReversed()) {
        try {
          disposable();
        } catch (error) {
          this.options.logger.error(`Plugin disposable failed: ${state.plugin.id}`, error);
        }
      }
    }
    this.services.clear();
    this.commands.clear();
    this.textTransforms.clear();
    this.hooks.clear();
  }

  /** Collects plugin save data. A failing plugin is logged and skipped. */
  collectSaveData(): Record<string, JsonValue> {
    const result: Record<string, JsonValue> = {};
    for (const state of this.states) {
      if (!state.plugin.collectSaveData) continue;
      try {
        const data = state.plugin.collectSaveData();
        if (data !== undefined) result[state.plugin.id] = data;
      } catch (error) {
        this.options.logger.error(`Plugin collectSaveData failed: ${state.plugin.id}`, error);
      }
    }
    return result;
  }

  /** Restores data by plugin id. Unknown ids and plugin errors are ignored. */
  restoreSaveData(data: Record<string, JsonValue>): void {
    for (const state of this.states) {
      const pluginData = data[state.plugin.id];
      if (pluginData === undefined || !state.plugin.restoreSaveData) continue;
      try {
        state.plugin.restoreSaveData(pluginData);
      } catch (error) {
        this.options.logger.error(`Plugin restoreSaveData failed: ${state.plugin.id}`, error);
      }
    }
  }
}

export type { RuntimeStatus, CancellationToken };
