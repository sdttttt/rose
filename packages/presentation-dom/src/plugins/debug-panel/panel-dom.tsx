/** @jsxImportSource ../../dom */

/**
 * DOM builders for the debug panel.
 *
 * Pure construction helpers: they take data and callbacks and return detached
 * elements; wiring and lifecycle live in plugin.tsx. All text goes through
 * text nodes, and every interactive element carries `data-lp-ui` so the
 * input router never treats panel interaction as "advance dialogue".
 */

import type {
  DebugBreakpoint,
  DebugSnapshot,
  RuntimeModes,
  RuntimeStoryInfo,
} from '@rose/plugin-sdk';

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
  const button = (
    <button
      class={active ? 'lp-dbg-button is-active' : 'lp-dbg-button'}
      type="button"
      aria-pressed={String(active)}
      data-lp-ui="true"
      onClick={onClick}
    >
      {label}
    </button>
  ) as HTMLButtonElement;
  if (disabled) button.disabled = true;
  return button;
}

function createSection(title: string): HTMLElement {
  return (
    <div class="lp-dbg-section">
      <div class="lp-dbg-section-title">{title}</div>
    </div>
  );
}

function kv(key: string, value: string, title?: string): HTMLElement {
  return (
    <div class="lp-dbg-kv">
      <span class="lp-dbg-key">{key}</span>
      <span class="lp-dbg-val" title={title}>
        {value}
      </span>
    </div>
  );
}

/** Builds the fixed handle button and the drawer panel (panel starts hidden). */
export function createPanelShell(): DebugPanelShell {
  const handle = (
    <button class="lp-dbg-handle" type="button" aria-expanded="false" data-lp-ui="true">
      调试
    </button>
  ) as HTMLButtonElement;
  const closeButton = (
    <button
      class="lp-dbg-button lp-dbg-close"
      type="button"
      aria-label="关闭调试面板"
      data-lp-ui="true"
    >
      ×
    </button>
  ) as HTMLButtonElement;
  const tabButtons = new Map<DebugTabKey, HTMLButtonElement>();
  const tabBar = <div class="lp-dbg-tabs" data-lp-ui="true" />;
  for (const tab of DEBUG_TABS) {
    const tabButton = (
      <button class="lp-dbg-tab" type="button" data-lp-ui="true" data-tab={tab.key}>
        {tab.label}
      </button>
    ) as HTMLButtonElement;
    tabButtons.set(tab.key, tabButton);
    tabBar.appendChild(tabButton);
  }
  const content = <div class="lp-dbg-content" data-lp-ui="true" />;
  const header = (
    <div class="lp-dbg-header" data-lp-ui="true">
      <span class="lp-dbg-title">调试面板</span>
      {closeButton}
    </div>
  );
  const panel = (
    <div class="lp-dbg-panel" role="dialog" aria-label="调试面板" data-lp-ui="true" hidden>
      {header}
      {tabBar}
      {content}
    </div>
  );
  return { handle, panel, closeButton, content, tabButtons };
}

/** Builds the state tab: status, story info, execution view, and variables. */
export function renderStatusTab(
  snapshot: DebugSnapshot,
  story: RuntimeStoryInfo,
  onRefresh: () => void,
): HTMLElement {
  const head = (
    <div class="lp-dbg-section-head">
      <span class={snapshot.status === 'error' ? 'lp-dbg-badge is-error' : 'lp-dbg-badge'}>
        {snapshot.status}
      </span>
      {snapshot.paused ? <span class="lp-dbg-badge is-paused">已暂停</span> : null}
      {controlButton('刷新', onRefresh)}
    </div>
  );
  const storySection = createSection('故事');
  storySection.append(
    kv('id', story.id),
    kv('title', story.title),
    kv('version', String(story.version)),
    kv('fingerprint', story.fingerprint.slice(0, 12), story.fingerprint),
  );
  const root = (
    <div class="lp-dbg-state">
      {head}
      {storySection}
    </div>
  );

  const execSection = createSection('执行');
  if (snapshot.sceneId === null) {
    execSection.appendChild(<div class="lp-dbg-empty">尚未开始运行。</div>);
    root.appendChild(execSection);
    return root;
  }

  execSection.append(kv('scene', snapshot.sceneId), kv('pc', String(snapshot.pc)));
  if (snapshot.callStack.length > 0) {
    const stack = (
      <div class="lp-dbg-stack">
        {snapshot.callStack.map((entry) => (
          <div>{`↳ ${entry.sceneId}@${entry.pc}`}</div>
        ))}
      </div>
    );
    execSection.appendChild(stack);
  }
  if (snapshot.pending) {
    execSection.appendChild(kv('pending', `${snapshot.pending.kind}: ${snapshot.pending.summary}`));
  }
  root.appendChild(execSection);

  const varsSection = createSection('变量');
  const varEntries = Object.entries(snapshot.vars);
  if (varEntries.length === 0) {
    varsSection.appendChild(<div class="lp-dbg-empty">（无）</div>);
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
  const entry = (
    <div class="lp-dbg-log-entry">
      <span class="lp-dbg-log-event">{event}</span>
      <span class="lp-dbg-log-payload" title={preview}>
        {preview}
      </span>
    </div>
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
  return (
    <input
      class="lp-dbg-input"
      type="text"
      placeholder={placeholder}
      aria-label={placeholder}
      data-lp-ui="true"
    />
  ) as HTMLInputElement;
}

function breakpointLabel(point: DebugBreakpoint): string {
  return point.label !== undefined
    ? `${point.sceneId}#${point.label}`
    : `${point.sceneId}@${point.pc}`;
}

/** Builds the controls tab: modes, debug service tools, saves, run control. */
export function renderControlsTab(spec: ControlsTabSpec): HTMLElement {
  const root = <div class="lp-dbg-controls" />;

  const modeSection = createSection('运行模式');
  const modeRow = <div class="lp-dbg-control-row" data-lp-ui="true" />;
  modeRow.append(
    controlButton('自动', spec.onToggleAuto, spec.modes.auto),
    controlButton('快进', spec.onToggleSkip, spec.modes.skip),
  );
  modeSection.appendChild(modeRow);
  root.appendChild(modeSection);

  const debug = spec.debug;
  if (debug) {
    const stepSection = createSection('调试执行');
    const stepRow = <div class="lp-dbg-control-row" data-lp-ui="true" />;
    stepRow.append(
      controlButton('继续', debug.onResume, false, !debug.paused),
      controlButton('单步', debug.onStep, false, !debug.paused),
    );
    stepSection.append(
      stepRow,
      <div class="lp-dbg-empty">
        {debug.paused ? '运行已暂停于断点。' : '命中断点后可继续或单步。'}
      </div>,
    );
    root.appendChild(stepSection);

    const jumpSection = createSection('跳转');
    const jumpInput = textInput('场景#标签');
    const jumpRow = <div class="lp-dbg-input-row" data-lp-ui="true" />;
    jumpRow.append(
      jumpInput,
      controlButton('跳转', () => {
        const value = jumpInput.value.trim();
        if (value.length === 0) return;
        debug.onJump(value);
      }),
    );
    jumpSection.append(jumpRow, <div class="lp-dbg-empty">跳过后画面可能与剧情不同步。</div>);
    root.appendChild(jumpSection);

    const breakpointSection = createSection('断点');
    const breakpointInput = textInput('场景#标签 或 场景@pc');
    const breakpointRow = <div class="lp-dbg-input-row" data-lp-ui="true" />;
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
      const list = <div class="lp-dbg-bp-list" data-lp-ui="true" />;
      debug.breakpoints.forEach((point, index) => {
        const row = (
          <div class="lp-dbg-bp-row">
            <span class="lp-dbg-bp-text">{breakpointLabel(point)}</span>
            {controlButton('删除', () => debug.onRemoveBreakpoint(index))}
          </div>
        );
        list.appendChild(row);
      });
      breakpointSection.appendChild(list);
    }
    root.appendChild(breakpointSection);

    const varSection = createSection('变量');
    const varNameInput = textInput('变量名');
    const varValueInput = textInput('JSON 值');
    const varRow = <div class="lp-dbg-input-row" data-lp-ui="true" />;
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
  const saveRow = <div class="lp-dbg-control-row" data-lp-ui="true" />;
  saveRow.append(
    controlButton('保存', spec.onSave, false, !spec.saveReady),
    controlButton('读取', spec.onLoad, false, !spec.saveReady),
  );
  saveSection.append(saveRow);
  if (!spec.saveReady) {
    saveSection.appendChild(<div class="lp-dbg-empty">存档服务未启用。</div>);
  }
  root.appendChild(saveSection);

  const runSection = createSection('运行控制');
  const runRow = <div class="lp-dbg-control-row" data-lp-ui="true" />;
  runRow.append(controlButton('重新开始', spec.onStart), controlButton('停止', spec.onStop));
  runSection.append(runRow, <div class="lp-dbg-empty">重新开始会从入口场景重新运行。</div>);
  root.appendChild(runSection);

  root.appendChild(<div class="lp-dbg-note">{spec.note}</div>);
  return root;
}
