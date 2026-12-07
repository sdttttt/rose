# 贡献指南

## 提交规范

所有提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/)，便于自动生成 changelog。

### 格式

```text
<type>(<scope>): <subject>

<body>

<footer>
```

- `type`：必填，取值见下表。
- `scope`：可选，建议填写受影响的包或模块；省略时表示跨包 / 一般性改动。
- `subject`：必填，简短描述做了什么；建议使用英文祈使句，中文也可以，但同一仓库尽量统一；结尾不加句号。
- `body`：可选，说明为什么改、改了什么；每行尽量不超过 100 字符。
- `footer`：可选，放 `BREAKING CHANGE:`、`Refs:`、`Closes:` 等说明。

### 类型

| type       | 用途                             |
| ---------- | -------------------------------- |
| `feat`     | 新功能                           |
| `fix`      | 修复 bug                         |
| `docs`     | 文档或注释                       |
| `test`     | 测试相关                         |
| `refactor` | 不改变行为的重构                 |
| `perf`     | 性能优化                         |
| `build`    | 构建系统或依赖调整               |
| `ci`       | CI 配置                          |
| `chore`    | 杂项维护（如依赖升级、配置调整） |
| `style`    | 仅格式调整                       |
| `revert`   | 回滚提交                         |

### 作用域

只允许以下 `scope`（小写）：

```text
plugin-sdk  runtime  presentation-dom  presentation-gl  bootstrap-web
cli  assets-web  audio-web  clock-web  env-web  storage-web  wasm-web
demo  desktop  docs  deps  repo
```

- 涉及多个包或仓库级改动时使用 `repo`。
- 依赖升级使用 `chore(deps): ...`。
- 文档改动可使用 `docs(repo): ...` 或带具体包名。

### 示例

```text
feat(runtime): add conditional choice options
fix(presentation-dom): finish typing before advancing
test(runtime): cover save restoration
docs(repo): document commit conventions
chore(deps): upgrade vitest
refactor(plugin-sdk): simplify service tokens
```

破坏性变更：

```text
feat(plugin-sdk)!: rename presentation token

BREAKING CHANGE: LayerServiceToken was renamed.
```

应避免的消息：

```text
update code
fixed bug.
feature(runtime): add thing
feat(unknown): add thing
```

### 校验

- `bun install` 会执行 `prepare`，把 `core.hooksPath` 指向 `.githooks`。
- 也可以手动执行 `bun run hooks:install`。
- 提交时会运行 `commitlint`，不符合规范会被拒绝。
- 不要使用 `git commit --no-verify` 绕过校验。
- 手动检查某段提交：

```bash
bunx commitlint --from HEAD~5 --to HEAD
```

### 与 changelog 的关系

`type` 决定 changelog 分区，`scope` 用于分组，`!` 和 `BREAKING CHANGE:` 用于标记破坏性变更。该格式可直接配合 `git-cliff`、`conventional-changelog`、`semantic-release` 等工具使用。

历史提交不追溯修改；从本规范生效后开始执行。
