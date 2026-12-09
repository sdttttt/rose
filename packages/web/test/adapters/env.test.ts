import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebEnv } from '../../src/adapters/env';

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
}

afterEach(() => {
  delete (document as unknown as { hidden?: boolean }).hidden;
  vi.unstubAllGlobals();
});

describe('WebEnv', () => {
  it('prefers the root element size and falls back to the window', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const env = new WebEnv(root);
    expect(env.viewport()).toEqual({
      width: window.innerWidth,
      height: window.innerHeight,
    });

    Object.defineProperty(root, 'clientWidth', { configurable: true, value: 800 });
    Object.defineProperty(root, 'clientHeight', { configurable: true, value: 450 });
    expect(env.viewport()).toEqual({ width: 800, height: 450 });
  });

  it('notifies resize listeners and supports unsubscribing', () => {
    const env = new WebEnv(document.createElement('div'));
    const callback = vi.fn();
    const off = env.onResize(callback);

    window.dispatchEvent(new Event('resize'));
    expect(callback).toHaveBeenCalledTimes(1);

    off();
    window.dispatchEvent(new Event('resize'));
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('refreshes the layout when the document becomes visible again', () => {
    setDocumentHidden(true);
    const env = new WebEnv(document.createElement('div'));
    const callback = vi.fn();
    env.onResize(callback);

    document.dispatchEvent(new Event('visibilitychange'));
    expect(callback).not.toHaveBeenCalled();

    setDocumentHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('reports visibility changes', () => {
    setDocumentHidden(false);
    const env = new WebEnv(document.createElement('div'));
    const callback = vi.fn();
    const off = env.onVisibilityChange(callback);

    document.dispatchEvent(new Event('visibilitychange'));
    expect(callback).toHaveBeenLastCalledWith(false);

    setDocumentHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(callback).toHaveBeenLastCalledWith(true);

    off();
    setDocumentHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(callback).toHaveBeenCalledTimes(2);
    expect(env.isHidden()).toBe(false);
  });

  it('fires the first user gesture callback only once', () => {
    const env = new WebEnv(document.createElement('div'));
    const callback = vi.fn();
    env.onFirstUserGesture(callback);

    window.dispatchEvent(new Event('keydown'));
    window.dispatchEvent(new Event('pointerdown'));
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('can unsubscribe before the first gesture', () => {
    const env = new WebEnv(document.createElement('div'));
    const callback = vi.fn();
    const off = env.onFirstUserGesture(callback);
    off();
    window.dispatchEvent(new Event('pointerdown'));
    expect(callback).not.toHaveBeenCalled();
  });

  it('reads prefers-reduced-motion from matchMedia', () => {
    const matchMedia = vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
    }));
    vi.stubGlobal('matchMedia', matchMedia);
    const env = new WebEnv(document.createElement('div'));
    expect(env.prefersReducedMotion()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');

    vi.stubGlobal('matchMedia', undefined);
    expect(env.prefersReducedMotion()).toBe(false);
  });
});
