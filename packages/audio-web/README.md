# @rose/audio-web

`AudioBackend` 端口的 `HTMLMediaElement` 实现。

## 特性

- 双 BGM 元素支持交叉淡化；音量为 master × 总线 × 本地三级相乘。
- 浏览器要求首次用户手势后才能出声：`unlock()` 之前的播放请求会自动排队。
- 通道：BGM / SE / voice；快照（`AudioSnapshot`）可随存档保存 BGM 位置。

## 用法

```ts
import { HtmlAudioBackend } from '@rose/audio-web';

const audio = new HtmlAudioBackend({ assets, clock });
```

## 约束

V1 仅使用 `HTMLMediaElement`，不引入 Web Audio API。
