# 计划：interval-freeze-release

<!-- spec-guard: review approved -->

> Spec：[interval-freeze-release](../../spec/interval-freeze-release.md)。本计划不授权推送、发布 npm、改 dist-tag 或部署。

## 架构决定

定时任务通过显式 opt-in 响应当前页面的原生冻结；只处理 Web Locks，复用原锁和 last。可取消时清除等待请求，不能取消时安全回退但不保证时限。默认行为不变；保留 bfcache 生命周期和原身份门控，避免以 last 推断远端成功。

## 任务与验证

1. **TDD 生命周期**：先覆盖 opt-in/default、持锁/等待冻结与恢复、pagehide/pageshow、重复事件和 destroy，再最小实现；记录 RED/GREEN。
2. **取消与兼容**：覆盖 signal 缺失、构造异常、同步抛错、异步拒绝、abort/授锁竞态、旧 rejection 晚到与 watch 单实例；验证 lease/solo 和无事件降级。
3. **竞态**：覆盖多页并发、等待页冻结队首、导航、真实身份变化及快速往返、旧主恢复、last 传播延迟、在途失败和稳定 key 的间隔；精确记录不保证范围。
4. **文档**：更新 Spec、公开 API 参考、中英 README、CHANGELOG、兼容性和本模块任务记录；不写入接入方私有信息。
5. **检查（report）**：执行完整 lint、typecheck、test、build/ES2017、test:browser、check:terms 和 verify:consumers；联网或浏览器不可用明确记未验证，不能作通过。产出完整候选 tgz 与哈希，候选版本不得与已有发布版本混淆。
6. **接入方独立验证（report）**：对同批基线接入对应候选，构建及真浏览器验证冻结登录后 5 秒、跳转、旧主恢复、复制和多页竞争；实际响应与请求记录分开。
7. **最终验收（gate）**：汇总文件、提交与全部通过/未测项；不含远程推送、npm 发布、标签移动和部署。

## 影响文件

`src/core.ts`、`src/locks.ts`、`src/interval.ts`、`src/types.ts`，相关 `test/`、`e2e/`，`spec/tab-leader.md`、`spec/interval-freeze-release.md`、`spec/CAPABILITY-MAP.md`、`tasks/interval-freeze-release/`、`docs/guide/api.md`、`docs/compatibility.md`、`README.md`、`README.en.md`、`CHANGELOG.md` 与必要的包元数据。

## 风险及停点

不发事件、不支持 signal、冻结回调异步释放、旧在途请求与存储传播无法由单一浏览器结果推断。若无法证明设计所需边界、出现外部不可恢复失败、范围实质变更或需发布则停止并报告；最终验收为 gate。

## 变更记录

- 2026-12-05：据仓库所有者已审阅并批准的方案、计划转入仓库结构；未增加推送、发布或部署权限。
