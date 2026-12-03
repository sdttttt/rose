export interface DesignSize {
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export function computeStageScale(viewport: ViewportSize, design: DesignSize): number {
  if (viewport.width <= 0 || viewport.height <= 0) return 1;
  if (design.width <= 0 || design.height <= 0) return 1;
  return Math.min(viewport.width / design.width, viewport.height / design.height);
}

export function characterLeft(at: 'left' | 'center' | 'right' | number | undefined): string {
  if (typeof at === 'number') return `${at}%`;
  if (at === 'left') return '26%';
  if (at === 'right') return '74%';
  return '50%';
}
