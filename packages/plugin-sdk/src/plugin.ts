import type { JsonValue } from './json';
import type { SaveRecordV1 } from './state';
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
import type { ServiceRegistry } from './services';
import type { WasmBridge } from './wasm';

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

export interface RuntimeFacade {
  start(sceneId?: string): Promise<void>;
  stop(): Promise<void>;
  capture(): SaveRecordV1;
  restore(record: SaveRecordV1): Promise<void>;
  setModes(modes: Partial<RuntimeModes>): void;
  readonly status: RuntimeStatus;
  readonly story: RuntimeStoryInfo;
  readonly services: ServiceRegistry;
  on(event: string, handler: (payload: unknown) => void): () => void;
}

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
  readonly host: HostServices;
  readonly storage: StorageAdapter;
  readonly signal: CancellationToken;
  readonly log: Logger;
  track(disposable: () => void): void;
}

export interface Plugin {
  id: string;
  version?: string;
  apiVersion?: 1;
  order?: number;
  setup(context: PluginContext): void | Promise<void>;
  teardown?(): void | Promise<void>;
  collectSaveData?(): JsonValue | undefined;
  restoreSaveData?(data: JsonValue): void;
}
