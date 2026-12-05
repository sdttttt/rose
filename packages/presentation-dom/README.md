# @rose/presentation-dom

唯一负责 DOM 渲染的包：舞台、Presenter、输入路由、默认 UI、标题画面与主题样式。

## 主要导出

- `DomPresentation`：创建视口、缩放舞台、层栈与输入控制；由 `bootstrap-web` 组装。
- `createDefaultUiPlugin()`（order 90）：快捷栏（自动 / 快进 / 菜单）、存档 / 设置 / 历史弹窗与 toast。
- `createTitleScreen()`：配置驱动的标题画面（`bootstrap-web` 的 `titleScreen` 选项基于它）。
- `ThemeTokens` / `applyTheme()`：主题 token，以 CSS 变量写入舞台。
- 样式：`import '@rose/presentation-dom/style.css'`。

## 约束

- 所有浏览器 DOM 代码集中在本包；剧本 / 用户文本一律使用 `textContent`。
- 交互元素必须带 `data-lp-ui`，否则点击会被视为"推进对话"。
- UI 样式使用 `lp-` 前缀与 CSS 变量；为兼容 WebView 不使用 `@layer`。
