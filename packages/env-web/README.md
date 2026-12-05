# @rose/env-web

`EnvPort` 端口的浏览器实现：报告视口尺寸并监听 resize / visibility 变化，检测首次用户手势（用于音频解锁），并转发 `prefers-reduced-motion` 偏好。

## 用法

```ts
import { WebEnv } from '@rose/env-web';

const env = new WebEnv(root); // root 为挂载容器；舞台缩放基于 env.viewport() 计算
```
