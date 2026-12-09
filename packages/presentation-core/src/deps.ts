/**
 * Dependencies handed to a stage factory, shared by the DOM and WebGL
 * presentations. `layers` is the DOM layer stack the stage mounts into; even
 * a WebGL stage inserts its canvas below the DOM layers for text and UI.
 */

import type { AssetSource, Clock, EnvPort } from '@rose/plugin-sdk';
import type { DesignSize } from './layout';
import type { LayerService } from './layers';

/** `design` is already resolved to its default by the presentation root. */
export interface StageFactoryDeps {
  layers: LayerService;
  assets: AssetSource;
  clock: Clock;
  env: EnvPort;
  design: DesignSize;
}
