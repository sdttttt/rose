/**
 * Debug panel plugin tests.
 *
 * The panel only talks to the runtime facade, the hook registry, the save
 * service, and its mount point, so small fakes are enough to drive it.
 */

import { describe, expect, it } from 'vitest';
import type {
  DebugBreakpoint,
  DebugService,
  DebugSnapshot,
  JsonValue,
  PluginContext,
  RuntimeFacade,
  RuntimeModes,
  RuntimeStatus,
  RuntimeStoryInfo,
  SaveRecordV1,
  SaveService,
  SaveSlotInfo,
  ServiceRegistry,
} from '@rose/plugin-sdk';
import { DebugServiceToken, SaveServiceToken } from '@rose/plugin-sdk';
import { createDebugPanelPlugin } from '../src/plugins/debug-panel/plugin';

class FakeHooks {
  private readonly handlers = new Map<string, Set<(payload: unknown) => void>>();

  on(event: string, handler: (payload: unknown) => void): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  emit(event: string, payload?: unknown): void {
    for (const handler of [...(this.handlers.get(event) ?? [])]) handler(payload);
  }
}

class FakeSaveService implements SaveService {
  readonly saveCalls: string[] = [];
  readonly loadCalls: string[] = [];

  list(): Promise<SaveSlotInfo[]> {
    return Promise.resolve([]);
  }

  save(slot: string): Promise<void> {
    this.saveCalls.push(slot);
    return Promise.resolve();
  }

  load(slot: string): Promise<void> {
    this.loadCalls.push(slot);
    return Promise.resolve();
  }

  remove(): Promise<void> {
    return Promise.resolve();
  }

  saveAuto(): Promise<void> {
    return Promise.resolve();
  }
}

class FakeRuntimeFacade implements RuntimeFacade {
  status: RuntimeStatus = 'idle';
  story: RuntimeStoryInfo = {
    id: 'demo',
    version: 1,
    title: '演示',
    fingerprint: 'abcdef1234567890',
  };
  snapshot: DebugSnapshot = createSnapshot();
  readonly setModesCalls: RuntimeModes[] = [];
  startCalls = 0;
  stopCalls = 0;
  services: ServiceRegistry = {
    provide: () => () => {},
    get: (token) => {
      throw new Error(`Missing service: ${token.name}`);
    },
    tryGet: () => undefined,
  };

  start(): Promise<void> {
    this.startCalls += 1;
    return Promise.resolve();
  }

  stop(): Promise<void> {
    this.stopCalls += 1;
    return Promise.resolve();
  }

  capture(): SaveRecordV1 {
    throw new Error('capture is not used by the debug panel.');
  }

  restore(): Promise<void> {
    return Promise.resolve();
  }

  inspect(): DebugSnapshot {
    return this.snapshot;
  }

  setModes(modes: Partial<RuntimeModes>): void {
    this.setModesCalls.push({ auto: false, skip: false, ...modes });
  }

  on(): () => void {
    return () => {};
  }
}

class FakeDebugService implements DebugService {
  snapshot: DebugSnapshot = createSnapshot();
  readonly subscribers: Array<(snapshot: DebugSnapshot) => void> = [];
  readonly setBreakpointsCalls: DebugBreakpoint[][] = [];
  readonly jumpCalls: Array<{ sceneId: string; label: string }> = [];
  readonly setVarCalls: Array<{ name: string; value: JsonValue }> = [];
  stepCalls = 0;
  resumeCalls = 0;

  inspect(): DebugSnapshot {
    return this.snapshot;
  }

  jumpToLabel(sceneId: string, label: string): void {
    this.jumpCalls.push({ sceneId, label });
  }

  setVar(name: string, value: JsonValue): void {
    this.setVarCalls.push({ name, value });
  }

  step(): void {
    this.stepCalls += 1;
  }

  resume(): void {
    this.resumeCalls += 1;
  }

  setBreakpoints(points: DebugBreakpoint[]): void {
    this.setBreakpointsCalls.push([...points]);
  }

  subscribe(callback: (snapshot: DebugSnapshot) => void): () => void {
    this.subscribers.push(callback);
    return () => {
      const index = this.subscribers.indexOf(callback);
      if (index >= 0) this.subscribers.splice(index, 1);
    };
  }

  /** Pushes the current fake snapshot to all subscribers. */
  emit(): void {
    for (const callback of [...this.subscribers]) callback(this.snapshot);
  }
}

function createSnapshot(overrides: Partial<DebugSnapshot> = {}): DebugSnapshot {
  return {
    status: 'waiting',
    paused: false,
    sceneId: 'main',
    pc: 2,
    callStack: [{ sceneId: 'root', pc: 4 }],
    vars: { stars: 3 },
    pending: { kind: 'say', summary: '小王子: 晚安' },
    ...overrides,
  };
}

interface PanelSetup {
  root: HTMLElement;
  hooks: FakeHooks;
  runtime: FakeRuntimeFacade;
  save: FakeSaveService | null;
  debug: FakeDebugService | null;
  tracked: Array<() => void>;
  handle: HTMLButtonElement;
  panel: HTMLElement;
  content: HTMLElement;
}

function setupPanel(
  options: {
    slotName?: string;
    logLimit?: number;
    withSave?: boolean;
    withDebug?: boolean;
  } = {},
): PanelSetup {
  const root = document.createElement('div');
  document.body.appendChild(root);

  const hooks = new FakeHooks();
  const runtime = new FakeRuntimeFacade();
  const save = options.withSave === false ? null : new FakeSaveService();
  const debug = options.withDebug === false ? null : new FakeDebugService();
  const tracked: Array<() => void> = [];
  const services: ServiceRegistry = {
    provide: () => () => {},
    get: (token) => {
      throw new Error(`Missing service: ${token.name}`);
    },
    tryGet: (token) => {
      if (token.key === SaveServiceToken.key) return save ?? undefined;
      if (token.key === DebugServiceToken.key) return debug ?? undefined;
      return undefined;
    },
  };

  // The panel only uses runtime, hooks, services, and track from the context;
  // the rest of PluginContext stays stubbed out.
  const context = {
    runtime,
    hooks,
    services,
    track: (disposable: () => void): void => {
      tracked.push(disposable);
    },
  } as unknown as PluginContext;

  const plugin = createDebugPanelPlugin({
    mount: root,
    ...(options.slotName === undefined ? {} : { slotName: options.slotName }),
    ...(options.logLimit === undefined ? {} : { logLimit: options.logLimit }),
  });
  plugin.setup(context);

  const handle = root.querySelector<HTMLButtonElement>('.lp-dbg-handle');
  const panel = root.querySelector<HTMLElement>('.lp-dbg-panel');
  const content = root.querySelector<HTMLElement>('.lp-dbg-content');
  if (!handle || !panel || !content) throw new Error('Panel shell was not mounted.');

  return { root, hooks, runtime, save, debug, tracked, handle, panel, content };
}

/** Clicks the first button in `scope` whose label matches. */
function clickButton(scope: HTMLElement | null, label: string): void {
  const buttons = scope?.querySelectorAll<HTMLButtonElement>('button') ?? [];
  for (const button of buttons) {
    if (button.textContent === label) {
      button.click();
      return;
    }
  }
  throw new Error(`Button not found: ${label}`);
}

function openTab(panel: HTMLElement, tab: string): void {
  const tabButton = panel.querySelector<HTMLButtonElement>(`.lp-dbg-tab[data-tab="${tab}"]`);
  if (!tabButton) throw new Error(`Tab not found: ${tab}`);
  tabButton.click();
}

describe('debug panel plugin', () => {
  it('mounts a hidden panel and toggles it from the handle', () => {
    const { handle, panel, content } = setupPanel();
    expect(panel.hidden).toBe(true);
    expect(handle.getAttribute('aria-expanded')).toBe('false');

    handle.click();
    expect(panel.hidden).toBe(false);
    expect(handle.getAttribute('aria-expanded')).toBe('true');
    // The state tab is the default view.
    expect(content.textContent).toContain('main');

    handle.click();
    expect(panel.hidden).toBe(true);
  });

  it('renders the inspect snapshot in the state tab', () => {
    const { handle, content } = setupPanel();
    handle.click();

    expect(content.textContent).toContain('waiting');
    expect(content.textContent).toContain('main');
    expect(content.textContent).toContain('小王子: 晚安');
    expect(content.textContent).toContain('stars');
    expect(content.textContent).toContain('3');
    // Fingerprint is truncated with the full value kept as title.
    const fingerprint = content.querySelector<HTMLElement>('.lp-dbg-val[title]');
    expect(fingerprint?.textContent).toBe('abcdef123456');
    expect(fingerprint?.getAttribute('title')).toBe('abcdef1234567890');
    // Call stack frames are listed as scene@pc.
    expect(content.textContent).toContain('root@4');
  });

  it('shows an empty execution section before the story starts', () => {
    const { hooks, runtime, handle, content } = setupPanel();
    handle.click();
    runtime.snapshot = createSnapshot({
      status: 'idle',
      sceneId: null,
      pc: -1,
      callStack: [],
      vars: {},
      pending: null,
    });
    // Any hook event refreshes the visible state tab.
    hooks.emit('runtime:ready', undefined);

    expect(content.textContent).toContain('尚未开始运行。');
    expect(content.textContent).not.toContain('pending');
  });

  it('logs hook events and drops the oldest beyond the limit', () => {
    const { hooks, handle, panel, content } = setupPanel({ logLimit: 3 });
    handle.click();

    for (let index = 1; index <= 5; index += 1) {
      hooks.emit('say:show', { text: `line ${index}` });
    }
    openTab(panel, 'log');

    const entries = content.querySelectorAll<HTMLElement>('.lp-dbg-log-entry');
    expect(entries.length).toBe(3);
    expect(entries[0]?.textContent).toContain('line 3');
    expect(entries[2]?.textContent).toContain('line 5');
    expect(entries[2]?.textContent).toContain('say:show');
  });

  it('refreshes the state view when events arrive', () => {
    const { hooks, runtime, handle, content } = setupPanel();
    handle.click();

    runtime.snapshot = createSnapshot({ status: 'finished', pending: null, sceneId: 'other' });
    hooks.emit('story:end', { sceneId: 'other' });

    expect(content.textContent).toContain('finished');
    expect(content.textContent).toContain('other');
  });

  it('toggles runtime modes from the controls tab', () => {
    const { runtime, handle, panel } = setupPanel();
    handle.click();
    openTab(panel, 'controls');

    clickButton(panel, '自动');
    clickButton(panel, '快进');
    expect(runtime.setModesCalls).toEqual([
      { auto: true, skip: false },
      { auto: false, skip: true },
    ]);
  });

  it('reflects mode:change events on the toggle buttons', () => {
    const { hooks, handle, panel } = setupPanel();
    hooks.emit('mode:change', { auto: true, skip: false });
    handle.click();
    openTab(panel, 'controls');

    const autoButton = [...panel.querySelectorAll<HTMLButtonElement>('.lp-dbg-button')].find(
      (button) => button.textContent === '自动',
    );
    expect(autoButton?.classList.contains('is-active')).toBe(true);
    expect(autoButton?.getAttribute('aria-pressed')).toBe('true');
  });

  it('saves and loads through the save service slot', async () => {
    const { save, handle, panel } = setupPanel({ slotName: 'dbg' });
    handle.click();
    openTab(panel, 'controls');

    clickButton(panel, '保存');
    clickButton(panel, '读取');
    await Promise.resolve();
    expect(save?.saveCalls).toEqual(['dbg']);
    expect(save?.loadCalls).toEqual(['dbg']);
  });

  it('disables save buttons without the save service', () => {
    const { handle, panel } = setupPanel({ withSave: false });
    handle.click();
    openTab(panel, 'controls');

    const saveButton = [...panel.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === '保存',
    );
    expect(saveButton?.disabled).toBe(true);
    expect(panel.textContent).toContain('存档服务未启用。');
  });

  it('restarts and stops the runtime from the controls tab', async () => {
    const { runtime, handle, panel } = setupPanel();
    handle.click();
    openTab(panel, 'controls');

    clickButton(panel, '重新开始');
    clickButton(panel, '停止');
    await Promise.resolve();
    expect(runtime.startCalls).toBe(1);
    expect(runtime.stopCalls).toBe(1);
    expect(panel.textContent).toContain('已停止。');
  });

  it('closes from the close button', () => {
    const { handle, panel } = setupPanel();
    handle.click();
    expect(panel.hidden).toBe(false);

    clickButton(panel, '×');
    expect(panel.hidden).toBe(true);
  });

  it('toggles with the backquote shortcut and stops after teardown', () => {
    const { root, panel, tracked } = setupPanel();
    const press = (): void => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: '`', code: 'Backquote', cancelable: true }),
      );
    };

    press();
    expect(panel.hidden).toBe(false);
    press();
    expect(panel.hidden).toBe(true);

    for (const dispose of tracked.toReversed()) dispose();
    expect(root.querySelector('.lp-dbg-panel')).toBeNull();
    expect(root.querySelector('.lp-dbg-handle')).toBeNull();
    press();
    expect(panel.hidden).toBe(true);
  });

  it('keeps the log across tab switches', () => {
    const { hooks, handle, panel, content } = setupPanel();
    handle.click();
    hooks.emit('scene:enter', { sceneId: 'main' });
    openTab(panel, 'controls');
    hooks.emit('scene:enter', { sceneId: 'other' });
    openTab(panel, 'log');

    const entries = content.querySelectorAll<HTMLElement>('.lp-dbg-log-entry');
    expect(entries.length).toBe(2);
    expect(entries[1]?.textContent).toContain('other');
  });

  it('marks the paused state in the state tab', () => {
    const { runtime, debug, handle, content } = setupPanel();
    handle.click();
    debug?.emit();
    expect(content.querySelector('.lp-dbg-badge.is-paused')).toBeNull();

    // The state tab renders the facade snapshot; the paused flag comes from
    // the debug subscription.
    runtime.snapshot = createSnapshot({ paused: true });
    debug!.snapshot = runtime.snapshot;
    debug?.emit();
    const badge = content.querySelector<HTMLElement>('.lp-dbg-badge.is-paused');
    expect(badge?.textContent).toBe('已暂停');
  });

  it('enables continue and step only while paused', () => {
    const { debug, handle, panel } = setupPanel();
    handle.click();
    openTab(panel, 'controls');
    expect(findButton(panel, '继续')?.disabled).toBe(true);
    expect(findButton(panel, '单步')?.disabled).toBe(true);

    debug!.snapshot = createSnapshot({ paused: true });
    debug?.emit();
    expect(findButton(panel, '继续')?.disabled).toBe(false);
    expect(findButton(panel, '单步')?.disabled).toBe(false);
    expect(panel.textContent).toContain('运行已暂停于断点。');

    clickButton(panel, '单步');
    clickButton(panel, '继续');
    expect(debug?.stepCalls).toBe(1);
    expect(debug?.resumeCalls).toBe(1);
  });

  it('adds and removes breakpoints through the debug service', () => {
    const { debug, handle, panel } = setupPanel();
    handle.click();
    openTab(panel, 'controls');

    // Input order: [0] jump, [1] breakpoint, [2] var name, [3] var value.
    const breakpointInput = panel.querySelectorAll<HTMLInputElement>('.lp-dbg-input')[1];
    breakpointInput.value = 'other#entry';
    clickButton(panel, '添加');

    expect(debug?.setBreakpointsCalls.at(-1)).toEqual([{ sceneId: 'other', label: 'entry' }]);
    expect(panel.textContent).toContain('other#entry');

    // Instruction-index breakpoints work for label-less stories. Every add
    // re-renders the tab, so the input must be re-queried.
    const breakpointInput2 = panel.querySelectorAll<HTMLInputElement>('.lp-dbg-input')[1];
    breakpointInput2.value = 'desert@6';
    clickButton(panel, '添加');
    expect(debug?.setBreakpointsCalls.at(-1)).toEqual([
      { sceneId: 'other', label: 'entry' },
      { sceneId: 'desert', pc: 6 },
    ]);
    expect(panel.textContent).toContain('desert@6');

    clickButton(panel, '删除');
    expect(debug?.setBreakpointsCalls.at(-1)).toEqual([{ sceneId: 'desert', pc: 6 }]);

    clickButton(panel, '删除');
    expect(debug?.setBreakpointsCalls.at(-1)).toEqual([]);
    expect(panel.textContent).not.toContain('desert@6');
  });

  it('rejects malformed scene specs with a note', () => {
    const { debug, handle, panel } = setupPanel();
    handle.click();
    openTab(panel, 'controls');

    const jumpInput = panel.querySelectorAll<HTMLInputElement>('.lp-dbg-input')[0];
    jumpInput.value = 'nolabel';
    clickButton(panel, '跳转');

    expect(debug?.jumpCalls.length).toBe(0);
    expect(panel.textContent).toContain('跳转格式应为 场景#标签。');
  });

  it('jumps through the debug service', () => {
    const { debug, handle, panel } = setupPanel();
    handle.click();
    openTab(panel, 'controls');

    const jumpInput = panel.querySelectorAll<HTMLInputElement>('.lp-dbg-input')[0];
    jumpInput.value = 'other#entry';
    clickButton(panel, '跳转');

    expect(debug?.jumpCalls).toEqual([{ sceneId: 'other', label: 'entry' }]);
    expect(panel.textContent).toContain('已跳转到 other#entry');
  });

  it('writes variables with JSON values', () => {
    const { debug, handle, panel } = setupPanel();
    handle.click();
    openTab(panel, 'controls');

    // Input order: [0] jump, [1] breakpoint, [2] var name, [3] var value.
    // Every action re-renders the tab, so inputs must be re-queried after
    // each click.
    let inputs = panel.querySelectorAll<HTMLInputElement>('.lp-dbg-input');
    inputs[2].value = 'stars';
    inputs[3].value = '3';
    clickButton(panel, '写入');
    expect(debug?.setVarCalls).toEqual([{ name: 'stars', value: 3 }]);

    inputs = panel.querySelectorAll<HTMLInputElement>('.lp-dbg-input');
    inputs[2].value = 'stars';
    inputs[3].value = 'not json';
    clickButton(panel, '写入');
    expect(debug?.setVarCalls.length).toBe(1);
    expect(panel.textContent).toContain('变量值需要是合法 JSON。');
  });

  it('hides debug sections without the debug service', () => {
    const { handle, panel } = setupPanel({ withDebug: false });
    handle.click();
    openTab(panel, 'controls');

    expect(panel.textContent).not.toContain('断点');
    expect(panel.textContent).not.toContain('跳转');
    expect(panel.textContent).not.toContain('单步');
  });
});

/** Finds a button by label within the panel. */
function findButton(panel: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...panel.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === label,
  );
}
