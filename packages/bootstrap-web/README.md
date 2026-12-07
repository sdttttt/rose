# @rose/bootstrap-web

唯一的 Web 组装入口：编译剧本、创建各 `*-web` 适配器与 `DomPresentation`，再调用 `createRuntime()`；并包装 `destroy()` 确保表现层随运行时一起清理。

## 用法

```ts
import { createWebRuntime, defineStory } from '@rose/bootstrap-web';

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
- re-export：`defineStory`、常用类型（`StorySource`、`ThemeTokens`、`TitleScreenSpec` 等）与服务 token；`createWasmExprEngine` 来自 `@rose/wasm-expr`。

apps/demo 不手动拼装适配器，只使用本包暴露的 API。
