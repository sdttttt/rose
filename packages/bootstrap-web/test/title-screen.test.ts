import { afterEach, describe, expect, it } from 'vitest';
import { FakeAudio, FakeClock, MemoryStorage } from '@rose/runtime/testing';
import { createWebRuntime, defineStory } from '../src';

const story = defineStory({
  format: 'lp-story-source',
  id: 'title-screen-test',
  version: 1,
  title: 'Title Screen Test',
  entry: 'main',
  scenes: {
    main: {
      commands: [{ op: 'say', text: 'hello' }, { op: 'end' }],
    },
  },
});

function createRoot(): HTMLElement {
  const root = document.createElement('div');
  document.body.appendChild(root);
  return root;
}

async function waitFor(predicate: () => boolean, attempts = 100): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for condition.');
}

function pointer(target: EventTarget, type: 'pointerdown' | 'pointerup'): void {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('createWebRuntime title screen', () => {
  it('shows the title screen and starts the story on click', async () => {
    const root = createRoot();
    const runtime = createWebRuntime({
      root,
      story,
      clock: new FakeClock(),
      storage: new MemoryStorage(),
      audio: new FakeAudio(),
      titleScreen: {
        heading: '测试作品',
        description: '点我开始',
        startLabel: '启程',
        hint: '提示文案',
      },
    });
    expect(runtime.status).toBe('idle');

    const screen = root.querySelector<HTMLElement>('.lp-start-screen');
    expect(screen).not.toBeNull();
    expect(screen?.textContent).toContain('测试作品');
    expect(screen?.textContent).toContain('启程');
    expect(screen?.hidden).toBe(false);
    // The theme is applied to the screen as well, so CSS variables reach it.
    expect(screen?.style.getPropertyValue('--lp-accent')).not.toBe('');

    const startButton = screen?.querySelector<HTMLButtonElement>('.lp-start-button');
    startButton?.click();
    expect(screen?.hidden).toBe(true);

    // The title screen owns the first start() call; no manual start here.
    const viewport = root.querySelector<HTMLElement>('.lp-viewport');
    if (!viewport) throw new Error('missing viewport');
    await waitFor(() => root.querySelector<HTMLElement>('.lp-dialogue')?.hidden === false);
    // First advance reveals the pending say; second moves on to `end`.
    pointer(viewport, 'pointerdown');
    pointer(viewport, 'pointerup');
    await waitFor(() => root.querySelector<HTMLElement>('.lp-text')?.textContent === 'hello');
    pointer(viewport, 'pointerdown');
    pointer(viewport, 'pointerup');
    await waitFor(() => runtime.status === 'finished');

    // destroy cleans up the title screen too.
    await runtime.destroy();
    expect(root.querySelector('.lp-start-screen')).toBeNull();
    expect(root.childNodes).toHaveLength(0);
  });

  it('shows a retryable error when start fails', async () => {
    const root = createRoot();
    const runtime = createWebRuntime({
      root,
      story,
      clock: new FakeClock(),
      storage: new MemoryStorage(),
      audio: new FakeAudio(),
      titleScreen: { heading: '测试作品' },
    });
    const screen = root.querySelector<HTMLElement>('.lp-start-screen');
    if (!screen) throw new Error('missing title screen');

    const failing = () => Promise.reject(new Error('boom'));
    (runtime as unknown as { start: () => Promise<void> }).start = failing;
    const button = screen.querySelector<HTMLButtonElement>('.lp-start-button');
    button?.click();

    await waitFor(() => screen.hidden === false);
    const errorBox = screen.querySelector<HTMLElement>('.lp-start-error');
    expect(errorBox?.hidden).toBe(false);
    expect(errorBox?.textContent).toBe('启动失败：boom');
    expect(button?.disabled).toBe(false);

    await runtime.destroy();
  });

  it('does not render a title screen when omitted or false', async () => {
    const root = createRoot();
    const runtime = createWebRuntime({
      root,
      story,
      clock: new FakeClock(),
      storage: new MemoryStorage(),
      audio: new FakeAudio(),
      titleScreen: false,
    });
    expect(root.querySelector('.lp-start-screen')).toBeNull();

    const running = runtime.start();
    await waitFor(() => root.querySelector<HTMLElement>('.lp-dialogue')?.hidden === false);
    const viewport = root.querySelector<HTMLElement>('.lp-viewport');
    if (!viewport) throw new Error('missing viewport');
    pointer(viewport, 'pointerdown');
    pointer(viewport, 'pointerup');
    await waitFor(() => root.querySelector<HTMLElement>('.lp-text')?.textContent === 'hello');
    pointer(viewport, 'pointerdown');
    pointer(viewport, 'pointerup');
    await running;
    expect(runtime.status).toBe('finished');
    await runtime.destroy();
  });
});
