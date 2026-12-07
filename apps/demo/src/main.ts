/**
 * Demo entry point.
 *
 * Loads the WASM expression engine when available and falls back to the
 * built-in JavaScript evaluator otherwise, then renders the title screen.
 * The story itself starts only after the button click.
 */

import '@rose/presentation-dom/style.css';
import './demo.css';
import {
  createWebRuntime,
  createWasmExprEngine,
  type ExprEngine,
  type Plugin,
} from '@rose/bootstrap-web';
import { createGlPresentationFactory } from '@rose/presentation-gl';
import wasmExprUrl from '@rose/wasm-expr/wasm/expr.wasm?url';
import { story } from './story';
import { demoTheme } from './theme';

/** `?renderer=gl` cold-starts the WebGL2 stage (falls back to DOM without WebGL2). */
const useGlRenderer = new URLSearchParams(window.location.search).get('renderer') === 'gl';

async function main(): Promise<void> {
  const root = document.querySelector<HTMLDivElement>('#app');
  if (!root) throw new Error('Missing #app element.');

  const plugins: Plugin[] = [];
  if (import.meta.env.DEV) {
    // Dev-only debug panel and debug service; the subpath dynamic imports
    // let production builds drop both.
    const [{ createDebugPanelPlugin }, { createDebugPlugin }] = await Promise.all([
      import('@rose/presentation-dom/debug'),
      import('@rose/bootstrap-web/debug'),
    ]);
    plugins.push(createDebugPlugin());
    plugins.push(createDebugPanelPlugin({ mount: root }));
  }

  let exprEngine: ExprEngine | undefined;
  try {
    exprEngine = await createWasmExprEngine({ kind: 'url', url: wasmExprUrl });
    console.info('[demo] WASM expression engine active.');
  } catch (error) {
    console.warn('[demo] WASM expression engine unavailable, using JavaScript.', error);
  }

  console.info('[demo] renderer:', useGlRenderer ? 'webgl2（无 WebGL2 时自动回退 DOM）' : 'dom');

  const runtime = createWebRuntime({
    root,
    story,
    theme: demoTheme,
    databaseName: 'rose-demo',
    exprEngine,
    plugins,
    ...(useGlRenderer ? { presentation: createGlPresentationFactory() } : {}),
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
  const description = make(
    'p',
    'lp-title-description',
    '在沙漠的夜色里，替一位金发的孩子画一只羊。',
  );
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
}

void main();
