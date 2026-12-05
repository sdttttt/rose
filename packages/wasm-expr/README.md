# @rose/wasm-expr

基于 Rust（`rust/` 子目录）的表达式求值引擎：通过 `@rose/wasm-web` 桥加载 `expr.wasm`，实现 `@rose/runtime` 的 `ExprEngine` 接口。Rust 实现与 JS 求值器语义对齐，并有 parity 测试保证一致。

## 用法

```ts
import wasmUrl from '@rose/wasm-expr/wasm/expr.wasm?url';
import { createWasmExprEngine } from '@rose/wasm-expr';

const exprEngine = await createWasmExprEngine({ kind: 'url', url: wasmUrl });
// 注入：createWebRuntime({ exprEngine }) 或 createRuntime({ exprEngine })
// 加载失败时回退内置 JS 求值器（demo 即此策略）
```

## 要点

- `wasm/expr.wasm` 产物已提交，无需 Rust 工具链即可使用；重新构建用 `bun run build:wasm`。
- 基准结论：微型表达式求值下 WASM 全面慢于 JS（边界序列化开销主导），仅在重计算场景有价值。
