/**
 * The DOM fade overlay used by the GL stage.
 *
 * The GL canvas sits below the text/UI layers, so full-screen fades must stay
 * in the DOM (`.lp-transition`): they cover text as well, and `pointer-events`
 * blocks click-to-advance while covered. Semantics mirror DomStage exactly.
 */

import type { CancellationToken, Clock, EnvPort, FadeOptions } from '@rose/plugin-sdk';
import { animate } from '@rose/presentation-core';

export class TransitionOverlay {
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly element: HTMLElement,
    private readonly clock: Clock,
    private readonly env: EnvPort,
  ) {
    element.className = 'lp-transition';
    element.hidden = true;
    element.style.opacity = '0';
  }

  async fade(
    to: 'cover' | 'clear',
    options: FadeOptions = {},
    token?: CancellationToken,
  ): Promise<void> {
    const generation = (this.generation += 1);
    const duration = options.durationMs ?? (this.env.prefersReducedMotion() ? 0 : 600);
    this.element.style.backgroundColor = options.color ?? '#000000';
    this.element.hidden = false;
    // Fades resume from the current opacity, so cover-then-cover is seamless.
    const from = Number(this.element.style.opacity || '0');
    const target = to === 'cover' ? 1 : 0;
    if (to === 'cover') this.element.style.pointerEvents = 'auto';
    if (duration <= 0) {
      this.finish(to, target);
      return;
    }
    await animate(
      {
        durationMs: duration,
        clock: this.clock,
        ...(token === undefined ? {} : { token }),
      },
      (progress) => {
        if (generation !== this.generation) return;
        this.element.style.opacity = String(from + (target - from) * progress);
      },
    );
    if (generation !== this.generation) return;
    this.finish(to, target);
  }

  /** Resets the overlay to fully clear; supersedes any in-flight fade. */
  clearFade(): void {
    this.generation += 1;
    this.element.hidden = true;
    this.element.style.opacity = '0';
    this.element.style.pointerEvents = 'none';
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearFade();
    this.element.remove();
  }

  private finish(to: 'cover' | 'clear', target: number): void {
    this.element.style.opacity = String(target);
    this.element.style.pointerEvents = to === 'cover' ? 'auto' : 'none';
    this.element.hidden = to === 'clear';
  }
}
