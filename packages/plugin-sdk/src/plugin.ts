/**
 * Plugin contract and the slice of the runtime that plugins may use.
 *
 * Plugins are registered statically through the host's plugin list; the
 * runtime can also install/uninstall them while running (see
 * `RuntimeFacade.installPlugin` / `uninstallPlugin`). Plugins can add
 * services, commands, and hooks, and they can store JSON data inside save
 * records.
 */

import type { JsonValue } from './json';
import type { Schema } from './schema';
import type { SaveRecordV1 } from './state';
import type {
  RuntimeEventName,
  RuntimeEventPayloads,
  RuntimePolicyName,
  RuntimePolicyResults,
} from './events';
import type {
  AssetSource,
  AudioBackend,
  CancellationToken,
  Clock,
  EnvPort,
  StorageAdapter,
} from './ports';
import type { CommandRegistry } from './commands';
import type { HookRegistry } from './hooks';
import type { ServiceRegistry, ServiceToken } from './services';
import type { TextTransformRegistry } from './transform';
import type { WasmBridge } from './wasm';

/**
 * `waiting` means the runtime is blocked on a pending say/choice/wait.
 * `finished`/`stopped` are terminal for one run; `destroyed` is terminal for the instance.
 */
export type RuntimeStatus =
  | 'idle'
  | 'loading'
  | 'running'
  | 'waiting'
  | 'paused'
  | 'finished'
  | 'stopped'
  | 'error'
  | 'destroyed';

export interface RuntimeModes {
  auto: boolean;
  skip: boolean;
}

export interface RuntimeStoryInfo {
  id: string;
  version: number;
  title: string;
  fingerprint: string;
}

/** Short human-readable description of the current pending work. */
export interface DebugPendingSummary {
  kind: 'say' | 'choice' | 'wait' | 'plugin';
  summary: string;
}

/**
 * Lightweight read-only view of the interpreter for debugging tools.
 *
 * Unlike `capture()`, `inspect()` never throws before the story starts and
 * does not collect stage, audio, or plugin data. All fields are copies, so
 * callers cannot mutate interpreter state through a snapshot.
 */
export interface DebugSnapshot {
  status: RuntimeStatus;
  /** True while execution is held by the debug gate (breakpoint or step). */
  paused: boolean;
  /** Null before the story starts. */
  sceneId: string | null;
  /** Index into the scene's instruction array; -1 before the story starts. */
  pc: number;
  callStack: Array<{ sceneId: string; pc: number }>;
  vars: Record<string, JsonValue>;
  pending: DebugPendingSummary | null;
}

/** Result of `RuntimeFacade.installPlugin`. */
export type PluginInstallResult =
  | { ok: true; id: string }
  | { ok: false; reason: 'missing-deps'; id: string; missing: string[] };

/** Result of `RuntimeFacade.uninstallPlugin`. */
export type PluginUninstallResult =
  | {
      ok: true;
      id: string /** Plugins removed together with it under `cascade`. */;
      cascaded: string[];
    }
  | {
      ok: false;
      reason: 'unknown-plugin' | 'dependents-active' | 'command-in-flight';
      id: string;
      /** Present when `reason` is `'dependents-active'`. */
      dependents?: string[];
    };

/** The narrow runtime API available to plugins and UI. */
export interface RuntimeFacade {
  start(sceneId?: string): Promise<void>;
  stop(): Promise<void>;
  capture(): SaveRecordV1;
  restore(record: SaveRecordV1): Promise<void>;
  /** Read-only execution snapshot for debugging tools; never throws. */
  inspect(): DebugSnapshot;
  setModes(modes: Partial<RuntimeModes>): void;
  readonly status: RuntimeStatus;
  readonly story: RuntimeStoryInfo;
  readonly services: ServiceRegistry;
  /** Typed variant for catalogued events; see `RuntimeEventPayloads`. */
  on<K extends RuntimeEventName>(
    event: K,
    handler: (payload: RuntimeEventPayloads[K]) => void,
  ): () => void;
  on(event: string, handler: (payload: unknown) => void): () => void;
  /**
   * Dispatches a policy event through the plugin hooks and returns the
   * short-circuit value. The mirror of `on` for hosts and UI layers that
   * need to consult policies (for example the presenter's advance check);
   * plugins usually dispatch through `context.hooks` instead.
   */
  bail<K extends RuntimePolicyName>(
    event: K,
    payload: RuntimeEventPayloads[K],
  ): RuntimePolicyResults[K] | undefined;
  bail(event: string, payload?: unknown): unknown;
  /**
   * Installs one plugin at runtime. Declaration errors (duplicate id against
   * any existing plugin, unsupported `apiVersion`) throw exactly like at
   * startup; a failed `setup()` rolls back every side effect collected so
   * far and rethrows. Missing required services are soft: the plugin is
   * skipped with a warning and the result reports the missing token names —
   * a skipped plugin is *not* retried when its dependencies show up later;
   * installing it again is the explicit activation path. Installations are
   * serialized through the same lifecycle queue as start/restore/stop.
   */
  installPlugin(plugin: Plugin): Promise<PluginInstallResult>;
  /**
   * Uninstalls a previously added plugin (builtin or installed). By default
   * the uninstall is refused while other plugins still consume services the
   * target provides; `cascade: true` removes those dependents first, in
   * reverse setup order. Uninstalling rejects while an atomic plugin command
   * is in flight. Save records keep their old slices — the uninstalled
   * plugin simply stops contributing to new saves, and restores ignore
   * slices whose plugin is gone.
   */
  uninstallPlugin(id: string, options?: { cascade?: boolean }): Promise<PluginUninstallResult>;
}

/** Host adapters injected by the application. */
export interface HostServices {
  clock: Clock;
  env: EnvPort;
  storage: StorageAdapter;
  audio: AudioBackend;
  assets: AssetSource;
  wasm: WasmBridge | null;
}

export interface Logger {
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

/** Logger that discards everything. Useful for tests. */
export const nullLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};

export interface PluginContext {
  readonly runtime: RuntimeFacade;
  readonly commands: CommandRegistry;
  readonly hooks: HookRegistry;
  readonly services: ServiceRegistry;
  /**
   * Ordered text pipeline: transformers rewrite `DialogueLine`s before they
   * reach the presenter, history, and saves. See `./transform`.
   */
  readonly textTransforms: TextTransformRegistry;
  readonly host: HostServices;
  /** Storage namespaced to this plugin id. */
  readonly storage: StorageAdapter;
  /** Aborted when the runtime is destroyed. */
  readonly signal: CancellationToken;
  readonly log: Logger;
  /**
   * Registers a cleanup function; cleaned up in reverse order on teardown.
   * Disposables returned by `hooks.on` / `commands.register` /
   * `services.provide` / `textTransforms.register` / `services.watch` are
   * collected automatically, so `track` is only needed for other resources.
   * Accepts async disposers; teardown awaits them.
   */
  track(disposable: () => void | Promise<void>): void;
  /**
   * Runs background work as a tracked task. The callback receives a signal
   * aborted when this plugin's signal aborts (teardown/destroy), so the task
   * can settle deterministically. Teardown waits for in-flight tasks (with a
   * timeout) before running disposers. Tasks returned without being awaited
   * still settle on abort; fire-and-forget async work outside `task()` is an
   * anti-pattern — it cannot be cleaned up or joined.
   */
  task<T>(run: (signal: CancellationToken) => T | Promise<T>): Promise<T>;
  /**
   * Registers a fresh-run reset. The callback fires synchronously when a run
   * starts with `restore: false` (before `story:start` is emitted) and never
   * on restore — this is the structural replacement for
   * `hooks.on('story:start', (p) => { if (!p.restore) reset(); })`.
   * Returning a function registers per-run cleanup: the host disposes the
   * cleanups (in reverse registration order) when the run ends — on stop,
   * on the next start/restore, and on destroy. The registration itself is
   * auto-collected on plugin teardown.
   */
  onFreshRun(reset: () => (() => void) | void): () => void;
}

/** Split dependency declaration for `Plugin.requires`. */
export interface PluginRequires {
  /** Hard dependencies: the plugin is skipped with a warning when missing. */
  readonly required?: readonly ServiceToken<unknown>[];
  /** Soft dependencies: never gate setup, only affect scheduling order. */
  readonly optional?: readonly ServiceToken<unknown>[];
}

export interface Plugin {
  id: string;
  version?: string;
  /**
   * Plugin API contract the plugin was written against. Currently only `1`
   * exists; `setup()` is skipped entirely and setup fails when a plugin
   * declares any other value, so hosts never run mismatched plugins.
   */
  apiVersion?: 1;
  /**
   * Tie-breaker among plugins whose dependencies are already satisfied:
   * lower numbers set up earlier within one scheduling round (default 100,
   * ties keep registration order). Dependency edges from `requires` always
   * win over `order`.
   */
  order?: number;
  /**
   * Services this plugin depends on. Either a plain array (all hard
   * dependencies) or a `{ required, optional }` object.
   *
   * Required tokens gate setup: the plugin is skipped with a warning when no
   * plugin or host option ever provides them. Optional tokens never gate —
   * they only affect scheduling: the plugin runs after the plugins providing
   * its optional tokens when those are available, and still runs (last) when
   * they never appear. Optional capabilities can also stay undeclared with
   * `services.watch` / `services.tryGet` graceful degradation.
   */
  requires?: readonly ServiceToken<unknown>[] | PluginRequires;
  setup(context: PluginContext): void | Promise<void>;
  teardown?(): void | Promise<void>;
  /** Returns JSON data stored under this plugin id in save records. */
  collectSaveData?(): JsonValue | undefined;
  restoreSaveData?(data: JsonValue): void;
  /**
   * Optional schema for this plugin's save data (the `collectSaveData`
   * shape). Checked fail-open on restore: schema issues are logged and this
   * plugin's `restoreSaveData` is skipped, so an incompatible save can never
   * feed a stale shape into the plugin. Declare objects with
   * `{ allowUnknownFields: true }` so saves written by newer versions stay
   * loadable.
   */
  saveDataSchema?: Schema<unknown>;
  /**
   * Semantic visual state this plugin wants preserved across saves (for
   * example a camera framing or an active tint). Must be JSON; it lands in
   * `StageSnapshot.pluginStage` under this plugin's id. Return undefined
   * when there is nothing worth preserving.
   */
  collectStageState?(): JsonValue | undefined;
  /**
   * Applies this plugin's slice after a restore has applied the stage
   * snapshot (and plugin data, so the slice may depend on it). `instant` is
   * always true today: restores never animate. Runs before `load:after` and
   * before `story:start` — reset-on-fresh-run handlers must check the
   * `story:start` payload's `restore` flag so they do not clobber the
   * restored slice.
   */
  applyStageState?(data: JsonValue, options: { instant: boolean }): void | Promise<void>;
}
