/**
 * Sprite layout math in design units (origin top-left, y down).
 *
 * These mirror the DOM presentation pixel-for-pixel:
 * - Backgrounds cover the whole stage, like `.lp-bg-image` with
 *   `object-fit: cover` (center crop).
 * - Characters fill 84% of the stage height, bottom-aligned, centered on
 *   their slot anchor, like `.lp-character` / `.lp-character-image`.
 */

import type { DesignSize } from '@rose/presentation-core';
import { characterAnchor } from '@rose/presentation-core';
import type { CharacterSnapshot } from '@rose/plugin-sdk';

/** Same ratio as the `height: 84%` of `.lp-character` in runtime.css. */
const CHARACTER_HEIGHT_RATIO = 0.84;

/** Placeholder aspect used when an image is missing or failed to load (16:9). */
export const PLACEHOLDER_ASPECT = 16 / 9;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Clamps a texture aspect to something drawable (failed or zero-sized images). */
function safeAspect(texAspect: number, design: DesignSize): number {
  const stageAspect = design.width / design.height;
  if (!Number.isFinite(texAspect) || texAspect <= 0) return stageAspect;
  return texAspect;
}

/** Cover-fit rect for a texture aspect over the whole design, center-cropped. */
export function backgroundDrawRect(texAspect: number, design: DesignSize): Rect {
  const aspect = safeAspect(texAspect, design);
  const stageAspect = design.width / design.height;
  const height = aspect >= stageAspect ? design.height : design.width / aspect;
  const width = height * aspect;
  return {
    x: (design.width - width) / 2,
    y: (design.height - height) / 2,
    width,
    height,
  };
}

/**
 * Character rect matching the DOM box model: the layout box is centered on
 * the slot anchor, scaled about its bottom center, so the drawn sprite is
 * centered on the anchor with its bottom flush at the stage bottom.
 */
export function characterDrawRect(
  snapshot: CharacterSnapshot,
  texAspect: number,
  design: DesignSize,
): Rect {
  const anchorX = (characterAnchor(snapshot.at) / 100) * design.width;
  const scale = snapshot.scale ?? 1;
  const height = design.height * CHARACTER_HEIGHT_RATIO * scale;
  const width = height * safeAspect(texAspect, design);
  return {
    x: anchorX - width / 2,
    y: design.height - height,
    width,
    height,
  };
}
