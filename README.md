# Rose · AVG Runtime

[![CI](https://github.com/sdttttt/rose/actions/workflows/ci.yml/badge.svg)](https://github.com/sdttttt/rose/actions/workflows/ci.yml)

Rose 是一个不依赖前端框架的纯 DOM 视觉小说（AVG）引擎：把 JSON 剧本编译为扁平指令交由解释器执行，存档、历史、设置、音频、输入等系统功能由内置插件提供。核心层与浏览器完全解耦，Web 侧提供开箱即用的组装入口与表现层；同时自带 `rose` CLI——只写配置文件和场景 JSON，就能生成一个完整可玩的游戏。

仓库：<https://github.com/sdttttt/rose>

## 功能亮点

- 剧本编译：类型化 JSON/TS 剧本编译为扁平指令 IR，支持 `if` / `choice` / `call` / `return` / `jump` / 标签，编译期输出完整诊断。
- 表现与系统：1920×1080 设计坐标舞台与自适应缩放、背景/立绘转场、打字机、存档/读档、历史回顾、自动播放、快进、设置持久化、BGM / SE 音频。
- 配置驱动创作：从项目清单与场景文件直接生成游戏，可选标题画面与主题，无需手写入口代码。
- 可选 WASM 表达式引擎（Rust 编译，失败自动回退 JS 实现）。

## 用 rose CLI 创作游戏

一个游戏项目就是一个目录：

```text
my-game/
  game.json            # 项目清单：标题、角色、主题、标题画面、资源声明
  story/scenes/*.json  # 场景文件（每份是一个命令数组）
  assets/images|audio/ # 素材；清单未声明 assets 时自动扫描目录生成
```

常用命令：

```bash
bun run rose new <dir>    # 创建带占位素材的新项目，零素材即可运行
bun run rose dev <dir>    # 开发服务器（清单/场景/素材变更自动刷新）
bun run rose check <dir>  # 校验清单、场景、资源与剧本编译
bun run rose build <dir>  # 构建可部署的静态站点到 dist/
```

清单字段、场景格式与规则详见 [packages/cli/README.md](packages/cli/README.md)。CLI 也可打包为独立二进制：`bun run build:cli`（产物 `packages/cli/dist/rose`，支持交叉编译）。

## 作为库使用

仓库自带一个完整 demo（小王子主题短篇）。开发与验证命令：

```bash
bun install
bun run dev               # 启动 demo 开发服务器（默认 :5173）
bun run build             # 构建静态站点到 apps/demo/dist
bun run check             # typecheck + lint + 格式 + 测试（交付门槛）
bun run test:coverage     # 带覆盖率阈值的测试
```

在自己的页面里组装运行时：

```ts
import '@rose/presentation-dom/style.css';
import { createWebRuntime, defineStory } from '@rose/bootstrap-web';

const runtime = createWebRuntime({
  root: document.querySelector('#app')!,
  story: defineStory({
    // StorySource：剧本 id、入口场景、角色、资源清单与场景命令
  }),
  theme: { accentColor: '#ffd166' },
  titleScreen: { heading: '我的作品' },
});

void runtime.start();
```

需要更细的控制（自定义插件、端口替换、`titleScreen: false` 由宿主接管启动等），见 [CLAUDE.md](CLAUDE.md) 与各包的源码注释。
