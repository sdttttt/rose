# @rose/plugin-sdk

宿主无关的契约层。本包只定义**接口与纯数据形状**，不含任何实现：runtime 核心只认识这里的契约，浏览器实现分散在 `*-web` 包中，由 `@rose/web`（或测试替身）在组装时注入。

本文档逐个说明每个导出的作用、职责边界与使用约束。事件名与 payload 的完整表格见仓库 `docs/plugin-contract.md`。

## 目录

- [JSON 工具（json.ts）](#jsonts)
- [数据形状（state.ts）](#statets)
- [宿主端口（ports.ts）](#portsts)
- [事件目录（events.ts）](#eventsts)
- [命令扩展（commands.ts）](#commandsts)
- [文本变换（transform.ts）](#transformts)
- [钩子总线（hooks.ts）](#hooksts)
- [服务注册表（services.ts）](#servicests)
- [插件契约（plugin.ts）](#plugints)
- [WASM 桥（wasm.ts）](#wasmts)
- [约束](#约束)

---

## json.ts

运行时状态与插件存档数据必须保持 JSON 可序列化，所有边界都用这些类型与工具，不使用 `structuredClone`。

| 导出                 | 说明                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `JsonValue`          | 递归 JSON 值类型：`string / number / boolean / null / JsonValue[] / { [key]: JsonValue }`。所有跨边界（存档、命令 args、事件 payload）的数据都用它约束 |
| `JsonObject`         | `{ [key: string]: JsonValue }` 的别名                                                                                                                  |
| `isJsonValue(value)` | 类型守卫：值能否无损序列化为 JSON 字符串                                                                                                               |
| `cloneJson(value)`   | 经 `JSON.parse(JSON.stringify)` 深拷贝。runtime 用它复制 `vars`、快照与调试数据，防止调用方通过引用篡改解释器内部状态                                  |

---

## state.ts

纯数据形状，按用途分四组：舞台语义快照、待结算工作、存档记录、UI 服务数据。

### 舞台语义快照（存档与即时恢复用）

存档描述**终态语义**，绝不包含 DOM 节点、动画中间帧或 Web Audio 对象。读档时直接应用终态，不重播动画。

| 导出                | 说明                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `StageSnapshot`     | 舞台终态：`background: { assetId } \| null` + `characters: Record<槽位名, CharacterSnapshot \| null>`                 |
| `CharacterSnapshot` | 一个立绘槽位的语义状态：`assetId`、`at`（`'left' \| 'center' \| 'right' \| 数字百分比`）、可选 `scale` / `flip` / `z` |
| `AudioSnapshot`     | BGM 状态：`{ assetId, positionMs, loop } \| null`。SE / voice 不入档（一次性音效无恢复意义）                          |

### 对白与选项

| 导出               | 说明                                                                                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DialogueLine`     | 一句待显示台词：`text` 必填，可选 `speakerId` / `speakerName` / `speakerColor` / `voice`。由 runtime 从剧本指令 + 角色表构造，**先过文本变换管线**再进入 Pending |
| `ChoiceView`       | 展示给玩家的选项：`id` + `text`。`when`/`once` 过滤在 runtime 侧已完成，Presenter 收到的就是最终可见集                                                           |
| `SayOutcome`       | 一次 say 的结算方式：`'advance'`（玩家推进）/ `'auto'`（自动模式计时）/ `'skip'`（快进）/ `'abort'`（被取消）                                                    |
| `TransitionSpec`   | 视觉转场请求：`type: 'none' \| 'fade' \| 'dissolve'`，可选 `durationMs` / `color` / `wait`（`false` 表示不阻塞运行）                                             |
| `CharacterOptions` | `show` 指令的立绘参数：`at` / `scale` / `flip` / `z` / `transition`                                                                                              |
| `FadeOptions`      | 全屏 fade 参数：`durationMs` / `color`                                                                                                                           |

### Pending 与执行状态

| 导出                | 说明                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `PendingChoiceView` | `ChoiceView` + 已解析跳转目标 `{ scene, pc }`（存档内部形态，不暴露给 UI）                                                                   |
| `PendingSnapshot`   | 阻塞运行的三种待结算工作：`say`（台词）/ `choice`（选项）/ `wait`（`remainingMs`）。存档恢复时据此原样重建阻塞点                             |
| `ExecutionSnapshot` | 完整可序列化的解释器状态：`sceneId` / `pc` / `callStack` / `vars` / `usedChoices`（`once` 选项用）/ `visitedScenes` / `pending` / `finished` |

### 存档记录

| 导出           | 说明                                                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SaveRecordV1` | 存档根记录，字段见下。兼容策略：`format`/`schemaVersion` 不符直接拒绝；故事 `id` 不符抛错，`fingerprint` 不符仅警告                                          |
| `SaveSlotInfo` | 存档列表 UI 用摘要：`slot` / `title` / `savedAt` / 可选 `sceneId` / `auto`                                                                                   |
| `HistoryEntry` | 回看历史的一条台词：`text` + 可选 `speaker` + 时间戳 `at`                                                                                                    |
| `GameSettings` | 游戏设置：`textSpeed` / `autoDelayMs` / 四个音量（master/bgm/se/voice）/ `muted`。`DEFAULT_GAME_SETTINGS` 提供默认值；settings 插件在每次读写时做 clamp 消毒 |

`SaveRecordV1` 字段明细：

| 字段                                     | 说明                                                                                                                                      |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `format: 'lp-save'` / `schemaVersion: 1` | 格式标记与版本，恢复时校验                                                                                                                |
| `savedAt`                                | 宿主时钟时间戳                                                                                                                            |
| `story`                                  | `{ id, version, fingerprint, title }`，用于兼容校验与列表展示                                                                             |
| `execution`                              | `ExecutionSnapshot`，恢复点                                                                                                               |
| `stage` / `audio`                        | 舞台与 BGM 终态快照                                                                                                                       |
| `pluginData?`                            | `Record<插件 id, JsonValue>`，由 `collectSaveData()`/`restoreSaveData()` 读写。**各插件数据须自带版本字段**，runtime 不做 per-plugin 迁移 |
| `meta?`                                  | 宿主级扩展槽（缩略图 / 章节名 / 玩家备注等）。核心不读写、原样保留；解析端必须忽略未知字段                                                |

---

## ports.ts

宿主端口：runtime 与表现层之间的全部边界契约。核心不依赖 DOM 类型，任何浏览器实现都在 `*-web` 包。

| 端口                | 职责                                                                                                                                                                                                                                         | 默认 Web 实现                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `CancellationToken` | 协作式取消。`aborted` / `reason` 只读，`onAbort(cb)` 注册监听并返回反订阅函数。start/stop/restore 与所有 await 都遵守它，防止旧运行写入新状态                                                                                                | （runtime 内部）                                                   |
| `Clock`             | 唯一时间源：`now()` / `setTimeout` / `clearTimeout` / `requestFrame` / `cancelFrame`。所有补间与计时器经它驱动，测试注入虚拟时钟即可确定性推进                                                                                               | `@rose/web` 的 WebClock                                            |
| `EnvPort`           | 设备信号：视口尺寸、resize / 可见性 / 首次用户手势（解锁音频用）/ `prefersReducedMotion`                                                                                                                                                     | env-web                                                            |
| `StorageAdapter`    | 字符串 KV 存储：`read` / `write` / `remove` / `keys(prefix)`。存档、设置、插件数据都经它持久化；实现必须容忍并发写（save 插件自带写链）                                                                                                      | storage-web（IndexedDB）                                           |
| `AssetSource`       | 资源 id → URL 的同步映射：`url(assetId)`。未知 id 返回空字符串，调用方据此用占位内容                                                                                                                                                         | assets-web（清单映射）                                             |
| `AssetLoader`       | **可选**预加载端口：`preload(ids, { onProgress })` + `unload(ids?)`。批量加载逐资源结算，单个失败不拖垮批次；进度经 `AssetLoadProgress`（completed/total/assetId/error）回报。核心从不依赖它，使用方应 `tryGet(AssetLoaderToken)` 并优雅降级 | web 注入 WebAssetLoader（assets-web），`assetLoader: false` 可关闭 |
| `AudioBackend`      | 音频播放：`unlock()`（须由用户手势触发）/ BGM（含 crossfade 与 fadeMs）/ SE / voice / 总线音量（`AudioBus`）/ 静音 / `capture()`+`restore()`（存档）/ `dispose()`。`AudioBus` 目前是**封闭集合**：`'master' \| 'bgm' \| 'se' \| 'voice'`     | audio-web（HTMLMediaElement）                                      |
| `StagePort`         | 视觉舞台契约：`apply(snapshot, { instant })`（读档整帧应用）/ `background` / `showCharacter` / `hideCharacter` / `fade` / `capture()`（存档用）/ `dispose()`。实现只描述语义终态，动画是实现细节                                             | presentation-dom 的 DomStage（GL 版可经 stageFactory 替换）        |
| `PresenterPort`     | 对白 UI 契约：`say(line, { token, instant }) → SayOutcome` / `choose(prompt, options, { token }) → id` / `wait(ms, token)` / `setModes`（auto/skip）/ `cancel()`。打字机、自动/快进计时都是实现细节                                          | presentation-dom 的 DomPresenter                                   |

---

## events.ts

事件目录：runtime 与内置插件会发出的**全部公开事件名及其 payload 形状**，是 runtime 与插件作者之间契约的类型化唯一事实来源。

- `RuntimeEventPayloads`：事件名 → payload 类型映射。`undefined` 表示无 payload，`unknown` 表示原样透传（目前仅 `runtime:error` 的错误对象）
- `RuntimeEventName`：全部目录事件名的联合

覆盖范围：runtime 生命周期（ready/destroy/error）、运行生命周期（story:start/end、scene:enter/exit）、对白（say:show、choice:show/select）、命令前后、模式切换、存读档前后、设置变化、调试事件（debug:paused/vars）。

**维护规则**：目录由 `packages/runtime/test/event-catalog.test.ts` 固定——新增 emit 而不入目录会挂 CI；payload 形状在语义化版本内保持兼容，新增字段必须可选。

---

## commands.ts

剧本命令扩展：插件通过 `commands.register(name, handler, metadata?)` 提供剧本可用的指令（`{ op: 'command', name, args }`）。内置的 `audio.*` 指令走同一通道。

| 导出                | 说明                                                                                                                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CommandHandler<A>` | `(args: A, context: CommandContext) => void \| Promise<void>`。async handler 会被 runtime await，运行阻塞到它结束                                                                                                                            |
| `CommandContext`    | handler 的执行环境：`signal`（当前运行的取消令牌）/ `vars`（只读变量视图）/ `setVar` / `services` / `stage`（可直接操作舞台）/ `wait(ms)`（可取消的宿主时钟等待）                                                                            |
| `CommandMetadata`   | 编译期元数据：`validateArgs(args, report)`（问题经 report 上报，每条成为 `E_COMMAND_ARGS` 诊断，path 精确到 args 内部字段）+ `summary`。编译器经 `compileStory({ commandMetadata })` 消费，通常取自已注册插件的 `commands.getMetadata(name)` |
| `CommandArgReport`  | 校验回调：`(message, { path?, severity? })`，severity 缺省 `'error'`                                                                                                                                                                         |
| `CommandRegistry`   | 注册表：`register`（重名抛错，返回反注册函数）/ `get` / `getMetadata`                                                                                                                                                                        |

**语义要点**：命令是**原子检查点**——调用 handler 前解释器已把 `pc` 越过该指令，handler 在飞期间 `capture()`/`restore()` 抛 `E_COMMAND_IN_FLIGHT`，防止产生"pc 已越过但副作用未提交"的撕裂存档；handler 抛错使整次运行失败；未注册的命令名仅警告并继续。

---

## transform.ts

文本变换管线：插件在台词进入 Presenter / 历史 / 存档**之前**改写 `DialogueLine`。这是 i18n、`{var}` 插值、注音、敏感词过滤等需求的唯一落点。

| 导出                        | 说明                                                                                    |
| --------------------------- | --------------------------------------------------------------------------------------- |
| `TextTransformer`           | `(line, context) => line`。**必须同步且廉价**（在解释器指令内运行）；重活应放进插件命令 |
| `TextTransformContext`      | 变换上下文：`sceneId` / `pc` / 只读 `vars`（字段均为副本）                              |
| `TextTransformRegistry`     | 插件可见面：`register(transformer)` 返回反注册函数。按注册顺序依次应用                  |
| `TextTransformRegistryImpl` | runtime 内部面（含 `apply` / `clear`）                                                  |

**容错规则**：返回非对象或 `text` 非字符串的结果被忽略（保持输入行）；抛错只跳过该 transformer，不中断运行。变换后文本对 `say:show` 事件、历史、存档一致可见。

---

## hooks.ts

事件总线契约。目录内事件经泛型重载获得**类型化 payload**；任意字符串仍可用（插件私有命名空间，如 `my-plugin:tick`），但不在目录中的名字不构成契约。

```ts
interface HookRegistry {
  on<K extends RuntimeEventName>(
    event: K,
    handler: (payload: RuntimeEventPayloads[K]) => void,
  ): () => void;
  on(event: string, handler: HookHandler): () => void; // 兜底重载
  emit(event: string, payload?: unknown): void;
}
```

发射是同步广播：handler 不应阻塞、返回值被忽略、单个 handler 抛错被隔离并记日志、不得修改收到的 payload。

---

## services.ts

类型化服务注册表：插件间共享能力的标准通道。令牌用 `Symbol.for` 创建——同名字符串跨包/跨实例解析到同一 symbol，bundle 复制场景也能解析。

| 导出                                              | 说明                                                                                               |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `ServiceToken<T>` / `createServiceToken<T>(name)` | 类型化令牌；`name` 用于错误信息                                                                    |
| `ServiceRegistry`                                 | `provide(token, value)`（重复提供抛错，返回撤销函数）/ `get`（缺失抛错）/ `tryGet`（可缺失场景用） |

内置公开令牌（接口签名稳定）：

| 令牌                   | 服务                                                                                        | 提供方                        |
| ---------------------- | ------------------------------------------------------------------------------------------- | ----------------------------- |
| `SaveServiceToken`     | `SaveService`：`list()` / `save(slot)` / `load(slot)` / `remove(slot)` / `saveAuto()`       | save 插件（order 30）         |
| `SettingsServiceToken` | `SettingsService`：`get()` / `update(patch)` / `subscribe(cb)`                              | settings 插件（order 10）     |
| `HistoryServiceToken`  | `HistoryService`：`list()` / `clear()` / `subscribe(cb)`                                    | history 插件（order 40）      |
| `DebugServiceToken`    | `DebugService`：inspect / jumpToLabel / setVar / step / resume / setBreakpoints / subscribe | 可选 debug 插件（仅显式启用） |
| `AssetLoaderToken`     | `AssetLoader`（见 ports.ts）                                                                | `@rose/web` 注入              |

表现层令牌（在 `@rose/presentation-dom`，非本包）：`LayerServiceToken`（图层栈）、`InputControlToken`（临时禁用点击推进）。

依赖其他插件服务的插件应使用 `tryGet` 并优雅降级——宿主可能 `disableBuiltins`。

---

## plugin.ts

插件契约与插件可见的 runtime 切片。

| 导出                                    | 说明                                                                                                                                                                                                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Plugin`                                | 插件描述：`id`（唯一）/ `version?` / `apiVersion?`（**只有 `1`**，声明其他值会让 PluginHost setup 失败）/ `order?`（升序 setup，缺省 100；teardown 逆序）/ `setup` / `teardown?` / `collectSaveData?` / `restoreSaveData?`。任何插件 setup 抛错都会让 runtime 进入 error 状态 |
| `PluginContext`                         | setup 收到的环境：`runtime`（RuntimeFacade）/ `commands` / `hooks` / `services` / `textTransforms` / `host`（HostServices）/ `storage`（**已按插件 id 命名空间隔离**）/ `signal`（teardown 时中止）/ `log` / `track(disposable)`（统一注销，逆序执行）                        |
| `RuntimeFacade`                         | 插件与 UI 可用的窄 runtime API：`start(sceneId?)` / `stop()` / `capture()` / `restore(record)` / `inspect()` / `setModes()` / `status` / `story` / `services` / 类型化 `on()`。注意 `start()` 的 Promise 在**运行结束时** resolve，UI 侧调用不要 await                        |
| `RuntimeStatus`                         | 九态机：`idle → loading → running ⇄ waiting → finished/stopped/error`，加 `paused`（调试闸门）与终态 `destroyed`                                                                                                                                                              |
| `RuntimeModes`                          | `auto` / `skip` 两个播放模式                                                                                                                                                                                                                                                  |
| `RuntimeStoryInfo`                      | 编译后故事元信息：`id` / `version` / `title` / `fingerprint`                                                                                                                                                                                                                  |
| `HostServices`                          | 宿主端口集合：`clock` / `env` / `storage` / `audio` / `assets` / `wasm: WasmBridge \| null`                                                                                                                                                                                   |
| `Logger`                                | 四级日志接口 + `nullLogger`（测试用）                                                                                                                                                                                                                                         |
| `DebugSnapshot` / `DebugPendingSummary` | `inspect()` 返回的只读解释器快照：status / paused / sceneId / pc / callStack / vars / pending 摘要。全部是副本，故事开始前不抛错                                                                                                                                              |

**存档数据约定**：`collectSaveData()` 返回 `JsonValue | undefined`（undefined 表示不写档）；`restoreSaveData(data)` 按插件 id 回放，未知 id 被忽略；两者抛错只记日志不影响存档流程。数据必须 JSON 可序列化且自带版本字段。

---

## wasm.ts

可选的 WASM 桥接口。V1 只定义契约与基础 web 适配器。

| 导出                                               | 说明                                                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `WasmSource`                                       | 三种加载方式：`url` / `bytes` / `module`                                                                                                    |
| `WasmInstance`                                     | `invoke<T>(export, payload, { token?, timeoutMs? })`（异步）+ `invokeSync<T>`（同步，热路径如表达式求值用，避免 Promise 开销）+ `dispose()` |
| `WasmBridge`                                       | `instantiate(source, imports?)`                                                                                                             |
| `WasmUnsupportedError` / `unsupportedWasmBridge()` | 不可用时的错误与始终拒绝的占位桥                                                                                                            |

消费方应始终容忍 `wasm: null`（宿主未注入）与 instantiate 失败——runtime 的表达式引擎即如此：WASM 求值失败自动回退 JS。

---

## 约束

- 本包不引入 DOM 类型库，禁止使用浏览器全局对象（`tsconfig.core.json` 保证：只含 `plugin-sdk/src` 与 `runtime/src`，lib 仅 ES2023）。
- 依赖方向的最左端：所有其他包都依赖它，它不依赖任何包。
- 所有数据形状必须保持 JSON 可序列化——这是存档模型（快照恢复而非重播）的根基。
- 修改任何契约前先读 `docs/plugin-contract.md`：公开事件、命令检查点、服务令牌有稳定性承诺；事件目录改动必须同步目录测试与契约文档。
