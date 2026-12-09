/**
 * Presentation factory that swaps the DOM stage for the WebGL2 one.
 *
 * This module is the only place the GL package touches the DOM presentation:
 * the GL engine itself (stage, renderer, textures, layout) depends only on
 * `@rose/presentation-core` and `@rose/plugin-sdk`.
 *
 * Choosing the GL presentation is an explicit decision, so an unavailable
 * WebGL2 context is a hard failure: the factory throws `GlUnavailableError`
 * and hosts decide at the assembly site whether to retry with the default
 * DOM presentation or surface the error — no silent downgrade.
 */

import type { Logger } from '@rose/plugin-sdk';
import {
  DomPresentation,
  type DomPresentationOptions,
  type StageFactory,
} from '@rose/presentation-dom';
import { GlStage } from './gl-stage';
import { createStageCanvas, detectWebGL2 } from './webgl';

const defaultLogger: Logger = {
  debug: (...args) => console.debug('[presentation-gl]', ...args),
  info: (...args) => console.info('[presentation-gl]', ...args),
  warn: (...args) => console.warn('[presentation-gl]', ...args),
  error: (...args) => console.error('[presentation-gl]', ...args),
};

export interface GlPresentationFactoryOptions {
  logger?: Logger;
}

/** Error thrown when the GL presentation is requested but WebGL2 is unavailable. */
export class GlUnavailableError extends Error {
  constructor() {
    super('WebGL2 is unavailable for the GL presentation.');
    this.name = 'GlUnavailableError';
  }
}

/**
 * Builds a `DomPresentation` whose stage renders through WebGL2. Structurally
 * identical to bootstrap-web's `PresentationFactory`; hosts pass this as
 * `createWebRuntime({ presentation })`.
 *
 * Throws `GlUnavailableError` when the canvas cannot provide a WebGL2
 * context. The probe runs inside the factory, so the error surfaces during
 * `createWebRuntime(...)` — before any story starts.
 */
export type GlPresentationFactory = (options: DomPresentationOptions) => DomPresentation;

export function createGlPresentationFactory(
  options: GlPresentationFactoryOptions = {},
): GlPresentationFactory {
  const logger = options.logger ?? defaultLogger;
  const stageFactory: StageFactory = (deps) => {
    const canvas = createStageCanvas();
    const gl = detectWebGL2(canvas);
    if (!gl) {
      canvas.remove();
      logger.warn('WebGL2 unavailable: the GL presentation requires a WebGL2 context.');
      throw new GlUnavailableError();
    }
    return new GlStage({ ...deps, canvas, gl });
  };
  return (presentationOptions) => new DomPresentation({ ...presentationOptions, stageFactory });
}
