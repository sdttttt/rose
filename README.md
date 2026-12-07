# Rose · AVG Runtime

[![CI](https://github.com/sdttttt/rose/actions/workflows/ci.yml/badge.svg)](https://github.com/sdttttt/rose/actions/workflows/ci.yml)

Rose 是一个基于 H5 的纯 DOM 视觉小说（AVG）引擎。

## rose CLI

一个游戏项目就是一个目录：`game.json`（项目清单）、`story/scenes/*.json`（场景）、`assets/`（素材，自动扫描）。

`game.json` 示例：

```json
{
  "format": "rose-game/1",
  "id": "my-game",
  "version": 1,
  "title": "我的作品",
  "entry": "opening",
  "characters": {
    "narrator": { "name": "旁白", "color": "#9fb3c8" }
  },
  "theme": { "accentColor": "#ffd166" },
  "titleScreen": {
    "heading": "我的作品",
    "description": "一段视觉小说。"
  },
  "expr": "js"
}
```

场景文件（`story/scenes/opening.json`）：

```json
[
  { "op": "bg", "asset": "opening" },
  { "op": "say", "speaker": "narrator", "text": "这是你的第一个场景。" },
  { "op": "end" }
]
```

常用命令：

```bash
bun run rose new <dir>    # 创建新项目（含占位素材）
bun run rose dev <dir>    # 开发服务器
bun run rose check <dir>  # 校验项目
bun run rose build <dir>  # 构建可部署的静态站点
```

## 桌面应用

游戏项目可导出为桌面应用（Tauri 2，产物：macOS arm64 `.dmg`/`.app` 与 Windows NSIS 安装器）：

```bash
bun run rose -- build --desktop my-game   # 产物在 my-game/dist-desktop/
bun run build:desktop                     # 把仓库自带 demo 打包为桌面应用
```

前置条件：完整仓库 checkout、Rust stable 工具链（<https://rustup.rs>）、仓库内 `bun install`。
产物未签名：macOS 首次运行需右键打开（或 `xattr -cr`），Windows 会触发 SmartScreen 提示。
详见 `packages/cli/README.md`。

## 作为库使用

```bash
bun install
bun run dev     # 运行自带 demo
bun run check   # 交付门槛：typecheck + lint + 测试
```

```ts
import { createWebRuntime, defineStory } from '@rose/bootstrap-web';

const runtime = createWebRuntime({
  root: document.querySelector('#app')!,
  story: defineStory({/* ... */}),
  titleScreen: { heading: '我的作品' },
});
// start() resolves when the run ends; errors surface via rejection and the runtime:error hook.
void runtime.start().catch((error: unknown) => console.error(error));
```
