/**
 * Options for the host-agnostic runtime constructor.
 *
 * Hosts provide every port explicitly. `bootstrap-web` is the web-specific
 * factory that fills these in with browser adapters.
 */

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
import type { ExprEngine } from '../script/expr';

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
  /** Extra plugins, appended after the built-ins unless disabled. */
  plugins?: Plugin[];
  /** Services provided before any plugin setup runs. */
  extraServices?: Array<[ServiceToken<unknown>, unknown]>;
  /** Built-in plugin ids to skip: settings, audio, save, history. */
  disableBuiltins?: string[];
  /** Optional replacement for the built-in JavaScript expression evaluator. */
  exprEngine?: ExprEngine;
  logger?: Logger;
}
