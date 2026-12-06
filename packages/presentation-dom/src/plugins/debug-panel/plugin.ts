/**
 * Debug panel plugin (development tool, order 95).
 *
 * Shows a read-only view of the interpreter (via `RuntimeFacade.inspect()`),
 * a rolling log of runtime hook events, and a few controls on top of existing
 * public APIs (modes, save service, start/stop).
 *
 * Not exported from the package index: hosts import it through the `./debug`
 * subpath inside a dev-only branch so production builds drop it entirely.
 */

import '../../styles/debug.css';
import type {
  DebugBreakpoint,
  DebugSnapshot,
  JsonValue,
  Plugin,
  PluginContext,
  RuntimeModes,
} from '@rose/plugin-sdk';
import { DebugServiceToken, SaveServiceToken } from '@rose/plugin-sdk';
import { clear, on } from '../../dom/dom';
import {
  appendLogEntry,
  createPanelShell,
  renderControlsTab,
  renderStatusTab,
  type DebugPanelShell,
  type DebugTabKey,
} from './panel-dom';

export interface DebugPanelOptions {
  /** Mount point; use the same element as `createWebRuntime`'s `root`. */
  mount: HTMLElement;
  /** Save slot used by the panel's quick save/load buttons. */
  slotName?: string;
  /** Maximum log entries kept; the oldest entries are dropped. */
  logLimit?: number;
}

/** Hook events mirrored into the panel's event log. */
const LOGGED_EVENTS: readonly string[] = [
  'runtime:ready',
  'story:start',
  'scene:enter',
  'scene:exit',
  'story:end',
  'runtime:error',
  'mode:change',
  'load:before',
  'load:after',
  'choice:select',
  'say:show',
  'choice:show',
  'command:before',
  'command:after',
  'save:before',
  'save:after',
  'settings:change',
  'debug:paused',
  'debug:vars',
  'runtime:destroy',
];

const DEFAULT_LOG_LIMIT = 200;
const PAYLOAD_PREVIEW_LENGTH = 240;

/** Parses `scene#label` input from the jump field. */
function parseLabelSpec(spec: string): { sceneId: string; label: string } | null {
  const hashIndex = spec.indexOf('#');
  if (hashIndex <= 0 || hashIndex === spec.length - 1) return null;
  const sceneId = spec.slice(0, hashIndex).trim();
  const label = spec.slice(hashIndex + 1).trim();
  if (sceneId.length === 0 || label.length === 0) return null;
  return { sceneId, label };
}

/** Parses `scene#label` or `scene@pc` input from the breakpoint field. */
function parseBreakpointSpec(spec: string): DebugBreakpoint | null {
  const labelSpec = parseLabelSpec(spec);
  if (labelSpec) return labelSpec;
  const atIndex = spec.indexOf('@');
  if (atIndex <= 0 || atIndex === spec.length - 1) return null;
  const sceneId = spec.slice(0, atIndex).trim();
  const pc = Number(spec.slice(atIndex + 1).trim());
  if (sceneId.length === 0 || !Number.isInteger(pc) || pc < 0) return null;
  return { sceneId, pc };
}

function failureNote(error: unknown): string {
  return `失败：${error instanceof Error ? error.message : String(error)}`;
}

export function createDebugPanelPlugin(options: DebugPanelOptions): Plugin {
  return {
    id: 'debug-panel',
    order: 95,
    setup(context: PluginContext): void {
      const mount = options.mount;
      const slotName = options.slotName ?? 'debug';
      const logLimit = options.logLimit ?? DEFAULT_LOG_LIMIT;
      const save = context.services.tryGet(SaveServiceToken);
      const debug = context.services.tryGet(DebugServiceToken);

      const shell: DebugPanelShell = createPanelShell();
      mount.appendChild(shell.handle);
      mount.appendChild(shell.panel);

      // The log list lives outside the tab content so events keep appending
      // while other tabs are visible; it is re-attached when the tab opens.
      const logList = document.createElement('div');
      logList.className = 'lp-dbg-log';
      logList.dataset.lpUi = 'true';

      let activeTab: DebugTabKey = 'state';
      let modes: RuntimeModes = { auto: false, skip: false };
      let paused = false;
      let breakpoints: DebugBreakpoint[] = [];
      let note = '';

      const renderActiveTab = (): void => {
        clear(shell.content);
        if (activeTab === 'state') {
          shell.content.appendChild(
            renderStatusTab(context.runtime.inspect(), context.runtime.story, renderActiveTab),
          );
          return;
        }
        if (activeTab === 'log') {
          shell.content.appendChild(logList);
          logList.scrollTop = logList.scrollHeight;
          return;
        }
        shell.content.appendChild(
          renderControlsTab({
            modes,
            saveReady: Boolean(save),
            note,
            debug: debug
              ? {
                  paused,
                  breakpoints,
                  onResume: () => {
                    debug.resume();
                    note = '已继续。';
                    renderActiveTab();
                  },
                  onStep: () => {
                    try {
                      debug.step();
                      note = '已单步。';
                    } catch (error) {
                      note = failureNote(error);
                    }
                    renderActiveTab();
                  },
                  onJump: (spec) => {
                    const parsed = parseLabelSpec(spec);
                    if (!parsed) {
                      note = '跳转格式应为 场景#标签。';
                      renderActiveTab();
                      return;
                    }
                    try {
                      debug.jumpToLabel(parsed.sceneId, parsed.label);
                      note = `已跳转到 ${spec}。`;
                    } catch (error) {
                      note = failureNote(error);
                    }
                    renderActiveTab();
                  },
                  onAddBreakpoint: (spec) => {
                    const parsed = parseBreakpointSpec(spec);
                    if (!parsed) {
                      note = '断点格式应为 场景#标签 或 场景@pc。';
                      renderActiveTab();
                      return;
                    }
                    try {
                      const next = [...breakpoints, parsed];
                      debug.setBreakpoints(next);
                      breakpoints = next;
                      note = `已添加断点 ${spec}。`;
                    } catch (error) {
                      note = failureNote(error);
                    }
                    renderActiveTab();
                  },
                  onRemoveBreakpoint: (index) => {
                    try {
                      const next = breakpoints.filter((_, position) => position !== index);
                      debug.setBreakpoints(next);
                      breakpoints = next;
                      note = '已删除断点。';
                    } catch (error) {
                      note = failureNote(error);
                    }
                    renderActiveTab();
                  },
                  onSetVar: (name, rawValue) => {
                    let value: JsonValue;
                    try {
                      value = JSON.parse(rawValue) as JsonValue;
                    } catch {
                      note = '变量值需要是合法 JSON。';
                      renderActiveTab();
                      return;
                    }
                    try {
                      debug.setVar(name, value);
                      note = `已写入 ${name}。`;
                    } catch (error) {
                      note = failureNote(error);
                    }
                    renderActiveTab();
                  },
                }
              : null,
            onToggleAuto: () => context.runtime.setModes({ auto: !modes.auto, skip: false }),
            onToggleSkip: () => context.runtime.setModes({ skip: !modes.skip, auto: false }),
            onSave: () => {
              if (!save) return;
              void runAction(`已保存到 ${slotName}`, () => save.save(slotName));
            },
            onLoad: () => {
              if (!save) return;
              void runAction(`已读取 ${slotName}`, () => save.load(slotName));
            },
            onStart: () => {
              // start() resolves when the run ends, so report immediately
              // and update again when the run finishes or fails.
              note = '已重新开始。';
              renderActiveTab();
              void context.runtime.start().then(
                () => {
                  note = '运行结束。';
                  renderActiveTab();
                },
                (error: unknown) => {
                  note = `启动失败：${error instanceof Error ? error.message : String(error)}`;
                  renderActiveTab();
                },
              );
            },
            onStop: () => {
              void runAction('已停止。', () => context.runtime.stop());
            },
          }),
        );
      };

      /** Runs an async action and reflects the outcome in the note line. */
      async function runAction(message: string, action: () => Promise<void>): Promise<void> {
        try {
          await action();
          note = message;
        } catch (error) {
          note = `失败：${error instanceof Error ? error.message : String(error)}`;
        }
        renderActiveTab();
      }

      const setActiveTab = (key: DebugTabKey): void => {
        activeTab = key;
        for (const [tabKey, tabButton] of shell.tabButtons) {
          tabButton.classList.toggle('is-active', tabKey === key);
        }
        renderActiveTab();
      };

      for (const [tabKey, tabButton] of shell.tabButtons) {
        context.track(on(tabButton, 'click', () => setActiveTab(tabKey)));
      }

      let open = false;
      const setOpen = (next: boolean): void => {
        open = next;
        shell.panel.hidden = !next;
        shell.handle.setAttribute('aria-expanded', String(next));
        if (next) renderActiveTab();
      };

      const toggle = (): void => setOpen(!open);

      for (const event of LOGGED_EVENTS) {
        context.track(
          context.hooks.on(event, (payload: unknown) => {
            appendLogEntry(logList, event, payload, logLimit, PAYLOAD_PREVIEW_LENGTH);
            if (event === 'mode:change') modes = payload as RuntimeModes;
            if (activeTab === 'state') {
              renderActiveTab();
            } else if (activeTab === 'log') {
              logList.scrollTop = logList.scrollHeight;
            } else if (event === 'mode:change') {
              renderActiveTab();
            }
          }),
        );
      }

      if (debug) {
        context.track(
          debug.subscribe((snapshot: DebugSnapshot) => {
            paused = snapshot.paused;
            if (activeTab === 'state' || activeTab === 'controls') renderActiveTab();
          }),
        );
      }

      context.track(on(shell.handle, 'click', toggle));
      context.track(on(shell.closeButton, 'click', () => setOpen(false)));
      // Capture phase on the document: the shortcut is handled before the
      // input router sees the key, so toggling never advances the story.
      context.track(
        on(
          document,
          'keydown',
          (event: Event) => {
            if (!(event instanceof KeyboardEvent)) return;
            if (event.key !== '`' && event.code !== 'Backquote') return;
            event.preventDefault();
            event.stopPropagation();
            toggle();
          },
          { capture: true },
        ),
      );
      context.track(() => {
        shell.handle.remove();
        shell.panel.remove();
      });
    },
  };
}
