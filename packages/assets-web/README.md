# @rose/assets-web

`AssetSource` 端口的浏览器实现：按清单把资源 id 解析为 URL。

## 规则

- 绝对 URL、协议相对 URL、`data:` URL 与根相对路径原样返回；相对路径与可选 `baseUrl` 拼接。
- 未知 id 返回空字符串，调用方可据此使用占位内容。

## 用法

```ts
import { WebAssets } from '@rose/assets-web';

const assets = new WebAssets({ manifest: story.assets }); // 清单来自编译产物
assets.url('desert-night'); // -> "assets/images/desert-night.svg"
```
