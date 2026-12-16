# Capability Map: tab-leader

> 状态：**已批准（仓库所有者，2026-11-13）**

## 目标

做一个开源、零运行时依赖的 npm 库 `tab-leader`：同一浏览器里同名的多个标签页只选一个 Leader 做事，Leader 关闭、崩溃、进入前进／后退缓存或被浏览器冻结后由其他标签页接手；没有 Web Locks 的旧浏览器（下限 Chrome／Edge 80、Firefox 74、Safari 13.1、iOS 12.4）依次降级到 localStorage 租约、各自运行。面向社区，首个接入方是一个业务系统的 PC 站和 H5 站。

<!-- 这一段是 Proposal 审查的目标指纹底本（`spec-digest.py` 计算）。
     改写目标会让已发布的 Proposal 被判为过期，所以改了先人工审阅；追加模块不需要改这里。
     标题必须是 `## 目标`（或 `## Goal`）—— 指纹脚本按标题定位这一节。 -->

## 模块

| Module id | Responsibility | Depends on |
|---|---|---|
| tab-leader | 两层 API：通用选主 `createTabLeader`（Web Locks → 租约 → solo、停摆接管、失去 Leader 通知）和跨标签页限频的定时任务 `createTabInterval`；含工程、构建产物、单测与真实浏览器测试、示例页、文档与打包验证。 | — |
| interval-can-run | createTabInterval 新增可选的执行前跳过钩子 canRun：返回 false 时本轮不读写运行记录、不执行任务，固定 1 秒后重试；随 0.2.0 发布。 | tab-leader |
| request-leadership | createTabLeader 新增公开方法 requestLeadership()：非 Leader 主动抢主（locks 档 steal 抢锁、lease 档覆盖租约，旧 Leader 让出并收到 onFollower）；文档补「快速接管」推荐参数与节流说明；随 0.3.0 发布。 | tab-leader |
| interval-freeze-release | （已于 0.5.0 撤回）定时任务可选在原生冻结时释放 Web Lock，恢复后重新排队 | tab-leader |

0.4.0 曾沿用 `interval-freeze-release` 模块纳入受控预约与等待页撤队；0.5.0 已将实验性 `atomicReservation` 与 `releaseOnFreeze` 一并从主包撤回，公开契约回归 `tab-leader`、`interval-can-run`、`request-leadership`，[模块 Spec](interval-freeze-release.md) 仅作历史归档保留。

Build order: tab-leader → interval-can-run → request-leadership → interval-freeze-release

<!-- Spec Guard 按严格串行推进。为兼容上游格式，逗号分组会按左到右顺序展开为单模块步骤，不代表并行授权。 -->

<!-- 为什么只有一个模块：上层 createTabInterval 只是下层的薄封装，单独拆模块的话两份 Spec 要来回引用同一套状态机和存储 key，
     而且两层要在同一个包、同一个版本里发布，不能分开交付。 -->

---

## 审阅记录

<!-- 第一次审能力图时的自查清单：勾不勾都行，spec-guard 的工具不读也不校验这一节；能力图是否批准以对话里用户的答复为准。 -->

- [x] 模块边界确认（砍掉或替换一个模块，不需要重写其他模块的需求）
- [x] 依赖方向单向无环（互相依赖 = 它们本来就是一个模块）
- [x] module id 已定稿（kebab-case，之后绝不改名 —— 同一个 id 同时是
      `spec/<id>.md`、`tasks/<id>/`、`.agent/state.json` 的 `activeModule` 和 Proposal 中的模块名，
      已发布的 Proposal 改不动）
- [x] 构建顺序符合依赖拓扑

审阅人：仓库所有者（对话中明确批准）
日期：2026-11-13

## 变更记录

- 2026-11-19：新增模块 `interval-can-run`（依赖 `tab-leader`，Build order 排在其后）。原因：首个接入方实测发现接手的 Leader 会按旧身份执行一次，需要执行前跳过的能力。来源：首个接入方经会话间信箱提出，仓库所有者在对话中批准
- 2026-11-24：新增模块 `request-leadership`（依赖 `tab-leader`，Build order 排在最后）。原因：首个接入方要在多标签页共用一条连接的场景里让前台标签页主动成为 Leader，并需要快速接管的参数说明。来源：首个接入方经会话间信箱提出，仓库所有者在对话中批准
