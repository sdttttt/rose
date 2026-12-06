/**
 * DOM builders for the debug panel.
 *
 * Pure construction helpers: they take data and callbacks and return detached
 * elements; wiring and lifecycle live in plugin.ts. All text goes through
 * `textContent`, and every interactive element carries `data-lp-ui` so the
 * input router never treats panel interaction as "advance dialogue".
 */

import type {
  DebugBreakpoint,
  DebugSnapshot,
  RuntimeModes,
  RuntimeStoryInfo,
} from '@rose/plugin-sdk';
import { el } from '../../dom/dom';

export type DebugTabKey = 'state' | 'log' | 'controls';

export interface DebugTabSpec {
  key: DebugTabKey;
  label: string;
}

export const DEBUG_TABS: readonly DebugTabSpec[] = [
  { key: 'state', label: '状态' },
  { key: 'log', label: '事件' },
  { key: 'controls', label: '控制' },
];

export interface DebugPanelShell {
  handle: HTMLButtonElement;
  panel: HTMLElement;
  closeButton: HTMLButtonElement;
  content: HTMLElement;
  tabButtons: Map<DebugTabKey, HTMLButtonElement>;
}

/** Creates a button that is excluded from story advancing. */
function controlButton(
  label: string,
  onClick: () => void,
  active = false,
  disabled = false,
): HTMLButtonElement {
  const button = el('button', {
    className: active ? 'lp-dbg-button is-active' : 'lp-dbg-button',
    text: label,
    attrs: { type: 'button', 'aria-pressed': String(active) },
    dataset: { lpUi: 'true' },
  });
  if (disabled) button.disabled = true;
  button.addEventListener('click', onClick);
  return button;
}

function createSection(title: string): HTMLElement {
  const section = el('div', { className: 'lp-dbg-section' });
  section.appendChild(el('div', { className: 'lp-dbg-section-title', text: title }));
  return section;
}

function kv(key: string, value: string, title?: string): HTMLElement {
  const row = el('div', { className: 'lp-dbg-kv' });
  row.append(
    el('span', { className: 'lp-dbg-key', text: key }),
    el('span', {
      className: 'lp-dbg-val',
      text: value,
      ...(title === undefined ? {} : { attrs: { title } }),
    }),
  );
  return row;
}

/** Builds the fixed handle button and the drawer panel (panel starts hidden). */
export function createPanelShell(): DebugPanelShell {
  const handle = el('button', {
    className: 'lp-dbg-handle',
    text: '调试',
    attrs: { type: 'button', 'aria-expanded': 'false' },
    dataset: { lpUi: 'true' },
  });
  const closeButton = el('button', {
    className: 'lp-dbg-button lp-dbg-close',
    text: '×',
    attrs: { type: 'button', 'aria-label': '关闭调试面板' },
    dataset: { lpUi: 'true' },
  });
  const tabButtons = new Map<DebugTabKey, HTMLButtonElement>();
  const tabBar = el('div', { className: 'lp-dbg-tabs', dataset: { lpUi: 'true' } });
  for (const tab of DEBUG_TABS) {
    const tabButton = el('button', {
      className: 'lp-dbg-tab',
      text: tab.label,
      attrs: { type: 'button' },
      dataset: { lpUi: 'true', tab: tab.key },
    });
    tabButtons.set(tab.key, tabButton);
    tabBar.appendChild(tabButton);
  }
  const content = el('div', { className: 'lp-dbg-content', dataset: { lpUi: 'true' } });
  const header = el('div', { className: 'lp-dbg-header', dataset: { lpUi: 'true' } });
  header.append(el('span', { className: 'lp-dbg-title', text: '调试面板' }), closeButton);
  const panel = el('div', {
    className: 'lp-dbg-panel',
    attrs: { role: 'dialog', 'aria-label': '调试面板' },
    dataset: { lpUi: 'true' },
  });
  panel.hidden = true;
  panel.append(header, tabBar, content);
  return { handle, panel, closeButton, content, tabButtons };
}

/** Builds the state tab: status, story info, execution view, and variables. */
export function renderStatusTab(
  snapshot: DebugSnapshot,
  story: RuntimeStoryInfo,
  onRefresh: () => void,
): HTMLElement {
  const root = el('div', { className: 'lp-dbg-state' });

  const head = el('div', { className: 'lp-dbg-section-head' });
  const badge = el('span', { className: 'lp-dbg-badge', text: snapshot.status });
  if (snapshot.status === 'error') badge.classList.add('is-error');
  head.appendChild(badge);
  if (snapshot.paused) {
    head.appendChild(el('span', { className: 'lp-dbg-badge is-paused', text: '已暂停' }));
  }
  head.appendChild(controlButton('刷新', onRefresh));
  root.appendChild(head);

  const storySection = createSection('故事');
  storySection.append(
    kv('id', story.id),
    kv('title', story.title),
    kv('version', String(story.version)),
    kv('fingerprint', story.fingerprint.slice(0, 12), story.fingerprint),
  );
  root.appendChild(storySection);

  if (snapshot.sceneId === null) {
    const execSection = createSection('执行');
    execSection.appendChild(el('div', { className: 'lp-dbg-empty', text: '尚未开始运行。' }));
    root.appendChild(execSection);
    return root;
  }

  const execSection = createSection('执行');
  execSection.appendChild(kv('scene', snapshot.sceneId));
  execSection.appendChild(kv('pc', String(snapshot.pc)));
  if (snapshot.callStack.length > 0) {
    const stack = el('div', { className: 'lp-dbg-stack' });
    for (const entry of snapshot.callStack) {
      stack.appendChild(el('div', { text: `↳ ${entry.sceneId}@${entry.pc}` }));
    }
    execSection.appendChild(stack);
  }
  if (snapshot.pending) {
    execSection.appendChild(kv('pending', `${snapshot.pending.kind}: ${snapshot.pending.summary}`));
  }
  root.appendChild(execSection);

  const varsSection = createSection('变量');
  const varEntries = Object.entries(snapshot.vars);
  if (varEntries.length === 0) {
    varsSection.appendChild(el('div', { className: 'lp-dbg-empty', text: '（无）' }));
  } else {
    for (const [name, value] of varEntries) {
      varsSection.appendChild(kv(name, JSON.stringify(value) ?? 'undefined'));
    }
  }
  root.appendChild(varsSection);
  return root;
}

/** Truncates a JSON payload for one log line; the full text stays in `title`. */
export function formatPayload(payload: unknown, maxLength: number): string {
  let text: string;
  try {
    text = JSON.stringify(payload) ?? 'undefined';
  } catch {
    text = String(payload);
  }
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

/** Appends one entry to the log list, dropping the oldest beyond `limit`. */
export function appendLogEntry(
  list: HTMLElement,
  event: string,
  payload: unknown,
  limit: number,
  maxLength: number,
): HTMLElement {
  const preview = formatPayload(payload, maxLength);
  const entry = el('div', { className: 'lp-dbg-log-entry' });
  entry.append(
    el('span', { className: 'lp-dbg-log-event', text: event }),
    el('span', {
      className: 'lp-dbg-log-payload',
      text: preview,
      attrs: { title: preview },
    }),
  );
  list.appendChild(entry);
  while (list.childElementCount > limit) {
    const first = list.firstElementChild;
    if (!first) break;
    list.removeChild(first);
  }
  return entry;
}

export interface DebugControlsSpec {
  /** True while the run is held at a breakpoint; enables continue/step. */
  paused: boolean;
  breakpoints: DebugBreakpoint[];
  onResume(): void;
  onStep(): void;
  /** `spec` is `scene#label` text from the jump input. */
  onJump(spec: string): void;
  /** `spec` is `scene#label` text from the breakpoint input. */
  onAddBreakpoint(spec: string): void;
  onRemoveBreakpoint(index: number): void;
  /** `rawValue` is unparsed JSON text from the value input. */
  onSetVar(name: string, rawValue: string): void;
}

export interface ControlsTabSpec {
  modes: RuntimeModes;
  /** False hides save/load actions (no save service registered). */
  saveReady: boolean;
  note: string;
  /** Null hides the debug-service sections (no debug plugin registered). */
  debug: DebugControlsSpec | null;
  onToggleAuto(): void;
  onToggleSkip(): void;
  onSave(): void;
  onLoad(): void;
  onStart(): void;
  onStop(): void;
}

function textInput(placeholder: string): HTMLInputElement {
  return el('input', {
    className: 'lp-dbg-input',
    attrs: { type: 'text', placeholder, 'aria-label': placeholder },
    dataset: { lpUi: 'true' },
  });
}

function breakpointLabel(point: DebugBreakpoint): string {
  return point.label !== undefined
    ? `${point.sceneId}#${point.label}`
    : `${point.sceneId}@${point.pc}`;
}

/** Builds the controls tab: modes, debug service tools, saves, run control. */
export function renderControlsTab(spec: ControlsTabSpec): HTMLElement {
  const root = el('div', { className: 'lp-dbg-controls' });

  const modeSection = createSection('运行模式');
  const modeRow = el('div', { className: 'lp-dbg-control-row', dataset: { lpUi: 'true' } });
  modeRow.append(
    controlButton('自动', spec.onToggleAuto, spec.modes.auto),
    controlButton('快进', spec.onToggleSkip, spec.modes.skip),
  );
  modeSection.appendChild(modeRow);
  root.appendChild(modeSection);

  const debug = spec.debug;
  if (debug) {
    const stepSection = createSection('调试执行');
    const stepRow = el('div', { className: 'lp-dbg-control-row', dataset: { lpUi: 'true' } });
    stepRow.append(
      controlButton('继续', debug.onResume, false, !debug.paused),
      controlButton('单步', debug.onStep, false, !debug.paused),
    );
    stepSection.append(
      stepRow,
      el('div', {
        className: 'lp-dbg-empty',
        text: debug.paused ? '运行已暂停于断点。' : '命中断点后可继续或单步。',
      }),
    );
    root.appendChild(stepSection);

    const jumpSection = createSection('跳转');
    const jumpInput = textInput('场景#标签');
    const jumpRow = el('div', { className: 'lp-dbg-input-row', dataset: { lpUi: 'true' } });
    jumpRow.append(
      jumpInput,
      controlButton('跳转', () => {
        const value = jumpInput.value.trim();
        if (value.length === 0) return;
        debug.onJump(value);
      }),
    );
    jumpSection.append(
      jumpRow,
      el('div', { className: 'lp-dbg-empty', text: '跳过后画面可能与剧情不同步。' }),
    );
    root.appendChild(jumpSection);

    const breakpointSection = createSection('断点');
    const breakpointInput = textInput('场景#标签 或 场景@pc');
    const breakpointRow = el('div', {
      className: 'lp-dbg-input-row',
      dataset: { lpUi: 'true' },
    });
    breakpointRow.append(
      breakpointInput,
      controlButton('添加', () => {
        const value = breakpointInput.value.trim();
        if (value.length === 0) return;
        debug.onAddBreakpoint(value);
        breakpointInput.value = '';
      }),
    );
    breakpointSection.appendChild(breakpointRow);
    if (debug.breakpoints.length > 0) {
      const list = el('div', { className: 'lp-dbg-bp-list', dataset: { lpUi: 'true' } });
      debug.breakpoints.forEach((point, index) => {
        const row = el('div', { className: 'lp-dbg-bp-row' });
        row.append(
          el('span', { className: 'lp-dbg-bp-text', text: breakpointLabel(point) }),
          controlButton('删除', () => debug.onRemoveBreakpoint(index)),
        );
        list.appendChild(row);
      });
      breakpointSection.appendChild(list);
    }
    root.appendChild(breakpointSection);

    const varSection = createSection('变量');
    const varNameInput = textInput('变量名');
    const varValueInput = textInput('JSON 值');
    const varRow = el('div', { className: 'lp-dbg-input-row', dataset: { lpUi: 'true' } });
    varRow.append(
      varNameInput,
      varValueInput,
      controlButton('写入', () => {
        const name = varNameInput.value.trim();
        if (name.length === 0) return;
        debug.onSetVar(name, varValueInput.value.trim());
      }),
    );
    varSection.appendChild(varRow);
    root.appendChild(varSection);
  }

  const saveSection = createSection('调试存档');
  const saveRow = el('div', { className: 'lp-dbg-control-row', dataset: { lpUi: 'true' } });
  saveRow.append(
    controlButton('保存', spec.onSave, false, !spec.saveReady),
    controlButton('读取', spec.onLoad, false, !spec.saveReady),
  );
  saveSection.append(saveRow);
  if (!spec.saveReady) {
    saveSection.appendChild(el('div', { className: 'lp-dbg-empty', text: '存档服务未启用。' }));
  }
  root.appendChild(saveSection);

  const runSection = createSection('运行控制');
  const runRow = el('div', { className: 'lp-dbg-control-row', dataset: { lpUi: 'true' } });
  runRow.append(controlButton('重新开始', spec.onStart), controlButton('停止', spec.onStop));
  runSection.append(
    runRow,
    el('div', { className: 'lp-dbg-empty', text: '重新开始会从入口场景重新运行。' }),
  );
  root.appendChild(runSection);

  root.appendChild(el('div', { className: 'lp-dbg-note', text: spec.note }));
  return root;
}
