# @rose/cli

`rose` — 通过配置文件生成完整可玩游戏的 CLI。一个"游戏项目"就是一个目录：

```text
my-game/
  game.json            # 项目清单（rose-game/1）：标题、角色、主题、标题画面、资源
  story/scenes/*.json  # 场景：每份文件是一个 SourceCommand 数组（与 demo 场景同格式）
  assets/images/…      # 背景等图片素材
  assets/audio/…       # BGM / SE 音频素材
```

不需要手写任何入口代码：CLI 读取清单与场景、在内存里生成页面入口（虚拟模块）、
复用 `@rose/bootstrap-web` 与 `@rose/presentation-dom` 组装运行时，并直接产出可部署的
静态站点。

## 命令

```bash
rose check <dir>                  # 校验项目：清单、场景、资源存在性、剧本编译
rose dev <dir> [--port N]         # 开发服务器（清单/场景/素材变更自动整页刷新）
rose build <dir> [--out-dir DIR]  # 构建静态站点，默认输出 <dir>/dist
rose build <dir> --desktop        # 构建后额外导出桌面应用（Tauri 2）到 <dir>/dist-desktop
rose new <dir> [--title TITLE]    # 在空目录创建脚手架（含占位背景与音频，零素材起步）
```

`<dir>` 缺省为当前目录。在仓库内可通过根目录脚本运行：`bun run rose -- check <dir>`。

### 桌面导出（--desktop）

`--desktop` 在静态站点构建成功后，把 `apps/desktop/src-tauri` 的 Tauri 2 壳模板复制到
`<dir>/.rose-desktop/`，按清单改写应用名 / 标识符 / 版本 / 窗口标题（`tauri.conf.json`），
调用仓库内安装的 `@tauri-apps/cli` 执行 `tauri build`，并把产物收集到 `<dir>/dist-desktop/`。

- **前置条件**：完整仓库 checkout、Rust stable 工具链（<https://rustup.rs>；macOS 需 Xcode
  Command Line Tools，Windows 需 MSVC Build Tools）、仓库内 `bun install`。
- **产物**：macOS 出 `.app` 与 `.dmg`（arm64），Windows 出 NSIS 安装器（`*-setup.exe`）。
  首次导出需编译约 400 个 crate（数分钟）；`.rose-desktop/` 保留 target 目录，重复导出增量提速。
- **签名**：V1 产物未签名——macOS 首次运行需右键打开或 `xattr -cr <app>`，Windows 会触发
  SmartScreen 提示。
- **应用名**：进入安装包文件名的 `productName` 会转为 ASCII slug（CJK 标题回退到 `id` 的
  slug）；窗口标题保留清单 `title` 原文。
- **已知抖动**：macOS 的 dmg 打包偶发 `hdiutil … 资源忙`（上一次的镜像卷未被弹出）。
  用 `ls /Volumes/` 找到残留卷并 `hdiutil detach <卷> -force` 后重试即可。

## game.json（rose-game/1）

| 字段                       | 说明                                                                          |
| -------------------------- | ----------------------------------------------------------------------------- |
| `id` / `version` / `title` | 故事标识与标题；`id` 同时决定默认存档数据库名                                 |
| `entry`                    | 入口场景 id（即场景文件名去 `.json`）                                         |
| `design`                   | 舞台设计分辨率，缺省 1920×1080                                                |
| `characters`               | 角色（`say` 的 `speaker` 必须已声明）                                         |
| `variables`                | 初始故事变量                                                                  |
| `assets`                   | 显式资源清单，路径相对 `assets/` 目录；**缺省时自动扫描** `images/`、`audio/` |
| `theme`                    | 主题 token 覆盖（`ThemeTokens` 键值）                                         |
| `titleScreen`              | 标题画面文案；`false` 表示跳过标题直接开始                                    |
| `expr`                     | `"wasm"` 使用内置 Rust 表达式引擎（失败回退 JS），默认 `"js"`                 |
| `storage`                  | `databaseName` 覆盖存档数据库名（默认 `rose-<id>`）                           |
| `story.scenesDir`          | 场景目录，默认 `story/scenes`                                                 |

场景文件支持两种形态：`SourceCommand[]` 数组，或 `{ "title": "场景名", "commands": [...] }`。
场景 id 取自文件名（`^[A-Za-z0-9][A-Za-z0-9_-]*$`）。

## 实现要点

- 清单（rose-game/1）只属于宿主/工具层，由 CLI 拼装为 `StorySource` 后交给
  `@rose/runtime` 的编译器；编译层与 IR 不感知清单存在。
- `rose check` / `rose dev` / `rose build` 共用同一装载与编译管线，错误统一输出
  （文件 · 命令序号 · op · 字段路径）。
- 生成产物与源码消费方式与仓库一致：Vite alias 直接指向各包 `src/`，
  `wasm/expr.wasm` 通过 `@rose/wasm-expr` 的导出注入。
- 存档兼容性由故事 `fingerprint` 保证；自动扫描的资源清单按键名排序，指纹稳定。

## 打包为独立二进制

```bash
bun run build:cli                 # 产物：packages/cli/dist/rose（当前平台）
bun run build:cli -- --target bun-linux-x64   # 交叉编译（bun <target> 三元组）
```

二进制能力边界（由 bun `--compile` 的限制决定）：

| 命令                                      | 能力                                                                                                                                      |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `rose version` / `help` / `new` / `check` | **完全独立**：编译器已打包进二进制，任意机器可用                                                                                          |
| `rose dev` / `rose build`                 | 需要可解析的 vite：二进制放在仓库（或任何含 `node_modules/vite` 的环境）内运行时自动委托 `bun` 子进程执行源码 CLI；脱离环境时报出明确指引 |
| `rose build --desktop`                    | 额外需要完整 checkout + Rust stable + 仓库内 `bun install`（壳模板与 `@tauri-apps/cli` 均来自仓库）                                       |

原因：vite 依赖 rolldown 的原生 `.node` 绑定，bun `--compile` 无法将其嵌入
二进制，而编译产物内的裸模块解析也不回退磁盘，因此 vite 只能在源码环境中
运行。版本号在构建时通过 `--define process.ROSE_VERSION` 注入。
