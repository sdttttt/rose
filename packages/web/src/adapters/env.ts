/**
 * Browser environment adapter.
 *
 * Listens for resize and visibility changes, detects the first user gesture
 * for audio unlock, and reports reduced-motion preferences.
 */

import type { EnvPort, ViewportSize } from '@rose/plugin-sdk';

export interface WebEnvOptions {
  root: HTMLElement;
}

export class WebEnv implements EnvPort {
  constructor(private readonly root: HTMLElement) {}

  viewport(): ViewportSize {
    const width = this.root.clientWidth || window.innerWidth || 1280;
    const height = this.root.clientHeight || window.innerHeight || 720;
    return { width, height };
  }

  onResize(callback: () => void): () => void {
    const handler = (): void => callback();
    const visibility = (): void => {
      if (!document.hidden) handler();
    };
    window.addEventListener('resize', handler);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('resize', handler);
      document.removeEventListener('visibilitychange', visibility);
    };
  }

  isHidden(): boolean {
    return document.hidden;
  }

  onVisibilityChange(callback: (hidden: boolean) => void): () => void {
    const handler = (): void => callback(document.hidden);
    document.addEventListener('visibilitychange', handler);
    return () => {
      document.removeEventListener('visibilitychange', handler);
    };
  }

  onFirstUserGesture(callback: () => void): () => void {
    let fired = false;
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown'];
    const cleanup = (): void => {
      for (const event of events) window.removeEventListener(event, handler);
    };
    const handler = (): void => {
      if (fired) return;
      fired = true;
      cleanup();
      callback();
    };
    for (const event of events) {
      window.addEventListener(event, handler, { passive: true });
    }
    return cleanup;
  }

  prefersReducedMotion(): boolean {
    return (
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }
}
