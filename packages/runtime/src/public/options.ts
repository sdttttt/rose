import type {
  AssetSource,
  AudioBackend,
  Clock,
  EnvPort,
  Logger,
  Plugin,
  PresenterPort,
  ServiceToken,
  StagePort,
  StorageAdapter,
  WasmBridge,
} from '@rose/plugin-sdk';
import type { StoryInput } from '../script/ir';

export interface RuntimePorts {
  clock: Clock;
  env: EnvPort;
  storage: StorageAdapter;
  audio: AudioBackend;
  assets: AssetSource;
  stage: StagePort;
  presenter: PresenterPort;
  wasm?: WasmBridge;
}

export interface CreateRuntimeOptions {
  story: StoryInput;
  ports: RuntimePorts;
  plugins?: Plugin[];
  extraServices?: Array<[ServiceToken<unknown>, unknown]>;
  disableBuiltins?: string[];
  logger?: Logger;
}
