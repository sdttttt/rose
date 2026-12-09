# @rose/web

默认 Web 实现包（预设门面）：编译剧本、创建各 `*-web` 适配器与 `DomPresentation`，再调用 `createRuntime()`；并包装 `destroy()` 确保表现层随运行时一起清理。

## 用法

```ts
import { createWebRuntime, defineStory } from '@rose/web';

const runtime = createWebRuntime({
  root: document.querySelector('#app')!,
  story: defineStory({/* StorySource */}),
  theme: { accentColor: '#ffd166' },
  titleScreen: { heading: '我的作品' }, // 缺省时由宿主自行调用 runtime.start()
  databaseName: 'my-save-db',
});

// start() resolves when the run ends; errors surface via rejection and the runtime:error hook.
void runtime.start().catch((error: unknown) => console.error(error));
```

## 主要导出

- `createWebRuntime(options)`：所有端口（storage / audio / clock / env / assets / wasm）、插件、`disableBuiltins`、`exprEngine` 均可覆盖。
  - `assetLoader`：替换默认 `WebAssetLoader`（传入 `(assets) => loader`），传 `false` 关闭预加载服务（`AssetLoaderToken`）。
  - `presentation`：替换表现层工厂；`@rose/presentation-gl` 的 `createGlPresentationFactory()` 在无 WebGL2 时抛 `GlUnavailableError`，宿主可捕获后用默认 DOM presentation 重试。
- re-export：`defineStory`、常用类型（`StorySource`、`ThemeTokens`、`TitleScreenSpec` 等）与服务 token（含 `AssetLoaderToken`）；`createWasmExprEngine` 来自 `@rose/wasm-expr`。
- `@rose/web/debug`：开发期调试面板组装（`import.meta.env.DEV` 分支内动态加载）。

apps/demo 不手动拼装适配器，只使用本包暴露的 API。
