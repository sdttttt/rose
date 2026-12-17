/**
 * Typed service registry shared by plugins.
 *
 * Plugins provide services during setup and other plugins look them up by
 * token. Tokens use `Symbol.for`, so the same name resolves across packages.
 */

import type { GameSettings, HistoryEntry, SaveSlotInfo } from './state';
import type { JsonValue } from './json';
import type { DebugSnapshot } from './plugin';

/**
 * Token identifying one service in the registry. The type parameter is a
 * phantom: it exists so `createServiceToken<T>` can bind the service type to
 * the token and `provide`/`get` can check values against it at the call
 * site. Nothing reads it at runtime; there is deliberately no runtime value
 * validation.
 */
export interface ServiceToken<_T = unknown> {
  readonly key: symbol;
  readonly name: string;
}

/** Creates a globally stable token. The name is used in error messages. */
export function createServiceToken<T>(name: string): ServiceToken<T> {
  return { key: Symbol.for(`lp.service.${name}`), name };
}

/**
 * Builds one `extraServices` entry with real type checking. The pair type is
 * erased (heterogeneous tokens cannot share a typed element), but the helper
 * pins `value` to the token's type at the construction site, so a mismatched
 * value fails to compile instead of silently entering the registry.
 */
export function servicePair<T>(token: ServiceToken<T>, value: T): [ServiceToken<unknown>, unknown] {
  return [token, value];
}

export interface ServiceRegistry {
  /** Registers a service. The returned function removes it again. */
  provide<T>(token: ServiceToken<T>, value: T): () => void;
  /** Throws when the service is missing. */
  get<T>(token: ServiceToken<T>): T;
  tryGet<T>(token: ServiceToken<T>): T | undefined;
  /**
   * Notified when the service becomes available. The listener fires
   * immediately with the current value when the service already exists, and
   * again on each later provide. Listeners run synchronously inside `provide`
   * and must be cheap; they must not call back into the same registry
   * (provide/get inside a listener is forbidden). Listener errors are logged,
   * never thrown into the provider.
   */
  watch<T>(token: ServiceToken<T>, listener: (value: T) => void): () => void;
}

/** Public save/load API exposed to plugins and UI. */
export interface SaveService {
  list(): Promise<SaveSlotInfo[]>;
  save(slot: string): Promise<void>;
  load(slot: string): Promise<void>;
  remove(slot: string): Promise<void>;
  saveAuto(): Promise<void>;
}

export interface SettingsService {
  get(): GameSettings;
  update(patch: Partial<GameSettings>): void;
  subscribe(callback: (settings: GameSettings) => void): () => void;
}

export interface HistoryService {
  list(): readonly HistoryEntry[];
  clear(): void;
  subscribe(callback: (entries: readonly HistoryEntry[]) => void): () => void;
}

export const SaveServiceToken = createServiceToken<SaveService>('save');
export const SettingsServiceToken = createServiceToken<SettingsService>('settings');
export const HistoryServiceToken = createServiceToken<HistoryService>('history');

/** A pause point for the debug gate; resolved against compiled labels. */
export interface DebugBreakpoint {
  sceneId: string;
  /** Label in the scene; resolved to its instruction index. */
  label?: string;
  /** Direct instruction index; used when `label` is omitted. */
  pc?: number;
}

/**
 * Debug control surface provided by the optional `debug` plugin.
 *
 * All mutating calls throw `RuntimeError` when there is no active run or the
 * requested scene/label does not exist. `jumpToLabel` follows story jump
 * semantics (cross-scene jumps clear the call stack) but discards pending
 * work, so the stage may not match the story state afterwards.
 */
export interface DebugService {
  /** Same data as `RuntimeFacade.inspect()`. */
  inspect(): DebugSnapshot;
  /** Jumps the current run to a label in a scene. */
  jumpToLabel(sceneId: string, label: string): void;
  /** Writes one story variable and notifies subscribers. */
  setVar(name: string, value: JsonValue): void;
  /** Executes exactly one instruction from a paused state; throws otherwise. */
  step(): void;
  /** Continues a run paused at a breakpoint. */
  resume(): void;
  /** Replaces the breakpoint set; labels are resolved immediately. */
  setBreakpoints(points: DebugBreakpoint[]): void;
  /** Notified on pauses, resumes, jumps, and variable writes. */
  subscribe(callback: (snapshot: DebugSnapshot) => void): () => void;
}

export const DebugServiceToken = createServiceToken<DebugService>('debug');
