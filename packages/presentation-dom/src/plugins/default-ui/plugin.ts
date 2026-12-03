/**
 * Default UI plugin (order 90).
 *
 * Adds the quick bar, the save/settings/history modal, and toast messages.
 * It only talks to the runtime through services, commands, and hooks.
 */

import type { GameSettings, Plugin, RuntimeModes, SaveSlotInfo } from '@rose/plugin-sdk';
import { HistoryServiceToken, SaveServiceToken, SettingsServiceToken } from '@rose/plugin-sdk';
import { clear, el } from '../../dom/dom';
import { InputControlToken } from '../../input/service';
import { LayerServiceToken } from '../../stage/layers';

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

/** Buttons must be marked as UI so clicks do not advance the story. */
function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const element = el('button', {
    className,
    text: label,
    attrs: { type: 'button' },
    dataset: { lpUi: 'true' },
  });
  element.addEventListener('click', onClick);
  return element;
}

export function createDefaultUiPlugin(): Plugin {
  return {
    id: 'default-ui',
    order: 90,
    setup(context) {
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
      const quickbar = el('div', {
        className: 'lp-quickbar',
        dataset: { lpUi: 'true' },
      });
      quickbar.hidden = true;
      const autoButton = button('自动', 'lp-quick-button', () => {
        context.runtime.setModes({ auto: !modes.auto, skip: false });
      });
      const skipButton = button('快进', 'lp-quick-button', () => {
        context.runtime.setModes({ skip: !modes.skip, auto: false });
      });
      const menuButton = button('菜单', 'lp-quick-button', () => openModal());
      autoButton.setAttribute('aria-pressed', 'false');
      skipButton.setAttribute('aria-pressed', 'false');
      quickbar.append(autoButton, skipButton, menuButton);
      uiLayer.appendChild(quickbar);

      const toasts = el('div', { className: 'lp-toasts', dataset: { lpUi: 'true' } });
      uiLayer.appendChild(toasts);

      /** Shows a short-lived message at the top of the stage. */
      const toast = (message: string): void => {
        const node = el('div', { className: 'lp-toast', text: message });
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

      const backdrop = el('div', {
        className: 'lp-modal-backdrop',
        dataset: { lpUi: 'true' },
      });
      backdrop.hidden = true;

      const modal = el('div', {
        className: 'lp-modal',
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': '游戏菜单' },
        dataset: { lpUi: 'true' },
      });
      const header = el('div', { className: 'lp-modal-header' });
      const title = el('h2', { className: 'lp-modal-title', text: '菜单' });
      const closeButton = button('×', 'lp-icon-button', () => closeModal());
      closeButton.setAttribute('aria-label', '关闭');
      header.append(title, closeButton);

      const tabBar = el('div', { className: 'lp-tabs' });
      const tabButtons = new Map<TabKey, HTMLButtonElement>();
      for (const tab of TABS) {
        const tabButton = button(tab.label, 'lp-tab', () => renderTab(tab.key));
        tabButtons.set(tab.key, tabButton);
        tabBar.appendChild(tabButton);
      }

      const content = el('div', { className: 'lp-panel' });
      modal.append(header, tabBar, content);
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
        content.appendChild(el('h3', { className: 'lp-panel-title', text: '存档' }));
        if (!save) {
          content.appendChild(el('p', { className: 'lp-empty', text: '存档服务未启用。' }));
          return;
        }
        content.appendChild(el('p', { className: 'lp-empty', text: '读取中…' }));
        let slots: SaveSlotInfo[];
        try {
          slots = await save.list();
        } catch {
          if (token !== renderToken) return;
          clear(content);
          content.appendChild(el('p', { className: 'lp-empty', text: '读取存档失败。' }));
          return;
        }
        if (token !== renderToken) return;
        clear(content);
        content.appendChild(el('h3', { className: 'lp-panel-title', text: '存档' }));
        const bySlot = new Map(slots.map((slot) => [slot.slot, slot]));
        for (const slotName of ['auto', '1', '2', '3']) {
          const info = bySlot.get(slotName);
          const row = el('div', { className: 'lp-save-row' });
          const left = el('div', { className: 'lp-save-info' });
          const label = slotName === 'auto' ? '自动存档' : `存档 ${slotName}`;
          left.appendChild(el('div', { className: 'lp-save-name', text: label }));
          left.appendChild(
            el('div', {
              className: 'lp-save-meta',
              text: info ? `${info.title} · ${formatTime(info.savedAt)}` : '空存档',
            }),
          );
          const actions = el('div', { className: 'lp-save-actions' });
          if (slotName !== 'auto') {
            actions.appendChild(
              button('保存', 'lp-button', () => {
                void (async () => {
                  try {
                    await save.save(slotName);
                    toast('已保存');
                    refreshSave();
                  } catch {
                    toast('保存失败');
                  }
                })();
              }),
            );
          }
          if (info) {
            actions.appendChild(
              button('读取', 'lp-button', () => {
                void (async () => {
                  try {
                    await save.load(slotName);
                    closeModal();
                    toast('已读取存档');
                  } catch {
                    toast('读取失败');
                  }
                })();
              }),
            );
            if (slotName !== 'auto') {
              actions.appendChild(
                button('删除', 'lp-button lp-button-quiet', () => {
                  void (async () => {
                    try {
                      await save.remove(slotName);
                      toast('已删除');
                      refreshSave();
                    } catch {
                      toast('删除失败');
                    }
                  })();
                }),
              );
            }
          }
          row.append(left, actions);
          content.appendChild(row);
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
        const row = el('div', { className: 'lp-setting' });
        const head = el('div', { className: 'lp-setting-head' });
        const valueLabel = el('span', {
          className: 'lp-setting-value',
          text: format(value),
        });
        head.append(el('span', { className: 'lp-setting-label', text: label }), valueLabel);
        const range = el('input', {
          className: 'lp-range',
          attrs: {
            type: 'range',
            min: String(min),
            max: String(max),
            step: String(step),
            value: String(value),
          },
        });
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
        content.appendChild(el('h3', { className: 'lp-panel-title', text: '设置' }));
        if (!settings) {
          content.appendChild(el('p', { className: 'lp-empty', text: '设置服务未启用。' }));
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
        const muteRow = el('label', { className: 'lp-setting lp-setting-inline' });
        const mute = el('input', {
          className: 'lp-checkbox',
          attrs: { type: 'checkbox' },
        });
        mute.checked = current.muted;
        mute.addEventListener('change', () => apply({ muted: mute.checked }));
        muteRow.append(mute, el('span', { text: '静音' }));
        content.appendChild(muteRow);
      };

      /** Shows the most recent lines, newest at the bottom. */
      const renderHistory = (): void => {
        clear(content);
        const head = el('div', { className: 'lp-panel-head' });
        head.appendChild(el('h3', { className: 'lp-panel-title', text: '历史' }));
        if (history) {
          head.appendChild(
            button('清空', 'lp-button lp-button-quiet', () => {
              history.clear();
              renderHistory();
            }),
          );
        }
        content.appendChild(head);
        if (!history) {
          content.appendChild(el('p', { className: 'lp-empty', text: '历史服务未启用。' }));
          return;
        }
        const entries = history.list();
        if (entries.length === 0) {
          content.appendChild(el('p', { className: 'lp-empty', text: '还没有对话记录。' }));
          return;
        }
        const list = el('div', { className: 'lp-history' });
        for (const entry of entries) {
          const row = el('div', { className: 'lp-history-entry' });
          if (entry.speaker) {
            row.appendChild(el('div', { className: 'lp-history-speaker', text: entry.speaker }));
          }
          row.appendChild(el('div', { className: 'lp-history-text', text: entry.text }));
          list.appendChild(row);
        }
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
      context.track(
        context.hooks.on('mode:change', (payload) => renderModes(payload as RuntimeModes)),
      );
      context.track(
        context.hooks.on('story:start', () => {
          quickbar.hidden = false;
        }),
      );
      context.track(context.hooks.on('runtime:error', () => toast('运行时发生错误。')));
      context.track(context.hooks.on('story:end', () => toast('故事告一段落。')));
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
