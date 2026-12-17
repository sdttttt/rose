# 插件扩展点契约

本文档是 `@rose/runtime` 与插件作者之间的**公开契约**。列在这里的事件名、payload 形状、服务令牌与生命周期规则是稳定的；未列出的内容（内部模块、side-channel、未文档化的 hook 名）不属于契约，可能在任何版本变化。

类型定义的唯一事实来源是 `@rose/plugin-sdk`：

- 事件目录：`RuntimeEventPayloads`（`src/events.ts`），由 `packages/runtime/test/event-catalog.test.ts` 固定；
- 插件契约：`Plugin` / `PluginContext`（`src/plugin.ts`）；
- 命令：`CommandRegistry` / `CommandContext`（`src/commands.ts`）；
- 服务令牌：`createServiceToken` 与内置令牌（`src/services.ts`），令牌总目录在 `src/tokens.ts`，由 `packages/runtime/test/token-catalog.test.ts` 审计；
- mini schema：`schema` 构建器与 `InferSchema`（`src/schema.ts`），零依赖的边界校验器。

## 插件生命周期

```ts
const plugin: Plugin = {
  id: 'my-plugin',
  apiVersion: 1,        // 只允许 1；声明其他值会让 setup 直接失败
  order: 60,            // 同一轮就绪插件内的排序提示；未声明视为 100
  requires: [SaveServiceToken], // 声明硬依赖（可选；缺依赖时插件被跳过并警告）
  setup(context) { ... },
  teardown() { ... },                    // 逆序调用
  collectSaveData() { return ... },      // JSON 值，存入 SaveRecordV1.pluginData[id]
  restoreSaveData(data) { ... },         // 读档时按 id 回放；未知 id 被忽略
};
```

规则：

- **setup 顺序由依赖图决定**：宿主按轮次调度——每一轮扫描剩余插件（按 `order` 升序、同 `order` 按注册顺序），凡是 `requires` 全部可用的插件就地执行；插件 setup 期间实际 `provide` 出的服务立即解锁其消费者（同一轮内排在后面的、或下一轮的）。没有任何 `requires` 时，结果与纯 `order` 升序排序完全一致。
- `requires` 支持两种形态：**数组**（全部是硬依赖）或 **`{ required, optional }` 对象**。硬依赖的 token 直到调度结束都无人提供（既无插件 provide、也不在宿主 `extraServices` 里）时，该插件被跳过并记录警告，runtime 继续启动；被跳过插件不产生存档数据。**可选依赖（`optional`）永不阻塞**：它只影响排序——可选提供者存在时本插件排在它之后启动，不存在时本插件在调度收敛后照常运行（排在最后）。同一 token 同时声明为 required 与 optional 会收到警告（按 required 处理）。
- **副作用自动注销（effect 化）**：`hooks.on` / `commands.register` / `services.provide` / `services.watch` / `textTransforms.register` 返回的 disposer 会**自动收集**进本插件的作用域，teardown 时逆序执行——插件作者不需要（也不应该）再为这些调用包一层 `context.track()`。`track()` 保留给**其他资源**的清理（例如恢复 DOM 样式、dispose 服务对象）；track 也接受异步清理函数。
- `teardown` 与清理函数按 setup 的**逆序**执行——依赖图排序下这自动是逆拓扑序（消费者先于提供者被拆除）。清理函数逐个 `await`（异步 disposer 串行执行），抛错记日志不影响其他清理。
- **后台任务用 `context.task(run)`**：run 收到的 signal 在本插件的 signal 中止时（teardown/destroy）一并中止。teardown 先中止插件 signal、再**等待在飞任务**（超时 5 秒后记错误继续），然后才执行 teardown 与清理——用 `task()` 派生的异步工作不会挂死销毁流程；绕过 `task()` 的 fire-and-forget Promise 是反模式（无法被清理与 join）。
- **新开一局的复位用 `context.onFreshRun(reset)`**：reset 在**新开局**（`story:start` 且 `restore: false`）时同步触发——时机在 `story:start` 事件之前——**restore 永不触发**，因此不需要再写 `if (!payload.restore)` 门控。reset 返回的清理函数挂进**当次运行的作用域**，运行结束（stop / 下一次 start / restore / destroy）时逆序 dispose。onFreshRun 的注册本身随插件 teardown 自动注销。
- 每个插件有独立的 `context.signal`（teardown 时中止）和命名空间隔离的 `context.storage`（键前缀 `plugin:<id>:`）。
- 内置插件仍保留 order 提示值：settings 10、audio 20、save 30、history 40、debug 50（可选）、default-ui 90（`presentation-dom`）；跨插件依赖一律用 `requires` 表达，`order` 只做同层微调。
- 任何插件 `setup` 抛错都会让 runtime 进入 `error` 状态，`runtime.ready` 以 rejection 结束；duplicate id 与 apiVersion 校验在**任何 setup 之前**完成（声明错误不会留下半套已启动的插件）。
- `collectSaveData` / `restoreSaveData` 抛错只记日志，不会影响存档流程；但 pluginData 内容必须可 JSON 序列化，并**自带版本号字段**（例如 `{ v: 1, ... }`），runtime 不做 per-plugin 版本迁移。声明可选的 `saveDataSchema`（mini schema）后，restore 前会先做 **fail-open 校验**：schema 不匹配的存档只记日志并跳过该插件的 restore，绝不会把旧形状喂给插件；需要跨版本前向兼容的对象记得声明 `{ allowUnknownFields: true }`。

## 事件目录

`runtime.on(event, handler)` 与 `context.hooks.on(event, handler)` 对目录内事件提供**类型化 payload**。发射是同步广播：handler 不应阻塞、返回值被忽略、单个 handler 抛错不影响其他 handler、不得修改收到的 payload。

| 事件                   | Payload                           | 说明                                         |
| ---------------------- | --------------------------------- | -------------------------------------------- |
| `runtime:ready`        | `undefined`                       | 所有插件 `setup()` 完成之后                  |
| `runtime:destroy`      | `undefined`                       | teardown 开始前；之后 runtime 不可用         |
| `runtime:error`        | `unknown`                         | 一次运行失败的错误对象；`start()` 会 rethrow |
| `story:start`          | `{ sceneId, restore }`            | 一次运行开始；`restore: true` 表示从存档恢复 |
| `story:end`            | `{ sceneId }`                     | 运行到达 `end` 或入口场景末尾                |
| `scene:enter`          | `{ sceneId }`                     | 解释器进入场景；读档不触发                   |
| `scene:exit`           | `{ sceneId }`                     | 跨场景跳转离开场景                           |
| `say:show`             | `{ sceneId, speaker?, text, at }` | 一句台词即将交给 Presenter                   |
| `choice:show`          | `{ prompt?, options }`            | 选项即将显示；`when`/`once` 与策略过滤已完成 |
| `choice:select`        | `{ id, text }`                    | 玩家选中了一个选项                           |
| `command:before`       | `{ name, args }`                  | 插件命令即将执行；运行阻塞直到完成           |
| `command:after`        | `{ name, args }`                  | 插件命令成功完成                             |
| `mode:change`          | `{ auto, skip }`                  | 自动/快进模式变化                            |
| `load:before`          | `{ storyId }`                     | 存档即将被校验并应用                         |
| `load:after`           | `{ storyId }`                     | 舞台、音频、插件数据已恢复，运行即将继续     |
| `save:before`          | `{ slot }`                        | 存档即将写入槽位                             |
| `save:after`           | `{ slot }`                        | 存档已写入存储                               |
| `settings:change`      | `GameSettings`                    | 设置变化（settings 插件）                    |
| `plugin:installed`     | `{ id }`                          | 插件经 `installPlugin` 在运行期安装完成      |
| `plugin:uninstalled`   | `{ id, cascaded }`                | 插件被卸载；`cascaded` 列出连带卸载的依赖方  |
| `debug:paused`         | `{ sceneId, pc }`                 | 调试闸门在断点或单步后暂停（仅 debug 插件）  |
| `debug:vars`           | `{ name, value }`                 | 调试服务写入变量（仅 debug 插件）            |
| `policy:advance`       | `{ source, x?, y?, speakerId? }`  | **策略点**：点击/按键即将推进本行（bail）    |
| `policy:skip-line`     | `{ sceneId, pc, speaker?, text }` | **策略点**：快进模式即将略过本行（bail）     |
| `policy:choice-filter` | `{ prompt?, options }`            | **策略点**：选项集合即将显示（bail）         |

未在此表（以及 `RuntimeEventPayloads`）中的事件名不是公开契约。插件可以使用自己的命名空间（如 `my-plugin:tick`），但需自担冲突风险。

### 分发模式

| 方法                         | 语义                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `emit`                       | 同步广播：监听器按注册顺序全部执行，返回值被忽略。目录内除策略点外的事件只用这一种。                                              |
| `hooks.bail(event, payload)` | 策略分发：监听器按注册顺序执行，**第一个返回非 `undefined` 值的监听器短路整个分发**，该值作为返回值（全通过则返回 `undefined`）。 |

两种模式都有逐监听器错误隔离（抛错记日志、不影响其他监听器），且分发过程中退订是安全的（当前分发按快照执行）。`bail` 用于插件自有命名空间的策略事件与下文的三个官方策略点；`0`、`''`、`null` 是合法的短路值，想“通过”必须显式返回 `undefined`。

### 策略点（policy）

runtime 在三个交互决策点用 `bail` 征询插件意见。**没有订阅者时行为与无策略机制完全一致**；返回值语义如下（类型见 `RuntimePolicyName` / `RuntimePolicyResults`）：

| 策略                   | 触发时机                                                        | 返回 `false` / 返回值                                                                                          | 典型用途                                                            |
| ---------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `policy:advance`       | 点击或空格/回车即将**推进**当前台词时（由 presentation 层征询） | `false` = 否决本次推进，点击被吞掉。**打字未完成时的“完成打字”点击不征询**                                     | 冷却时间、限时推进、区域点击（pointer 附带 root 内归一化坐标 0..1） |
| `policy:skip-line`     | skip 模式下某行即将被快进时（仅在 skip 开启时征询）             | `false` = 本行按常规呈现（打字 + 等待输入）；否决随 pending 持久化进存档                                       | “只跳过已读”（见 `avg.seen-tracker` 的 `skipUnread`）               |
| `policy:choice-filter` | 选项通过 `when`/`once` 过滤、即将显示时                         | 返回**可见选项 id 的字符串数组**，可重排/移除；返回其他任何值（未知 id、重复、空、非数组）都会警告并保留原集合 | 动态选项、自定义排序、限时选项前置                                  |

规则：

- 策略点同步征询，handler 必须同步返回；重活应提前算好缓存结果。
- 订阅与广播事件相同：`context.hooks.on('policy:advance', handler)`；handler 签名拿到类型化 payload，**返回值只在 bail 分发中有意义**。
- `choice-filter` 不能合成新选项（跳转目标来自剧本，只能引用可见集合内的 id）。
- skip 否决的裁决发生在台词创建时刻，并写入存档（`pending.allowSkip`），读档回放保持同一呈现，不影响确定性。

## 命令（剧本指令扩展）

插件通过 `context.commands.register(name, handler, metadata?)` 提供剧本可用的指令。剧本侧写 `{ op: 'command', name, args }`，编译期需要 `compileStory(source, { customCommands: [name] })`（或 `allowUnknownCommands`）。内置的 `audio.*` 指令走同一通道。

**编译期参数校验**：`register` 的第三个参数 `CommandMetadata` 可携带 `schema`（推荐，声明式）或 `validateArgs(args, report)`（命令式；两者可并存）。`schema` 用 `@rose/plugin-sdk` 的 mini schema 构建器描述 args 形状——未知字段默认是问题（拼写错误在编译期暴露），每条 issue 成为 `E_COMMAND_ARGS` 诊断，`path` 精确到 `args` 内部字段。编译器（`compileStory` / `checkStory` / `rose check`）接受 `commandMetadata: Record<string, CommandMetadata>` 选项（通常从 `commands.getMetadata(name)` 取自已注册插件）。

### 两种执行模式

|              | 原子检查点（默认）                                                | 可存档交互（`interact: true`）                                                           |
| ------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 执行方式     | run loop 内 await handler                                         | park 为 pending 快照（`{kind:'plugin', name, data}`），settle 时调 handler               |
| 存档         | handler 在飞期间 `capture()`/`restore()` 抛 `E_COMMAND_IN_FLIGHT` | **挂起期间可正常存档**；存档内含交互名与 args                                            |
| 读档         | 不适用（原子命令不会跨越存档点）                                  | handler 以**同一 args 重放**；pluginData 先恢复、handler 后重跑（UI 需按 args 幂等重建） |
| 事件         | `command:before` / `command:after` 包住 handler                   | 同样发射，但在 settle 时包住 handler；abort 路径不发 `command:after`                     |
| handler 缺失 | 剧本继续（警告）                                                  | settle 时警告并跳过，运行继续                                                            |

交互模式的典型用途是小游戏、点击热点、QTE——一切"玩家操作后再继续"的阻塞点。共同规则：

- 解释器在调用 handler 前已把 `pc` 越过该指令；
- **handler 必须响应取消信号（红字条款）**：run loop 会 await handler 的 Promise，`stopInternal()` 又会等 run loop 结束。只 await 自有 deferred、不监听 `commandContext.signal` 的 handler 会让 `destroy()`/`stop()`/restore **永久挂起**。handler 必须在 `signal.onAbort(...)` 里清理 UI 并 resolve；实测案例见 `@rose/avg-plugins` 的 `game.quiz`。handler 派生的后台 Promise 应一律走 **`context.task(run)`**：task 的 signal 在命令 signal 中止时一并中止（stop/restore/destroy 会先取消运行 token），等待其自身 task 的 handler 在取消链上自动结算，不会挂死 run loop；
- handler 抛错会使整次运行失败（`runtime:error` + `start()` rejection）；
- 未注册的命令名只产生警告，剧本继续执行；
- `CommandContext` 提供 `signal`、`vars`（只读视图）、`setVar`、`services`、`stage`、`wait(ms)`、`task(run)`；结果经 `setVar` 提交，先提交状态再等待；
- 存档兼容：`pending.kind: 'plugin'` 是增量；旧 runtime 读到未知 pending kind 会警告并跳过（从 pc 继续）。

## 文本变换管线

插件通过 `context.textTransforms` 在台词进入 Presenter / 历史 / 存档**之前**改写 `DialogueLine`。典型用途是 `{var}` 插值、翻译查找、注音、敏感词过滤。两种形态：

- **`register(transformer)`（经典追加式）**：每个 transformer 收到"到目前为止的行"并返回新行，按注册顺序依次应用。
- **`cascade(transformer)`（洋葱式）**：transformer 通过 `next(line)` 包住**剩余管线**——可以在后续变换之前和之后各改一次，也可以不调 `next` 短路掉其后所有 transformer（例如"原文台词跳过全部变换"）。第一个注册的 cascade 是最外层；`register` 是 cascade 的糖（变换结果合法则交给 `next`）。

规则：

- transformer 必须同步且廉价（它在解释器指令内运行），重活应放进插件命令；
- 抛错只跳过该 transformer（后续 transformer 继续处理其输入行），错误经 host logger 以事件上下文记录，不中断运行；
- 返回非对象或 `text` 非字符串的结果会被忽略（保持输入行继续走管线）；跳过 `next()` 不算错误——短路是有意的表达力；
- 上下文提供 `sceneId`、`pc` 与只读 `vars`；
- `say:show` 事件、历史记录与存档中的文本都是变换后的文本。

## 舞台状态切片

插件的语义视觉状态（镜头角度、滤镜、天气层强度）可以进存档：

- `collectStageState?(): JsonValue | undefined` —— 存档时调用，返回值写入 `StageSnapshot.pluginStage[plugin.id]`；返回 `undefined` 则该插件不贡献切片，所有插件都为空时该键整体省略。
- `applyStageState?(data, { instant })` —— restore 时调用，时机在 **stage 快照应用与 `restoreSaveData` 之后、`load:after` 与 `story:start` 之前**；`instant` 目前恒为 true（恢复不播动画）。

规则：

- 切片必须是纯 JSON；按 setup 顺序逐插件应用，抛错只记日志并继续，未知 id 忽略；
- **新开一局的复位用 `context.onFreshRun(reset)`**（restore 永不触发，无需门控）：restore 也会发射 `story:start`，若仍用 `hooks.on('story:start')` 写复位，必须按 `payload.restore` 门控（`if (!payload.restore) reset()`），否则无条件复位会把你刚恢复出来的切片打回去；
- 视觉状态要用 JS 侧单一事实源（参考 camera 的 `commit()` 模式），不要从 DOM 样式反解析；
- 瞬态动画（闪光、震屏）不属于切片，只持久化"停机时依然成立"的状态。

## 可选服务与端口

**AssetLoader（可选端口）**：`AssetLoaderToken` 服务提供 `preload(assetIds, { onProgress })` 与 `unload(assetIds?)`，用于加载画面与场景预热。`@rose/web` 默认注入 `WebAssetLoader`（`@rose/assets-web`）；宿主可用 `assetLoader` 选项替换或传 `false` 关闭。核心从不要求预加载，使用方应 `tryGet(AssetLoaderToken)` 并优雅降级。

## 服务令牌

插件间通过 `context.services` 共享能力。令牌用 `Symbol.for` 创建，跨包/跨实例同名字符串解析到同一个 symbol。**公开令牌**（`@rose/plugin-sdk` 导出，形态稳定）：

| 令牌                   | 服务                                               |
| ---------------------- | -------------------------------------------------- |
| `SaveServiceToken`     | `SaveService`：槽位列表、save/load/remove/saveAuto |
| `SettingsServiceToken` | `SettingsService`：get/update/subscribe            |
| `HistoryServiceToken`  | `HistoryService`：list/clear/subscribe             |
| `DebugServiceToken`    | `DebugService`（仅显式启用 debug 插件时可用）      |

全仓令牌总目录见 `@rose/plugin-sdk` 的 `SERVICE_TOKEN_CATALOG`（`src/tokens.ts`），由 `packages/runtime/test/token-catalog.test.ts` 审计：每个 `createServiceToken` 调用点都必须入目录（新增令牌 = 加目录条目，与事件目录同一纪律）。

**`services.watch(token, listener)`**：注册监听后，服务可用时（`provide` 时刻）同步收到通知；注册时服务已存在则**立即**收到当前值。监听器必须同步廉价、不得在回调内再调本 registry；监听器抛错只记日志，不影响提供方。与 `tryGet` 的区别：`tryGet` 是一次性查找（提供方排在后面就永远拿不到 `undefined` 之后的值），`watch` 解决晚绑定。`watch` 的 disposer 同样自动注销。

**表现层令牌**（`@rose/presentation-dom` 导出，仅 DOM 宿主存在）：

| 令牌                | 服务                                                                                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LayerServiceToken` | 图层栈：内置 `bg/cg/chars/text/choices/ui/transition`（`get()`），可 `create()` 自定义层；另有只读 `scene` wrapper——bg/cg/chars 与 GL canvas 所在的视觉场景层、镜头效果的作用目标（不在 `get()` 命名层内） |
| `InputControlToken` | 临时禁用点击推进（模态框打开时）                                                                                                                                                                           |

依赖其他插件服务的插件：**硬依赖**（缺了就无法工作，如 `default-ui` 对 `LayerServiceToken`）用 `requires` 声明，宿主会保证提供者先启动、缺依赖时跳过并警告；**可选但希望排在提供者之后**的能力用 `requires: { optional: [...] }`；**纯可选降级**的能力用 `tryGet` / `watch`（参考 `default-ui`），因为宿主可能 `disableBuiltins` 或在无 DOM 的核心 runtime 中运行。

## 动态插件管理

`RuntimeFacade.installPlugin(plugin)` / `RuntimeFacade.uninstallPlugin(id, options?)` 支持运行期增删插件（mod 的内核面）。两者经与 start/restore/stop/destroy 相同的生命周期队列串行化，不会与运行状态迁移交错。

### install 语义

| 情形                                      | 行为                                                                                                                          |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| host 未 ready（setup 未完成）或已 destroy | 抛错                                                                                                                          |
| id 与既有插件（含已安装的）重复           | 抛错——与启动期一致，声明错误硬失败                                                                                            |
| `apiVersion` ≠ 1                          | 抛错——同启动期                                                                                                                |
| required 依赖缺失                         | **软跳过**：警告 + 返回 `{ ok:false, reason:'missing-deps', missing }`，不保留等待重试；依赖出现后**显式再次 install** 才激活 |
| `setup()` 抛错                            | 回滚已收集的全部副作用（effect 化保证零残留），错误 rethrow                                                                   |
| 成功                                      | 服务即时可用，emit `plugin:installed`                                                                                         |

被启动期或安装期跳过的插件**不会**因依赖后来出现而自动激活——显式安装是唯一激活路径。

### uninstall 语义

| 情形                              | 行为                                                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| id 未知                           | 返回 `{ ok:false, reason:'unknown-plugin' }`                                                                                |
| 原子命令在飞（`commandInFlight`） | 返回 `{ ok:false, reason:'command-in-flight' }`——在飞 handler 可能属于被卸载的插件                                          |
| 其他插件消费它提供的服务（默认）  | 返回 `{ ok:false, reason:'dependents-active', dependents }`——消费关系来自插件 setup 期间经 context 的 get/tryGet/watch 记账 |
| `cascade: true`                   | 传递闭包内的依赖方一并卸载（逆 setup 序，消费者先卸），结果 `cascaded` 列出                                                 |
| 卸载动作                          | cancel signal → join 在飞 task（5s 超时兜底）→ `teardown()` → 自动收集的 disposables 逆序 await → emit `plugin:uninstalled` |

配套语义：

- **挂起的 interact pending**：settle 时按 name 查 handler，缺失则警告并跳过（既有语义，运行不 stall）；
- **存档**：被卸载插件不再向新存档贡献 pluginData/pluginStage 切片（按 installed 插件聚合）；restore 时未安装插件的切片被忽略（既有「未知忽略」策略）；旧档不破坏；
- **注册残留**：经 context 注册的一切自动消失；经全局视图注册的残留会被警告点名。

## 稳定性承诺

- 上述事件名与 payload 形状、`Plugin`/`CommandContext` 字段、公开服务令牌的接口签名：**语义化版本内保持兼容**；新增字段为可选。
- `apiVersion` 机制：未来若契约破坏性变化，runtime 会升级 `SUPPORTED_PLUGIN_API_VERSION` 并拒绝旧声明，插件作者通过声明新 `apiVersion` 显式迁移。
- 存档兼容：`SaveRecordV1.schemaVersion` 与故事 `fingerprint` 的校验规则见 `docs/architecture.md`；`pluginData` 内各插件数据的版本管理是插件自己的责任。宿主级扩展字段 `SaveRecordV1.meta`（缩略图、章节名、备注等）由核心原样保留，解析端必须忽略未知字段。
