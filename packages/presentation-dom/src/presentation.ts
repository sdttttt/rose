/**
 * Presentation root: viewport, scaled stage, layer stack, stage, presenter,
 * and input control. Created once by `bootstrap-web` and disposed with the runtime.
 */

import type { AssetSource, Clock, EnvPort, StagePort } from '@rose/plugin-sdk';
import type { DesignSize, StageFactoryDeps } from '@rose/presentation-core';
import { computeStageScale, LayerStack } from '@rose/presentation-core';
import { el } from './dom/dom';
import type { InputControl } from './input/service';
import type { PresentationPreferences } from './presenter/dom-presenter';
import { DomPresenter } from './presenter/dom-presenter';
import { DomStage } from './stage/stage';
import { applyTheme, type ThemeTokens } from './theme';

export type { StageFactoryDeps } from '@rose/presentation-core';

/** Creates the visual stage. The default implementation is the DOM stage. */
export type StageFactory = (deps: StageFactoryDeps) => StagePort;

export interface DomPresentationOptions {
  root: HTMLElement;
  clock: Clock;
  env: EnvPort;
  assets: AssetSource;
  design?: DesignSize;
  theme?: Partial<ThemeTokens>;
  getPreferences?: () => PresentationPreferences;
  /**
   * Consults interaction policies (wired to `runtime.bail` by the web
   * bootstrap) before the presenter acts; see `DomPresenterOptions`.
   */
  bail?: (event: string, payload: unknown) => unknown;
  /** Replaces the DOM stage (backgrounds and characters) with a custom StagePort. */
  stageFactory?: StageFactory;
}

export class DomPresentation {
  readonly viewport: HTMLElement;
  readonly stageElement: HTMLElement;
  readonly layers: LayerStack;
  readonly stage: StagePort;
  readonly presenter: DomPresenter;
  readonly input: InputControl;
  private readonly unsubscribers: Array<() => void> = [];
  private disposed = false;

  constructor(private readonly options: DomPresentationOptions) {
    const design = options.design ?? { width: 1920, height: 1080 };
    this.viewport = el('div', { className: 'lp-viewport' });
    this.stageElement = el('div', { className: 'lp-stage' });
    this.stageElement.style.width = `${design.width}px`;
    this.stageElement.style.height = `${design.height}px`;
    this.viewport.appendChild(this.stageElement);
    options.root.appendChild(this.viewport);

    this.layers = new LayerStack(this.viewport, this.stageElement);
    applyTheme(this.stageElement, options.theme);

    const stageDeps: StageFactoryDeps = {
      layers: this.layers,
      assets: options.assets,
      clock: options.clock,
      env: options.env,
      design,
    };
    let stage: StagePort;
    try {
      stage = options.stageFactory ? options.stageFactory(stageDeps) : new DomStage(stageDeps);
    } catch (error) {
      // A failing stage factory (for example a GL presentation without a
      // WebGL2 context) must not leave a half-mounted presentation behind.
      // The presenter does not exist yet — only the mounted containers do.
      this.viewport.remove();
      throw error;
    }
    this.stage = stage;
    this.presenter = new DomPresenter({
      layers: this.layers,
      clock: options.clock,
      root: this.viewport,
      ...(options.getPreferences === undefined ? {} : { getPreferences: options.getPreferences }),
      ...(options.bail === undefined ? {} : { bail: options.bail }),
    });
    this.input = {
      setEnabled: (enabled: boolean) => this.presenter.setInputEnabled(enabled),
    };

    const update = (): void => {
      const scale = computeStageScale(options.env.viewport(), design);
      this.stageElement.style.setProperty('--lp-scale', String(scale));
    };
    update();
    this.unsubscribers.push(options.env.onResize(update));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    this.presenter.dispose();
    this.stage.dispose();
    this.viewport.remove();
  }
}
