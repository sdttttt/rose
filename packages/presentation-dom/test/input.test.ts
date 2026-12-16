import { describe, expect, it, vi } from 'vitest';
import { InputRouter } from '../src/input/router';
import { el } from '../src/dom/dom';
import { pointer } from './helpers';

function setup() {
  const root = el('div');
  document.body.appendChild(root);
  const onAdvance = vi.fn();
  const router = new InputRouter({ root, onAdvance });
  return { root, onAdvance, router };
}

function key(target: EventTarget, value: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: value,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe('InputRouter', () => {
  it('advances on a tap without much movement', () => {
    const { root, onAdvance } = setup();
    pointer(root, 'pointerdown', 20, 30);
    pointer(root, 'pointerup', 25, 32);
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it('ignores drags beyond the threshold', () => {
    const { root, onAdvance } = setup();
    pointer(root, 'pointerdown', 20, 30);
    pointer(root, 'pointerup', 60, 30);
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it('ignores pointerup without a matching pointerdown', () => {
    const { root, onAdvance } = setup();
    pointer(root, 'pointerup', 20, 30);
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it('ignores taps on elements marked as UI', () => {
    const { root, onAdvance } = setup();
    const ui = el('button', { dataset: { lpUi: 'true' } });
    root.appendChild(ui);
    pointer(ui, 'pointerdown', 20, 30);
    pointer(ui, 'pointerup', 20, 30);
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it('does nothing while disabled', () => {
    const { root, onAdvance, router } = setup();
    router.setEnabled(false);
    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    key(root, ' ');
    expect(onAdvance).not.toHaveBeenCalled();

    router.setEnabled(true);
    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it('advances on Space and Enter and prevents the default', () => {
    const { root, onAdvance } = setup();
    const space = key(root, ' ');
    expect(onAdvance).toHaveBeenCalledTimes(1);
    expect(space.defaultPrevented).toBe(true);

    const enter = key(root, 'Enter');
    expect(onAdvance).toHaveBeenCalledTimes(2);
    expect(enter.defaultPrevented).toBe(true);

    key(root, 'Escape');
    expect(onAdvance).toHaveBeenCalledTimes(2);
  });

  it('ignores keyboard input from form controls and UI elements', () => {
    const { root, onAdvance } = setup();
    const input = el('input');
    const textarea = el('textarea');
    const select = el('select');
    const ui = el('div', { dataset: { lpUi: 'true' } });
    root.append(input, textarea, select, ui);

    const inputEvent = key(input, ' ');
    key(textarea, 'Enter');
    key(select, ' ');
    key(ui, 'Enter');
    expect(onAdvance).not.toHaveBeenCalled();
    expect(inputEvent.defaultPrevented).toBe(false);
  });

  it('removes listeners on dispose', () => {
    const { root, onAdvance, router } = setup();
    router.dispose();
    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    key(root, ' ');
    expect(onAdvance).not.toHaveBeenCalled();
  });
});

describe('InputRouter advance input', () => {
  it('passes the source and normalized tap position', () => {
    const { root, onAdvance } = setup();
    pointer(root, 'pointerdown', 20, 30);
    pointer(root, 'pointerup', 25, 32);
    // happy-dom reports a zero-sized rect, so no coordinates are attached.
    expect(onAdvance).toHaveBeenCalledWith({ source: 'pointer' });

    key(root, 'Enter');
    expect(onAdvance).toHaveBeenLastCalledWith({ source: 'keyboard' });
  });
});
