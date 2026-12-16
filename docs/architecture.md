# 架构说明

## 分层

```text
StorySource (JSON/TS)
  -> compileStory()
CompiledStory (扁平 IR + 诊断 + 指纹)
  -> Interpreter (ExecutionState + Pending + CancellationToken)
  -> Ports
       StagePort / PresenterPort        presentation-dom
       Clock / EnvPort                  clock-web / env-web
       StorageAdapter                   storage-web (IndexedDB)
       AudioBackend                     audio-web (HTMLMediaElement)
       AssetSource                      assets-web
       WasmBridge                       wasm-web
```

`runtime` 与 `plugin-sdk` 使用 `lib: ["ES2023"]`（核心用到了 `toSorted` 等 ES2023 特性，WebView 宿主的实际上限约为 Chrome 110+ / Safari 16.4+），不包含 DOM 类型；这是“核心无宿主依赖”的第一道约束。浏览器 API 只出现在 `presentation-dom` 和 `*-web` 适配器包中。

## 剧本与 IR

作者层允许嵌套 `if` / `choice`，编译后展平为单场景指令数组：

- `pc` 就是指令下标。
- `label` 只记录位置，不产生运行指令。
- `jump` / `call` 解析为 `{ scene, pc }`。
- `if` 编译为 `branch` + `jump`。
- `choice` 的选项体内联在 choice 之后，每个选项体末尾补跳到 `endPc`。
- 跨场景 `jump` 清空调用栈；`call` 压栈，`return` 弹栈。

编译器在展平后统一回填跨场景跳转，并计算 FNV-1a 指纹用于存档兼容检查。

## 解释器

执行状态可完整序列化为 JSON：

```ts
interface ExecutionState {
  sceneId: string;
  pc: number;
  callStack: Array<{ sceneId: string; pc: number }>;
  vars: Record<string, JsonValue>;
  usedChoices: string[];
  visitedScenes: Record<string, number>;
  pending: Pending | null;
  finished: boolean;
}
```

`say` / `choice` / `wait` 进入 `pending`，由驱动循环等待 Presenter/Clock 完成；`bg` / `show` / `hide` / `fade` 在 await 前提交目标语义状态。读档/停止通过 `CancellationToken` 取消当前运行；所有 await 后都会检查 token，避免旧运行写新状态。

三个交互决策点以 `policy:*` bail 策略事件开放给插件（推进征询在 presentation 层、逐行跳过与选项过滤在解释器内）；skip 否决随 `pending.allowSkip` 持久化，选项过滤只能引用可见集合内的 id。无订阅者时行为与无策略机制一致，存档确定性不受影响。契约见 `docs/plugin-contract.md`。

命令可声明 `interact: true` 成为**可存档交互**：park 为 `pending.kind:'plugin'` 快照（命令名 + args），settle 时重跑 handler，挂起期间可存档；读档按 restoreSaveData → handler 重放的顺序回放。插件的视觉状态经 `collectStageState` / `applyStageState` 以 `StageSnapshot.pluginStage` 切片进存档，restore 在 stage 快照与 pluginData 之后、`story:start` 之前应用。

## 存档

`SaveRecordV1` 保存：

- 故事 id / version / fingerprint；
- 执行状态（含 pending 台词/选项/等待/插件交互）；
- 舞台语义快照（背景 + 立绘槽位 + 各插件的 `pluginStage` 切片，不存 DOM）；
- BGM assetId / 位置 / loop；
- 各插件的 `pluginData`（历史等）。

Web 端由 `IndexedDbStorage` 存储 JSON 字符串，键为 `save:auto` / `save:<slot>`；设置由 settings 插件使用同一 `StorageAdapter` 命名空间持久化。自动存档在进入场景、选择完成、每 5 句台词后调度，并做 debounce 与最小间隔。

- 插件内核

```ts
interface Plugin {
  id: string;
  order?: number; // 同轮就绪插件内的排序提示
  requires?: ServiceToken[]; // 硬依赖：提供者先行，缺依赖则跳过并警告
  setup(ctx: PluginContext): void | Promise<void>;
  teardown?(): void | Promise<void>;
  collectSaveData?(): JsonValue | undefined;
  restoreSaveData?(data: JsonValue): void;
}
```

- setup 顺序由依赖图决定：宿主按轮次调度，每轮执行 `requires` 全部可用的插件（同轮内按 `order` 升序），setup 中实际 provide 的服务解锁消费者；调度结束时依赖仍缺失的插件被跳过并警告。teardown 按 setup 逆序（自动为逆拓扑序）。
- context 记录插件注册的 service / command / hook，统一注销。
- 插件异常通过 `runtime:error` 上报，不拖垮引擎。
- 内置插件：settings(10) / audio(20) / save(30) / history(40)；default-ui(90) 由 `presentation-dom` 提供。
- 事件名、payload 形状、命令检查点语义与公开服务令牌是对插件作者的公开契约，见 `docs/plugin-contract.md`。

## Web 表现层

- 固定 1920×1080 舞台，`ResizeObserver` 不使用，`env-web` 监听窗口 resize 并计算 `min(w/1920, h/1080)`，通过 CSS transform 缩放。
- 动画全部由 `Clock.requestFrame` + JS 补间驱动，不依赖 WAAPI/CSS animation，便于取消与测试。
- 输入只使用 Pointer / Keyboard 事件；交互元素标记 `data-lp-ui`，避免点 UI 同时推进对话。
- 文本一律 `textContent`，不使用 `innerHTML`。
- CSS 使用 `lp-` 前缀，不使用 `@layer`，主题通过 CSS 变量控制。

## 宿主适配

`@rose/web` 是唯一组装入口：

```ts
const runtime = createWebRuntime({
  root,
  story,
  theme,
  storage, // 可选，默认 IndexedDbStorage
  audio, // 可选，默认 HtmlAudioBackend
});
```

MyGo 宿主若承载 WebView，可复用 `presentation-dom` 与 Web 适配器，仅替换 `storage` 为 bbolt 实现（当前未实现）。
