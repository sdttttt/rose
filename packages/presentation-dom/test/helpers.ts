import type { CancellationToken, Clock, EnvPort, ViewportSize } from '@rose/plugin-sdk';

export class TestClock implements Clock {
  private value = 0;
  private nextId = 1;
  private readonly timers = new Map<number, { at: number; callback: () => void }>();
  private readonly frames = new Map<number, (time: number) => void>();

  now(): number {
    return this.value;
  }

  setTimeout(callback: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.value + ms, callback });
    return id;
  }

  clearTimeout(id: number): void {
    this.timers.delete(id);
  }

  requestFrame(callback: (time: number) => void): number {
    const id = this.nextId++;
    this.frames.set(id, callback);
    return id;
  }

  cancelFrame(id: number): void {
    this.frames.delete(id);
  }

  advance(ms: number): void {
    this.value += ms;
    const due = [...this.timers.entries()]
      .filter(([, timer]) => timer.at <= this.value)
      .toSorted((left, right) => left[1].at - right[1].at);
    for (const [id, timer] of due) {
      if (!this.timers.has(id)) continue;
      this.timers.delete(id);
      timer.callback();
    }
  }

  flushFrames(): void {
    for (const [id, callback] of [...this.frames]) {
      this.frames.delete(id);
      callback(this.value);
    }
  }

  get pendingTimers(): number {
    return this.timers.size;
  }

  get pendingFrames(): number {
    return this.frames.size;
  }
}

export class TestEnv implements EnvPort {
  size: ViewportSize = { width: 1920, height: 1080 };
  hidden = false;
  reducedMotion = false;
  private readonly resizeListeners = new Set<() => void>();
  private readonly visibilityListeners = new Set<(hidden: boolean) => void>();
  private readonly gestureListeners = new Set<() => void>();

  viewport(): ViewportSize {
    return { ...this.size };
  }

  onResize(callback: () => void): () => void {
    this.resizeListeners.add(callback);
    return () => this.resizeListeners.delete(callback);
  }

  isHidden(): boolean {
    return this.hidden;
  }

  onVisibilityChange(callback: (hidden: boolean) => void): () => void {
    this.visibilityListeners.add(callback);
    return () => this.visibilityListeners.delete(callback);
  }

  onFirstUserGesture(callback: () => void): () => void {
    this.gestureListeners.add(callback);
    return () => this.gestureListeners.delete(callback);
  }

  prefersReducedMotion(): boolean {
    return this.reducedMotion;
  }

  setSize(width: number, height: number): void {
    this.size = { width, height };
    for (const listener of [...this.resizeListeners]) listener();
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    for (const listener of [...this.visibilityListeners]) listener(hidden);
  }

  gesture(): void {
    for (const listener of [...this.gestureListeners]) listener();
  }
}

export interface TestCancellation {
  token: CancellationToken;
  abort(reason?: unknown): void;
}

export function createCancellation(): TestCancellation {
  let aborted = false;
  let reason: unknown;
  const listeners = new Set<() => void>();
  return {
    token: {
      get aborted() {
        return aborted;
      },
      get reason() {
        return reason;
      },
      onAbort(callback) {
        if (aborted) {
          callback();
          return () => {};
        }
        listeners.add(callback);
        return () => {
          listeners.delete(callback);
        };
      },
    },
    abort(nextReason?: unknown) {
      if (aborted) return;
      aborted = true;
      reason = nextReason;
      const current = [...listeners];
      listeners.clear();
      for (const listener of current) listener();
    },
  };
}

export function createStageRoot(): { root: HTMLElement; stage: HTMLElement } {
  const root = document.createElement('div');
  const stage = document.createElement('div');
  root.appendChild(stage);
  document.body.appendChild(root);
  return { root, stage };
}

export function pointer(
  target: EventTarget,
  type: 'pointerdown' | 'pointerup',
  x = 10,
  y = 10,
): void {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    }),
  );
}
