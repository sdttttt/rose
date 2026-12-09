/** @jsxImportSource @rose/presentation-dom */

/**
 * Demo entry point.
 *
 * Loads the WASM expression engine when available (falling back to the
 * built-in JavaScript evaluator otherwise), registers the optional
 * avg-plugins, and renders the title screen. The story starts only after
 * the button click.
 *
 * `?renderer=gl` cold-starts the WebGL2 stage. Choosing GL is explicit:
 * without WebGL2 the factory throws GlUnavailableError, and this demo
 * catches it and retries with the default DOM presentation — the assembly
 * site owns the fallback decision.
 */

import '@rose/presentation-dom/style.css';
import './demo.css';
import {
  createWebRuntime,
  createWasmExprEngine,
  type ExprEngine,
  type Plugin,
  type Runtime,
} from '@rose/web';
import { createGlPresentationFactory, GlUnavailableError } from '@rose/presentation-gl';
import {
  createCameraPlugin,
  createCinematicPlugin,
  createScreenEffectsPlugin,
  createSeenTrackerPlugin,
  createVarsExtrasPlugin,
  VARS_EXTRAS_COMMAND_METADATA,
} from '@rose/avg-plugins';
import { compileStory, type CompiledStory } from '@rose/runtime';
import wasmExprUrl from '@rose/wasm-expr/wasm/expr.wasm?url';
import { story } from './story';
import { demoTheme } from './theme';

/** `?renderer=gl` requests the WebGL2 stage. */
const useGlRenderer = new URLSearchParams(window.location.search).get('renderer') === 'gl';

/**
 * Builds the runtime, optionally with the GL presentation. When the GL
 * factory reports an unavailable WebGL2 context, the retry runs without the
 * `presentation` option — the default DOM presentation.
 */
function buildRuntime(
  root: HTMLElement,
  plugins: Plugin[],
  exprEngine: ExprEngine | undefined,
  compiledStory: CompiledStory,
): {
  runtime: Runtime;
  renderer: 'webgl2' | 'dom';
} {
  if (useGlRenderer) {
    try {
      const runtime = createWebRuntime({
        root,
        story: compiledStory,
        theme: demoTheme,
        databaseName: 'rose-demo',
        exprEngine,
        plugins,
        presentation: createGlPresentationFactory(),
      });
      return { runtime, renderer: 'webgl2' };
    } catch (error) {
      if (!(error instanceof GlUnavailableError)) throw error;
      console.warn('[demo] WebGL2 unavailable; retrying with the DOM presentation.');
      root.replaceChildren();
    }
  }
  const runtime = createWebRuntime({
    root,
    story: compiledStory,
    theme: demoTheme,
    databaseName: 'rose-demo',
    exprEngine,
    plugins,
  });
  return { runtime, renderer: 'dom' };
}

async function main(): Promise<void> {
  const root = document.querySelector<HTMLDivElement>('#app');
  if (!root) throw new Error('Missing #app element.');

  const plugins: Plugin[] = [
    // Story-variable helpers (vars.random drives the fox's secret below).
    createVarsExtrasPlugin(),
    // Read-state tracking, persisted with saves and exposed as a service.
    createSeenTrackerPlugin(),
    // Camera moves and screen effects used by the fox chapter.
    createCameraPlugin(),
    createScreenEffectsPlugin(),
    // Chapter 21 plays without UI chrome (reappears on the next scene).
    createCinematicPlugin({ scenes: ['fox'] }),
  ];
  if (import.meta.env.DEV) {
    // Dev-only debug panel and debug service; the subpath dynamic imports
    // let production builds drop both.
    const [{ createDebugPanelPlugin }, { createDebugPlugin }] = await Promise.all([
      import('@rose/presentation-dom/debug'),
      import('@rose/web/debug'),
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

  // Compile once with plugin command names and args metadata, then hand the
  // compiled story to createWebRuntime — re-compiling the raw source inside
  // would reject the plugin commands as unknown.
  const compiledStory = compileStory(story, {
    customCommands: [
      'vars.random',
      'vars.add',
      'camera.zoom',
      'camera.reset',
      'camera.shake',
      'fx.tint',
      'fx.clear',
      'fx.flash',
    ],
    commandMetadata: VARS_EXTRAS_COMMAND_METADATA,
  });

  const { runtime, renderer } = buildRuntime(root, plugins, exprEngine, compiledStory);
  console.info('[demo] renderer:', renderer);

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
