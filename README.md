# Rose · AVG Runtime

[![CI](https://github.com/sdttttt/rose/actions/workflows/ci.yml/badge.svg)](https://github.com/sdttttt/rose/actions/workflows/ci.yml)

Rose 是一个不依赖前端框架的纯 DOM 视觉小说（AVG）引擎：JSON 剧本编译为扁平指令后由解释器执行，存档、历史、设置、音频等系统功能由内置插件提供。Web 侧提供开箱即用的组装入口；`rose` CLI 则让你只写配置文件和场景 JSON，就能生成完整可玩的游戏。

## 用 rose CLI 创作游戏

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
