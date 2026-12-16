import { afterEach, describe, expect, it } from 'vitest';
import { HistoryServiceToken, SaveServiceToken, SettingsServiceToken } from '@rose/plugin-sdk';
import { compileStory } from '@rose/runtime';
import { FakeAudio, FakeClock, MemoryStorage } from '@rose/runtime/testing';
import { createWebRuntime, defineStory } from '../src';

const story = defineStory({
  format: 'lp-story-source',
  id: 'bootstrap-test',
  version: 1,
  title: 'Bootstrap Test',
  entry: 'main',
  scenes: {
    main: {
      commands: [{ op: 'say', text: 'hello' }, { op: 'end' }],
    },
  },
});

const emptyStory = defineStory({
  format: 'lp-story-source',
  id: 'bootstrap-empty',
  version: 1,
  title: 'Bootstrap Empty',
  entry: 'main',
  scenes: { main: { commands: [{ op: 'end' }] } },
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
  target.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
  );
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('createWebRuntime', () => {
  it('mounts the presentation, runs a story, and wires the default UI', async () => {
    const root = createRoot();
    const clock = new FakeClock();
    const storage = new MemoryStorage();
    const audio = new FakeAudio();
    const runtime = createWebRuntime({
      root,
      story,
      clock,
      storage,
      audio,
      theme: { accentColor: '#00ff00' },
    });

    const viewport = root.querySelector<HTMLElement>('.lp-viewport');
    const stage = root.querySelector<HTMLElement>('.lp-stage');
    expect(viewport).not.toBeNull();
    expect(stage?.style.width).toBe('1920px');
    expect(stage?.style.getPropertyValue('--lp-accent')).toBe('#00ff00');
    expect(runtime.status).toBe('idle');

    const running = runtime.start();
    await waitFor(() => {
      const dialogue = root.querySelector<HTMLElement>('.lp-dialogue');
      return dialogue !== null && !dialogue.hidden;
    });

    if (!viewport) throw new Error('missing viewport');
    pointer(viewport, 'pointerdown');
    pointer(viewport, 'pointerup');
    await waitFor(() => root.querySelector<HTMLElement>('.lp-text')?.textContent === 'hello');
    pointer(viewport, 'pointerdown');
    pointer(viewport, 'pointerup');
    await running;

    expect(runtime.status).toBe('finished');
    expect(root.querySelector<HTMLElement>('.lp-quickbar')?.hidden).toBe(false);
    expect(runtime.services.get(SaveServiceToken)).toBeDefined();

    const menuButton = [...root.querySelectorAll<HTMLButtonElement>('.lp-quickbar button')].find(
      (button) => button.textContent === '菜单',
    );
    menuButton?.click();
    const backdrop = root.querySelector<HTMLElement>('.lp-modal-backdrop');
    expect(backdrop?.hidden).toBe(false);
    await waitFor(() => root.querySelectorAll('.lp-save-row').length === 4);

    const tabs = [...root.querySelectorAll<HTMLButtonElement>('.lp-tab')];
    tabs.find((tab) => tab.textContent === '设置')?.click();
    const ranges = [...root.querySelectorAll<HTMLInputElement>('.lp-range')];
    expect(ranges).toHaveLength(6);
    const settings = runtime.services.get(SettingsServiceToken);
    if (ranges[0]) {
      ranges[0].value = '60';
      ranges[0].dispatchEvent(new Event('input'));
    }
    expect(settings.get().textSpeed).toBe(60);

    tabs.find((tab) => tab.textContent === '历史')?.click();
    const historyEntries = [...root.querySelectorAll('.lp-history-entry')];
    expect(historyEntries).toHaveLength(1);
    expect(historyEntries[0]?.textContent).toContain('hello');
    expect(runtime.services.get(HistoryServiceToken).list()).toHaveLength(1);

    root
      .querySelector<HTMLElement>('.lp-modal')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(backdrop?.hidden).toBe(true);

    await runtime.destroy();
    expect(runtime.status).toBe('destroyed');
    expect(root.childNodes).toHaveLength(0);
    expect(audio.stopped).toBe(true);
  });

  it('supports save, load, delete, settings, history, and modal interactions', async () => {
    const root = createRoot();
    const clock = new FakeClock();
    const storage = new MemoryStorage();
    const runtime = createWebRuntime({
      root,
      story,
      clock,
      storage,
      audio: new FakeAudio(),
    });
    const viewport = root.querySelector<HTMLElement>('.lp-viewport');
    if (!viewport) throw new Error('missing viewport');

    const running = runtime.start();
    await waitFor(() => root.querySelector<HTMLElement>('.lp-dialogue')?.hidden === false);

    const menuButton = [...root.querySelectorAll<HTMLButtonElement>('.lp-quickbar button')].find(
      (button) => button.textContent === '菜单',
    );
    menuButton?.click();
    const backdrop = root.querySelector<HTMLElement>('.lp-modal-backdrop');
    await waitFor(() => root.querySelectorAll('.lp-save-row').length === 4);

    const rowFor = (label: string): HTMLElement | undefined =>
      [...root.querySelectorAll<HTMLElement>('.lp-save-row')].find((row) =>
        row.textContent?.includes(label),
      );
    const clickIn = (row: HTMLElement | undefined, label: string): void => {
      [...(row?.querySelectorAll('button') ?? [])]
        .find((button) => button.textContent === label)
        ?.click();
    };

    clickIn(rowFor('存档 1'), '保存');
    await waitFor(() => rowFor('存档 1')?.textContent?.includes('读取') === true);
    expect(root.querySelector('.lp-toast')?.textContent).toBe('已保存');
    expect((await runtime.services.get(SaveServiceToken).list()).map((slot) => slot.slot)).toEqual([
      '1',
    ]);

    clickIn(rowFor('存档 1'), '读取');
    await waitFor(() => backdrop?.hidden === true);
    await waitFor(() => root.querySelector<HTMLElement>('.lp-text')?.textContent === 'hello');
    pointer(viewport, 'pointerdown');
    pointer(viewport, 'pointerup');
    await waitFor(() => runtime.status === 'finished');
    await running;

    menuButton?.click();
    await waitFor(() => rowFor('存档 1')?.textContent?.includes('删除') === true);
    clickIn(rowFor('存档 1'), '删除');
    await waitFor(() => rowFor('存档 1')?.textContent?.includes('空存档') === true);

    const tabs = [...root.querySelectorAll<HTMLButtonElement>('.lp-tab')];
    tabs.find((tab) => tab.textContent === '历史')?.click();
    await waitFor(() => root.querySelectorAll('.lp-history-entry').length === 1);
    [...root.querySelectorAll<HTMLButtonElement>('.lp-button')]
      .find((button) => button.textContent === '清空')
      ?.click();
    await waitFor(() => root.querySelectorAll('.lp-history-entry').length === 0);

    tabs.find((tab) => tab.textContent === '设置')?.click();
    const mute = root.querySelector<HTMLInputElement>('.lp-checkbox');
    const settings = runtime.services.get(SettingsServiceToken);
    if (mute) {
      mute.checked = true;
      mute.dispatchEvent(new Event('change'));
    }
    expect(settings.get().muted).toBe(true);
    if (mute) {
      mute.checked = false;
      mute.dispatchEvent(new Event('change'));
    }
    expect(settings.get().muted).toBe(false);

    const modal = root.querySelector<HTMLElement>('.lp-modal');
    const closeButton = root.querySelector<HTMLButtonElement>('.lp-icon-button');
    closeButton?.focus();
    const focusables = [
      ...(modal?.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])') ??
        []),
    ].filter((element) => !element.hasAttribute('disabled'));
    modal?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }),
    );
    expect(document.activeElement).toBe(focusables[focusables.length - 1]);
    modal?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(focusables[0]);

    const toast = root.querySelector('.lp-toast');
    backdrop?.click();
    expect(backdrop?.hidden).toBe(true);
    clock.advance(2300);
    expect(toast?.isConnected).toBe(false);

    await runtime.destroy();
  });

  it('shows disabled-service messages in the default UI', async () => {
    const root = createRoot();
    const runtime = createWebRuntime({
      root,
      story: emptyStory,
      clock: new FakeClock(),
      storage: new MemoryStorage(),
      audio: new FakeAudio(),
      disableBuiltins: ['save', 'settings', 'history'],
    });
    await runtime.start();

    [...root.querySelectorAll<HTMLButtonElement>('.lp-quickbar button')]
      .find((button) => button.textContent === '菜单')
      ?.click();
    await waitFor(() => root.textContent?.includes('存档服务未启用。') === true);

    const tabs = [...root.querySelectorAll<HTMLButtonElement>('.lp-tab')];
    tabs.find((tab) => tab.textContent === '设置')?.click();
    await waitFor(() => root.textContent?.includes('设置服务未启用。') === true);
    tabs.find((tab) => tab.textContent === '历史')?.click();
    await waitFor(() => root.textContent?.includes('历史服务未启用。') === true);

    root.querySelector<HTMLButtonElement>('.lp-icon-button')?.click();
    expect(root.querySelector<HTMLElement>('.lp-modal-backdrop')?.hidden).toBe(true);
    await runtime.destroy();
  });

  it('supports disabling built-in plugins', async () => {
    const root = createRoot();
    const runtime = createWebRuntime({
      root,
      story: emptyStory,
      clock: new FakeClock(),
      storage: new MemoryStorage(),
      audio: new FakeAudio(),
      disableBuiltins: ['default-ui', 'save'],
    });
    await runtime.start();
    expect(runtime.status).toBe('finished');
    expect(root.querySelector('.lp-quickbar')).toBeNull();
    expect(runtime.services.tryGet(SaveServiceToken)).toBeUndefined();
    await runtime.destroy();
  });

  it('accepts an already compiled story', async () => {
    const root = createRoot();
    const compiled = compileStory(emptyStory);
    const runtime = createWebRuntime({
      root,
      story: compiled,
      clock: new FakeClock(),
      storage: new MemoryStorage(),
      audio: new FakeAudio(),
    });
    expect(runtime.story.id).toBe('bootstrap-empty');
    await runtime.start();
    expect(runtime.status).toBe('finished');
    await runtime.destroy();
  });
});

describe('policy wiring', () => {
  it('routes presenter policy checks through the runtime hooks', async () => {
    const root = createRoot();
    const clock = new FakeClock();
    const runtime = createWebRuntime({
      root,
      story,
      clock,
      storage: new MemoryStorage(),
      audio: new FakeAudio(),
      plugins: [
        {
          id: 'no-advance',
          setup(context) {
            context.track(context.hooks.on('policy:advance', () => false));
          },
        },
      ],
    });

    const viewport = root.querySelector<HTMLElement>('.lp-viewport');
    if (!viewport) throw new Error('missing viewport');
    const running = runtime.start();
    await waitFor(() => {
      const dialogue = root.querySelector<HTMLElement>('.lp-dialogue');
      return dialogue !== null && !dialogue.hidden;
    });

    // First tap completes the typewriter, the second would advance — but the
    // policy vetoes it, so the run stays waiting on the same line.
    pointer(viewport, 'pointerdown');
    pointer(viewport, 'pointerup');
    await waitFor(() => root.querySelector<HTMLElement>('.lp-text')?.textContent === 'hello');
    pointer(viewport, 'pointerdown');
    pointer(viewport, 'pointerup');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtime.status).toBe('waiting');
    expect(root.querySelector<HTMLElement>('.lp-dialogue')?.hidden).toBe(false);

    runtime.stop();
    await running.catch(() => {});
    runtime.destroy();
  });
});
