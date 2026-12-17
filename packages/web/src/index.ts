/**
 * Web bootstrap: the only place where browser adapters are assembled.
 *
 * Compiles the story, creates the DOM presentation, builds the default web
 * ports, and hands everything to `createRuntime`. It also wraps destroy() so
 * the presentation is cleaned up after the runtime.
 */

import type {
  AssetLoader,
  AssetSource,
  AudioBackend,
  Clock,
  EnvPort,
  Logger,
  Plugin,
  StorageAdapter,
  WasmBridge,
} from '@rose/plugin-sdk';
import { servicePair, SettingsServiceToken } from '@rose/plugin-sdk';
import { createRuntime, compileStory, type CompiledStory, type StoryInput } from '@rose/runtime';
import type { ExprEngine, Runtime } from '@rose/runtime';
import {
  applyTheme,
  createDefaultUiPlugin,
  createTitleScreen,
  DomPresentation,
  InputControlToken,
  LayerServiceToken,
  type DomPresentationOptions,
  type PresentationPreferences,
  type ThemeTokens,
  type TitleScreenHandle,
  type TitleScreenSpec,
} from '@rose/presentation-dom';
import { WebClock } from './adapters/clock';
import { WebEnv } from './adapters/env';
import { WebAssets } from './adapters/assets';
import { WebAssetLoader } from './adapters/asset-loader';
import { IndexedDbStorage } from './adapters/storage';
import { HtmlAudioBackend } from './adapters/audio';
import { AssetLoaderToken } from '@rose/plugin-sdk';

export interface CreateWebRuntimeOptions {
  root: HTMLElement;
  story: StoryInput;
  theme?: Partial<ThemeTokens>;
  /**
   * Renders a configuration-driven title screen and owns the first
   * `start()` call. `false` or omitted keeps the host in charge of starting.
   */
  titleScreen?: TitleScreenSpec | false;
  /**
   * Replaces the presentation factory; defaults to the DOM presentation.
   * `@rose/presentation-gl` ships `createGlPresentationFactory()` for a
   * WebGL2-backed stage that falls back to the DOM stage without WebGL2.
   */
  presentation?: PresentationFactory;
  storage?: StorageAdapter;
  audio?: AudioBackend;
  clock?: Clock;
  env?: EnvPort;
  assets?: AssetSource;
  wasm?: WasmBridge;
  plugins?: Plugin[];
  disableBuiltins?: string[];
  /** Optional replacement for the built-in JavaScript expression evaluator. */
  exprEngine?: ExprEngine;
  logger?: Logger;
  databaseName?: string;
  /**
   * Replaces the built-in asset preloader (`WebAssetLoader`). The loader is
   * published as the `AssetLoaderToken` service; the core never requires it.
   * Set to `false` to run without one.
   */
  assetLoader?: false | ((assets: AssetSource) => AssetLoader);
}

/** Default logger used when the app does not inject one. */
const consoleLogger: Logger = {
  debug: (...args) => console.debug('[rose]', ...args),
  info: (...args) => console.info('[rose]', ...args),
  warn: (...args) => console.warn('[rose]', ...args),
  error: (...args) => console.error('[rose]', ...args),
};

function isCompiled(story: StoryInput): story is CompiledStory {
  return story.format === 'lp-story-ir/1';
}

/**
 * Builds the presentation (stage, presenter, layers, input). Both
 * `DomPresentation` and the GL-flavored variant from `presentation-gl`
 * satisfy this signature.
 */
export type PresentationFactory = (options: DomPresentationOptions) => DomPresentation;

/** Default presentation factory: the DOM presentation. */
const defaultPresentation: PresentationFactory = (options) => new DomPresentation(options);

/**
 * Creates a ready-to-use runtime for a browser page.
 * Hosts may override any port (storage, audio, clock, env, assets, wasm).
 */
export function createWebRuntime(options: CreateWebRuntimeOptions): Runtime {
  const compiled = isCompiled(options.story) ? options.story : compileStory(options.story);
  const clock = options.clock ?? new WebClock();
  const env = options.env ?? new WebEnv(options.root);
  const assets = options.assets ?? new WebAssets({ manifest: compiled.assets });
  const storage =
    options.storage ?? new IndexedDbStorage({ databaseName: options.databaseName ?? 'lp-runtime' });
  const audio = options.audio ?? new HtmlAudioBackend({ assets, clock });

  // The presenter reads text speed and auto delay lazily, because the
  // settings service does not exist yet when the presentation is created.
  let runtime: Runtime | undefined;
  const getPreferences = (): PresentationPreferences => {
    const settings = runtime?.services.tryGet(SettingsServiceToken)?.get();
    return {
      textSpeed: settings?.textSpeed ?? 36,
      autoDelayMs: settings?.autoDelayMs ?? 900,
    };
  };
  // Same late binding for interaction policies: the presenter consults them
  // through the runtime's hook registry once it exists.
  const bail = (event: string, payload: unknown): unknown =>
    runtime?.bail(event, payload) ?? undefined;

  const presentationOptions: DomPresentationOptions = {
    root: options.root,
    clock,
    env,
    assets,
    design: compiled.design,
    ...(options.theme === undefined ? {} : { theme: options.theme }),
    getPreferences,
    bail,
  };
  const presentation = (options.presentation ?? defaultPresentation)(presentationOptions);

  const disabled = new Set(options.disableBuiltins ?? []);
  const plugins: Plugin[] = [];
  if (!disabled.has('default-ui')) plugins.push(createDefaultUiPlugin());
  plugins.push(...(options.plugins ?? []));

  // Optional asset preloader: published as a service so plugins can look it
  // up (AssetLoaderToken); the core itself never requires preloading.
  // servicePair keeps the value type-checked against its token.
  const extraServices = [
    servicePair(LayerServiceToken, presentation.layers),
    servicePair(InputControlToken, presentation.input),
  ];
  if (options.assetLoader !== false) {
    const loader =
      typeof options.assetLoader === 'function'
        ? options.assetLoader(assets)
        : new WebAssetLoader({ assets });
    extraServices.push(servicePair(AssetLoaderToken, loader));
  }

  runtime = createRuntime({
    story: compiled,
    ports: {
      clock,
      env,
      storage,
      audio,
      assets,
      stage: presentation.stage,
      presenter: presentation.presenter,
      ...(options.wasm === undefined ? {} : { wasm: options.wasm }),
    },
    plugins,
    // DOM-specific services are injected instead of living in the core.
    extraServices,
    ...(options.disableBuiltins === undefined ? {} : { disableBuiltins: options.disableBuiltins }),
    ...(options.exprEngine === undefined ? {} : { exprEngine: options.exprEngine }),
    logger: options.logger ?? consoleLogger,
  });

  // The title screen mounts above the stage and owns the first start().
  // It is created after createRuntime so the closure sees the final runtime.
  let titleScreen: TitleScreenHandle | undefined;
  if (options.titleScreen) {
    const handle = createTitleScreen(options.titleScreen, {
      onStart: () => {
        if (!runtime) return;
        handle.hide();
        handle.clearError();
        void runtime.start().catch((error: unknown) => {
          console.error(error);
          handle.show();
          handle.showError(
            error instanceof Error ? `启动失败：${error.message}` : '启动失败，请查看控制台。',
          );
        });
      },
    });
    titleScreen = handle;
    applyTheme(handle.element, options.theme);
    options.root.appendChild(handle.element);
  }

  // Always tear down the DOM presentation, even if runtime teardown fails.
  const originalDestroy = runtime.destroy.bind(runtime);
  runtime.destroy = async (): Promise<void> => {
    try {
      await originalDestroy();
    } finally {
      titleScreen?.dispose();
      presentation.dispose();
    }
  };

  return runtime;
}

export { defineStory } from '@rose/runtime';
export type {
  CompiledStory,
  StoryInput,
  StorySource,
  SourceCommand,
  ChoiceOptionSource,
  Expr,
  ExprEngine,
  Runtime,
} from '@rose/runtime';
export type {
  DomPresentationOptions,
  ThemeTokens,
  PresentationPreferences,
  TitleScreenSpec,
} from '@rose/presentation-dom';
export type { Plugin, Logger, SaveService, AssetLoader, AssetLoadProgress } from '@rose/plugin-sdk';

export {
  SaveServiceToken,
  SettingsServiceToken,
  HistoryServiceToken,
  AssetLoaderToken,
} from '@rose/plugin-sdk';
export { InputControlToken, LayerServiceToken } from '@rose/presentation-dom';
export { createWasmExprEngine, WasmExprEngine } from '@rose/wasm-expr';
