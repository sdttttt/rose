/**
 * Optional WebGL2 stage for the DOM presentation: renders backgrounds and
 * characters to a canvas below the DOM layers, keeping text, choices, menus,
 * and the debug panel DOM-native.
 */

export { createStageCanvas, detectWebGL2 } from './gl/webgl';
export { GlStage, type GlStageOptions } from './gl/gl-stage';
export {
  createGlPresentationFactory,
  GlUnavailableError,
  type GlPresentationFactory,
  type GlPresentationFactoryOptions,
} from './gl/factory';
