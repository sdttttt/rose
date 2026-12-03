/**
 * Frame-driven typewriter.
 *
 * Reveals characters based on elapsed time, so it stays correct even when
 * frames are dropped. Restored saves use `instant` to show the full line.
 */

import type { Clock } from '@rose/plugin-sdk';

export interface TypewriterCallbacks {
  onUpdate: (text: string, complete: boolean) => void;
  onComplete: () => void;
}

export class Typewriter {
  private characters: string[] = [];
  private fullText = '';
  private frame = 0;
  private startedAt = 0;
  private speed = 0;
  private finished = true;
  private callbacks: TypewriterCallbacks | null = null;

  constructor(private readonly clock: Clock) {}

  play(
    text: string,
    charactersPerSecond: number,
    instant: boolean,
    callbacks: TypewriterCallbacks,
  ): void {
    this.cancel();
    this.fullText = text;
    this.characters = Array.from(text);
    this.speed = charactersPerSecond;
    this.callbacks = callbacks;

    if (instant || charactersPerSecond <= 0 || this.characters.length === 0) {
      this.showAll();
      return;
    }

    this.finished = false;
    this.startedAt = this.clock.now();
    callbacks.onUpdate('', false);
    const step = (): void => this.tick();
    this.frame = this.clock.requestFrame(step);
  }

  /** Jumps to the end of the current line. */
  completeNow(): void {
    if (this.finished) return;
    this.stopFrame();
    this.showAll();
  }

  cancel(): void {
    this.stopFrame();
    this.callbacks = null;
    this.finished = true;
  }

  private tick(): void {
    if (this.finished || !this.callbacks) return;
    const elapsed = (this.clock.now() - this.startedAt) / 1000;
    const count = Math.min(this.characters.length, Math.floor(elapsed * this.speed));
    this.callbacks.onUpdate(
      this.characters.slice(0, count).join(''),
      count >= this.characters.length,
    );
    if (count >= this.characters.length) {
      this.showAll();
      return;
    }
    this.frame = this.clock.requestFrame(() => this.tick());
  }

  /** Shows the full text and notifies once, then clears callbacks. */
  private showAll(): void {
    if (this.finished && this.callbacks === null) return;
    this.finished = true;
    const callbacks = this.callbacks;
    this.callbacks = null;
    callbacks?.onUpdate(this.fullText, true);
    callbacks?.onComplete();
  }

  private stopFrame(): void {
    if (this.frame !== 0) {
      this.clock.cancelFrame(this.frame);
      this.frame = 0;
    }
  }
}
