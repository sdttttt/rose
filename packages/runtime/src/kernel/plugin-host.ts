/**
 * Plugin host: setup/teardown lifecycle plus the registries plugins use.
 *
 * Built-in plugins are passed in by the runtime. Setup order follows the
 * dependency graph declared through `Plugin.requires`: every round runs the
 * plugins whose required services are all available, in ascending `order`
 * (ties keep registration order), and services provided during setup unlock
 * their consumers on a later round. Plugins with unsatisfied *optional* deps
 * are parked and run after the fixpoint (so they still run when an optional
 * provider never appears). Plugins whose required dependencies never appear
 * are skipped with a warning. Teardown runs in reverse setup order. Plugin
 * storage is namespaced so two plugins can safely reuse the same key names.
 *
 * Every disposer returned by a plugin's `hooks.on` / `commands.register` /
 * `services.provide` / `services.watch` / `textTransforms.register` call is
 * collected into the plugin's scope automatically (LIFO on teardown); the
 * `PluginContext.track()` escape hatch remains for other resources.
 */

import type {
  CancellationToken,
  CommandRegistry,
  HostServices,
  HookRegistry,
  JsonValue,
  Logger,
  Plugin,
  PluginContext,
  PluginInstallResult,
  PluginRequires,
  PluginUninstallResult,
  RuntimeFacade,
  RuntimeStatus,
  ServiceRegistry,
  ServiceToken,
  StageSnapshot,
  StorageAdapter,
  TextTransformRegistry,
} from '@rose/plugin-sdk';
import { validateSchema } from '@rose/plugin-sdk';
import { CancellationSource, MergedCancellationSource } from '../engine/cancellation';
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
  /** Disposables from explicit `track()` calls plus auto-collected ones. */
  disposables: Array<() => void | Promise<void>>;
  /** Tracked background tasks (see `PluginContext.task`); settle before teardown. */
  tasks: Set<Promise<void>>;
  /** Tokens this plugin read via `get`/`tryGet`/`watch`; enables dependents checks. */
  consumed: Set<ServiceToken<unknown>>;
  /** Tokens this plugin provided; enables dependents checks and uninstall. */
  provided: Set<ServiceToken<unknown>>;
  /** Fresh-run resets registered via `PluginContext.onFreshRun`. */
  freshRunCallbacks: Array<{ run: () => (() => void) | void }>;
}

/** Grace period before teardown stops waiting for in-flight plugin tasks. */
const TASK_JOIN_TIMEOUT_MS = 5000;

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

interface RequiredSplit {
  required: readonly ServiceToken<unknown>[];
  optional: readonly ServiceToken<unknown>[];
}

export class PluginHost {
  // Shared registries live for the whole host lifetime.
  readonly services = new ServiceRegistryImpl((error) => {
    this.options.logger.error('Service watch error', error);
  });
  readonly commands = new CommandRegistryImpl();
  readonly textTransforms: TextTransformRegistryImpl = createTextTransformRegistry((error) => {
    this.options.logger.error('Text transform error', error);
  });
  readonly hooks = new HookRegistryImpl((error, event) => {
    this.options.logger.error(`Hook error in "${event}"`, error);
  });

  // Kept in setup order so teardown can walk the list backwards.
  private states: PluginState[] = [];
  private setupDone = false;
  /** Per-run cleanups returned by fresh-run resets; alive for the current run. */
  private runScope: Array<() => void> | null = null;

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
      this.warnAmbiguousRequires(plugin);
    }

    // Extra services (for example DOM layers) must exist before plugins run.
    const extraServices = this.options.extraServices ?? [];
    for (const [token, value] of extraServices) {
      this.services.provide(token, value);
    }

    // Scheduling is a fixpoint over what plugins actually provide. Each
    // round scans the remaining plugins in `order` sequence and runs those
    // whose required services are all available right now; tokens provided
    // during setup become available immediately and unlock their consumers
    // within the same round or a later one. Plugins whose *optional* deps are
    // missing are parked (they must not wait forever, but should still run
    // after their optional providers when those show up). The loop ends when
    // a full round makes no progress: parked plugins run first, and whatever
    // still waits on missing required services is skipped with a warning.
    // Without any `requires` this degenerates to the ascending-`order` sort.
    const pending = this.options.plugins.toSorted(
      (left, right) => (left.order ?? 100) - (right.order ?? 100),
    );
    const available = new Set(extraServices.map(([token]) => token.key));
    const parked: Plugin[] = [];

    while (pending.length > 0 || parked.length > 0) {
      let progress = false;
      for (let index = 0; index < pending.length;) {
        const plugin = pending[index]!;
        const split = splitRequires(plugin);
        const missingRequired = split.required.filter((token) => !available.has(token.key));
        if (missingRequired.length > 0) {
          index += 1;
          continue;
        }
        pending.splice(index, 1);
        const missingOptional = split.optional.filter((token) => !available.has(token.key));
        if (missingOptional.length > 0) {
          parked.push(plugin);
          continue;
        }
        await this.setupPlugin(plugin, available);
        progress = true;
      }
      if (!progress) {
        if (parked.length > 0) {
          // Optional providers never showed up; parked plugins run anyway.
          // Their provides may still unlock remaining pending plugins.
          const stillParked = parked.splice(0, parked.length);
          for (const plugin of stillParked) {
            await this.setupPlugin(plugin, available);
            progress = true;
          }
          continue;
        }
        // Nothing ran and no service appeared this round: every remaining
        // plugin waits on tokens that will never be provided.
        for (const plugin of pending) {
          const missing = splitRequires(plugin)
            .required.filter((token) => !available.has(token.key))
            .map((token) => `"${token.name}"`);
          this.options.logger.warn(
            `Plugin "${plugin.id}" skipped: missing required service ${missing.join(', ')}`,
          );
        }
        break;
      }
    }

    this.setupDone = true;
  }

  /** Warns when a plugin declares the same token required and optional. */
  private warnAmbiguousRequires(plugin: Plugin): void {
    const requires = plugin.requires;
    if (!requires || Array.isArray(requires)) return;
    const object = requires as PluginRequires;
    const required = new Set((object.required ?? []).map((token) => token.key));
    for (const token of object.optional ?? []) {
      if (required.has(token.key)) {
        this.options.logger.warn(
          `Plugin "${plugin.id}" declares "${token.name}" as both required and optional; ` +
            'treating it as required.',
        );
      }
    }
  }

  /** Builds one plugin's context and runs its setup. */
  private async setupPlugin(plugin: Plugin, available: Set<symbol>): Promise<void> {
    // Each plugin gets its own cancellation signal and storage namespace.
    const source = new CancellationSource();
    const disposables: Array<() => void | Promise<void>> = [];
    const tasks = new Set<Promise<void>>();
    // Records what this plugin provides (for scheduling) and consumes (for
    // future dependents checks); the registrations themselves land in the
    // shared registries, which still reject duplicate tokens.
    const provided = new Set<ServiceToken<unknown>>();
    const consumed = new Set<ServiceToken<unknown>>();

    const services: ServiceRegistry = {
      provide: (token, value) => {
        provided.add(token);
        const dispose = this.services.provide(token, value);
        disposables.push(dispose);
        return dispose;
      },
      get: (token) => {
        consumed.add(token);
        return this.services.get(token);
      },
      tryGet: (token) => {
        consumed.add(token);
        return this.services.tryGet(token);
      },
      watch: (token, listener) => {
        consumed.add(token);
        const dispose = this.services.watch(token, listener);
        disposables.push(dispose);
        return dispose;
      },
    };
    const commands: CommandRegistry = {
      register: (name, handler, metadata) => {
        const dispose = this.commands.register(name, handler, metadata);
        disposables.push(dispose);
        return dispose;
      },
      get: (name) => this.commands.get(name),
      getMetadata: (name) => this.commands.getMetadata(name),
    };
    const hooks: HookRegistry = {
      on: (event: string, handler: (payload: unknown) => void): (() => void) => {
        const dispose = this.hooks.on(event, handler);
        disposables.push(dispose);
        return dispose;
      },
      emit: (event, payload) => this.hooks.emit(event, payload),
      bail: (event: string, payload?: unknown): unknown => this.hooks.bail(event, payload),
    };
    const textTransforms: TextTransformRegistry = {
      register: (transformer) => {
        const dispose = this.textTransforms.register(transformer);
        disposables.push(dispose);
        return dispose;
      },
      cascade: (transformer) => {
        const dispose = this.textTransforms.cascade(transformer);
        disposables.push(dispose);
        return dispose;
      },
    };

    const state: PluginState = {
      plugin,
      context: null as unknown as PluginContext,
      source,
      disposables,
      tasks,
      consumed,
      provided,
      freshRunCallbacks: [],
    };

    const context: PluginContext = {
      runtime: this.options.runtime,
      commands,
      hooks,
      services,
      textTransforms,
      host: this.options.host,
      storage: namespacedStorage(this.options.host.storage, plugin.id),
      signal: source.token,
      log: this.options.logger,
      track(disposable) {
        disposables.push(disposable);
      },
      task(run) {
        // The task signal merges the plugin signal: aborting the plugin
        // (teardown/destroy) aborts the task so it can settle instead of
        // hanging teardown.
        const merged = new MergedCancellationSource([source.token]);
        const promise = Promise.resolve().then(() => run(merged.token));
        const settled = promise.then(
          () => {},
          () => {},
        );
        tasks.add(settled);
        void settled.then(() => {
          tasks.delete(settled);
        });
        // Mark the original promise handled (and log) even when the plugin
        // fire-and-forgets the task; awaiting callers still see the rejection.
        promise.catch((error) => {
          state.context.log.error(`Plugin task failed: ${plugin.id}`, error);
        });
        return promise;
      },
      onFreshRun(reset) {
        const record = { run: reset };
        state.freshRunCallbacks.push(record);
        const dispose = () => {
          const callbacks = state.freshRunCallbacks;
          const index = callbacks.indexOf(record);
          if (index >= 0) callbacks.splice(index, 1);
        };
        disposables.push(dispose);
        return dispose;
      },
    };
    state.context = context;

    this.states.push(state);
    try {
      await plugin.setup(context);
    } catch (error) {
      this.options.logger.error(`Plugin setup failed: ${plugin.id}`, error);
      // Roll back every side effect collected so far: a failed install must
      // not leave half of a plugin behind (same discipline at startup).
      await this.teardownState(state, 'setup-failed');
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
      await this.teardownState(state, 'teardown');
    }
    // Every plugin-scope registration should be gone by now; anything left
    // means a plugin registered through the unscoped global view instead of
    // its context. Surface it before the final safety-net clear.
    const extraNames = new Set((this.options.extraServices ?? []).map(([token]) => token.name));
    for (const name of this.services.providedNames()) {
      if (!extraNames.has(name)) {
        this.options.logger.warn(
          `Service leaked after teardown: "${name}" (its provider did not clean up)`,
        );
      }
    }
    this.services.clear();
    this.commands.clear();
    this.textTransforms.clear();
    this.hooks.clear();
    this.runScope = null;
  }

  /** Opens a fresh per-run scope for cleanups returned by fresh-run resets. */
  beginRunScope(): void {
    this.runScope = [];
  }

  /**
   * Fires the fresh-run resets in setup order, before `story:start`.
   * Cleanups returned by a reset join the current run scope and are disposed
   * when the run ends. One failing reset never blocks the others.
   */
  fireFreshRun(): void {
    const scope = this.runScope;
    if (!scope) return;
    for (const state of this.states) {
      for (const record of [...state.freshRunCallbacks]) {
        try {
          const cleanup = record.run();
          if (cleanup) scope.push(cleanup);
        } catch (error) {
          this.options.logger.error(`Plugin fresh-run reset failed: ${state.plugin.id}`, error);
        }
      }
    }
  }

  /**
   * Disposes the current run's cleanups in reverse registration order.
   * Errors are logged and skipped; the scope is empty afterwards.
   */
  async endRunScope(): Promise<void> {
    const scope = this.runScope;
    this.runScope = null;
    if (!scope) return;
    for (const dispose of scope.toReversed()) {
      try {
        await dispose();
      } catch (error) {
        this.options.logger.error('Run scope dispose failed', error);
      }
    }
  }

  /**
   * Tears down one plugin: cancels its signal (aborting tracked tasks),
   * joins those tasks, runs `teardown()`, then disposes its collected
   * disposables in reverse. The auto-collected registry disposables remove
   * the plugin's commands, hooks, services, and transformers along the way.
   * Errors are isolated; the state is removed from the host either way.
   */
  private async teardownState(state: PluginState, reason: string): Promise<void> {
    const index = this.states.indexOf(state);
    if (index >= 0) this.states.splice(index, 1);
    state.source.cancel(reason);
    await this.joinTasks(state);
    try {
      await state.plugin.teardown?.();
    } catch (error) {
      this.options.logger.error(`Plugin teardown failed: ${state.plugin.id}`, error);
    }
    // Disposers are also reversed: last registered, first removed. Async
    // disposers are awaited serially to keep the LIFO order meaningful.
    for (const disposable of state.disposables.toReversed()) {
      try {
        await disposable();
      } catch (error) {
        this.options.logger.error(`Plugin disposable failed: ${state.plugin.id}`, error);
      }
    }
  }

  /**
   * Installs one plugin at runtime. Declaration errors (duplicate id,
   * unsupported apiVersion) throw exactly like at startup; missing required
   * services are soft (the plugin is skipped and reported, never retried
   * automatically). Skipped plugins do not activate later when their
   * dependencies appear — installing them again is the explicit path.
   */
  async install(plugin: Plugin): Promise<PluginInstallResult> {
    if (!this.setupDone) {
      throw new Error('Plugin host is not ready: setup has not finished.');
    }
    // Same declaration checks as startup: declaration bugs fail loudly.
    if (this.states.some((state) => state.plugin.id === plugin.id)) {
      throw new Error(`Duplicate plugin id: ${plugin.id}`);
    }
    if (plugin.apiVersion !== undefined && plugin.apiVersion !== SUPPORTED_PLUGIN_API_VERSION) {
      throw new Error(
        `Unsupported plugin apiVersion: ${plugin.id} declares ${plugin.apiVersion}, ` +
          `this runtime supports ${SUPPORTED_PLUGIN_API_VERSION}.`,
      );
    }
    this.warnAmbiguousRequires(plugin);

    const available = new Set(this.services.providedKeys());
    const missing = splitRequires(plugin).required.filter((token) => !available.has(token.key));
    if (missing.length > 0) {
      const names = missing.map((token) => `"${token.name}"`);
      this.options.logger.warn(
        `Plugin "${plugin.id}" skipped: missing required service ${names.join(', ')}`,
      );
      return {
        ok: false,
        reason: 'missing-deps',
        id: plugin.id,
        missing: missing.map((token) => token.name),
      };
    }

    await this.setupPlugin(plugin, available);
    this.hooks.emit('plugin:installed', { id: plugin.id });
    return { ok: true, id: plugin.id };
  }

  /**
   * Uninstalls one plugin and (under `cascade`) every plugin that consumes
   * services it provides, transitively. Default refuses while dependents
   * exist. The target's own registrations vanish through its collected
   * disposables; pending interact commands of a removed plugin are skipped
   * with a warning when they settle (existing semantics).
   */
  async uninstall(id: string, options?: { cascade?: boolean }): Promise<PluginUninstallResult> {
    if (!this.setupDone) {
      throw new Error('Plugin host is not ready: setup has not finished.');
    }
    const target = this.states.find((state) => state.plugin.id === id);
    if (!target) {
      return { ok: false, reason: 'unknown-plugin', id };
    }

    // Compute the removal set: the target plus, under cascade, the
    // transitive closure of plugins consuming what the set provides.
    const removeSet = new Set<PluginState>([target]);
    if (options?.cascade === true) {
      let changed = true;
      while (changed) {
        changed = false;
        for (const state of this.states) {
          if (removeSet.has(state)) continue;
          const consumesFromSet = [...state.consumed].some((token) =>
            [...removeSet].some((removed) => removed.provided.has(token)),
          );
          if (consumesFromSet) {
            removeSet.add(state);
            changed = true;
          }
        }
      }
    }

    // Default: refuse while other plugins still consume removed services.
    const dependents = this.states
      .filter(
        (state) =>
          !removeSet.has(state) &&
          [...state.consumed].some((token) =>
            [...removeSet].some((removed) => removed.provided.has(token)),
          ),
      )
      .map((state) => state.plugin.id);
    if (dependents.length > 0) {
      this.options.logger.warn(
        `Plugin "${id}" not uninstalled: services still used by ${dependents.join(', ')}`,
      );
      return { ok: false, reason: 'dependents-active', id, dependents };
    }

    // Remove in reverse setup order: consumers before providers.
    const doomed = this.states.filter((state) => removeSet.has(state)).toReversed();
    for (const state of doomed) {
      await this.teardownState(state, 'uninstall');
      for (const token of state.provided) {
        if (this.services.hasKey(token.key)) {
          this.options.logger.warn(
            `Service leaked after uninstall: "${token.name}" ` +
              '(its provider registered outside its plugin scope)',
          );
        }
      }
    }
    const cascaded = doomed.map((state) => state.plugin.id).filter((removed) => removed !== id);
    this.hooks.emit('plugin:uninstalled', { id, cascaded });
    return { ok: true, id, cascaded };
  }

  /**
   * Waits for a plugin's tracked tasks to settle. The plugin signal is
   * already cancelled at this point, so well-behaved tasks settle on their
   * own; the timeout only guards against ones that ignore the signal.
   */
  private async joinTasks(state: PluginState): Promise<void> {
    const tasks = [...state.tasks];
    if (tasks.length === 0) return;
    let settled = false;
    let timer: number | undefined;
    await Promise.race([
      Promise.all(tasks).then(() => {
        settled = true;
      }),
      new Promise<void>((resolve) => {
        timer = this.options.host.clock.setTimeout(resolve, TASK_JOIN_TIMEOUT_MS);
      }),
    ]);
    if (timer !== undefined) this.options.host.clock.clearTimeout(timer);
    if (!settled) {
      this.options.logger.error(
        `Plugin "${state.plugin.id}" tasks did not settle within ${TASK_JOIN_TIMEOUT_MS}ms; ` +
          'continuing teardown.',
      );
    }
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
        // Fail-open schema gate: an incompatible save is logged and skipped
        // instead of feeding a stale shape into the plugin.
        const schema = state.plugin.saveDataSchema;
        if (schema) {
          const issues = validateSchema(schema, pluginData);
          if (issues.length > 0) {
            this.options.logger.error(
              `Plugin save data failed schema validation: ${state.plugin.id}; restore skipped`,
              issues.map((issue) => `${issue.message} (${issue.path.join('.') || 'root'})`),
            );
            continue;
          }
        }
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

/** Normalizes the array or object form of `Plugin.requires`. */
function splitRequires(plugin: Plugin): RequiredSplit {
  const requires = plugin.requires;
  if (!requires) return { required: [], optional: [] };
  if (Array.isArray(requires)) {
    return { required: requires as readonly ServiceToken<unknown>[], optional: [] };
  }
  const object = requires as PluginRequires;
  return {
    required: object.required ?? [],
    optional: object.optional ?? [],
  };
}

export type { RuntimeStatus, CancellationToken };
