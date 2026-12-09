/**
 * @rose/presentation-dom
 * The only package that renders the AVG stage and UI into the DOM.
 */

export * from './dom/dom';
export * from './input/router';
export * from './input/service';
export * from './presentation';
export * from './presenter/dom-presenter';
export * from './stage/stage';
export * from './theme';
export * from './title-screen';
export * from './plugins/default-ui/plugin';
export {
  // Shared presentation pieces live in presentation-core; re-exported so
  // existing hosts importing them from presentation-dom keep working.
  animate,
  easeOutCubic,
  linear,
  type Easing,
  type AnimateOptions,
  computeStageScale,
  characterAnchor,
  characterLeft,
  type DesignSize,
  LayerStack,
  LayerServiceToken,
  type LayerHandle,
  type LayerName,
  type LayerService,
} from '@rose/presentation-core';
