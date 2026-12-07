/**
 * Presentation factory that swaps the DOM stage for the WebGL2 one.
 *
 * Probing for WebGL2 happens when the presentation is created; if the context
 * is unavailable the factory logs a warning and keeps the DOM stage, so games
 * stay playable on devices without WebGL2.
 */

import type { Logger } from '@rose/plugin-sdk';
import {
  DomPresentation,
  DomStage,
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

/**
 * Builds a `DomPresentation` whose stage renders through WebGL2. Structurally
 * identical to bootstrap-web's `PresentationFactory`; hosts pass this as
 * `createWebRuntime({ presentation })`.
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
      logger.warn('WebGL2 unavailable, falling back to the DOM stage');
      return new DomStage(deps);
    }
    return new GlStage({ ...deps, canvas, gl });
  };
  return (presentationOptions) => new DomPresentation({ ...presentationOptions, stageFactory });
}
