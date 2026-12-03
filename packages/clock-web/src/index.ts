/**
 * Browser clock.
 *
 * Uses performance.now when available, falls back to Date.now, and prefers
 * requestAnimationFrame while keeping a timer fallback for non-visual hosts.
 */

import type { Clock } from '@rose/plugin-sdk';

export class WebClock implements Clock {
  now(): number {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  setTimeout(callback: () => void, ms: number): number {
    return globalThis.setTimeout(callback, ms) as unknown as number;
  }

  clearTimeout(id: number): void {
    globalThis.clearTimeout(id);
  }

  requestFrame(callback: (time: number) => void): number {
    if (typeof requestAnimationFrame === 'function') {
      return requestAnimationFrame(callback);
    }
    return globalThis.setTimeout(() => callback(this.now()), 16) as unknown as number;
  }

  cancelFrame(id: number): void {
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(id);
    } else {
      globalThis.clearTimeout(id);
    }
  }
}
