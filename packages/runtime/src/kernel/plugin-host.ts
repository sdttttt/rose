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

export class PluginHost {
  readonly services = new ServiceRegistryImpl();
  readonly commands = new CommandRegistryImpl();
  readonly hooks = new HookRegistryImpl((error) => {
    this.options.logger.error('Hook error', error);
  });

  private states: PluginState[] = [];
  private setupDone = false;

  constructor(private readonly options: PluginHostOptions) {}

  async setup(): Promise<void> {
    if (this.setupDone) return;
    const services = this.options.extraServices ?? [];
    for (const [token, value] of services) {
      this.services.provide(token, value);
    }

    const sorted = this.options.plugins.toSorted(
      (left, right) => (left.order ?? 100) - (right.order ?? 100),
    );
    const ids = new Set<string>();

    for (const plugin of sorted) {
      if (ids.has(plugin.id)) {
        throw new Error(`Duplicate plugin id: ${plugin.id}`);
      }
      ids.add(plugin.id);

      const source = new CancellationSource();
      const disposables: Array<() => void> = [];
      const context: PluginContext = {
        runtime: this.options.runtime,
        commands: this.commands,
        hooks: this.hooks,
        services: this.services,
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
    this.hooks.clear();
  }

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
