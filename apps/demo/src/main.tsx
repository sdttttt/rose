/** @jsxImportSource @rose/presentation-dom */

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

  // The title screen is plain DOM owned by the demo, not by the runtime.
  const startButton = (
    <button class="lp-title-start" type="button">
      开始旅程
    </button>
  ) as HTMLButtonElement;
  const errorBox = <p class="lp-title-error" hidden />;
  const title = (
    <div class="lp-title-screen">
      <div class="lp-title-inner">
        <p class="lp-title-eyebrow">一个关于星星、玫瑰与驯服的短篇</p>
        <h1 class="lp-title-heading">小王子</h1>
        <p class="lp-title-subtitle">星 之 章</p>
        <p class="lp-title-description">在沙漠的夜色里，替一位金发的孩子画一只羊。</p>
        {startButton}
        <p class="lp-title-hint">点击开始 · 空格或点击推进对话 · 右上角可自动 / 快进 / 菜单</p>
        {errorBox}
      </div>
    </div>
  );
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
