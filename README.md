# Rose · AVG Runtime

[![CI](https://github.com/sdttttt/rose/actions/workflows/ci.yml/badge.svg)](https://github.com/sdttttt/rose/actions/workflows/ci.yml)

一个不依赖前端框架的纯 DOM AVG 运行时与 Web Demo。Runtime 核心与浏览器宿主解耦，音频、存储、时钟、环境等能力通过端口注入，并按宿主拆分为独立适配器包。

仓库：<https://github.com/sdttttt/rose>

## 基本功能

- 剧本编译：类型化 JSON/TS 剧本编译为扁平指令 IR，支持 `if` / `choice` / `call` / `return` / `jump` / 标签与编译诊断。
- 解释器：可序列化执行状态、程序计数器、调用栈、变量、选项记录、取消令牌与生命周期串行化。
- DOM 表现层：固定 1920×1080 舞台、letterbox 缩放、背景双缓冲、立绘槽位、打字机、选项与 JS 补间转场。
- 系统功能：存档/读档（自动存档 + 手动槽位）、历史回顾、自动播放、快进、设置持久化。
- 音频：基于 `HTMLMediaElement` 的 BGM / SE / 语音、音量总线、淡入淡出与首次手势解锁。
- 插件：静态注册、服务/命令/钩子、插件数据随存档保存；WASM 桥接口已预留。
- Web Demo：小王子主题 3 场景短篇，含选项分支、`call/return` 插曲与占位美术/音频。

## 架构

```text
apps/demo
  -> @rose/bootstrap-web
       -> @rose/runtime            -> @rose/plugin-sdk
       -> @rose/presentation-dom   -> @rose/plugin-sdk
       -> clock-web / env-web / assets-web / storage-web / audio-web / wasm-web
```

- `plugin-sdk`：宿主无关契约，包含端口、插件/服务/命令/钩子类型、存档快照与 WASM 桥。
- `runtime`：无宿主核心，包含编译器、IR、解释器、插件内核与内置 settings/audio/save/history 插件。
- `presentation-dom`：唯一负责 DOM 渲染的包，包含舞台、Presenter、输入、默认 UI、主题与 CSS。
- `*-web` 适配器：分别实现时钟、环境、资源、IndexedDB 存储、HTMLAudio 与 WebAssembly 端口。
- `bootstrap-web`：唯一的 Web 组装入口，负责编译剧本、创建适配器与表现层，再调用 `createRuntime()`。
- `apps/demo`：只使用 `createWebRuntime()` 与 `defineStory()`，不手动拼装适配器。

核心数据流：

```text
StorySource
  -> compileStory()
CompiledStory（扁平 IR + 指纹）
  -> Runtime 解释器
       执行状态 + Pending + CancellationToken
  -> 端口（Stage / Presenter / Clock / Env / Storage / Audio）
```

`runtime` 与 `plugin-sdk` 不引入 DOM 类型库，核心层不接触浏览器全局对象；所有 Web API 只出现在 `presentation-dom` 与 `*-web` 适配器中。
