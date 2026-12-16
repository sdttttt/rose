/**
 * Plugin host: setup/teardown lifecycle plus the registries plugins use.
 *
 * Built-in plugins are passed in by the runtime. Setup order follows the
 * dependency graph declared through `Plugin.requires`: every round runs the
 * plugins whose required services are all available, in ascending `order`
 * (ties keep registration order), and services provided during setup unlock
 * their consumers on a later round. Plugins whose dependencies never appear
 * are skipped with a warning. Teardown runs in reverse setup order. Plugin
 * storage is namespaced so two plugins can safely reuse the same key names.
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
  ServiceRegistry,
  ServiceToken,
  StageSnapshot,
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

    // Static validation happens before anything else runs, so a declaration
    // bug can never leave half of the plugin list or half of the services
    // behind.
    const seen = new Set<string>();
    for (const plugin of this.options.plugins) {
      if (seen.has(plugin.id)) {
        throw new Error(`Duplicate plugin id: ${plugin.id}`);
      }
      seen.add(plugin.id);

      // Declared API versions must match; a mismatch means the plugin was
      // built against a different contract and must not run at all.
      if (plugin.apiVersion !== undefined && plugin.apiVersion !== SUPPORTED_PLUGIN_API_VERSION) {
        throw new Error(
          `Unsupported plugin apiVersion: ${plugin.id} declares ${plugin.apiVersion}, ` +
            `this runtime supports ${SUPPORTED_PLUGIN_API_VERSION}.`,
        );
      }
    }

    // Extra services (for example DOM layers) must exist before plugins run.
    const extraServices = this.options.extraServices ?? [];
    for (const [token, value] of extraServices) {
      this.services.provide(token, value);
    }

    // Scheduling is a fixpoint over what plugins actually provide. Each
    // round scans the remaining plugins in `order` sequence and runs those
    // whose `requires` are all available right now; tokens provided during
    // setup become available immediately and unlock their consumers within
    // the same round or a later one. The loop ends when a full round makes
    // no progress, and the plugins still pending then wait on services that
    // nobody provides — they are skipped with a warning. Without any
    // `requires` this degenerates to the plain ascending-`order` sort.
    const pending = this.options.plugins.toSorted(
      (left, right) => (left.order ?? 100) - (right.order ?? 100),
    );
    const available = new Set(extraServices.map(([token]) => token.key));

    while (pending.length > 0) {
      let progress = false;
      for (let index = 0; index < pending.length;) {
        const plugin = pending[index]!;
        const missing = this.unsatisfied(plugin, available);
        if (missing.length > 0) {
          index += 1;
          continue;
        }
        pending.splice(index, 1);
        await this.setupPlugin(plugin, available);
        progress = true;
      }
      if (!progress) {
        // Nothing ran and no service appeared this round: every remaining
        // plugin waits on tokens that will never be provided.
        for (const plugin of pending) {
          const missing = this.unsatisfied(plugin, available).map((token) => `"${token.name}"`);
          this.options.logger.warn(
            `Plugin "${plugin.id}" skipped: missing required service ${missing.join(', ')}`,
          );
        }
        break;
      }
    }

    this.setupDone = true;
  }

  /** Required tokens that are not available yet. */
  private unsatisfied(plugin: Plugin, available: Set<symbol>): Array<ServiceToken<unknown>> {
    return (plugin.requires ?? []).filter((token) => !available.has(token.key));
  }

  /** Builds one plugin's context and runs its setup. */
  private async setupPlugin(plugin: Plugin, available: Set<symbol>): Promise<void> {
    // Each plugin gets its own cancellation signal and storage namespace.
    const source = new CancellationSource();
    const disposables: Array<() => void> = [];
    // Records what this plugin actually provides so the scheduler can
    // unlock dependents; the registration itself lands in the shared
    // registry, which still rejects duplicate tokens.
    const provided = new Set<ServiceToken<unknown>>();
    const services: ServiceRegistry = {
      provide: (token, value) => {
        provided.add(token);
        return this.services.provide(token, value);
      },
      get: (token) => this.services.get(token),
      tryGet: (token) => this.services.tryGet(token),
    };
    const context: PluginContext = {
      runtime: this.options.runtime,
      commands: this.commands,
      hooks: this.hooks,
      services,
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
    for (const token of provided) available.add(token.key);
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

  /**
   * Collects plugin stage slices for a save snapshot. A failing plugin is
   * logged and skipped; undefined when no plugin contributes anything.
   */
  collectStageState(): Record<string, JsonValue> | undefined {
    const result: Record<string, JsonValue> = {};
    for (const state of this.states) {
      if (!state.plugin.collectStageState) continue;
      try {
        const data = state.plugin.collectStageState();
        if (data !== undefined) result[state.plugin.id] = data;
      } catch (error) {
        this.options.logger.error(`Plugin collectStageState failed: ${state.plugin.id}`, error);
      }
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }

  /**
   * Applies stage slices collected by this host's plugins, in setup order.
   * Slices whose plugin is gone are ignored; errors are logged and skipped.
   */
  async applyStageState(stage: StageSnapshot): Promise<void> {
    const slices = stage.pluginStage;
    if (!slices) return;
    for (const state of this.states) {
      const slice = slices[state.plugin.id];
      if (slice === undefined || !state.plugin.applyStageState) continue;
      try {
        await state.plugin.applyStageState(slice, { instant: true });
      } catch (error) {
        this.options.logger.error(`Plugin applyStageState failed: ${state.plugin.id}`, error);
      }
    }
  }
}

export type { RuntimeStatus, CancellationToken };
