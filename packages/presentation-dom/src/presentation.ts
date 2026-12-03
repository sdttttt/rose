/**
 * Presentation root: viewport, scaled stage, layer stack, stage, presenter,
 * and input control. Created once by `bootstrap-web` and disposed with the runtime.
 */

import type { AssetSource, Clock, EnvPort } from '@rose/plugin-sdk';
import { el } from './dom/dom';
import type { InputControl } from './input/service';
import type { PresentationPreferences } from './presenter/dom-presenter';
import { DomPresenter } from './presenter/dom-presenter';
import { computeStageScale, type DesignSize } from './stage/layout';
import { LayerStack } from './stage/layers';
import { DomStage } from './stage/stage';
import { applyTheme, type ThemeTokens } from './theme';

export interface DomPresentationOptions {
  root: HTMLElement;
  clock: Clock;
  env: EnvPort;
  assets: AssetSource;
  design?: DesignSize;
  theme?: Partial<ThemeTokens>;
  getPreferences?: () => PresentationPreferences;
}

export class DomPresentation {
  readonly viewport: HTMLElement;
  readonly stageElement: HTMLElement;
  readonly layers: LayerStack;
  readonly stage: DomStage;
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

    this.stage = new DomStage({
      layers: this.layers,
      assets: options.assets,
      clock: options.clock,
      env: options.env,
    });
    this.presenter = new DomPresenter({
      layers: this.layers,
      clock: options.clock,
      root: this.viewport,
      ...(options.getPreferences === undefined ? {} : { getPreferences: options.getPreferences }),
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
