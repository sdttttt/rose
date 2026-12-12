# @rose/avg-plugins

可选 AVG 功能插件集。所有插件**只依赖公开契约**（`PluginContext`、命令、文本变换、事件、服务令牌），不触碰任何核心内部模块——这个包同时也是核心架构扩展能力的压力测试。

## 用法

按需挑选，显式注册：

```ts
import { createWebRuntime } from '@rose/web';
import {
  createVarsExtrasPlugin,
  createSeenTrackerPlugin,
  createAutoVoicePlugin,
  createCameraPlugin,
  createScreenEffectsPlugin,
  createCinematicPlugin,
  createMinigameSlotPlugin,
} from '@rose/avg-plugins';

const runtime = createWebRuntime({
  root,
  story,
  plugins: [
    createVarsExtrasPlugin(),
    createSeenTrackerPlugin(),
    createAutoVoicePlugin({ voiced: { alice: 'voice/alice/{id}.ogg' } }),
    createCameraPlugin(),
    createScreenEffectsPlugin(),
    createCinematicPlugin({ scenes: ['op-dream'] }),
    createMinigameSlotPlugin(),
  ],
});
```

表现层插件（camera / screen-effects / cinematic / minigame-slot）依赖 `LayerServiceToken`，因此只能在 `@rose/web`（或自行注入该服务的宿主）中使用。vars-extras 附带 `VARS_EXTRAS_COMMAND_METADATA`，可传给 `compileStory({ commandMetadata })` 做编译期 args 校验。

## 插件一览

### vars-extras（runtime 域）

| 命令          | 参数                 | 说明                                                                      |
| ------------- | -------------------- | ------------------------------------------------------------------------- |
| `vars.random` | `{ min, max, into }` | 闭区间随机整数存入变量。**立即落库**：抽签结果即刻进入 vars，读档重放稳定 |
| `vars.add`    | `{ name, amount }`   | 数字累加；缺失/非数值基底按 0 处理                                        |
| `vars.toggle` | `{ name }`           | 布尔翻转（缺失读作 false）                                                |
| `vars.copy`   | `{ from, to }`       | 复制变量；源缺失写 null                                                   |

限制：命令 args 是纯 JSON，**不能引用运行时表达式**——动态组合需剧本先用 `set` 中转。

### seen-tracker（runtime 域）

监听 `say:show`（speaker+text 内容键）与 `choice:select`（选项 id），维护已读集合并随存档同步（pluginData）。经 `SeenServiceToken` 提供 `isLineSeen` / `isChoiceSeen` / `stats()`。

限制：runtime 的 skip 模式**尚未**消费既读数据（核心侧 TODO）；本插件只负责数据层。内容键意味着不同位置的相同台词合并为一条。

### auto-voice（runtime 域）

文本变换驱动的语音自动挂载：`voiced`（说话人 → 模板）优先于 `template`（共享回退），`{id}` 是按说话人计数、`{speaker}` 是说话人 id。**剧本显式 voice 永远优先**，且不消耗计数。新开一轮运行计数器重置，读档保留。

### camera（表现层）

`camera.shake / zoom / pan / reset`：对图层栈的 **scene wrapper**（bg/cg/chars + GL canvas；文本、选项、UI 在其外，不随镜头缩放）做 CSS transform 补间（presentation-core `animate` 驱动）。变换在舞台设计坐标系（1920×1080）内，与视口适配因子 `--lp-scale` 正交——适配缩放由 `.lp-stage` 的样式表 transform 承担，相机不得把它乘进去（会双重缩放）。并发效果**按替换组合**：新效果中止旧补间（插件本地 token，真正取消帧循环）从当前机位出发。镜头状态是表现态，不入档；`load:after`/`story:start` 时瞬时回正。`camera.zoom` 可带 `x`/`y`（相对画面中心的设计 px）聚焦，变焦后该点居中；`camera.pan` 的 `dx`/`dy` 是画面移动量（设计 px，正值右/下）。附带 `CAMERA_COMMAND_METADATA`，可传给 `compileStory({ commandMetadata })` 做编译期 args 校验。

### screen-effects（表现层）

`fx.flash / tint / clear`：专用 `avg-fx` 图层（z 65，位于 transition 之下，`pointer-events: none`），全屏 fade 仍能盖住特效。teardown 时 `track()` 移除图层。

### cinematic（表现层）

`createCinematicPlugin({ scenes })`：进入指定场景隐藏 UI/choices 图层，退出恢复；destroy 时强制恢复。附带 `input.disable / input.enable` 命令（走 `InputControlToken` 总闸）。

### minigame-slot（表现层，交互阻塞点）

`game.quiz { question, options, into }`：在交互图层渲染问题卡片，**handler 挂起直到玩家选择**，答案写入变量。

**已知代价（有意的架构实验结论）**：

- quiz 显示期间 `capture()`/`restore()` 抛 `E_COMMAND_IN_FLIGHT`——检查点保护防止撕裂存档，代价是小游戏期间不能存档。原生的"插件自定义 pending"才能解除此限制；
- quiz UI 不属于任何快照，浏览器刷新会丢失（之前的存档仍有效）；
- **handler 必须监听 `commandContext.signal`**——run loop 会 await handler Promise，无视 signal 的 handler 会让 `destroy()` 永远挂起（本包的 quiz 用 `onAbort` 自我释放，这是所有交互类命令的必修课）。

---

## 架构压测报告

以下发现按严重度排序，全部在实现本包时实际撞到：

### 🔴 H1：无视 signal 的命令 handler 会永久卡死 destroy()

run loop `await handler(...)`，`stopInternal()` 又 await run loop。`CancellationToken` 是协作式取消——signal abort 后，**不检查 signal 的 handler Promise 仍然悬着**，destroy 就永远不结束。实验：一个 `new Promise(resolve => setTimeout(resolve, Infinity))` 形态的 quiz handler 使 destroy 超时，signal.aborted 确实已为 true。

**建议**：① `docs/plugin-contract.md` 已须补充"命令 handler 必须响应 signal"的红字条款；② 长期可考虑 stopInternal 给 runPromise 加超时降级（破坏性低，但语义变复杂）。

### 🟡 M1：插件服务在 `runtime.ready` 之前不存在

`createTestHarness`/`createWebRuntime` 同步返回，但插件 setup 是异步排队。任何在 ready 前调用 `services.get(...)` 的代码直接抛错。`tryGet` + 等待 ready 是消费方的义务——契约文档已写，但值得一个更显式的 API（如 `runtime.whenReady()` 返回类型化的服务句柄）。

### 🟡 M2：命令拿不到表达式求值器

`CommandContext.vars` 是纯 JSON 视图，args 也是。任何想做"字符串插值/数值计算"的命令只能自带求值器或要求剧本先 `set` 中转。这印证了 P2 评估："call 传参 + 命令表达式注入"是作者侧最疼的缺口。

### 🟡 M3：FakeClock 补间需要成对 advance+flushFrames，且必须在 run 在飞时泵

测试基础设施的坑：只 `flushFrames()` 不 `advance()` 时 tween 的 `raw` 恒为 0；先 await start() 再泵则死锁（run loop 被动画阻塞，测试拿不到执行权）。avg-plugins 的 `startWithPump` 模式应沉淀进 `@rose/runtime/testing`。

### 🟢 L1：InputControlToken 是粗粒度总闸

只有 `setEnabled(bool)`，无法表达"屏蔽推进但保留 UI 点击"。cinematic 与 minigame 同用时最后写入者赢。未来可细化为 capability 集合。

### 🟢 L2：say:show 没有 pc

seen-tracker 只能做内容键（speaker+text），无法做位置键。当前取舍合理（同台词合并符合快进语义），但如果未来要精确复刻 Ren'Py 的既读回放，事件 payload 需要加 `pc`。

### ✅ 验证通过的架构承诺

- 命令检查点语义（E_COMMAND_IN_FLIGHT）在真实交互阻塞下表现正确：quiz 期间拒绝存档、结算后恢复、destroy 正常取消（配合 signal 纪律）；
- 文本变换管线在 say 进入 Pending 前生效，auto-voice 的 voice 与剧本 voice 行为完全一致（runtime 播放/停止路径无差别）；
- pluginData 存档同步对 seen-tracker 透明成立：读档即恢复该存档的既读集合，互不污染；
- `LayerStack.create()` + `track()` 的图层生命周期完全自洽（teardown 后 `layers.get` 抛错验证）；
- 事件 payload 类型化重载让 7 个插件的 hook 订阅全程零类型断言（除测试桩）。
