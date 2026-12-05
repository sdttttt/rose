# @rose/plugin-sdk

宿主无关的契约层：定义端口接口、Plugin / Service / Command / Hook 类型、存档快照（`SaveRecordV1`）、JSON 工具与 WASM 桥接口。

## 主要导出

- 端口接口：`Clock`、`EnvPort`、`StorageAdapter`、`AudioBackend`、`AssetSource`、`StagePort` / `PresenterPort`、`WasmBridge`。
- 插件体系：`Plugin`、`PluginContext`、服务注册表与 `ServiceToken`、命令与钩子类型。
- 存档模型：`SaveRecordV1` 与插件数据约定；`collectSaveData()` / `restoreSaveData()`。
- 工具：`JsonValue` 类型与 JSON 工具函数。

## 约束

- 本包不引入 DOM 类型库，禁止使用浏览器全局对象（由 `tsconfig.core.json` 保证）。
- 它是依赖方向的最左端：所有其他包都依赖它，它不依赖任何包。
