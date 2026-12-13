# tab-leader — 项目上下文

> 写给在本仓库工作的 AI agent 和贡献者。改代码前先读本节、需求文档 `spec/tab-leader.md` 和架构文档 `docs/architecture/overview.md`。

## 这是什么

面向社区的开源 npm 库：同一浏览器里同名的多个标签页只选一个 Leader 做事，Leader 关闭、崩溃、进入 bfcache 或被冻结后由其他标签页接手；没有 Web Locks 的旧浏览器依次降级到 localStorage 租约、各自运行（solo）。两层 API：`createTabLeader`（通用选主）、`createTabInterval`（跨标签页限频的定时任务）。

## 不可突破的边界

- **零运行时依赖**：`dependencies` 必须为空。新增运行时依赖先问仓库所有者。
- **无全局副作用**：模块顶层只有函数和常量；不读 `window`、不读写存储、不改全局对象（不给 `navigator.locks` 打补丁）。只有 `start()` 会碰浏览器 API。
- **产物 ES2017**：`dist/` 里不能出现 `?.`、`??`、对象展开／剩余、class 字段等更新的语法；`pnpm build` 会用 acorn 校验。
- **浏览器下限**：Chrome／Edge 80、Firefox 74、Safari 13.1、iOS 12.4，唯一来源是 `package.json` 的 browserslist。只做功能检测，不判断 UA。tsconfig `lib` 保持 `["ES2017", "DOM"]`；用到 browserslist 范围外的浏览器 API 时，eslint-plugin-compat 会报错，功能检测后有意使用的 API 要登记进它的 `settings.polyfills` 白名单并说明理由。
- **存储 key 和记录格式是公开契约**（`docs/adr/0003-*`）：改动属于破坏性变更。
- **不出现内部项目信息**：仓库的文件、提交信息、git 历史里都不能有任何内部项目名、业务字段、内部环境、内部路径。首个使用方一律称「首个接入方」。提交前跑 `pnpm check:terms`，敏感词表在仓库外，不要把词表内容写进仓库。
- **不复制其他库的代码**，只借鉴思路，借鉴来源记在 `docs/architecture/overview.md` 第 7 节。

## 先问再做

创建 GitHub 远端仓库、直推 `main`、强推（`--force`）或推 tag、`npm publish`、打 `latest` 标签、重写 git 历史、改公开 API 或存储格式、新增运行时依赖（`autopilot` 下允许自动推送普通功能分支并开 PR）。

## 命令

```bash
pnpm install
pnpm lint            # ESLint + Prettier 检查
pnpm test            # 单测（vitest）
pnpm test:browser    # 真实浏览器（Playwright：Chromium、Firefox、WebKit）
pnpm typecheck
pnpm build           # 构建 + 产物语法与体积检查
pnpm demo            # 构建后打开示例页 http://127.0.0.1:4789/demo/
pnpm verify:consumers  # 打包后在临时的 Vite 5 + legacy、Nuxt 3.11 工程里验证，并报告体积（需联网）
pnpm check:terms     # 内部敏感词扫描（加 --history 扫全部历史）
```

首次跑 `pnpm test:browser` 前要下载浏览器：`pnpm exec playwright install chromium firefox webkit`。

## 文档事实源

| 内容 | 位置 |
|---|---|
| 做什么、验收标准、行为规则（R*、I*） | `spec/tab-leader.md` |
| 为什么这样设计、设计来源 | `docs/architecture/overview.md` |
| 选型调研（为什么不用现有库） | `docs/research/selection.md` |
| 浏览器兼容与实测证据 | `docs/compatibility.md` |
| API 参考、场景示例 | `docs/guide/` |
| 版本与发布 | `docs/release.md` |
| 架构决策（含工具链选型 ADR-0005） | `docs/adr/` |
| 实现计划与任务 | `tasks/tab-leader/` |

同一件事只在一处写全，其他地方链接过去。公开 API 变化时同步更新需求文档、API 参考和两版 README。

## 语言

源码、标识符、代码注释用英文；需求、计划、`docs/`、CHANGELOG、提交信息用中文；README 中英两版（`README.md` 中文为默认，`README.en.md` 英文，内容保持一致）。

