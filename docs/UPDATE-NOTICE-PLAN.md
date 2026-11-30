# 插件升级提示方案（dsh-image-video）

> 2026-11-30 · 状态：**L1 代码就绪**（计划随 1.0.8 发布，npm 上仍是 1.0.7）；**L2 已在 DSH fork 实现**；L3 待决策。
> 背景：1.0.7 已经发布，但停在 1.0.3 的用户不会收到任何提示——不点开「插件」页就永远不知道。

## 1. 现状：DSH 已经有"更新"，只是用户得先去点

| 已有能力 | 触发方式 | 覆盖范围 |
| --- | --- | --- |
| 插件列表「刷新」 | 用户点刷新 | 对所有可更新插件查 registry，工具栏显示「N 个插件可更新」，卡片挂「可更新到 x.y.z」 |
| 插件详情「版本」段 | 打开详情页 | 自动检查，可「更新到 x.y.z」；失败会重装原版本（`pluginManager.updateBundle`） |
| 桌面 App 菜单「检查更新…」 | 用户点菜单 | **只升 DSH 本体**（electron-updater），不含插件 |

关键约束（`packages/boot/plugin-manager/src/index.ts` 的 `updateRefusal`）：只有「profile 依赖 + registry 安装 + 非官方 + 可移除」的第三方包才有更新入口；`link:` / `file:` / git 安装、内置包一律没有。

**缺口**：没有启动即查、侧栏没有红点、插件自己不提示。所以「发了新版用户不知道」不是发布流程的问题，是**发现路径只放在用户不会主动去的地方**。

## 2. 三层方案

| 层 | 触发 | 用户动作 | 谁来实现 | 覆盖谁 |
| --- | --- | --- | --- | --- |
| **L1 插件内提示** | 打开工作台（每日一次）+ 帮助浮层手动 | 顶栏看到「新版 vX」→ 帮助里「去更新」→ 插件页点更新 | dsh-image-video 自己（已实现） | 1.0.8 及以后版本的用户 |
| **L2 DSH 全局提示** | 宿主启动后后台查（6h 节流） | 侧栏「插件」红点 / 一次性 toast / 插件页横幅 | DSH fork（建议下一步） | **所有**装了插件的用户，含停在旧版的 |
| **L3 自动升级** | 同 L2 | 无（可选「有更新时询问」） | DSH fork（可选，默认关） | 愿意托管升级的用户 |

> ⚠️ 先说明一个现实：**已经停在 1.0.3 的用户收不到 L1**（旧版没有这段界面）。L1 解决"从 1.0.8 起不再掉队"，要把存量用户捞回来，只有 L2（或群里通知）能做到。所以 L1 + L2 不是二选一。

## 3. L1：插件自己提示（已实现）

### 3.1 链路

```
工作台挂载 ──(localStorage 每日一次)──┐
                                      ├─ RPC update/check ─→ 宿主查 npm latest
用户点「检查更新」 ──(force 跳缓存)──┘        ├ registry.npmjs.org（先）
                                              └ registry.npmmirror.com（超时/失败回落）
```

- 宿主进程内缓存 30 分钟；网络失败**照常返回**（`problem` 说明原因），不抛错、不误报"有新版本"。
- 版本比较自己做（含预发布），两侧任一无法解析时一律不提示。
- 端点已登记在 `docs/API-SURFACE.md`：`update/check {force?}` → `{package,installed,latest?,newer,checkedAt,registry?,notesUrl?,problem?,detail?}`。

### 3.2 用户看到什么

顶栏（只在发现新版时出现，点击打开帮助）：

```
● 新版 v1.0.8
```

帮助浮层「版本」段：

```
版本
v1.0.7                    [检查更新]
发现新版本 v1.0.8          [去更新]
更新会打开「插件」页；更新完成后刷新页面生效
```

### 3.3 为什么「去更新」是跳插件页，不是插件自己升级

DSH 的 `updateBundle` 会**先卸载本插件再装新版**（有 HMR 时立即停止运行）。如果由插件自己发起：

- 弹层、进度、失败回滚提示都会随插件一起消失，用户只看到界面卡住；
- 失败重装原版本的兜底也发生在"插件已经不在"的时候，没人能告诉用户结果。

交给插件页则一切照旧：进度、失败恢复、是否需要重启，都由 DSH 外壳负责。插件的回落顺序：

1. `pluginNavigation.openBundle('dsh-image-video')` → 直接打开本插件详情（新版 DSH）；
2. `layout.selectPanel('plugins')` → 至少打开插件列表（老版 DSH）；
3. 都没有 → 弹层内给出「请打开左侧『插件』页」的手动路径（不关弹层，避免用户下一步不知道去哪）。

### 3.4 验证

- `tests/update-check.test.ts`：版本比较、registry 回落、缓存/force、失败分类、端点转发。
- `tests/client-update-notice.test.tsx`：顶栏胶囊、帮助里检查/去更新/手动路径、失败时保持安静。
- `pnpm run check:bundle`：入口 25.6 KB / 预算 27.6 KB（93%）。

## 4. L2：DSH 全局提示（已在 DSH fork 实现，2026-11-30）

目标：**用户什么都不点，也能知道有插件可更新**，覆盖所有插件（不只 dsh-image-video）。

实际落地（全部在 `packages/client/ui-plugin-manager`，未改宿主协议）：

1. **启动即查**：`PluginManagerController.startUpdateWatch()` 在 `remoteAccess` 授予 `pluginManager/listBundles` 时跑一次——读库存 → 对每个 `updatable` 包调一次 `listVersions` → 汇总。一次运行只查一次；单个包失败不影响其他包，整体失败保持安静。
2. **共享状态** `src/client/update-watch.ts`：`{ available: [{name, from, to}], seq }`，用 `useSyncExternalStore` 订阅。安装/更新/卸载后 `load()` 会重算，红点自动熄灭。
3. **三个提示面**：
   - 侧栏「插件」图标左上角红点（`PluginsPanelIcon`，用 `--dsw-alias-state-error-primary`）；
   - 全局一次性 toast（`shell.overlay` → `PluginUpdateToast`）：文案复用「N 个插件可更新」，动作为「详情」→ 跳插件页；每次运行只播一次；
   - 插件页列表顶部横幅（`PluginManagerPage`）：同样的计数，进入页面即可见，更新完成后自动消失。
4. **不改语言包**：复用既有的 `updatesAvailable`、`versionsDetails` 两条文案，8 种语言自动生效。

测试：`tests/update-watch.client.spec.tsx`（状态去重、一次性播报、红点开关）、`tests/manager-store.client.spec.ts`（启动检查只跑一次、失败静默、更新后清空）、`tests/browser-plugin.client.spec.tsx`（入口注册与启动读取）。`packages/client/ui-plugin-manager` 全量 361 例通过。

暂未做（可后续）：桌面菜单「检查更新」汇总插件数、6 小时周期重查（当前每次启动一次）、忽略某版本。

## 5. L3：自动升级（可选，默认关）

不建议一上来就默认自动，理由：插件升级可能带来破坏性改动（配置 schema、工作台数据结构），静默替换会让用户"昨天还能用今天打不开"。

如果要做，建议三档设置：

| 档位 | 行为 |
| --- | --- |
| `off` | 不检查 |
| `notify`（默认） | 只提示，用户确认后更新 |
| `auto` | 启动检查命中后静默 `updateBundle`；无 HMR 时提示"重启后生效" |

自动档的保护：只对 registry 安装的包、跳过 major 升级、遵守 pnpm `minimumReleaseAge`（新发布版本观察期）、失败自动回滚（`updateBundle` 已内置）。

## 6. 发布侧的配合（低成本、立刻有效）

- **CHANGELOG 写"用户能看到的变化"**，而不是只有内部重构；本次 L1 已按此写。
- README 顶部加一行「当前版本 / 如何更新」，帮到从 GitHub 直接看仓库的人。
- `update/check` 已下发 `notesUrl`（npm 版本列表），后续可在帮助浮层加「更新说明」链接。
- 发版后在用户群说一句："打开工作台 → 右上角『?』→ 版本 → 检查更新"。

## 7. 节奏

1. **已完成**：1.0.8 带 L1（插件内检查提示）。
2. **已完成**：DSH fork 的 L2 最小闭环（启动检查 + 侧栏红点 + 一次性 toast + 插件页横幅）——这是唯一能触达存量 1.0.3 用户的路径，发布 DSH 后对全部插件生效。
3. **待决策**：观察一两个版本后，再决定 L3 是否默认 `notify`、是否提供 `auto`；以及是否补 6 小时周期重查与「忽略此版本」。
