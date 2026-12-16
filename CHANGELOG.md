# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。0.x 期间次版本号可能包含破坏性变更，会在对应版本下单独标出，见[发布策略](docs/release.md)。

## [0.5.0] - 2026-12-16

试用版，发布至 npm `next` 标签，不移动 `latest`。

### 破坏性变更（移除）

- 撤回 0.4.0 引入的实验性 `atomicReservation`、`AtomicTabInterval`、`releaseKnownUnsent`、`run(claimToken)` 以及保留选项 `releaseOnFreeze`（含 `AbortController` 等待页撤队与 `TabLeaderLockManager.request` 的 `signal` 参数），回归简洁的 `createTabLeader` + `createTabInterval` 双层公开 API；运行时不再使用 `indexedDB` 或 `AbortController`。严格去重由业务服务端幂等保障；未启用上述实验选项的接入方完全向后兼容。

### 修正

- `createTabLeader` / 状态机：在 `lose()`、`degrade()`、`suspend()`、`relinquish()`、`destroy()` 中先完成代次递增、驱动离开、状态迁移与事件监听清理，再触发 `onFollower`；`later()` 增加 `destroyed` 守卫，非法计时参数回退默认值。
- `createTabInterval`：对非正或非有限 `interval` 抛出 `RangeError`；异步用户回调后补充代次与 Leader 身份守卫；优先处理时钟回拨并用内存记录兜底 `localStorage` 写失败场景。
- `locks` / `lease` 驱动：`locks` 离场仅清除属于自身 `tabId` 的 `:alive` 记录；`lease` 消除 `stale` 续期双写、防止降级或销毁后残余定时器泄漏，并响应 `localStorage.clear()`（`storage` 事件 `key === null`）。

### 维护

- 构建与质检加固：`tsdown` 改为 `platform: 'neutral'` 消除 CJS 警告，修正 `package.json` 顶层 `types` 指向，加固产物校验、内部术语脱敏检查、示例服务与多消费端（Vite 5 legacy、Node CJS `.cts`、Nuxt 3.11 SSR）验证脚本，并优化 CI 与 npm OIDC 发布流水线。

## [0.4.1] - 2026-12-12

试用版，发布至 npm `next` 标签，不移动 `latest`。运行时代码与公开契约相对 0.4.0 无变更。

### 维护

- 收口 0.4.0 测试门禁与文档台账，启用 GitHub Actions npm OIDC Trusted Publishing 发布流程与构建来源证明（Provenance）。

## [0.4.0] - 2026-12-07

试用版，已发布至 npm `next` 标签，不移动 `latest`。

### 新增

- `createTabInterval` 的 `releaseOnFreeze` 当前为保留选项；在所有同名页面持续参与预约无法验证时，不因冻结提前让锁。普通关页仍可按原规则接棒；不承诺冻结后固定时间内接管。
- 新增默认关闭的受控原子预约接口及未发送证明释放方法。契约已确认并随 0.4.0 提供；旧页任意混开可能重复，按决定单独记待修。

## [0.3.1] - 2026-12-01

### 修正

- 所有标签页都在后台、计时器被强力节流（约每分钟执行一次）时：`lease` 档原来可能一直选不出 Leader（租约确认被推迟到租约过期之后），现在确认或续期晚于过期、但租约仍是自己的（没被别的标签页覆盖）就续写并当选／保持；`locks` 档 `createTabInterval` 原来可能在同一 `interval` 内由两个标签页各运行一次，现在抢锁接手的新 Leader 先等 1 秒再检查是否到期，这 1 秒内 `check()`、切回前台也不运行。公开 API、存储 key 与记录格式不变。Chrome 158 实测见兼容性文档 3.3 节。

- 所有标签页都在后台、电池供电时：`lease` 档在上一条修复后仍可能 3～4 分钟没有 Leader。原因是所有标签页每分钟同一刻醒、先后不定，先醒的标签页把别人还没来得及续期或确认的过期租约覆盖掉。现在定时参选被节流推迟时，别人在本次定时本该运行之后才过期的租约先不覆盖，下一次定时仍未续期再覆盖；Chrome 158 电池供电三轮实测最长 0、0、60 秒没有 Leader。代价：Leader 真被冻结或崩溃、而所有标签页都在后台时，接管晚约 1 分钟；前台不受影响。公开 API、存储 key 与记录格式不变。

- 文档：API 参考「快速接管」一节原说法「后台超过 5 分钟才强力节流」「所有标签页都在后台时可能每分钟换一次 Leader」与实测不符，按 Chrome 158 实测改正：强力节流约 60 秒就开始；所有标签页都在后台时，`lease` 档可能长时间没有 Leader，`locks` 档约每分钟换一次 Leader；实测记录见兼容性文档 3.3 节。

## [0.3.0] - 2026-11-25

试用版，发布到 npm `next` 标签，不移动 `latest`。没有破坏性变更：不调用新方法、不改时长参数时行为与 0.2.0 完全一致。这次改了选主逻辑，发布前要走完 V1～V5（见[发布策略](docs/release.md)）。

### 新增

- `createTabLeader` 返回的对象新增 `requestLeadership()`：本标签页不是 Leader 时主动抢主，Web Locks 档抢锁、租约档覆盖租约，原 Leader 让出并收到 `onFollower`。结果是异步的；已是 Leader、solo 档、`start()` 之前、bfcache 暂停期间、`destroy()` 之后调用无效。推荐在 `visibilitychange` 变为 `visible` 时调用，不要在 `focus` 里无条件调用。原 Leader 正被系统暂停时，恢复后、让出前可能与新 Leader 短暂同时存在。`createTabInterval` 没有这个方法。
- API 参考新增「快速接管」一节：经旧版本浏览器实测的推荐时长参数（`leaseTtl` 6000、`leaseRenewInterval` 2000、`aliveInterval` 2000、`stallTimeout` 6000）、参数下限和尚未验证的风险。默认值不变。
- 示例页新增 `requestLeadership()` 按钮；兼容性文档的手动实测清单新增抢主一步。

### 修正

- 示例页在 `onFollower` 里刷新显示时仍读到 `isLeader` 为 `true`，原 Leader 页面会一直显示「Leader」；改为让出完成后再刷新显示。只改示例页，库的行为不变。

## [0.2.0] - 2026-11-19

试用版，发布到 npm `next` 标签，不移动 `latest`。没有破坏性变更：不传新参数时行为与 0.1.0 完全一致。

### 新增

- `createTabInterval` 新增可选参数 `canRun: () => boolean`：每次检查时、读上次运行记录之前调用，只有返回 `false` 才跳过；跳过时本轮不读写运行记录、不调用 `key` 和 `run`，固定 1 秒后再检查，条件恢复后按原规则补上。适合「本页身份与共享身份不一致时先不运行」这类场景。`canRun` 抛错按 `true` 处理，与 `key` 抛错时不运行相反。

## [0.1.0] - 2026-11-14

首个试用版，发布到 npm `next` 标签。

### 新增

- `createTabLeader`：同名标签页之间选一个 Leader；Web Locks → localStorage 租约 → 各自运行（solo）逐层降级；Leader 关闭、崩溃、进入 bfcache 或被冻结后由其他标签页接手；`onLeader`／`onFollower` 严格交替。
- `createTabInterval`：只在 Leader 上运行、跨标签页和刷新都保持严格间隔的定时任务；`key` 变化立即补一次，`check()` 立即检查。
- ESM、CommonJS 和类型声明，产物为 ES2017，零运行时依赖，import 无副作用。
