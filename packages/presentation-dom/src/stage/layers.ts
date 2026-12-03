/**
 * Stage layer stack.
 *
 * Built-in layers have fixed z-indexes so backgrounds, characters, text, UI,
 * and transitions always paint in the right order. Plugins may add custom layers.
 */

import { createServiceToken } from '@rose/plugin-sdk';
import { el } from '../dom/dom';

export type LayerName = 'bg' | 'cg' | 'chars' | 'text' | 'choices' | 'ui' | 'transition';

export interface LayerHandle {
  readonly name: string;
  readonly element: HTMLElement;
  remove(): void;
}

export interface LayerService {
  readonly root: HTMLElement;
  readonly stage: HTMLElement;
  get(name: LayerName): HTMLElement;
  create(name: string, options?: { zIndex?: number; interactive?: boolean }): LayerHandle;
}

export const LayerServiceToken = createServiceToken<LayerService>('dom.layers');

const LAYER_Z: Record<LayerName, number> = {
  bg: 10,
  cg: 20,
  chars: 30,
  text: 40,
  choices: 50,
  ui: 60,
  transition: 70,
};

/** Owns the layer elements under the scaled stage. */
export class LayerStack implements LayerService {
  private readonly layers = new Map<string, HTMLElement>();

  constructor(
    readonly root: HTMLElement,
    readonly stage: HTMLElement,
  ) {
    for (const name of Object.keys(LAYER_Z) as LayerName[]) {
      const element = this.createLayer(name, LAYER_Z[name], false);
      this.layers.set(name, element);
    }
  }

  get(name: LayerName): HTMLElement {
    const layer = this.layers.get(name);
    if (!layer) throw new Error(`Layer not found: ${name}`);
    return layer;
  }

  /** Adds a custom layer above the built-ins by default. */
  create(name: string, options: { zIndex?: number; interactive?: boolean } = {}): LayerHandle {
    if (this.layers.has(name)) throw new Error(`Layer already exists: ${name}`);
    const element = this.createLayer(name, options.zIndex ?? 80, options.interactive ?? false);
    this.layers.set(name, element);
    return {
      name,
      element,
      remove: () => {
        if (this.layers.get(name) === element) this.layers.delete(name);
        element.remove();
      },
    };
  }

  private createLayer(name: string, zIndex: number, interactive: boolean): HTMLElement {
    const element = el('div', {
      className: interactive ? 'lp-layer lp-layer-interactive' : 'lp-layer',
      dataset: { layer: name },
    });
    element.style.zIndex = String(zIndex);
    this.stage.appendChild(element);
    return element;
  }
}
