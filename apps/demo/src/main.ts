/**
 * Demo entry point.
 *
 * Builds the Little Prince runtime and renders a simple title screen outside
 * the presentation layer. The story itself starts only after the button click.
 */

import '@rose/presentation-dom/style.css';
import './demo.css';
import { createWebRuntime } from '@rose/bootstrap-web';
import { story } from './story';
import { demoTheme } from './theme';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Missing #app element.');

const runtime = createWebRuntime({
  root,
  story,
  theme: demoTheme,
  databaseName: 'rose-demo',
});

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// The title screen is plain DOM owned by the demo, not by the runtime.
const title = make('div', 'lp-title-screen');
const inner = make('div', 'lp-title-inner');
const eyebrow = make('p', 'lp-title-eyebrow', '一个关于星星、玫瑰与驯服的短篇');
const heading = make('h1', 'lp-title-heading', '小王子');
const subtitle = make('p', 'lp-title-subtitle', '星 之 章');
const description = make('p', 'lp-title-description', '在沙漠的夜色里，替一位金发的孩子画一只羊。');
const startButton = make('button', 'lp-title-start', '开始旅程');
startButton.type = 'button';
const hint = make(
  'p',
  'lp-title-hint',
  '点击开始 · 空格或点击推进对话 · 右上角可自动 / 快进 / 菜单',
);
const errorBox = make('p', 'lp-title-error');
errorBox.hidden = true;

inner.append(eyebrow, heading, subtitle, description, startButton, hint, errorBox);
title.appendChild(inner);
root.appendChild(title);

startButton.addEventListener('click', () => {
  startButton.disabled = true;
  title.hidden = true;
  // start() resolves when the run ends; errors are shown back on the title screen.
  void runtime.start().catch((error: unknown) => {
    console.error(error);
    title.hidden = false;
    startButton.disabled = false;
    errorBox.hidden = false;
    errorBox.textContent =
      error instanceof Error ? `启动失败：${error.message}` : '启动失败，请查看控制台。';
  });
});
