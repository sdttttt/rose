# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

## 常用命令

```bash
bun install              # 安装 workspace 依赖
bun run dev              # 启动 apps/demo 的 Vite 开发服务器（默认 :5173）
bun run build            # 只构建 apps/demo -> apps/demo/dist
bun run preview          # 预览构建后的 demo（默认 :4173）
bun run check            # typecheck + core typecheck + oxlint + oxfmt 检查 + vitest
bun run typecheck        # 全仓类型检查，包含 DOM 类型库
bun run typecheck:core   # 仅 plugin-sdk + runtime，不包含 DOM 类型库
bun run lint             # oxlint
bun run format           # oxfmt（会写入）
bun run format:check     # oxfmt --check
bun run test             # vitest run
bun run test:coverage    # vitest run --coverage（阈值：语句 90 / 分支 80 / 函数 88 / 行 93）
bun run test:watch       # vitest watch
bun run generate:audio   # 重新生成 demo 的占位 WAV 音频
bun run rose             # @rose/cli：rose check/dev/build/new <dir>，配置文件驱动的游戏生成器
bun run build:cli        # 把 @rose/cli 编译为独立二进制（packages/cli/dist/rose）
bun run build:desktop    # 构建 demo 并用 Tauri 2 打包桌面应用（需要 Rust 工具链）
bun run build:wasm       # 构建 wasm-expr 的 Rust 模块（需要 Rust 工具链，产物已提交）
bun run hooks:install    # 设置 core.hooksPath 到 .githooks（bun install 会自动执行）
```

运行单个测试文件或测试名：

```bash
bunx vitest run packages/runtime/test/compile.test.ts
bunx vitest run -t "captures a pending say for save games"
bunx vitest run --project unit
bunx vitest run --project dom
```

`bun run build` **不会**构建各个包（package library build）；workspace 包通过各自的 `exports` 直接消费 `src/*.ts`，只有 demo 会被 Vite 打包。

## 架构

Monorepo 依赖方向（从左到右）：

```text
apps/demo
  -> @rose/web
       -> @rose/runtime            -> @rose/plugin-sdk
       -> @rose/presentation-dom   -> @rose/plugin-sdk + @rose/presentation-core -> @rose/plugin-sdk
       -> @rose/presentation-gl    -> @rose/plugin-sdk + @rose/presentation-core + presentation-dom（仅 factory 组装点）
       -> @rose/wasm-expr          -> @rose/plugin-sdk + runtime + wasm-web
       -> clock-web / env-web / assets-web / storage-web / audio-web / wasm-web
            -> @rose/plugin-sdk

apps/desktop（Tauri 2 桌面壳，无 @rose 依赖；打包 demo 构建产物或任意 rose build 输出）
```

- `plugin-sdk`：宿主无关的契约层，包含端口、Plugin/Service/Command/Hook 类型、事件目录、存档快照类型、mini schema（`schema.ts`，零依赖边界校验器：命令 args 编译期校验与 pluginData restore 的 fail-open 门）与 WASM 桥。
- `runtime`：无宿主核心，包含编译器、扁平 IR、解释器、插件内核，以及内置的 settings/audio/save/history 插件。
- `presentation-core`：零 DOM 实现的表现层共享件——tween 补间、固定设计坐标 layout 数学、LayerStack 图层容器（纯 appendChild + zIndex，无 CSS）、StageFactoryDeps。供 presentation-dom 与 presentation-gl 共用，保证 gl 不依赖 dom 的实现。
- `presentation-dom`：唯一负责 DOM 渲染的包，包含舞台、Presenter、输入、默认 UI、主题与 CSS。re-export presentation-core 的共享符号以兼容旧 import。
- `presentation-gl`：可选的 WebGL2 舞台。GL 引擎（gl-stage/renderer/textures/layout）只依赖 presentation-core；`createGlPresentationFactory()` 是唯一 import presentation-dom 的组装点，产出 `DomPresentation`（GL canvas 置于层栈之下渲染背景/立绘，文本/UI/fade 仍是 DOM）。WebGL2 不可用时**硬失败**：抛 `GlUnavailableError`，不再静默回退 `DomStage`——宿主在组装点捕获后可自行改用默认 DOM presentation 重试。经 `createWebRuntime({ presentation })` 启用；测试替身经 `./testing` 子路径导出（不计覆盖率）。
- `web`：默认 Web 实现包（预设门面）。`createWebRuntime()` 会编译剧本、创建全部 `*-web` 适配器与 `DomPresentation`，再调用 `createRuntime()`；它还包装了 `runtime.destroy()`，确保 runtime 销毁后清理表现层。`titleScreen` 选项提供配置驱动的标题画面（组件在 `presentation-dom`），并接管首次 `runtime.start()`。`assetLoader` 选项可替换或关闭默认的 `WebAssetLoader`（经 `AssetLoaderToken` 服务暴露）。使用预设的宿主只需 import `@rose/web`（可选 `@rose/web/debug`）。
- `cli`：`rose` 命令行。游戏项目 = `game.json`（rose-game/1 清单）+ `story/scenes/*.json` + `assets/`；CLI 拼装 `StorySource` 后复用 runtime 编译器，通过虚拟模块 + Vite 提供 `check`/`dev`/`build`/`new`。清单属于宿主/工具层，永不进入 `StorySource`。详见 `packages/cli/README.md`。
- `desktop`（`apps/desktop`）：Tauri 2 桌面壳，零 TS 源码、不使用 Tauri IPC，只是加载静态产物的 WebView 窗口。`bun run build:desktop` 打包 demo；`rose build --desktop` 把壳模板复制到 `<project>/.rose-desktop/` 并改写 `tauri.conf.json` 后调用 `@tauri-apps/cli` 导出安装包（需要完整 checkout + Rust stable + 仓库内 `bun install`）。对 `bun run check` 完全不可见（无 TS/无测试/不计覆盖率）。
- `apps/demo` 不应手动拼装适配器；只使用 `@rose/web` 暴露的 `createWebRuntime()` 与 `defineStory()`。

### 核心数据流

```text
StorySource（可嵌套的 JSON/TS）
  -> compileStory()
CompiledStory（扁平指令、label -> pc、已解析目标、指纹）
  -> Runtime 解释器
       ExecutionState + Pending（say/choice/wait）+ CancellationToken
  -> 端口
       StagePort/PresenterPort -> presentation-dom
       Clock/EnvPort          -> clock-web/env-web
       StorageAdapter         -> storage-web（IndexedDB）
       AudioBackend           -> audio-web（HTMLMediaElement）
```

编译器必须保持的规则：

- `pc` 就是指令数组下标。
- `label` 不产生运行指令，只记录位置。
- `jump`/`call` 会解析为 `{ scene, pc }`；跨场景 `jump` 清空调用栈，`call` 压栈，`return` 弹栈。
- `if` 编译为 `branch` + `jump`。
- `choice` 的选项体内联在 choice 指令之后，每个选项体末尾补跳到 `endPc`。
- `fingerprint` 是对 source 计算的 FNV-1a；读档时指纹不一致仅警告，故事 id 不一致会抛错。

解释器必须保持的规则：

- `ExecutionState` 必须保持可 JSON 序列化。
- `say`/`choice`/`wait` 写入 `Pending`，由 Presenter 结算；视觉指令会在 await 动画前先提交目标语义状态。
- 启动/读档/停止统一使用 `CancellationToken`；每次 await 后都要检查 token，防止旧运行写入新状态。
- `start` / `restore` / `stop` / `destroy` 的准备阶段经生命周期队列串行化，互相不会交错执行；同步死循环护栏只累计连续未 await 的指令（结算 Pending 或端口调用后清零），长剧本不受 10,000 上限影响。
- `Runtime.start()` 的 Promise 在运行结束（finished/stopped/error）时 resolve，而不是启动时；UI 侧调用时不要 await。`Runtime.restore()` 在恢复完成、启动运行后 resolve。运行错误统一经 `runtime:error` hook 与 `status: 'error'` 暴露，`start()` 另以 rejection 上抛（`void start()` 必须带 `.catch`）。

### 插件

- 插件经 `createRuntime({ plugins })` 或 `createWebRuntime({ plugins })` 静态注册；运行期增删走 `RuntimeFacade.installPlugin` / `uninstallPlugin`（经生命周期队列串行化，install 的声明错误硬失败、缺依赖软跳过且不自动重试，uninstall 默认拒绝有消费者的 provider、`cascade: true` 连带卸载，事件 `plugin:installed`/`plugin:uninstalled` 已入目录）。宿主侧 mod 装载器（web/desktop）尚未实现。
- 内置插件：settings、audio、save、history（默认）；default-ui 位于 `presentation-dom`。setup 顺序由 `Plugin.requires` 依赖图决定（不动点调度：每轮运行依赖已就绪的插件，setup 中实际 provide 的服务即时解锁消费者；依赖始终缺失的插件跳过并警告），`order` 只是同轮内的排序提示。硬依赖用 `requires`（数组或 `{ required, optional }` 对象）声明——`optional` 不阻塞、只影响排序；纯可选降级用 `tryGet`/`watch`。
- 可选调试设施：`createDebugPlugin()`（id `debug`，order 50，非默认开启）经内部 side-channel 暴露 `DebugServiceToken`（断点/单步/继续、jumpToLabel、setVar、快照订阅）；`DebugService` 契约在 `plugin-sdk`，闸门与通道是 `runtime` 内部模块。开发期面板在 `presentation-dom` 的 `./debug` 子路径、经 `@rose/web` 的 `./debug` 子路径动态加载，宿主应在 `import.meta.env.DEV` 分支中引入二者，保证生产构建不含调试代码。
- `PluginContext` 提供 `host` 端口、按插件命名空间隔离的 `storage`、command/hook/service 注册表、`task(run)`（在飞任务 join + 取消链）、`onFreshRun(reset)`（新开局复位，restore 永不触发——机制化原 `story:start` 的 restore 门控），以及 `track()`。registry 调用（`hooks.on`/`commands.register`/`services.provide`/`services.watch`/`textTransforms.register|cascade`）返回的 disposer **自动收集**进插件作用域、teardown 逆序 await；`track()` 只用于其他资源（可接受异步清理函数）。全仓服务令牌目录在 `@rose/plugin-sdk` 的 `src/tokens.ts`（`SERVICE_TOKEN_CATALOG`），由 `token-catalog.test.ts` 审计。
- `collectSaveData()` / `restoreSaveData()` 负责把插件状态存入 `SaveRecordV1.pluginData`。
- 事件目录 `RuntimeEventPayloads`（plugin-sdk）是事件名与 payload 的公开契约，由 `packages/runtime/test/event-catalog.test.ts` 固定；新增 emit 必须先入目录并同步 `docs/plugin-contract.md`。
- 策略点：三个目录内 `policy:*` 事件（advance/skip-line/choice-filter）以 `bail` 分发，插件订阅并返回裁决（`RuntimePolicyResults`）；无订阅者 = 默认行为，skip 否决随 `pending.allowSkip` 持久化进存档。新增策略点必须入目录并同步契约文档。
- 插件命令是原子检查点：handler 在飞期间 `capture()`/`restore()` 抛 `E_COMMAND_IN_FLIGHT`。命令可携带 `CommandMetadata`（`validateArgs`/`summary`），编译器经 `commandMetadata` 选项做编译期 args 校验（`E_COMMAND_ARGS`）。
- 声明 `interact: true` 的命令是**可存档交互**：park 为 pending 快照（`kind:'plugin'`，按命令名查 handler），挂起期间可存档，读档后以同一 args 重放 handler；`command:before/after` 在 settle 时发射，取消纪律（onAbort 清理 + resolve）与原子命令相同。
- 插件视觉状态经 `collectStageState()` / `applyStageState()` 以 `StageSnapshot.pluginStage` 切片进存档；restore 在 stage 快照与 pluginData 之后、`story:start` 之前应用。`story:start` 复位处理器**必须按 `payload.restore` 门控**，否则会把恢复的切片打回。
- 文本变换管线：`PluginContext.textTransforms` 在台词进入 Presenter/历史/存档前按注册顺序改写 `DialogueLine`；变换必须同步且廉价。
- 插件服务在 `runtime.ready` 之后才可用（setup 异步）；消费方必须等待 ready 或用 `tryGet` 降级。
- 命令 handler 的取消纪律：handler 必须监听 `commandContext.signal` 并在 abort 时自我释放，否则 `destroy()`/`stop()` 会因 run loop 等待 handler 而永久挂起（红字条款，见 docs/plugin-contract.md）。
- `Plugin.apiVersion` 只有 `1`；声明其他值会让 PluginHost setup 失败。
- 可选 `AssetLoader` 端口经 `AssetLoaderToken` 服务暴露；`@rose/web` 默认注入 `WebAssetLoader`，宿主可替换或关闭。核心从不依赖它。
- `SaveRecordV1.meta` 是宿主级扩展字段（缩略图/章节名/备注），核心不读写、原样保留；解析端必须忽略未知字段。
- 插件作者契约文档：`docs/plugin-contract.md`（改公开扩展点时必须同步更新）。
- `@rose/web` 通过 `extraServices` 注入 `LayerServiceToken` 与 `InputControlToken`；DOM 相关的 UI 服务应保留在 `presentation-dom`。

### 存档模型

- `SaveRecordV1` 包含故事元信息、`ExecutionState`、语义化的 `StageSnapshot`（背景 + 立绘槽位，不含 DOM）、BGM 位置与插件数据。
- Web 端使用 IndexedDB（`storage-web`）；键按 demo/插件命名空间划分，例如 `save:auto`、`save:1`。
- 自动存档在进入场景、完成选项、每第 5 次 `say:show` 时调度。
- 不要序列化 DOM 节点、动画中间态或 Web Audio 对象。读档时应直接应用舞台终态，并完整显示 pending 文本，而不是重播打字机。

### Web 约束

- `tsconfig.core.json` 故意不引入 DOM 类型库。浏览器全局对象只能出现在 `presentation-dom` 或 `*-web` 适配器中，不要放进 `plugin-sdk` / `runtime`。
- Web 动画统一使用 `Clock.requestFrame` 驱动的 JS 补间；不要引入 WAAPI 或 CSS animation。
- V1 音频只使用 `HTMLMediaElement`，不要引入 Web Audio API。
- 剧本/用户文本一律使用 `textContent`，禁止 `innerHTML`。
- 界面结构可用 TSX 编写：文件头加 `@jsxImportSource` pragma 指向包内零依赖 runtime（`presentation-dom/src/dom/jsx-runtime`），无框架、无 diff，JSX 只负责构建结构；字符串子节点只会成为文本节点，`innerHTML` 禁令由构造保证。打字机/补间等热路径继续直接操作节点，不引入 React/Solid 等框架。
- 舞台使用固定 1920×1080 设计坐标系，缩放由 `env-web` + `presentation-dom` 计算。
- 交互元素必须带 `data-lp-ui`，否则 `InputRouter` 会把点击当成“推进对话”。
- UI 样式使用 `lp-` 前缀与 CSS 变量隔离；为兼容 WebView，避免使用 `@layer`。

## 新增包与 import

Bun 使用隔离式 workspace 链接：一个包只能 import 自己 `package.json` 的 `dependencies` 中声明为 `workspace:*` 的内部包。新增内部依赖后必须运行 `bun install`。`apps/demo` 直接依赖 `presentation-dom`，就是为了能够 import 它的 CSS。

## 提交规范

- 所有提交必须遵循 Conventional Commits，完整说明见 `CONTRIBUTING.md`。
- 格式：`<type>(<scope>): <subject>`。`type` 限定为 `feat` / `fix` / `docs` / `test` / `refactor` / `perf` / `build` / `ci` / `chore` / `style` / `revert`。
- `scope` 可选，但必须是 `plugin-sdk`、`runtime`、`presentation-core`、`presentation-dom`、`presentation-gl`、`avg-plugins`、`web`、`cli`、`demo`、`desktop`、`docs`、`deps`、`repo` 之一。
- 提交信息用于 changelog：`!` 或 `BREAKING CHANGE:` 标记破坏性变更。
- `bun install` 会通过 `prepare` 安装 `.githooks/commit-msg`；提交时由 commitlint 校验，禁止使用 `--no-verify` 绕过。
- 代码质量仍以 `bun run check` 为门槛；提交信息校验与代码校验相互独立。

## 测试

- `vitest.config.ts` 定义两个 project：`unit`（Node 环境，含 `cli`）与 `dom`（happy-dom 环境）。
- Runtime 的测试 fakes 与 `createTestHarness()` 位于 `packages/runtime/src/testing/index.ts`。
- 测试按包放置：`packages/<pkg>/test/*.test.ts`；跨包集成测试在 `packages/web/test`。
- `bun run test:coverage` 使用 v8 覆盖率并强制阈值；`coverage/` 已被 git 忽略。
- `bun run check` 是交付前门槛，包含格式检查；如果改了格式，先运行 `bun run format`。
- CI：GitHub Actions（`.github/workflows/ci.yml`）在 push/PR 上运行与本地一致的完整检查、覆盖率阈值、demo 构建与 CLI 二进制冒烟；`release.yml` 在 `v*` 标签上发布六平台 CLI 二进制、demo zip 与桌面安装包（macOS/Windows 双平台 Tauri 构建）到 GitHub Release。

## 当前范围与已知缺口

- `storage-mygo`（bbolt）尚未实现。
- WASM：`wasm-expr` 提供基于 Rust（`packages/wasm-expr/rust`）的表达式求值引擎，经自定义 JSON ABI（`rose_alloc`/`rose_free`/`rose_eval`）与 `wasm-web` 桥接入，`createRuntime({ exprEngine })` 注入、失败回退 JS。基准结论：微型表达式求值 WASM 全面慢于 JS（边界序列化开销主导），WASM 只适合重计算场景。`wasm/expr.wasm` 产物已提交，无需 Rust 工具链即可使用。
- V1 明确不包含：文本内联标记、热重载（单插件热替换用「卸载 + 重装」替代）、宿主侧 mod 装载器（内核面 `installPlugin`/`uninstallPlugin` 已落地，web/desktop 的文件与打包入口待做）、WebGL 后期特效（背景/立绘的 WebGL2 渲染已随 `presentation-gl` 可选启用）、存档缩略图、自制 DSL。（开发期调试面板与 `DebugService` 已随 2026-12 的调试设施落地，仅显式启用时打包。）
- 桌面壳（`apps/desktop` + `rose build --desktop`）已落地，目标平台 macOS（arm64）+ Windows（NSIS）；V1 不含：自动更新、签名/公证、逐游戏自定义图标（共用占位图标）、文件化存档（IndexedDB 在 WebView 内持久可用）、Linux 包、独立 Player 应用。桌面导出前置条件：完整 checkout + Rust stable + 仓库内 `bun install`；产物未签名，首次启动需绕过 Gatekeeper/SmartScreen。
- Demo 剧本与资源位于 `apps/demo/src/story` 与 `apps/demo/public/assets`。
