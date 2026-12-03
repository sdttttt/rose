/**
 * Frame-driven tween helper.
 *
 * Uses the injected Clock instead of WAAPI/CSS animations so animations can be
 * cancelled deterministically and are easy to test.
 */

import type { CancellationToken, Clock } from '@rose/plugin-sdk';

export type Easing = (progress: number) => number;

export const linear: Easing = (progress) => progress;
export const easeOutCubic: Easing = (progress) => 1 - (1 - progress) ** 3;

export interface AnimateOptions {
  durationMs: number;
  clock: Clock;
  easing?: Easing;
  token?: CancellationToken;
}

/**
 * Runs an animation and resolves when it ends or the token aborts.
 * Aborting still applies the final frame (progress 1), so UI ends in a known state.
 */
export function animate(
  options: AnimateOptions,
  update: (progress: number) => void,
): Promise<void> {
  const { clock, durationMs, token } = options;
  const easing = options.easing ?? easeOutCubic;
  if (durationMs <= 0 || token?.aborted) {
    update(1);
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    const start = clock.now();
    let frame = 0;
    let settled = false;

    const finish = (): void => {
      if (settled) return;
      settled = true;
      off();
      clock.cancelFrame(frame);
      update(1);
      resolve();
    };

    const step = (): void => {
      if (settled) return;
      const raw = Math.min(1, (clock.now() - start) / durationMs);
      update(easing(raw));
      if (raw >= 1) {
        settled = true;
        off();
        resolve();
        return;
      }
      frame = clock.requestFrame(step);
    };

    const off = token?.onAbort(finish) ?? (() => {});
    frame = clock.requestFrame(step);
  });
}
