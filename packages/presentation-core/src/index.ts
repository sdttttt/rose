/**
 * @rose/presentation-core
 *
 * Presentation-layer pieces with no styling and no DOM implementation of
 * stage or UI: the frame-driven tween helper, the fixed-design layout math,
 * the layer stack contract (plain DOM containers, no CSS), and the stage
 * factory dependencies. This package exists so `@rose/presentation-gl` never
 * needs to depend on `@rose/presentation-dom`.
 */

export * from './tween';
export * from './layout';
export * from './layers';
export * from './deps';
