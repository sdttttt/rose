# @rose/runtime

无宿主核心：剧本编译器、扁平 IR、解释器与插件内核，附四个内置插件（settings / audio / save / history）。不接触浏览器全局对象。

## 主要导出

- `defineStory()`：类型化剧本创作入口；`compileStory()` / `checkStory()`：编译与诊断（`Diagnostic` 带 sceneId 与路径，可直接用于工具链）。
- `createRuntime({ story, ports, plugins, exprEngine, ... })`：创建运行时。`Runtime.start()` 的 Promise 在运行结束（finished / stopped / error）时 resolve，UI 侧不要 await。
- `ExecutionState` 保持可 JSON 序列化；启动 / 读档 / 停止统一使用 `CancellationToken`。
- 内置插件：settings（order 10）、audio（20）、save（30）、history（40）。

## 测试工具

`@rose/runtime/testing` 导出 `FakeClock`、`FakeAudio`、`MemoryStorage` 等测试 fakes 与 `createTestHarness()`。
