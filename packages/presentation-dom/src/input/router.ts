export interface InputRouterOptions {
  root: HTMLElement;
  onAdvance: () => void;
}

export class InputRouter {
  private enabled = true;
  private down: { x: number; y: number } | null = null;
  private readonly disposers: Array<() => void> = [];

  constructor(private readonly options: InputRouterOptions) {
    const down = (event: PointerEvent): void => this.handlePointerDown(event);
    const up = (event: PointerEvent): void => this.handlePointerUp(event);
    const key = (event: KeyboardEvent): void => this.handleKeyDown(event);
    options.root.addEventListener('pointerdown', down, { passive: true });
    options.root.addEventListener('pointerup', up);
    options.root.addEventListener('keydown', key);
    this.disposers.push(
      () => options.root.removeEventListener('pointerdown', down),
      () => options.root.removeEventListener('pointerup', up),
      () => options.root.removeEventListener('keydown', key),
    );
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.down = null;
  }

  dispose(): void {
    for (const disposer of this.disposers.splice(0)) disposer();
  }

  private handlePointerDown(event: PointerEvent): void {
    if (!this.enabled || this.isUi(event.target)) return;
    this.down = { x: event.clientX, y: event.clientY };
  }

  private handlePointerUp(event: PointerEvent): void {
    if (!this.enabled) return;
    const start = this.down;
    this.down = null;
    if (!start || this.isUi(event.target)) return;
    const distance = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (distance <= 12) this.options.onAdvance();
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (!this.enabled) return;
    if (event.key !== ' ' && event.key !== 'Enter') return;
    if (this.isUi(event.target)) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return;
    }
    event.preventDefault();
    this.options.onAdvance();
  }

  private isUi(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest('[data-lp-ui]') !== null;
  }
}
