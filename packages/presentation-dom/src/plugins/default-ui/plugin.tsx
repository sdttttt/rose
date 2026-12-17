/** @jsxImportSource ../../dom */

/**
 * Default UI plugin (order 90).
 *
 * Adds the quick bar, the save/settings/history modal, and toast messages.
 * It only talks to the runtime through services, commands, and hooks.
 * DOM structure is built with the in-repo JSX runtime — no framework.
 */

import type { GameSettings, Plugin, RuntimeModes, SaveSlotInfo } from '@rose/plugin-sdk';
import { HistoryServiceToken, SaveServiceToken, SettingsServiceToken } from '@rose/plugin-sdk';
import { clear } from '../../dom/dom';
import { InputControlToken } from '../../input/service';
import { LayerServiceToken } from '@rose/presentation-core';

type TabKey = 'save' | 'settings' | 'history';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'save', label: '存档' },
  { key: 'settings', label: '设置' },
  { key: 'history', label: '历史' },
];

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Quick bar icon variants; the glyph itself lives in the CSS mask. */
type QuickIcon = 'auto' | 'skip' | 'menu';

/** Buttons must be marked as UI so clicks do not advance the story. */
function button(
  label: string,
  className: string,
  onClick: () => void,
  icon?: QuickIcon,
): HTMLButtonElement {
  return (
    <button class={className} type="button" data-lp-ui="true" onClick={onClick}>
      {icon ? <span class={`lp-quick-icon lp-quick-icon-${icon}`} aria-hidden="true" /> : null}
      {label}
    </button>
  ) as HTMLButtonElement;
}

export function createDefaultUiPlugin(): Plugin {
  return {
    id: 'default-ui',
    order: 90,
    requires: [LayerServiceToken],
    setup(context) {
      // Declared as a hard dependency above, so the service always exists.
      const layers = context.services.get(LayerServiceToken);
      const input = context.services.tryGet(InputControlToken);
      const save = context.services.tryGet(SaveServiceToken);
      const settings = context.services.tryGet(SettingsServiceToken);
      const history = context.services.tryGet(HistoryServiceToken);
      const uiLayer = layers.get('ui');
      const timers = new Set<number>();
      const clock = context.host.clock;

      let modes: RuntimeModes = { auto: false, skip: false };
      // Async renders use a token so a slow response cannot overwrite a newer tab.
      let renderToken = 0;

      // Quick bar: auto, skip, and menu. It appears when the story starts.
      const quickbar = <div class="lp-quickbar" data-lp-ui="true" hidden />;
      const autoButton = button(
        '自动',
        'lp-quick-button',
        () => {
          context.runtime.setModes({ auto: !modes.auto, skip: false });
        },
        'auto',
      );
      const skipButton = button(
        '快进',
        'lp-quick-button',
        () => {
          context.runtime.setModes({ skip: !modes.skip, auto: false });
        },
        'skip',
      );
      const menuButton = button('菜单', 'lp-quick-button', () => openModal(), 'menu');
      autoButton.setAttribute('aria-pressed', 'false');
      skipButton.setAttribute('aria-pressed', 'false');
      quickbar.append(autoButton, skipButton, menuButton);
      uiLayer.appendChild(quickbar);

      const toasts = <div class="lp-toasts" data-lp-ui="true" />;
      uiLayer.appendChild(toasts);

      /** Shows a short-lived message at the top of the stage. */
      const toast = (message: string): void => {
        const node = <div class="lp-toast">{message}</div>;
        toasts.appendChild(node);
        const timer = clock.setTimeout(() => {
          timers.delete(timer);
          node.remove();
        }, 2200);
        timers.add(timer);
      };

      const renderModes = (next?: RuntimeModes): void => {
        if (next) modes = next;
        autoButton.classList.toggle('is-active', modes.auto);
        skipButton.classList.toggle('is-active', modes.skip);
        autoButton.setAttribute('aria-pressed', String(modes.auto));
        skipButton.setAttribute('aria-pressed', String(modes.skip));
      };

      const backdrop = <div class="lp-modal-backdrop" data-lp-ui="true" hidden />;

      const closeButton = (
        <button
          class="lp-icon-button"
          data-lp-ui="true"
          aria-label="关闭"
          onClick={() => closeModal()}
        >
          ×
        </button>
      ) as HTMLButtonElement;
      const header = (
        <div class="lp-modal-header">
          <h2 class="lp-modal-title">菜单</h2>
          {closeButton}
        </div>
      );
      const tabBar = <div class="lp-tabs" />;
      const tabButtons = new Map<TabKey, HTMLButtonElement>();
      for (const tab of TABS) {
        const tabButton = button(tab.label, 'lp-tab', () => renderTab(tab.key));
        tabButtons.set(tab.key, tabButton);
        tabBar.appendChild(tabButton);
      }

      const content = <div class="lp-panel" />;
      const modal = (
        <div
          class="lp-modal"
          role="dialog"
          aria-modal="true"
          aria-label="游戏菜单"
          data-lp-ui="true"
        >
          {header}
          {tabBar}
          {content}
        </div>
      );
      backdrop.appendChild(modal);
      uiLayer.appendChild(backdrop);

      const setActiveTab = (key: TabKey): void => {
        for (const [tabKey, tabButton] of tabButtons) {
          tabButton.classList.toggle('is-active', tabKey === key);
        }
      };

      const renderTab = (key: TabKey): void => {
        setActiveTab(key);
        const token = (renderToken += 1);
        if (key === 'save') {
          void renderSave(token);
        } else if (key === 'settings') {
          renderSettings();
        } else {
          renderHistory();
        }
      };

      const refreshSave = (): void => {
        void renderSave(++renderToken);
      };

      /** Loads slot metadata, then rebuilds the save tab. */
      const renderSave = async (token: number): Promise<void> => {
        clear(content);
        content.appendChild(<h3 class="lp-panel-title">存档</h3>);
        if (!save) {
          content.appendChild(<p class="lp-empty">存档服务未启用。</p>);
          return;
        }
        content.appendChild(<p class="lp-empty">读取中…</p>);
        let slots: SaveSlotInfo[];
        try {
          slots = await save.list();
        } catch {
          if (token !== renderToken) return;
          clear(content);
          content.appendChild(<p class="lp-empty">读取存档失败。</p>);
          return;
        }
        if (token !== renderToken) return;
        clear(content);
        content.appendChild(<h3 class="lp-panel-title">存档</h3>);
        const bySlot = new Map(slots.map((slot) => [slot.slot, slot]));
        for (const slotName of ['auto', '1', '2', '3']) {
          const info = bySlot.get(slotName);
          const label = slotName === 'auto' ? '自动存档' : `存档 ${slotName}`;
          content.appendChild(
            <div class="lp-save-row">
              <div class="lp-save-info">
                <div class="lp-save-name">{label}</div>
                <div class="lp-save-meta">
                  {info ? `${info.title} · ${formatTime(info.savedAt)}` : '空存档'}
                </div>
              </div>
              <div class="lp-save-actions">
                {slotName !== 'auto'
                  ? button('保存', 'lp-button', () => {
                      void (async () => {
                        try {
                          await save.save(slotName);
                          toast('已保存');
                          refreshSave();
                        } catch {
                          toast('保存失败');
                        }
                      })();
                    })
                  : null}
                {info
                  ? button('读取', 'lp-button', () => {
                      void (async () => {
                        try {
                          await save.load(slotName);
                          closeModal();
                          toast('已读取存档');
                        } catch {
                          toast('读取失败');
                        }
                      })();
                    })
                  : null}
                {info && slotName !== 'auto'
                  ? button('删除', 'lp-button lp-button-quiet', () => {
                      void (async () => {
                        try {
                          await save.remove(slotName);
                          toast('已删除');
                          refreshSave();
                        } catch {
                          toast('删除失败');
                        }
                      })();
                    })
                  : null}
              </div>
            </div>,
          );
        }
      };

      /** Builds one labeled slider row. */
      const rangeSetting = (
        label: string,
        value: number,
        min: number,
        max: number,
        step: number,
        format: (value: number) => string,
        onChange: (value: number) => void,
      ): HTMLElement => {
        const row = <div class="lp-setting" />;
        const valueLabel = <span class="lp-setting-value">{format(value)}</span>;
        const head = (
          <div class="lp-setting-head">
            <span class="lp-setting-label">{label}</span>
            {valueLabel}
          </div>
        );
        const range = (
          <input class="lp-range" type="range" min={min} max={max} step={step} value={value} />
        ) as HTMLInputElement;
        range.addEventListener('input', () => {
          const next = Number(range.value);
          valueLabel.textContent = format(next);
          onChange(next);
        });
        row.append(head, range);
        return row;
      };

      /** Settings changes are applied immediately and persisted by the service. */
      const renderSettings = (): void => {
        clear(content);
        content.appendChild(<h3 class="lp-panel-title">设置</h3>);
        if (!settings) {
          content.appendChild(<p class="lp-empty">设置服务未启用。</p>);
          return;
        }
        const current = settings.get();
        const apply = (patch: Partial<GameSettings>): void => settings.update(patch);
        content.append(
          rangeSetting(
            '文本速度',
            current.textSpeed,
            5,
            120,
            1,
            (value) => `${Math.round(value)} 字/秒`,
            (value) => apply({ textSpeed: value }),
          ),
          rangeSetting(
            '自动延迟',
            current.autoDelayMs,
            200,
            10000,
            50,
            (value) => `${(value / 1000).toFixed(1)} 秒`,
            (value) => apply({ autoDelayMs: value }),
          ),
          rangeSetting(
            '主音量',
            current.masterVolume,
            0,
            1,
            0.01,
            (value) => `${Math.round(value * 100)}%`,
            (value) => apply({ masterVolume: value }),
          ),
          rangeSetting(
            '音乐',
            current.bgmVolume,
            0,
            1,
            0.01,
            (value) => `${Math.round(value * 100)}%`,
            (value) => apply({ bgmVolume: value }),
          ),
          rangeSetting(
            '音效',
            current.seVolume,
            0,
            1,
            0.01,
            (value) => `${Math.round(value * 100)}%`,
            (value) => apply({ seVolume: value }),
          ),
          rangeSetting(
            '语音',
            current.voiceVolume,
            0,
            1,
            0.01,
            (value) => `${Math.round(value * 100)}%`,
            (value) => apply({ voiceVolume: value }),
          ),
        );
        const muteRow = <label class="lp-setting lp-setting-inline" />;
        const mute = (<input class="lp-checkbox" type="checkbox" />) as HTMLInputElement;
        mute.checked = current.muted;
        mute.addEventListener('change', () => apply({ muted: mute.checked }));
        muteRow.append(mute, <span>静音</span>);
        content.appendChild(muteRow);
      };

      /** Shows the most recent lines, newest at the bottom. */
      const renderHistory = (): void => {
        clear(content);
        content.appendChild(
          <div class="lp-panel-head">
            <h3 class="lp-panel-title">历史</h3>
            {history
              ? button('清空', 'lp-button lp-button-quiet', () => {
                  history.clear();
                  renderHistory();
                })
              : null}
          </div>,
        );
        if (!history) {
          content.appendChild(<p class="lp-empty">历史服务未启用。</p>);
          return;
        }
        const entries = history.list();
        if (entries.length === 0) {
          content.appendChild(<p class="lp-empty">还没有对话记录。</p>);
          return;
        }
        const list = (
          <div class="lp-history">
            {entries.map((entry) => (
              <div class="lp-history-entry">
                {entry.speaker ? <div class="lp-history-speaker">{entry.speaker}</div> : null}
                <div class="lp-history-text">{entry.text}</div>
              </div>
            ))}
          </div>
        );
        content.appendChild(list);
        list.scrollTop = list.scrollHeight;
      };

      /** Escape closes the modal; Tab is kept inside it while open. */
      const onModalKey = (event: KeyboardEvent): void => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          closeModal();
          return;
        }
        if (event.key !== 'Tab') return;
        const focusables = [
          ...modal.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])'),
        ].filter((element) => !element.hasAttribute('disabled'));
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      };

      /** Disables click-to-advance while the modal is open. */
      const openModal = (): void => {
        backdrop.hidden = false;
        input?.setEnabled(false);
        renderTab('save');
        closeButton.focus();
      };

      /** Invalidates pending async renders and restores input. */
      const closeModal = (): void => {
        renderToken += 1;
        backdrop.hidden = true;
        input?.setEnabled(true);
        menuButton.focus();
      };

      backdrop.addEventListener('click', (event) => {
        if (event.target === backdrop) closeModal();
      });
      modal.addEventListener('keydown', onModalKey);

      // Runtime events keep the quick bar and toasts in sync with the run.
      // Hook/command/service disposers are collected automatically; only the
      // DOM cleanup below needs an explicit track().
      context.hooks.on('mode:change', (payload) => renderModes(payload as RuntimeModes));
      context.hooks.on('story:start', () => {
        quickbar.hidden = false;
      });
      context.hooks.on('runtime:error', () => toast('运行时发生错误。'));
      context.hooks.on('story:end', () => toast('故事告一段落。'));
      context.track(() => {
        for (const timer of timers) clock.clearTimeout(timer);
        timers.clear();
        quickbar.remove();
        backdrop.remove();
        toasts.remove();
      });

      renderModes();
    },
  };
}
