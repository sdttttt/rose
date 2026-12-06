/**
 * Execution gate used by the optional debug plugin.
 *
 * The run loop calls `awaitAllowance` before each instruction; the gate
 * either returns immediately, holds the loop at a breakpoint, or grants
 * exactly one instruction for stepping. Without the debug plugin the
 * runtime never creates a gate, so the free-running path stays untouched.
 */

import type { CancellationToken } from '@rose/plugin-sdk';
import { RuntimeError } from '../public/errors';

export interface GatePoint {
  sceneId: string;
  pc: number;
}

export interface ExecutionGateOptions {
  /** Called when the gate starts holding (breakpoint hit or step landing). */
  onPaused(point: GatePoint): void;
}

type Allowance = 'held' | 'single' | 'free';

interface GateWaiter {
  release(): void;
}

function gateKey(point: GatePoint): string {
  return `${point.sceneId}:${point.pc}`;
}

export class ExecutionGate {
  private readonly options: ExecutionGateOptions;
  private breakpoints = new Set<string>();
  private paused = false;
  private allowance: Allowance = 'free';
  private waiters: GateWaiter[] = [];

  constructor(options: ExecutionGateOptions) {
    this.options = options;
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** Called by the run loop before each instruction. */
  async awaitAllowance(point: GatePoint, token: CancellationToken): Promise<void> {
    if (this.allowance === 'single') {
      // One instruction ran under the previous grant; hold again here.
      this.allowance = 'held';
      this.paused = true;
      this.options.onPaused(point);
    } else if (this.allowance === 'free' && this.breakpoints.has(gateKey(point))) {
      this.allowance = 'held';
      this.paused = true;
      this.options.onPaused(point);
    }
    if (!this.paused) return;
    await this.waitForRelease(token);
  }

  /** Continues a paused run until the next breakpoint or the end. */
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.allowance = 'free';
    this.release();
  }

  /** Grants exactly one instruction boundary from a paused state. */
  stepOnce(): void {
    if (!this.paused) {
      throw new RuntimeError('E_DEBUG_NOT_PAUSED', 'Cannot step: the run is not paused.');
    }
    this.allowance = 'single';
    this.paused = false;
    this.release();
  }

  /** Replaces the resolved breakpoint set. */
  setBreakpoints(points: GatePoint[]): void {
    this.breakpoints = new Set(points.map(gateKey));
  }

  /** Clears pause state for a fresh run; breakpoints are kept. */
  reset(): void {
    this.paused = false;
    this.allowance = 'free';
    this.release();
  }

  /** Resolves when the gate releases, or immediately when the run aborts. */
  private waitForRelease(token: CancellationToken): Promise<void> {
    return new Promise<void>((resolve) => {
      const offAbort = token.onAbort(() => {
        removeWaiter(waiter);
        resolve();
      });
      const waiter: GateWaiter = {
        release: () => {
          offAbort();
          resolve();
        },
      };
      const removeWaiter = (candidate: GateWaiter): void => {
        const index = this.waiters.indexOf(candidate);
        if (index >= 0) this.waiters.splice(index, 1);
      };
      this.waiters.push(waiter);
    });
  }

  private release(): void {
    const current = this.waiters.splice(0);
    for (const waiter of current) waiter.release();
  }
}
