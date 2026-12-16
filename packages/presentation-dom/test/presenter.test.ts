import { afterEach, describe, expect, it, vi } from 'vitest';
import { DomPresenter } from '../src/presenter/dom-presenter';
import { LayerStack } from '@rose/presentation-core';
import { createCancellation, createStageRoot, pointer, TestClock } from './helpers';

function setup(
  preferences = { textSpeed: 10, autoDelayMs: 500 },
  bail?: (event: string, payload: unknown) => unknown,
) {
  const clock = new TestClock();
  const { root, stage } = createStageRoot();
  const layers = new LayerStack(root, stage);
  const presenter = new DomPresenter({
    layers,
    clock,
    root,
    getPreferences: () => preferences,
    ...(bail === undefined ? {} : { bail }),
  });
  return { clock, root, layers, presenter };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('DomPresenter say', () => {
  it('shows an instant line with speaker and resolves on tap', async () => {
    const { root, presenter } = setup();
    const cancellation = createCancellation();
    const result = presenter.say(
      { text: '你好', speakerName: '小王子', speakerColor: '#ffd166' },
      { token: cancellation.token, instant: true },
    );

    const dialogue = root.querySelector<HTMLElement>('.lp-dialogue');
    const nameplate = root.querySelector<HTMLElement>('.lp-nameplate');
    const text = root.querySelector<HTMLElement>('.lp-text');
    const indicator = root.querySelector<HTMLElement>('.lp-indicator');
    expect(dialogue?.hidden).toBe(false);
    expect(nameplate?.textContent).toBe('小王子');
    expect(nameplate?.hidden).toBe(false);
    expect(text?.textContent).toBe('你好');
    expect(indicator?.hidden).toBe(false);

    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    await expect(result).resolves.toBe('advance');
  });

  it('hides the nameplate when no speaker is given', () => {
    const { root, presenter } = setup();
    const cancellation = createCancellation();
    void presenter.say({ text: 'narrator line' }, { token: cancellation.token, instant: true });
    expect(root.querySelector<HTMLElement>('.lp-nameplate')?.hidden).toBe(true);
    presenter.cancel();
  });

  it('completes typing on the first tap and advances on the second', async () => {
    const { root, presenter, clock } = setup();
    const cancellation = createCancellation();
    const result = presenter.say({ text: 'abcd' }, { token: cancellation.token });
    const text = root.querySelector<HTMLElement>('.lp-text');

    clock.flushFrames();
    expect(text?.textContent).toBe('');
    clock.advance(250);
    clock.flushFrames();
    expect(text?.textContent).toBe('ab');

    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    expect(text?.textContent).toBe('abcd');
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    await expect(result).resolves.toBe('advance');
  });

  it('advances automatically in skip mode', async () => {
    const { presenter, clock } = setup();
    const cancellation = createCancellation();
    presenter.setModes({ auto: false, skip: true });
    const result = presenter.say({ text: 'skip me' }, { token: cancellation.token, instant: true });
    clock.advance(40);
    await expect(result).resolves.toBe('skip');
  });

  it('advances automatically in auto mode after the configured delay', async () => {
    const { presenter, clock } = setup();
    const cancellation = createCancellation();
    presenter.setModes({ auto: true, skip: false });
    const result = presenter.say({ text: 'auto' }, { token: cancellation.token, instant: true });

    clock.advance(499);
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    clock.advance(1);
    await expect(result).resolves.toBe('auto');
  });

  it('aborts on token cancellation and presenter.cancel', async () => {
    const { presenter } = setup();
    const first = createCancellation();
    const firstResult = presenter.say({ text: 'abort me' }, { token: first.token, instant: true });
    first.abort();
    await expect(firstResult).resolves.toBe('abort');

    const second = createCancellation();
    const secondResult = presenter.say(
      { text: 'cancel me' },
      { token: second.token, instant: true },
    );
    presenter.cancel();
    await expect(secondResult).resolves.toBe('abort');
  });

  it('ignores pointer input while input is disabled', async () => {
    const { root, presenter } = setup();
    const cancellation = createCancellation();
    presenter.setInputEnabled(false);
    const result = presenter.say({ text: 'locked' }, { token: cancellation.token, instant: true });

    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    presenter.setInputEnabled(true);
    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    await expect(result).resolves.toBe('advance');
  });
});

describe('DomPresenter choose', () => {
  it('renders options, moves focus with arrows, and resolves the clicked id', async () => {
    const { root, presenter } = setup();
    const cancellation = createCancellation();
    const result = presenter.choose(
      'pick one',
      [
        { id: 'a', text: 'A' },
        { id: 'b', text: 'B' },
      ],
      { token: cancellation.token },
    );

    const prompt = root.querySelector<HTMLElement>('.lp-choice-prompt');
    const choices = root.querySelector<HTMLElement>('.lp-choices');
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.lp-choice')];
    expect(prompt?.textContent).toBe('pick one');
    expect(prompt?.hidden).toBe(false);
    expect(choices?.hidden).toBe(false);
    expect(buttons.map((button) => button.textContent)).toEqual(['A', 'B']);
    expect(buttons.every((button) => button.dataset.lpUi === 'true')).toBe(true);
    expect(document.activeElement).toBe(buttons[0]);

    choices?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(buttons[1]);
    choices?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(buttons[0]);

    buttons[1]?.click();
    await expect(result).resolves.toBe('b');
    expect(choices?.hidden).toBe(true);
    expect(prompt?.hidden).toBe(true);
    expect(root.querySelectorAll('.lp-choice')).toHaveLength(0);
  });

  it('hides the prompt when none is provided', () => {
    const { root, presenter } = setup();
    const cancellation = createCancellation();
    void presenter.choose('', [{ id: 'a', text: 'A' }], { token: cancellation.token });
    expect(root.querySelector<HTMLElement>('.lp-choice-prompt')?.hidden).toBe(true);
    presenter.cancel();
  });

  it('resolves with an empty id when aborted', async () => {
    const { presenter } = setup();
    const cancellation = createCancellation();
    const result = presenter.choose('', [{ id: 'a', text: 'A' }], {
      token: cancellation.token,
    });
    cancellation.abort();
    await expect(result).resolves.toBe('');
  });
});

describe('DomPresenter wait', () => {
  it('waits for the requested delay', async () => {
    const { presenter, clock } = setup();
    const cancellation = createCancellation();
    let settled = false;
    const result = presenter.wait(100, cancellation.token).then(() => {
      settled = true;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    clock.advance(99);
    await Promise.resolve();
    expect(settled).toBe(false);
    clock.advance(1);
    await result;
    expect(settled).toBe(true);
  });

  it('resolves immediately for zero delays or aborted tokens', async () => {
    const { presenter } = setup();
    const cancellation = createCancellation();
    await presenter.wait(0, cancellation.token);

    const aborted = createCancellation();
    aborted.abort();
    await presenter.wait(1000, aborted.token);

    const pending = createCancellation();
    const waiting = presenter.wait(1000, pending.token);
    pending.abort();
    await waiting;
  });

  it('accepts mode changes without an active line', () => {
    const { presenter } = setup();
    expect(() => presenter.setModes({ auto: true, skip: true })).not.toThrow();
  });
});

describe('DomPresenter lifecycle', () => {
  it('removes its DOM and listeners on dispose', async () => {
    const { root, presenter } = setup();
    const cancellation = createCancellation();
    const result = presenter.say({ text: 'bye' }, { token: cancellation.token, instant: true });
    presenter.dispose();
    await expect(result).resolves.toBe('abort');

    expect(root.querySelector('.lp-dialogue')).toBeNull();
    expect(root.querySelector('.lp-choices')).toBeNull();
    expect(() => {
      pointer(root, 'pointerdown');
      pointer(root, 'pointerup');
    }).not.toThrow();
  });

  it('switches modes without breaking the active line', async () => {
    const { root, presenter } = setup();
    const cancellation = createCancellation();
    const result = presenter.say({ text: 'modes' }, { token: cancellation.token, instant: true });
    presenter.setModes({ auto: true, skip: false });
    expect(root.querySelector<HTMLElement>('.lp-text')?.textContent).toBe('modes');

    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    await expect(result).resolves.toBe('advance');
  });
});

describe('DomPresenter policies', () => {
  it('swallows taps while a policy vetoes the advance', async () => {
    const bail = vi.fn(() => false);
    const { root, presenter } = setup(undefined, bail);
    const cancellation = createCancellation();
    const result = presenter.say(
      { text: 'vetoed', speakerId: 'narrator' },
      { token: cancellation.token, instant: true },
    );

    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    expect(bail).toHaveBeenCalledWith('policy:advance', {
      source: 'pointer',
      speakerId: 'narrator',
    });
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    // A non-false verdict lets the advance through.
    bail.mockReturnValue('allowed');
    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    await expect(result).resolves.toBe('advance');
  });

  it('does not consult the advance policy while completing the typewriter', async () => {
    const bail = vi.fn(() => false);
    const { root, presenter, clock } = setup(undefined, bail);
    const cancellation = createCancellation();
    const result = presenter.say({ text: 'abcd' }, { token: cancellation.token });

    clock.advance(250);
    clock.flushFrames();
    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    // First tap only completes the typing — no policy involved.
    expect(bail).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLElement>('.lp-text')?.textContent).toBe('abcd');

    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    expect(bail).toHaveBeenCalled();
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    presenter.cancel();
  });

  it('waits for input on a skip-vetoed line and still skips normal lines', async () => {
    const { root, presenter, clock } = setup();
    const cancellation = createCancellation();
    presenter.setModes({ auto: false, skip: true });

    const spared = presenter.say(
      { text: 'spared' },
      {
        token: cancellation.token,
        instant: true,
        allowSkip: false,
      },
    );
    clock.advance(100);
    clock.flushFrames();
    let sparedSettled = false;
    void spared.then(() => {
      sparedSettled = true;
    });
    await Promise.resolve();
    expect(sparedSettled).toBe(false);
    pointer(root, 'pointerdown');
    pointer(root, 'pointerup');
    await expect(spared).resolves.toBe('advance');

    const normal = presenter.say(
      { text: 'normal' },
      {
        token: cancellation.token,
        instant: true,
      },
    );
    clock.advance(41);
    await expect(normal).resolves.toBe('skip');
  });
});
