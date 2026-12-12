/**
 * Stage layer stack.
 *
 * Built-in layers have fixed z-indexes so backgrounds, characters, text, UI,
 * and transitions always paint in the right order. Plugins may add custom layers.
 */

import { createServiceToken } from '@rose/plugin-sdk';

export type LayerName = 'bg' | 'cg' | 'chars' | 'text' | 'choices' | 'ui' | 'transition';

export interface LayerHandle {
  readonly name: string;
  readonly element: HTMLElement;
  remove(): void;
}

export interface LayerService {
  readonly root: HTMLElement;
  readonly stage: HTMLElement;
  /**
   * The visual-scene wrapper (backgrounds, cg, characters, GL canvas). The
   * camera plugin transforms this element; text, choices, and UI live
   * outside it so subtitles never scale with camera effects.
   */
  readonly scene: HTMLElement;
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

/** The visual-scene wrapper: backgrounds, cg, characters (and a GL canvas). */
export const SCENE_LAYER_Z = 5;

export class LayerStack implements LayerService {
  private readonly layers = new Map<string, HTMLElement>();

  /** Wrapper around bg/cg/chars (+ a GL canvas): the camera transform target. */
  readonly scene: HTMLElement;

  constructor(
    readonly root: HTMLElement,
    readonly stage: HTMLElement,
  ) {
    // The scene wrapper holds everything the camera moves: backgrounds, cg,
    // characters, and (in the GL presentation) the WebGL canvas. Text,
    // choices, UI, and transitions stay outside so camera effects never
    // scale subtitles or buttons.
    this.scene = this.createSceneWrapper();
    for (const name of Object.keys(LAYER_Z) as LayerName[]) {
      const element = this.createLayer(name, LAYER_Z[name], false);
      this.layers.set(name, element);
      (name === 'bg' || name === 'cg' || name === 'chars' ? this.scene : stage).appendChild(
        element,
      );
    }
  }

  /** Creates the visual-scene wrapper the camera plugin transforms. */
  private createSceneWrapper(): HTMLElement {
    const element = document.createElement('div');
    element.className = 'lp-layer';
    element.dataset.layer = 'scene';
    element.style.zIndex = String(SCENE_LAYER_Z);
    this.stage.appendChild(element);
    return element;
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
    const element = document.createElement('div');
    element.className = interactive ? 'lp-layer lp-layer-interactive' : 'lp-layer';
    element.dataset.layer = name;
    element.style.zIndex = String(zIndex);
    this.stage.appendChild(element);
    return element;
  }
}
