# 版本与发布策略

## 版本号

- 遵循 [语义化版本](https://semver.org/lang/zh-CN/)。
- **API 稳定之前保持 0.x**。0.x 期间，次版本号（0.**y**.0）可以包含破坏性变更，会在 CHANGELOG 里单独标出；修订号（0.y.**z**）只修 bug。
- 以下都算破坏性变更：公开 API 签名或行为变化、存储 key 或记录格式变化（[ADR-0003](adr/0003-name-as-key-and-record-compat.md)）、浏览器下限提高、产物语法超过 ES2017。
- 外部用户反馈让 API 稳定下来以后，再发 `1.0.0`。

## 验证阶段

一个版本从开发完成到可用于生产，要依次走过 7 个阶段。前一个阶段没通过，不进入下一个。

| 阶段 | 验证什么 | 在哪里 | 证明了什么 |
|---|---|---|---|
| **V1 库内逻辑** | 单测（假浏览器环境）、变异检查、覆盖率 ≥ 90% | 本仓库 | 规则按需求文档实现 |
| **V2 当前浏览器** | Playwright 在 Chromium、Firefox、WebKit 当前版本上跑三档逻辑；Chromium 上测冻结接管 | 本仓库（CI） | 三大引擎的当前版本行为一致 |
| **V3 打包形态** | `pnpm pack` 的包能被 Vite 5 + `@vitejs/plugin-legacy`（TypeScript 5.2 类型检查）和 Nuxt 3（含服务端渲染）引用并构建 | 本仓库的临时样例工程 | 装得上、编得过；**不证明行为正确** |
| **V4 首个接入方本地联调** | 用 tgz 包（**不发布到 npm**）替换接入方的自研实现：① 接入方原有单测和构建通过；② 在接入方的调试环境里验证多标签页、不同 `name` 互不干扰、新旧实现混开不重复、后台冻结后接管；③ 业务行为与自研实现一致 | 首个接入方的仓库 | 在真实业务里能替换掉原实现 |
| **V5 旧版本浏览器** | Chrome 80、Firefox 74、Safari 13.1、iOS 12.4 上按[兼容性文档](compatibility.md#4-手动实测清单)的清单手动实测，用示例页和接入方页面 | 真机或云真机 | 声称支持的最低版本确实可用 |
| **V6 发 `next`、接入方提测** | 发布到 `next` 标签；接入方改为依赖 npm 包，进测试环境提测 | npm、接入方测试环境 | 从 npm 安装的版本与联调的 tgz 一致，提测通过 |
| **V7 上线观察、打 `latest`** | 接入方线上稳定运行两周：没有重复执行、没有停摆 | 线上 | 可用于生产 |

- V1～V3 由本仓库的实现计划完成，模块完成即走完这三个阶段。
- V4～V7 属于发布流程。V4 的具体联调计划由接入方自己维护，不放进本仓库。
- 后续版本按改动范围决定要走哪些阶段：只改文档可以只走 V1、V2；改了选主逻辑或存储格式，要从 V1 走到 V7。

## npm 标签

| 标签 | 含义 | 条件 |
|---|---|---|
| `next` | 试用版，不对外推荐 | **V1～V5 全部通过** |
| `latest` | 可用于生产 | V6、V7 通过：接入方提测通过，并且线上稳定运行两周 |

0.1.0 的节奏：

1. 本仓库完成 V1～V3，交出 tgz 包和迁移说明。
2. 首个接入方用 tgz 本地联调（V4），同时做旧版本实测（V5），结果写进[兼容性文档](compatibility.md)。发现问题就回到本仓库修复，重新出 tgz。
3. V1～V5 通过后发 `0.1.0` 到 `next`，接入方改用 npm 包提测（V6）。
4. 上线并稳定两周（V7）后，把 `latest` 指向这个版本，README 写明「可用于生产」。
5. 在 API 稳定之前，一直保持 0.x。

## 发布流程

优先使用 GitHub Actions [`.github/workflows/release-npm.yml`](../../.github/workflows/release-npm.yml)（通过 npm OIDC Trusted Publishing 配合受保护的 `npm-release` Environment 人工审批，支持发布到 `next` 与手动晋升 `latest`，零静态 `NPM_TOKEN` 且自动附带构建来源 Provenance；晋升 `latest` 需在 npmjs.com Trusted Publisher 设置中勾选 `Allow npm dist-tag`）；如遇 GitHub Actions 不可用，也可由仓库所有者本人在**交互终端**按下列手工兜底流程执行（npm 账号开了 2FA，非交互 shell 会报 `ERR_PNPM_OTP_NON_INTERACTIVE`）：

1. 从干净的克隆、`main` 分支最新提交开始，`git status` 为空。
2. `npm whoami` 确认账号（报 401 说明登录已过期，先 `npm login`）；`npm view tab-leader versions` 确认目标版本不存在。
3. 确认 V1～V5 都有记录（兼容性文档、实现计划的 todo）；`pnpm install --frozen-lockfile`、`pnpm lint`、`pnpm test`、`pnpm test:browser`、`pnpm build`、`pnpm verify:consumers`、`pnpm check:terms --history`。
4. 更新 CHANGELOG、版本号，提交；打 tag `v<版本>` 并推到远端。用 module-crew 协调开发的 checkout 装了只认 `module-crew merge push` 的 pre-push 钩子，所有者自己推 tag 时加 `--no-verify`：`git push --no-verify origin v<版本>`。
5. `pnpm publish --access public --tag next`。
6. **批准暂存版本。** 本包走 npm 的暂存发布：上一步打印「Published」后，版本只是进了暂存区，registry 上还查不到（`npm view` 报 404）。到 npmjs.com 本包页面的「Staged Packages」批准，或 `npm stage list tab-leader` 查出 ID 后 `npm stage approve <ID>`，都要过 2FA。不要再次 publish：同一版本已在暂存区时会报 `409 Cannot publish over previously staged version`。
7. 到 registry 读回：`npm view tab-leader@<版本>`，确认 `dist-tags`、文件列表、`dependencies` 为空。
8. 满足 `latest` 条件后：`npm dist-tag add tab-leader@<版本> latest`，再读回确认。

推送、发布、打 `latest` 每一步都需要所有者明确同意。

## 发布记录

| 版本 | 标签 | 日期 | 说明 |
|---|---|---|---|
| 0.5.0 | `next` | 2026-12-16 | 破坏性清理：撤回 0.4.0 实验性 `atomicReservation`、`releaseKnownUnsent` 及保留选项 `releaseOnFreeze`（回归双层公开 API）；纳入状态机重入、边界缺陷修复及 CI/发布流水线加固。不移动 `latest` |
| 0.4.1 | `next` | 2026-12-12 | 运行时代码与公开契约相对 0.4.0 无变更；收口测试门禁与文档，首次通过 GitHub Actions npm OIDC（Provenance）发布至 `next`，不移动 `latest` |
| 0.4.0 | `next` | 2026-12-07 | `releaseOnFreeze` 调整为保留选项（普通关页接棒，不因冻结提前让锁）；新增默认关闭的受控原子预约接口 `atomicReservation` 与 `releaseKnownUnsent`。不移动 `latest` |
| 0.3.1 | `next` | 2026-12-01 | 修复全部后台强力节流时的租约选主停摆和间隔任务重复执行。V1～V3 已通过；首个接入方本地测试和 Safari、iOS 补测结果见[兼容性文档](compatibility.md) 3.2、3.3 节。接入方首次热身消息缺失的原因尚未确认，后续两版本对照未复现；Safari 13.1 真实进程冻结未测，iOS 12.4 与 Safari 13.1 第 9、10 步仍延后补测。不移动 `latest` |
| 0.3.0 | `next` | 2026-11-25 | 新增 `createTabLeader` 的公开方法 `requestLeadership()`（主动抢主）和 API 参考的「快速接管」一节。**改了选主逻辑**：V1～V3 在本仓库完成；V5 已在 Safari 13.1 `lease` 档重测，1～8 步与新增的第 11 步通过（结果见[兼容性文档](compatibility.md) 3.2 节，第 9、10 步仍延后补测）；**V4 未做**，经仓库所有者决定直接发 `next`，首个接入方接入 0.3.0 后的提测回归代替这次 V4。不移动 `latest` |
| 0.2.0 | `next` | 2026-11-19 | 新增 `createTabInterval` 的可选参数 `canRun`，只改上层的调度判断，不涉及选主、存储格式和浏览器 API。V1～V3 在本仓库完成；**V5 旧版本浏览器手动实测不重做**，沿用 0.1.0 的结论与延后补测项（iOS 12.4、Safari 13.1 第 9、10 步）。不移动 `latest` |
| 0.1.0 | `next` | 2026-11-14 | V1～V4 通过。V5 部分完成：Chrome 80（`locks`、`lease`）、Firefox 74 全部通过，Safari 13.1 第 1～8 步通过；**iOS 12.4 未测，Safari 13.1 第 9、10 步未测**，经仓库所有者决定按现状发布，这两项**延后补测**：iOS 12.4 缺真机（Apple 芯片的 Mac 跑不了 iOS 12 模拟器，云真机平台也没有这个版本），Safari 13.1 第 9、10 步自动化做不了、需要手动测。README 标为「可用于生产」之前必须补齐（见[兼容性文档](compatibility.md) 3.2 节） |

0.1.0 是本包的首次发布：npm 在首次发布时会自动把 `latest` 也指向这个版本（`latest` 不能删除），所以目前 `latest` 和 `next` 都是 0.1.0，但按上面的标准它仍是试用版。registry 上的 `0.0.0-stage` 是 npm 暂存发布时自动生成的占位版本，不是本项目发布的。之后的版本照常用 `--tag next` 发布，满足条件后再移动 `latest`。
