# @rose/clock-web

`Clock` 端口的浏览器实现：优先使用 `performance.now()`（回退 `Date.now`），动画帧优先走 `requestAnimationFrame`，对无视觉宿主保留定时器兜底。

## 用法

```ts
import { WebClock } from '@rose/clock-web';

const clock = new WebClock(); // 传入 createWebRuntime({ clock }) 或 createRuntime({ ports: { clock } })
```

驱动 Web 侧所有 JS 补间动画（不使用 WAAPI / CSS animation）。
