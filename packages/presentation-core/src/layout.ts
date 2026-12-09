/**
 * Layout math for the fixed design stage.
 * The stage is scaled uniformly to fit the viewport (letterboxed).
 */

export interface DesignSize {
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/** Returns the scale that fits the whole design into the viewport. */
export function computeStageScale(viewport: ViewportSize, design: DesignSize): number {
  if (viewport.width <= 0 || viewport.height <= 0) return 1;
  if (design.width <= 0 || design.height <= 0) return 1;
  return Math.min(viewport.width / design.width, viewport.height / design.height);
}

/** Converts a named slot (or numeric percentage) into a stage-space anchor percentage. */
export function characterAnchor(at: 'left' | 'center' | 'right' | number | undefined): number {
  if (typeof at === 'number') return at;
  if (at === 'left') return 26;
  if (at === 'right') return 74;
  return 50;
}

/** Converts a named slot (or numeric percentage) into a CSS left offset. */
export function characterLeft(at: 'left' | 'center' | 'right' | number | undefined): string {
  return `${characterAnchor(at)}%`;
}
