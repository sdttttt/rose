# @rose/wasm-web

`WasmBridge` 端口的浏览器实现：加载并调用 WASM 模块。

## 特性

- 支持三种来源：URL、原始字节、已编译模块（`WasmSource`）。
- 对导出 JSON ABI 约定（`rose_alloc` / `rose_free` / `rose_eval` / `memory`）的模块，自动完成线性内存边界的 JSON 编解码；其他模块按原始 payload 直接调用。

## 用法

```ts
import { createWebWasmBridge } from '@rose/wasm-web';

const bridge = createWebWasmBridge({ kind: 'url', url: wasmUrl });
```
