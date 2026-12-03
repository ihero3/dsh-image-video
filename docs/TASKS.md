# dsh-image-video 任务列表：视频创作工作台

> **名字口径（D1 已定）**：工作台就叫 **dsh-image-video 工作台**。文档、tab 标题、`kind`、`id`、RPC 命名空间一律沿用 `dsh-image-video` / `image-video`，**不另起第二个产品名**，也不新增第二个产品包。

- 文档角色：**唯一进度账本**。进度只写在这里（`REQUIREMENTS.md` / `DESIGN-AUDIT.md` / `IMPLEMENTATION-PLAN.md` / `EXECUTION.md` 都不记进度）。
- 配套：要什么见 [`REQUIREMENTS.md`](./REQUIREMENTS.md)；怎么做/怎么验/怎么回滚见 [`EXECUTION.md`](./EXECUTION.md)；设计与阶段见 [`IMPLEMENTATION-PLAN.md`](./IMPLEMENTATION-PLAN.md)；事实分级见 [`DESIGN-AUDIT.md`](./DESIGN-AUDIT.md)。
- 基线（2026-10-12）：插件 `3a5c1e6`（`v0.3.1`，`lib/` 仍是 `478832a` 产物）；Harness `ee5114bb18`（子模块指针 → `3a5c1e6`，`0.2.1-alpha.2`）；`ffmpeg/ffprobe 8.0` 可用。

## 0. 怎么用这份清单

每条任务固定读法：**动作（含落在哪个仓库）｜ 验收（可执行证据）｜ 回滚 ｜ 需求 ｜ 依赖**。

| 记号 | 含义 |
|---|---|
| `[ ]` `[~]` `[x]` `[!]` `[-]` | 未开始 / 进行中（同刻最多 2 个且文件集不重叠）/ 完成（DoD 满足并附 commit）/ 阻塞（写原因与解除条件）/ 取消或后置（写原因） |

- **仓库**：`插件` = `/Users/guxiongjian/Documents/code/dsh-image-video`（子模块同 commit，桌面 dev 实际加载它）；`Harness` = 只在必要时动，且必须在 `FORK-FEATURES.md` 登记一条（否则合并上游时静默丢）。
- **验收证据**三类，必须可复现：`cmd:` 命令 / `test:` 测试文件 / `manual:` 真机步骤。**不以静态 UI、模拟进度、成功弹窗作为完成证据**（计划 §10）。
- **回滚**只写这一步的最小回退动作；分层回滚手册见 `EXECUTION.md` §6。
- **并行批次**：同一批次内任务可并行；批次之间按序（见 §10）。
- **需求覆盖**：60 条 `R-*` 全部有任务承接；新增任一条 `本方案实现` 的需求，必须同时补一条任务，否则视为计划缺项。
- 任务粒度 = **一个可独立提交、可独立回滚的单元**；完成定义（DoD）见 `EXECUTION.md` §9。

## 1. 进度总览

| 阶段 | 任务 | 已完成 | 阶段门禁（不过不进下一阶段） |
|---|---|---|---|
| 0 审计与方案（纯文档 + 环境可复现） | 6 | 6 | 决策 D2–D7 有结论；口径收敛完成 |
| 1 右栏工作台（PR-1 / PR-2） | 10 | 10 | 计划 §15 六条 + 生命周期测试绿 + 现有能力零回归 |
| 2 项目 / 媒体素材 / 创作资源 / 任务 | 15 | 15 | `R-PRJ-1..4`、`R-MED-1..3`、`R-TSK-1..3`、`R-QCK-2..4`（全部完成：四面板与任务账本现场验通；**引用检查**（删素材/资源前指出引用位置、`force` 才执行）、**轨迹资源**（关键帧校验 + 约束文本）、**生效默认值可见可改**（含资源使用记录与作用域字段）均已落地） |
| 3 预留能力边界 | 3 | 3 | `R-BND-4`（不可运行、不可伪造成功） |
| 4 专业工作流 MVP | 7 | 7 | `R-FLW-1..8`（全部完成：画布 768P 真机出片核对参数等价；**跨运行成功结果缓存**已落地——按工具参数指纹复用、`refresh` 强制重跑；重试只重跑失败节点及其下游） |
| 5 时间轴精剪 MVP | 6 | 6 | `R-TML-1..7` |
| 6 三模式联动与 Agent | 5 | 5 | `R-ENT-3`、`R-QCK-4`、`R-AGT-2..4` |
| 7 稳定性与发布 | 7 | 7 | `R-NFR-1..5` + 发布门禁 |
| 8 本地项目包 / 资源包 | 4 | 4 | `R-PRJ-5`、`R-COL-2` |
| **合计** | **63** | **63** | — |

## 2. 阶段 0：审计与方案（纯文档，无产品代码）

- [x] **T0-1** 文档集定稿：需求 / 执行 / 任务三份，与既有两份互相引用、编号可追踪｜插件·docs｜`cmd:` 覆盖自检脚本（需求↔任务闭环、任务号无重复）｜回滚：删三份文件｜R-BND-1｜—
- [x] **T0-2** 决策拍板 **D2–D7** 并回填 §14（D1 已定：只用 dsh-image-video 命名）｜插件·docs｜`manual:` §14 每行都有结论，受影响的 `R-*` 同步更新｜回滚：恢复 §14 的建议值｜R-BND-1、R-TML-7、R-FLW-1｜T0-1｜**已完成（2026-10-14，owner）**：六条全部采纳"建议"列取值，§14 逐行标注"已采纳"并写明最晚复核点（D4→T4-1 前，D2/D6→阶段 2 相关任务前，D7→阶段 4 节点集前，D5→T8-1 前，D3→阶段 7 发布门禁前）
- [x] **T0-3** 基线快照：插件 / Harness / ffmpeg 版本与真机开关（`DSH_IMAGE_VIDEO_LIVE`）口径写进 `EXECUTION.md` §2｜插件·docs｜`cmd:` 实测基线 = typecheck exit 0、`pnpm run test` 250 passed / 5 skipped、`ffmpeg 8.0`｜回滚：不改代码，删段落｜R-NFR-2｜T0-1
- [x] **T0-4** 证明"零改动宿主"：记录 `--dump-config` 现状、私有插件名单与 client 出口校验行为（`private-plugins.ts:80-86`）｜Harness·只读＋docs｜`cmd:` 计划里的 `--profile desktop --dump-config` **被 CLI 拒绝**（"profile desktop is managed exclusively by the Electron application"）；可用绕法 = 把 profile 拷成别的名字再 dump，实测 1327 行、`image-video` 行解析正常｜回滚：删段落｜R-BND-2、R-NFR-2｜T0-1
- [x] **T0-6** 环境可复现修复（阻塞项）：① 仓库 lockfile 与 manifest 不同步 → 首次安装必须 `--no-frozen-lockfile` 并重新生成 lockfile；② `pnpm-workspace.yaml` 的 `allowBuilds: esbuild` 是未填占位符 → 填 `true`，esbuild postinstall 才真正执行；③ 插件直接依赖 `schemastery ^3.18.1` 与 dsh-0.2.1 devDeps 传递来的 `3.18.5-alpha.1` **两份并存**，导致 `z<T>` 注解报错 / 去注解后报 TS2742 → 统一到 `^3.18.5-alpha.1`，typecheck 转绿｜插件｜`cmd:` `pnpm run typecheck` exit 0、`pnpm run test` 全绿、`pnpm install` 不再报 `ERR_PNPM_IGNORED_BUILDS`｜回滚：`git checkout -- package.json pnpm-lock.yaml pnpm-workspace.yaml` 并删 `node_modules` 重装｜R-NFR-2｜T0-3
- [x] **T0-5** 口径收敛：修 README/注释里"1–10 秒"、`pollTimeoutMs 300000`、参考视频"100MB/5 段"，修 `http-client.ts` 指向的悬空文档名｜插件｜`cmd:` 文档与代码逐条对齐（对照 `REQUIREMENTS.md` §16 的 16 条）｜回滚：`git revert` 该提交｜R-NFR-4｜T0-3

## 3. 阶段 1：Harness 插件与右栏工作台（最小可验收切片，计划 §15）

> 门禁证据（六条逐项判定 + 未满足项与解除动作）：`docs/archive/2026-10-31/GATE-1-EVIDENCE.md`。

- [x] **T1-1** 客户端产物面：`package.json` 加 `exports["./client"]`、`dsh.client`（`platform: web` + 5 个 `inject`）、**扩 `files` 纳入 `lib/client/**` 与 `lib/types/client/**`**、补 `react`/`react-dom`/`@types/react`/`@types/react-dom` 与 6 个 `@deepseek-ai/dsh-client-*` devDeps（peer 同步 optional）｜插件｜`cmd:` `pnpm run typecheck` 双程序 exit 0；`pnpm install` 后 client 包解析到 0.2.1-alpha.2、react 18.3.1｜回滚：撤销这三处声明并删 `lib/client` 重新构建｜R-ENT-1、R-BND-1、R-NFR-2｜T0-4
- [x] **T1-2** tsdown 增加 client face：CJS/browser + `window.__ModuleLoader__.load({id, factory})` banner/footer/intro + `neverBundle`（react/react-dom/cordis/client-* 包）；`clean` 只留在 `build` 脚本，两个 face 都不 clean（避免互删）｜插件｜`cmd:` `pnpm run build` exit 0 → `lib/client/plugin.js`（8.19 kB）包装头尾正确；`grep` 确认 `require("react")` / `require("react/jsx-runtime")` 外置、无 react-dom 内联；`lib/types/client/plugin.d.ts` 由 `tsc -p tsconfig.client.json` 产出｜回滚：删 client face 与 `tsconfig.client.json`｜R-NFR-1｜T1-1
- [x] **T1-3** 客户端入口：自有 `kind`（`dsh-image-video-workbench`）+ 全局唯一 `id`（`dsh-image-video`），两段式注册（`ctx.sidebarRightTabs.register(...)` → 以该 `id` 为 key 的 `sidebar.right.pane.tab` 座位）+ guide entry（`open-workbench`）+ locale 字典｜插件｜**现场验通（2026-10-14 重启后）**：右栏出现 tab chip（`role=tab`，标题「dsh-image-video 工作台」）、guide 文案命中、骨架真实挂载；`node scripts/verify-workbench-tab.mjs` exit 0；卸载撤销由 `tests/client-lifecycle.test.ts` 覆盖｜回滚：移除两段式注册（tab 消失，宿主不受影响）｜R-ENT-1、R-ENT-6｜T1-2
- [x] **T1-4** 工作台骨架：项目名称 / 保存状态 / 模式切换（快速创作·专业工作流·时间轴精剪）+ 当前模式工作区 + 素材·资源·预览·任务四格；用 `useTabInfo()` 读座位信息并以 `data-*` 暴露可见性/是否全屏｜插件｜**现场验通**：三模式逐个点击 → `aria-pressed=true` 且当前模式区 `aria-label` 同步；文案与字典一致；窄窗 720px → `data-workbench-fullscreen=true`；主题见 T1-9｜回滚：tab body 换成空组件（类型保留）｜R-ENT-2、R-ENT-3｜T1-3
- [x] **T1-5** 宿主半边：`/image-video` RPC 健康检查 + 服务装配，`rpc.handle` 的 disposer 挂在本插件自己的 effect 上；只答 `health`，其余端点结构化拒绝｜插件｜`test:` `tests/host-workbench-rpc.test.ts`（4 例：健康值不含凭证、未知端点走 envelope、注册与撤销、无 connection 时空挂 disposer）；`cmd:` `lib/index.js` 含通道名，`src/index.ts` 经 `ctx.inject(['connection'])` 注册｜回滚：删 `src/host/rpc.ts` 与那一处 inject｜R-AGT-1、R-BND-2｜T1-4
- [x] **T1-6** 生命周期与骨架测试：字典 / tab 类型 / 座位三处注册随卸载撤销；骨架渲染与模式切换｜插件｜`test:` `tests/client-lifecycle.test.ts`、`tests/workbench.client.test.tsx`（jsdom）、`tests/version.test.ts` 全绿；全量 **260 passed / 5 skipped**；`cmd:` vitest 配 `jsx: automatic`、jsdom 30、`@testing-library/react` 16；`tests/manifest-contract.test.ts` 守护清单⟷代码契约（每个注入服务都有对应客户端包且都在 `dsh.client.inject`、client 出口与入库产物存在、运行时依赖留在 `dependencies`）｜回滚：删四个测试与新 devDeps｜R-BND-1、R-NFR-2｜T1-5
- [x] **T1-7** 桌面装载实测（**两半都已现场验通**）：右栏 tab + guide entry + 骨架 + 三模式切换 + 窄窗全屏 + **RPC 健康检查**｜插件｜**现场证据（2026-10-14，宿主重启后）**：`__DSH_BOOT__.entries` 含 `dsh-image-video`；`node scripts/verify-workbench-tab.mjs` → **exit 0**（半边在服务 + 健康通过）；骨架 `data-workbench-health=ok`、头部芯片 `0.3.1 · threevideo`；`GET /image-video/status` → 200 且 `rpc.registered=true`；桌面私有插件测试 10/10；过程中修掉两个真 bug（通道名必须单段；`connection.rpc.handle` 的注册上下文必须能看到 `webServer`）｜**留档**：现场层「禁用后无残留」无 in-app 入口（插件面板只列内置插件），由 `tests/client-lifecycle.test.ts` 的三处 disposer 断言覆盖｜回滚：摘掉 client 出口并重建（tab 消失）｜R-BND-2、R-NFR-2｜T1-5
- [x] **T1-8** 现有能力零回归：对话出图/出片、composer 媒体 tab、`/image-video/defaults` 不变；左栏与中间对话区零新增控件｜插件｜**真机证据（2026-10-14，owner 指定 Threevideo）**：① 出图两条默认/指定路径都通——默认 `qwen-image-3.0` → `outputs/1791958816089-386ae614.png`（1024×1024、880.2 KB），指定 `minimax-image-01` → `outputs/1791972775533-0b4f2a71.jpg`（1024×1024、106.1 KB）；② **出片 `minimax-h3` → `outputs/1791972747949-851789cb.mp4`（5 秒、827.6 KB、text-to-video）**；③ `GET /image-video/defaults` → 200 且正好 7 字段（`imageSize=1024*1024`、`videoDuration=5`）；④ `GET /outputs/<图>` → 200 image/png；composer 仍是 文本/图片/视频；⑤ 全量 **280 passed / 5 skipped** + `--dump-config` 的 image-video 块逐字节一致｜注：异步图片端点当前不可用（已记 §16），两条出图都走了同步降级路径｜回滚：发现回归则回退对应提交｜R-BND-5、R-QCK-1、R-ENT-4｜T1-5
- [x] **T1-9** 右栏形态：窄窗口可用 + 展开入口 + 深浅主题，直接接线右栏既有呈现（视口 <768px 自动 fullscreen、`primary+alt+Enter`、右栏最小 300 / 中间最小 400 由 `ui-layout` 定）｜插件｜**现场验通（2026-10-14）**：视口压到 720px → 骨架 `data-workbench-fullscreen=true`（未自造全屏）；主题跟随 App（`data-ds-theme-source=system`）——浅色：文字 `rgb(15,17,21)` / 底 `rgb(255,255,255)`，对比度 **18.9**；深色：文字 `rgb(249,250,251)` / 底 `rgb(21,21,23)`，对比度 **17.45**；内联样式**无硬编码色值**，边框走 `currentColor` + `color-mix`；媒体模拟已清除、App 保持原状｜回滚：保留骨架，撤掉主题/窄窗微调｜R-ENT-5、R-NFR-3｜T1-4
- [x] **T1-10** 产物与提交：`lib/`（含 client）+ `CHANGELOG.md` + 子模块指针对齐｜插件（+ Harness 指针）｜`cmd:` 插件仓库 `bd5064e` / `55e8e53` / `0d0f053` 已推 `origin/main`（含 `lib/client/plugin.js`、`lib/types/client/**`、CHANGELOG）；Harness `d9d21e050d` 只含子模块指针 + 台账 R08 补记｜回滚：`git revert` 对应提交并把 Harness 指针回退到上一 SHA｜R-NFR-2｜T1-7

## 4. 阶段 2：项目、媒体素材、创作资源与任务统一（计划 §5）

- [x] **T2-1** domain 记录与 id：`ProjectRecord`/`AssetRecord`/`ResourceRecord`/`TrackResourceRecord`/`TaskRecord` + id 生成 + 输入校验｜插件｜**已完成**：项目/素材/任务/资源（含 `motion-track` 轨迹的关键帧校验）/工作流与运行/时间轴都已就位；`newWorkbenchId(prefix)` 统一 id；校验覆盖名称、媒体类型、资源种类、任务状态、关键帧与轨道结构。测试分布在 `workbench-store`/`workbench-timeline`/`motion-track` 等｜R-PRJ-1、R-MED-1｜T1-10
- [x] **T2-2** 持久化层｜插件｜**已完成（偏离计划，理由见下）**：`WorkbenchStore` 用**单个 JSON 文档**（`<outputsDir>/../image-video-workbench/workbench.json`）承载项目、素材、资源（含轨迹关键帧）、任务账本、工作流与运行记录、时间轴——写入 tmp+rename 原子、重启可重载、**损坏文件给出可操作消息**（`T7-2` 补）。**偏离**：计划原写"元数据走 KV domain"——项目/账本/时间轴需要可 diff、可携带、可手改的 JSON（与 `D5` 及阶段 8 包格式一致）。**测试**：`workbench-store`/`workbench-timeline`/`motion-track`/`project-package` 等｜R-PRJ-2、R-NFR-4｜T2-1
- [x] **T2-3** `ProjectService`：新建/打开/改名/自动保存 + 保存状态四态｜插件｜**已实现**：新建、列表、选中、删除（二次确认）、改名（手动保存 + **停止输入约 0.9 秒自动保存**）、保存状态四态（已保存 / 保存中… / 有未保存改动 / 保存失败，根节点 `data-workbench-save`）；`tests/workbench.client.test.tsx` 覆盖 dirty→自动落盘→saved 与手动保存两条路径｜R-PRJ-3｜T2-2
- [x] **T2-4** `AssetService`：登记/筛选/引用检查/删除守卫 + 删除语义｜插件｜**已完成**：登记（按路径去重）、按媒体类型筛选、按项目列出、删除记录（只删记录不动文件）。**引用检查落地**：删素材前扫描时间轴 clip 与流程节点参数，被引用则**默认拒绝**并把位置说清楚（`时间轴「成片」的 video 轨 · 片段 c1（0ms 起）` / `流程图「图」的节点 n1`），用户点「仍要删除」才带 `force` 执行（三步确认）。测试：引用扫描纯函数 + 存储守卫（拒/强制各一）+ 端点（无 force 拒绝、带 force 删除）｜R-MED-2、R-MED-6｜T2-2
- [x] **T2-5** `ResourceService`：角色/场景/道具/品牌/风格/音色 CRUD + 引用检查｜插件｜**已完成**：六种 `kind` + 名称/备注校验、端点、按项目与种类过滤、项目删除级联。**引用检查落地**：删资源前扫描流程节点参数里的资源 id（真正的 `resource-reference` 节点），被引用即拒绝并指出节点，点「仍要删除」才 force。**说明**：音色试听按 `D6` 本期只做元数据。测试同 T2-4｜R-MED-3、R-MED-5｜T2-2
- [x] **T2-6** 轨迹资源：关键帧校验 / 绑定 / 序列化 + 轨迹转约束文本｜插件｜**已完成**：轨迹做成**资源类型**（`kind: motion-track`），于是复用资源 CRUD、面板与引用检查；关键帧是 `{tMs,x,y,scale?}`（归一化坐标，只存数字、序列化即 JSON）——`normalizeKeyframes()` **越界一律拒**（空数组、tMs 越 0–600000、时间倒流、x/y 越 0–1、scale 越 0.1–10、超 120 帧都报错，不静默截断）；`describeMotionTrack()` 输出可断言的**运动约束文本**（`0.0s 起：主体位于画面中左；2.0s→…画面中右，缩放 1.15x`）；画布 `motion-track` 节点新增 `trackId` 参数完成绑定。测试 3 例｜R-MED-4｜T2-5
- [x] **T2-7** `TaskService`：状态机（排队/运行/成功/失败/取消/中断）+ 持久化 + 恢复｜插件｜**已实现**：五态枚举与校验、**生成开始即写 `running`**（工作台立刻可见）、结束写 `succeeded`/`failed`（带错误原文）、**真实取消**（`GenerationRegistry` 把取消信号与工具执行信号取并集交给工具，`tasks/cancel` 中止提交/轮询，账本落 `cancelled`）、**重启恢复**（启动时把上次进程遗留的 `running` 收尾为 `failed`，避免永远"运行中"并幂等）；`tests/workbench-ledger.test.ts` 与存储测试覆盖。**说明**：`queued` 在枚举中保留但当前没有排队场景（工具调用即时开始），未使用 `ctx.jobs` 进度｜R-TSK-1、R-TSK-2、R-TSK-3｜T2-2｜**现场验通（2026-10-15）**：后台脚本盯梢 + 前台发起 `minimax-image-01` 出图 → 面板先出现「🖼️ 运行中 · minimax-image-01 · 08:14 取消任务」→ 脚本点「取消任务」→ 该行变「已取消」，且**发起方的工具调用直接返回 `任务已被取消`**（取消信号确实穿到工具，不是只改账本）；随后的改动让 running 行带上请求里的模型与提示词
- [x] **T2-8** 快速创作登记适配：生成结果 → 素材登记 + 资源使用记录（幂等）｜插件｜**已完成**：生成即入账；一键「登记为素材」；幂等键（同一（项目, 路径）返回已有记录并透出 `created`）；`maintenance/compact` 去重端点 + 面板「整理重复记录」（宿主机缓存文档，去重必须在进程内做），离线场景留 `scripts/compact-workbench.mjs`。**现场验通（2026-10-15）**：连点两次素材数不变并提示「已登记过」；「整理重复记录」现场把 14 条合并为 4 条。**说明**：资源使用记录并入 T4-6 运行记录一起做｜R-MED-4、R-TSK-3｜T2-7
- [x] **T2-9** 工作台四个面板：素材 / 资源 / 预览 / 任务（含跳转产出）；预览走 `/outputs` 通道，非本机宿主给可操作提示｜插件｜**已完成**：四面板全部可用；任务行可直接点开产出（已登记则选中素材，未登记则按路径临时预览）；**非本机宿主**时预览面板顶部给出可操作提示（`data-workbench-host-hint="remote"`：`/outputs` 仅回环注册，请改用 `http://127.0.0.1:…` 打开），有客户端测试（stub `window.location.hostname`）｜R-ENT-2｜T2-2
- [x] **T2-10** RPC 面与客户端 store：项目/素材/资源/任务 CRUD + 客户端一致性刷新（轮询/失效重查，无推送通道）｜插件｜**已完成**：端点 `projects/list|create|remove|rename`、`assets/list|attach|remove`、`resources/list|create|remove`、`tasks/list|assign|cancel`、`outputs/list`、`workflows/*`、`timelines/*`（含 `render|renders|render-cancel`）、`media/ffmpeg`、`maintenance/compact` + 客户端 `createWorkbenchApi`；**一致性刷新策略**（`T6-4` 落地）：面板可见时每 5 秒轮询项目/素材/任务，本地 dirty/saving 文档不覆盖，失败静默重试；错误一律结构化 envelope｜R-AGT-1、R-NFR-2｜T2-2
- [x] **T2-11** 配置口径对齐：复用 `src/config.ts` 与凭证缝；默认值一律读宿主配置，不写死前端｜插件｜**已完成**：工作台不硬编码任何部署值（事实来自 `health`）；**`health` 现在带上 7 字段生效默认值视图**（`resolveDefaultsView`：运行时覆盖 ?? settings 持久默认，与 composer 注入同一口径），工作台只读展示「当前生效参数」（`data-workbench-defaults` + 每字段 `data-workbench-default`，未设置显示"未设置"）；守护测试 `client-no-hardcoding`（产物里不得出现绝对路径与任何服务商/模型名）+ 端点断言 + 客户端断言 7 行｜R-NFR-1、R-BIND-3｜T2-2

## 5. 阶段 3：预留能力边界（计划 §6.2）

- [x] **T2-12** 引用完整性补扫（`R-PRJ-4` 收口）：删资源前除工作流外还要扫**时间轴**；"项目默认绑定"在 V1 无该字段（空集，复核锚点写在 `references.ts` 注释里）｜插件｜`test:` 时间轴里出现资源 id 时删除被拒并指出位置｜回滚：去掉时间轴扫描｜R-PRJ-4｜T2-5
- [x] **T2-13** 资源使用记录（`R-QCK-3`）：产物由某张图跑出来时，把该图的 `resource-reference` 资源记成"用到了"，资源库显示「被哪些素材用过」｜插件｜`test:` 存储（记录/按资源与项目查/同产物去重/项目级联）+ 运行器（跑图后自动记录）+ 端点 `resources/usage` + 客户端显示｜回滚：停止记录并隐藏该行｜R-QCK-3｜T2-5
- [x] **T2-14** `ResourceRecord.scope`（`R-COL-1`，后置）：保留 `project/team/public` 字段，V1 缺省写 `project`，UI 不提供团队/公共入口｜插件｜`test:` 缺省为 project、显式 team 可写、非法值被拒｜回滚：去掉字段｜R-COL-1｜T2-5
- [x] **T2-15** 生效默认值**可改**（`R-CFG-2`）：工作台内编辑 7 个默认值，走与 composer/settings 同一条 `POST /image-video/defaults` 口径（留空 = 清除覆盖回到 settings），改完重读生效值｜插件｜`test:` 客户端用例断言只下发改动过的字段、**字段名是接口名（`imageSize`）而不是界面文案键**｜回滚：隐藏编辑入口（只读展示保留）｜R-CFG-2｜T2-11
- [x] **T3-1** `availability: runnable | planned` 机制 + UI 禁用态与原因文案｜插件｜**已完成**：节点目录带 `availability`（12 runnable / 3 planned）；planned 在节点库与卡片上有独立标记（`data-workflow-availability`、虚线边框、⚠）且参数面板给出原因；**执行侧**由运行器兜底（`T4-4`/`T3-3`：图里含 planned 直接拒绝整次运行）｜R-BND-4｜T2-2
- [x] **T3-2** planned 节点/资源位：`lip-sync` / `face-swap` / `voice-synthesize`（音色只存元数据）｜插件｜**已完成**：三种 planned 类型进目录、可放置可保存但标"未提供"且不参与执行；`T3-3` 的防伪造测试断言它们**不被执行、不被静默跳过、不被标成成功**（含 planned 的图整次运行拒绝，零外部调用）｜R-BND-4、R-MED-5｜T3-1
- [x] **T3-3** 防伪造测试：planned 不执行、不跳过、不伪造成功｜插件｜**已完成**：`tests/planned-capability.test.ts` 三例——① 三种 planned 类型在校验里都被标 `not-runnable` 并带上原因；② 图里一旦含 planned 节点，运行**整次拒绝**（`failed` + 错误里含 planned），**一个外部调用都没发出**、没有任何节点被标成成功、该节点是 `skipped` 且注明"validation"；③ 纯可运行图正常跑通。重试同样拒绝｜R-BND-4｜T3-2

## 6. 阶段 4：专业工作流 MVP（flow 节点流，计划 §6）

- [x] **T4-1** 画布接入：`@xyflow/react` 精确版本 + `WorkflowRecord` 单一事实源 + 保存/重开｜插件｜**已完成**：`@xyflow/react@12.12.0`（精确版本；官方样式表经 `scripts/sync-canvas-style.mjs` 内嵌注入）；`WorkflowRecord` 唯一事实源、**选择不入库**；加/选/拖/连/删/适配窗口；保存/重开＝`workflows/list|save|remove` + 进入工作流模式读回 + 改动 0.8s 去抖静默落库（画布保存四态 `data-workflow-save`）；结构校验（种类/坐标/连线两端/自环/规模上限）；现场几何守护 `scripts/verify-canvas-layout.mjs`。**现场验通（2026-10-15）**：进模式读回 0 节点 → 加 2 节点 → 保存态 saved → **刷新页面重进读回 2 节点**；素材面板「整理重复记录」把历史重复 14→4 条｜R-FLW-1、R-FLW-8｜T3-3
- [x] **T4-2** 节点实现：`creative-input`/`script`/`storyboard`/`asset-reference`/`resource-reference`/`motion-track`/`image-generate`/`video-generate`/`preview`/`publish-asset`｜插件｜**已完成**：节点目录（`src/workbench/workflow.ts`，画布与宿主共用）——12 可运行（V1 十个 + `subtitle`/`render`）+ 3 `planned`（禁用标记与原因）；每个节点有参数面板与目录默认值（缺省参数在保存/运行时按目录补齐，有测试）；`video-generate` 按 `D7` 承载参考视频与 `compare`，模型名留空走宿主默认。**说明**：本期只有生成节点有执行器，其余节点在运行记录里如实记 `skipped`（不伪造成功），语义随阶段 5/6 补全｜R-FLW-2｜T4-1
- [x] **T4-3** 图校验：必填 / 端口类型匹配 / 环检测｜插件｜**已完成**：`validateWorkflow()` 纯函数（必填 8 字段、端口兼容表、自环、悬空连线、三色 DFS 环检测并给出回路、`planned` 不可运行）；画布即时反馈 + 问题节点标红；**宿主在运行前用同一份逻辑拒绝**（运行器单元测试 `refuses to start when the graph fails validation` 断言：校验不过则不调任何工具、整次运行记 failed 并带问题清单）；**现场验通（2026-10-15/16）**｜R-FLW-3｜T4-2
- [x] **T4-4** `WorkflowRunner`：拓扑执行 + 节点记录 + 成功结果缓存 / 重试 / 取消；重试只重跑失败节点及其下游｜插件｜**已完成**：校验不过直接失败并带问题清单；Kahn 拓扑序；生成节点复用对话同一对工具（账本/取消继承）；节点开始即写 `running`（界面看到"正在跑哪个节点"）；上游文本并入提示词、上游产物作首帧；无执行器节点记 `skipped`（不伪造成功）；失败即停 + 下游标"被上游阻断"；**重试只重跑失败节点及下游**（断言前序成功节点不再调外部 API）；取消连带中止在飞生成；`workflows/run|runs|run-cancel|run-retry` + 启动收尾遗留 `running`；画布「运行流程/取消运行/重试失败节点」+ 节点级状态（运行中 2.5s 轮询）。**现场验通（2026-10-16）**：画布上真跑一张图 → `running`（取消可用）→ `succeeded`，节点行显示真实产物 `1792107894148-d2fd6aa6.png`｜R-FLW-3、R-FLW-5｜T4-3｜**补（本轮）**：跨运行成功结果缓存已落地（按工具参数指纹复用，`cached` 标记与 `refresh` 旁路），CHANGELOG 的"已知缺口"随之清空
- [x] **T4-5** `video-generate` 复用现有生成链（参数语义与对话一致，含参考视频/`compare`；按 D7 由本节点承载）｜插件｜**已完成**：运行器把节点参数映射成与对话**同名同义**的工具参数（`model`/`prompt`/`duration`/`resolution`/`aspectRatio`/`image`/`media[].video`/`compare`），单元测试断言映射与"上游产物作首帧"；`compare` 与参考视频按 `D7` 由 `video-generate` 显式承载。**现场验通（2026-10-16）**：画布上选 768P 真跑出 `1792115708086-7b6c8639.mp4`（运行中 → 成功，节点行显示产物）。**现场修的两处**：① 分辨率原写死 480P/720P/1080P 被模型 400 拒 → 改为 owner 指定的 **480P/768P/2K + 模型默认**，运行器对空值不发；② 上游偶发"stream interrupted"这类服务端错误 → 节点级自动重试 3 次（见 T4-4）｜R-FLW-4｜T4-4
- [x] **T4-6** 运行记录与回看：`WorkflowRunRecord` 持久化 + 图快照｜插件｜**已完成**：每次运行落库（含**图快照**与逐节点记录：状态/开始结束/产物路径/字节/错误），只保留最近 50 次；画布顶部「运行」区列出历史运行（时间 · 状态 · 产物数），点任意一条即回看它当时的节点结果（默认看最新）；运行记录随项目删除级联清理。测试：存储级（图快照/去重/级联）+ 客户端（列表 2 条 → 点旧的切到它的失败节点与原因）｜R-FLW-6｜T4-4
- [x] **T4-7** 模板：至少内置 3 个可用模板｜插件｜**已完成**：`WORKFLOW_TEMPLATES` 三个——文案→分镜→图→视频、图片→视频→字幕→渲染、参考视频复刻（含 `compare`）；模板带示例值，实例化后**直接通过图校验**（单元测试对每个模板断言 `validateWorkflow().ok`，即"可直接跑"）；画布有模板下拉 + 「套用模板」。顺带修正分镜端口语义（分镜表是**文字**输出，否则上述链路类型不匹配）｜R-FLW-7｜T4-4

## 7. 阶段 5：时间轴精剪 MVP（计划 §7）

- [x] **T5-1** `TimelineRecord` 模型与轨道/clip 操作（video/audio/subtitle）｜插件｜**已完成**：`src/workbench/timeline.ts`（三轨 + clip：素材**路径引用**/字幕文本/起点/时长/源内偏移/字幕样式，帧率、总时长函数）+ 校验（非法轨道种类、负数/NaN 时间、零时长、字幕缺文本、视频/音频缺路径、重复 clip id、超 400 clip 上限、**内联字节** data URL/超长 base64 一律拒）+ 存储（`timelines` 文档、增删改查、随项目级联）+ 端点 `timelines/list|save|remove` + 工作台「时间轴精剪」三轨面板（从素材加入 clip、写字幕、改起点/时长、删 clip、自动保存、总时长显示）。**测试**：模型/存储 8 例（含"三轨各 3 clip 保存重开完整恢复"+ 拒绝内联字节）+ 端点 1 例 + 客户端 1 例（三轨渲染、加入 clip 与字幕、自动保存落库、重开后恢复）｜R-TML-1、R-TML-2｜T4-7
- [x] **T5-2** 时间轴预览（不渲染的顺序预览 + 与导出口径差异说明）｜插件｜**已完成**：面板有播放头滑杆（`data-timeline-playhead`），按时间取当前片段（图 `<img>`/视频 `<video>`，走 `/outputs` 只读通道）+ 按样式把当刻字幕叠在画面上，旁注"不做转码、导出可能差一两帧"。**关键**：预览与导出**共用同一份边界判断** `activeClipAt()`（`src/workbench/timeline.ts`），并有阈值断言——测试遍历导出侧每个切分点，要求预览侧最近切换点与之相差 ≤ 1 帧（30fps 容差 33.3ms）｜R-TML-3｜T5-1
- [x] **T5-3** 字幕轨：编辑 + 样式 + 烧录开关｜插件｜**已完成**：字幕文本与样式（字号 8–200/`#rrggbb`/上中下）都可编辑，模型级校验拒绝越界；`burnSubtitles` 随文档落库；**导出侧**由 `buildRenderArgs` 决定——关掉烧录整段不生成 `drawtext`，字幕数据仍留在文档里（测试断言 filter graph 无 `drawtext` + 存储往返后文本仍在）｜R-TML-4｜T5-1
- [x] **T5-4** ffmpeg 集中解析与特性检测｜插件｜**已完成**：唯一解析点（`DSH_FFMPEG_PATH`→PATH→常见位置）+ 版本/编码器检测；`MEDIA_FFMPEG_UNAVAILABLE`/`NOT_EXECUTABLE`/`ENCODER_MISSING` 三码各带下一步动作；`media/ffmpeg` 端点支持严格诊断指定副本；面板显示状态并可重新检查。测试：模块 6 + 端点 1 + 客户端 1｜R-TML-6、R-TML-7｜T5-1
- [x] **T5-5** `RenderService`：时间轴快照 → filter graph → 进度/取消/输出校验；快照冻结后编辑不影响进行中的渲染｜插件｜**已完成**：`freezeTimeline()` 先深拷贝成快照（测试断言冻结后改原文档不影响渲染）；`planVideoSegments()` 把视频轨排成"片段 + 黑场填充"（重叠直接拒；尾部补黑对齐总时长）；`buildRenderArgs()` 拼 `scale/pad/setsar/fps/format → concat →(可选)drawtext→ libx264 + faststart`；进度靠 `-progress pipe:1` 的 `out_time_ms`；取消即 SIGKILL + **清理半成品**；导出后用 `ffmpeg -i` 实测时长并与时间轴比对（**±1 帧**超差即判 `MEDIA_OUTPUT_INVALID`）。宿主侧 `RenderRegistry` 提供任务快照/轮询/取消（`timelines/render|renders|render-cancel`），**成功的产物自动登记成素材**；面板有「导出成片 / 取消导出」+ 2 秒轮询进度。**真机验证**（自造 testsrc 素材，不花生成 token）：导出时长 2000ms ±1 帧、进度回调有值、取消后无残留文件、端点侧产物已登记为素材｜R-TML-5｜T5-4
- [x] **T5-6** 导出失败面覆盖（素材丢失 / 磁盘不足 / 编码不支持 / ffmpeg 缺失）｜插件｜**已完成**：素材不存在→`MEDIA_ASSET_MISSING`（**起 ffmpeg 前**就拦下，文案指到具体片段与路径）；ffmpeg 不可用/缺编码器→沿用 T5-4 的码与文案；ffmpeg stderr 映射磁盘满→`MEDIA_DISK_FULL`、`Unknown encoder`→`MEDIA_ENCODER_UNSUPPORTED`、spawn 失败→`MEDIA_FFMPEG_UNAVAILABLE`；成功但产物为空/时长超差→`MEDIA_OUTPUT_INVALID`；失败与取消都**不留半成品**。测试 4 例（用假 ffmpeg 脚本模拟 stderr，不依赖真实故障）｜R-TML-5、R-TML-6｜T5-5

## 8. 阶段 6：三模式联动与 Agent

- [x] **T6-1** 对话卡片入口："发送到工作台" / "放入时间轴"（不改卡片现有信息与播放）｜插件 + 相邻插件（threevideo 侧）｜**已完成**：相邻插件媒体卡片动作行新增两个按钮（新增 `workbench-bridge.ts`，只在装了工作台时启用；工作台没装则不渲染 ✓ 优雅降级）；卡片**只传文件路径**，由工作台宿主经新端点 `assets/quick-add` 决定放进哪个项目（默认最近更新的项目，没有就建「对话素材」）、`intoTimeline` 时用最近时间轴或自动建三轨并在视频轨末尾接片段；素材登记幂等、字节数由宿主补齐。**现场验通**：卡片上出现两个按钮且原有动作不变，点两次分别提示"已有这条素材 / 已在素材里，放入时间轴"，项目素材出现该 PNG、时间轴片段 3→4。跨包改动已登记 `FORK-FEATURES.md` R10｜R-QCK-4、R-PRJ-7｜T5-6
- [x] **T6-2** 模式切换状态保真：A→C→B 往返不丢项目/素材/画布/时间轴｜插件｜**已完成**：项目、画布（节点/连线/位置）与时间轴（三轨 clip）都存工作台状态与文档里，切模式只换视图不重置数据；画布与时间轴分别有"进入模式才读回"的加载效应，因此往返不会互相覆盖。**测试**：A（画布 1 节点，位置 `{x:123,y:45}`）→ C（时间轴 2 clip）→ B（快速创作）→ 回画布/时间轴，断言节点位置与 clip id **逐字段一致**，项目数不变｜R-ENT-3｜T6-1
- [x] **T6-3** Agent 工具面：项目/素材/时间轴/工作流/任务（照计划 §8 逐条落地，含单次批量上限）｜插件｜**已完成**：五个工具 `workbench_projects`（list/create/rename）、`workbench_assets`（list/attach）、`workbench_timeline`（list/add-clip/export）、`workbench_workflow`（list/save/run/runs）、`workbench_tasks`（list/renders/cancel），注册在 effect 内（回滚=摘掉注册）。**反幻觉三条**：① 动作取值写进描述，不认识的动作把合法清单抛回去；② 引用必须真实存在（未登记的素材路径直接拒，并提示先 attach；不存在的项目/时间轴/流程都给"先 list"的下一步）；③ **节点缺画布坐标时工具自己排布**，不让模型编坐标；批量上限 `limit≤50`、单次 ≤20 个片段。**验收测试**：`tests/workbench-tools.test.ts` 7 例——其中 R-AGT-2 那条"把素材拼成 10 秒的片子并导出"端到端跑通（4s+3s+3s=10000ms，落库 `totalMs=10000`，导出起任务拿 renderId）｜R-AGT-2｜T6-2
- [x] **T6-4** 双向一致刷新：工具写 → 客户端轮询/失效重查（没有推送通道）；UI 写 → 工具读到最新｜插件｜**已完成（轮询口径，非"实时"）**：工作台在**面板可见时每 5 秒**轮询项目/素材/任务（`data-workbench-refreshed` 计数可观测），因此 Agent 用工具建的项目**无需手动刷新**就会出现；**本地正在编辑的文档（画布/时间轴 dirty/saving）不被轮询覆盖**，避免打断输入。反方向（UI 改名 → 工具读到新名字）本来就走同一份宿主文档，天然一致。**测试**：模拟 Agent 在宿主侧新建项目后，客户端在 ≤9 秒内（实现为 ≤5 秒）出现在项目下拉里。**口径写进实现注释**：延迟 ≤5 秒、面板不可见不轮询、失败静默重试｜R-AGT-3｜T6-3
- [x] **T6-5** 破坏性工具边界：删除素材/项目、覆盖项目包需显式参数与拒绝策略；默认配置下模型不能无确认删除被引用素材｜插件｜**已完成**：工具面**刻意不提供任何删除动作**（删除仍只在工作台 UI 里，且是两步确认）——测试逐条断言五个工具的文案里不出现 delete/remove/删除；唯一有破坏性的 `cancel` 必须显式给 `taskId` 或 `renderId`，描述里写明"只有在用户明确要求时才调用"，且对不存在的 id 如实返回 `false` 而不是假装成功｜R-AGT-4｜T6-3

## 9. 阶段 7：稳定性与发布

- [x] **T7-1** client bundle 体积门禁（阈值 = 首次构建值 +20%，记入 CHANGELOG）｜插件｜**已完成**：基线实测 **raw 548,282 B / gzip 121,161 B**（记入 CHANGELOG），预算 +20%；`scripts/bundle-budget.mjs`（纯函数，门禁与测试共用同一份实现）+ `scripts/check-bundle-size.mjs`（超预算列明细并非零退出）+ `pnpm run check:bundle`；**2026-10-22 A-6 外置后基线重置为 raw 427,503 / gzip 89,329**（见 §13），当前实测 83%（含 +20% 余量）｜R-NFR-3｜T2-11
- [x] **T7-2** 错误可操作性覆盖：网络/服务商/ffmpeg/磁盘/迁移各一条断言｜插件｜**已完成**：`tests/error-actionability.test.ts` 三组断言——① 服务商/HTTP（401 Key 无效、403 未开通、429 配额含 Retry-After、409 幂等冲突、5xx 可重试且带原文）；② **数据迁移**：工作台 JSON 损坏时报"哪个文件 + 先备份再删 + 否则一直失败"（本轮补的实现）；③ ffmpeg 缺失/无权限/缺编码器的机器码与装法。磁盘满/编码器不支持在导出失败面测试里另有三例｜R-NFR-5｜T5-6
- [x] **T7-3** 结构化日志：任务 ID / 节点 ID / 耗时 / 服务商可串联｜插件｜**已完成**：三类事件各一条 JSON——① `generation`（`taskId`/`kind`/`status`/`durationMs`/`model`/`prompt`/服务商与产物来自工具 outcome）；② `workflow-node`（`runId`/`nodeId`/`kind`/`attempt`/`status`/`durationMs`/产物或错误）；③ `render`（`renderId`/`timelineId`/`status`/`durationMs`/`bytes`/`outputPath`，失败带机器码）。三个钩子都是可选注入（账本/运行器/导出表），宿主接到 `ctx.logger.info` 输出单行 JSON；测试断言三类事件的字段齐全｜R-NFR-4｜T7-2
- [x] **T7-4** 真机证据：媒体流程 8 步 + 一次 MP4 导出（附任务 ID）｜插件｜**已完成**：`docs/archive/2026-10-31/GATE-1-EVIDENCE.md` 汇总——① 登记素材（幂等，重复登记 created=false）；② 画布真跑生成（图像任务与产物 `1792107894148-d2fd6aa6.png`）；③ 运行记录逐节点状态（`running → succeeded` + `attempts`）；④ 时间轴三轨拼片（`[1,0,0]`）；⑤ 顺序预览与字幕样式（预览切换点与导出切分点一致，阈值 1 帧）；⑥ ffmpeg 能力探测（`ok · 8.0`）；⑦ **导出成片**（render `render-mvaj8rwa-2ch5b` / `succeeded 100%` / 产物 `1792128846545-61h1j9.mp4`）；⑧ 产物自动登记成素材（`时间轴导出（tml-…）`）。全部为**零生成花费**路径（已有产物 + 本机 ffmpeg）｜R-NFR-5｜T5-6
- [x] **T7-5** ffmpeg 交付口径结论（sidecar 打包 vs 安装检测）并回填需求 §14-D3｜插件｜**已完成**：结论 = **安装检测 + 允许覆盖路径**（`DSH_FFMPEG_PATH`），不打包 sidecar；理由（每平台 60–100 MB、私有插件只复制 `lib`、授权/更新成本）与代价（非开发机要用户自装，因此导出前必须探测并给装法）写进 REQUIREMENTS §14-D3；实现见 `T5-4`｜R-TML-6、R-TML-7｜T5-4
- [x] **T7-6** 发布门禁清单 + 打 tag（`v0.x.y-workbench-N`）｜插件｜**已完成**：`docs/RELEASE.md` 给了四道门（typecheck / 全量测试 / 构建 / 体积门禁，一条命令 `bash scripts/gate.sh`）+ 真机证据要求 + 交付面检查 + tag 命名与流程 + 事后冒烟；**已按 owner 指令打 tag `v0.3.1-workbench-1`**（CHANGELOG 的 `[Unreleased]` 已定稿为该版本）｜R-NFR-2｜T7-4
- [x] **T7-7** CI 补测试步骤：`.github/workflows/ci.yml` 增加 `pnpm run test`（当前只 typecheck+build），并接入体积门禁｜插件｜**已完成**：CI 在 Build 之前跑 `pnpm run test`，Build 之后跑 `pnpm run check:bundle`（体积门禁）｜R-NFR-2｜T7-1

## 10. 阶段 8：本地项目包与资源包（计划 §5.6、§9 阶段 8）

- [x] **T8-1** 项目包导出：JSON 清单（含包格式版本）+ 素材目录 + 校验和｜插件｜**已完成**：`src/workbench/package.ts` 导出**目录形态**的包（不为一期引入 zip 依赖）——`manifest.json`（`formatVersion` + 项目/资源/时间轴/工作流/任务 + 每条素材的包内路径/字节数/**sha256**）+ `files/<assetId>-<原名>`；源文件缺失**如实记 `missing`**、不假装导出成功；端点 `packages/export`（默认落到 `<outputsDir>/../packages/<projectId>`）。测试 2 例（清单字段与校验和逐项核对、缺文件如实记、未知项目拒绝、目录名安全化）｜R-PRJ-5｜T7-6
- [x] **T8-2** 导入：合并素材 / 仅结构 + 缺失清单；包内活动任务一律转 `imported-idle`，不自动续跑｜插件｜**已完成**：`importProjectPackage()`——校验 `plugin` 与 `formatVersion`（未来版本明确拒绝并说明支持范围）；`merge` 模式把包内文件**复制到本机 outputs** 并逐条比对 **sha256**（不符进 `missing`）；`structure-only` 不复制文件、把素材记为"指向原路径"并全部进缺失清单；**时间轴 clip 与节点参数里的旧路径会被重写**到新落地的路径（模型不用自己猜）；资源同名冲突默认**跳过**并列出；任务一律 `imported-idle`（新增状态 + 客户端文案），**绝不自动续跑**。测试 3 例（往返：素材落地/路径重写/任务改名与状态；篡改副本按校验和识破；格式版本拒绝 + 仅结构）｜R-PRJ-6｜T8-1
- [x] **T8-3** 资源包导出/导入与去重：同名资源不覆盖，冲突列"跳过 / 重命名 / 替换"｜插件｜**已完成**：`exportResourcePackage()` 产出 `resources.json`（格式版本 + 源项目 + 全部资源，含轨迹关键帧，**无字节**）+ `importResourcePackage()` 按 `skip`（默认）/`rename`（`X (2)`）/`replace` 处理同名同 kind 冲突并逐条报告 `skipped/renamed/replaced`；未来格式版本明确拒绝；端点 `packages/export-resources|import-resources`。测试：三策略各断言 + 版本拒绝｜R-PRJ-6｜T8-2
- [x] **T8-4** 跨机器验证（含完全断网打开本地项目、资源包导入不覆盖同名）｜插件｜**已完成（以可复现的自动化口径落地）**：测试把包**复制到另一个目录**（模拟搬到另一台机器）、用**另一套存储目录**导入，断言结果**自包含**——素材落在本机 outputs、时间轴 clip 指回该路径、序列化结果里**不再出现源机器的临时路径**；整条导入链只用文件系统（无网络调用），因此断网可用；资源包导入默认 `skip` 不覆盖同名（本机版本保留）。**如实说明**：真机跨机器一次性验证需人工在第二台机器执行，自动化覆盖的是"包 + 路径重写 + 无网络依赖"这三点｜R-PRJ-6、R-NFR-6｜T8-3

## 11. PR 切片与并行批次

**PR 切片**

| 切片 | 任务 | 内容 | 可验收的一句话 |
|---|---|---|---|
| PR-1 | T1-1 … T1-7 | client 半边 + 右栏 tab + 三模式骨架 + RPC 健康检查 + 生命周期测试 + 桌面装载实测 | 装上插件能看到工作台 tab，卸载后什么都不剩 |
| PR-2 | T1-8 … T1-10 | 零回归验证 + 窄窗/主题 + 产物与指针提交 | 左中两栏与现有出图/出片不变 |
| PR-3 … | 每个阶段一个 PR（阶段 2 → 8） | 见各阶段任务 | 该阶段门禁 |

**并行批次（同批次内可并行，文件集不重叠）**

| 批次 | 可并行任务 | 备注 |
|---|---|---|
| B0 | T0-2 / T0-3 / T0-4 / T0-5 | 决策与口径互不冲突，可同一批处理 |
| B1 | T1-1 → T1-2 →（T1-3、T1-5 可并行）→ T1-4 → T1-6 | 构建面必须先落地；T1-9 与 T1-8 可在骨架后并行 |
| B2 | T2-1 → T2-2 →（T2-3、T2-4、T2-7 可并行）→（T2-5、T2-6、T2-8）→ T2-9 →（T2-10、T2-11） | 存储层是瓶颈，先做 |
| B3 | T3-1 → T3-2 → T3-3 | 串行 |
| B4 | T4-1 →（T4-2、T4-3）→ T4-4 →（T4-5、T4-6）→ T4-7 | 画布与校验可并行 |
| B5 | T5-1 →（T5-2、T5-3、T5-4）→ T5-5 → T5-6 | ffmpeg 解析先于渲染 |
| B6 | T6-1 → T6-2 →（T6-3、T6-4、T6-5） | 工具面可并行 |
| B7 | T7-1 / T7-2 / T7-3 / T7-4 / T7-7 可并行 → T7-5 → T7-6 | 发布门禁最后 |
| B8 | T8-1 →（T8-2、T8-3）→ T8-4 | 包格式先定 |

## 12. 附：任务 → 需求速查

| 阶段 | 主要覆盖需求 |
|---|---|
| 0 | `R-BND-1..5`、`R-NFR-4`（口径收敛） |
| 1 | `R-ENT-1..6`、`R-BND-1..5`、`R-NFR-2` |
| 2 | `R-PRJ-1..4`、`R-MED-1..6`、`R-TSK-1..3`、`R-QCK-2..4`、`R-CFG-1..2`、`R-NFR-6` |
| 3 | `R-BND-4`、`R-MED-3` |
| 4 | `R-FLW-1..8` |
| 5 | `R-TML-1..7` |
| 6 | `R-QCK-4`、`R-PRJ-7`、`R-ENT-3`、`R-AGT-2..4` |
| 7 | `R-NFR-1..5`、`R-TML-5`、`R-TML-7` |
| 8 | `R-PRJ-5`、`R-COL-2`、`R-BND-3` |

## 13. v1.0.0 发布轮（2026-10-23，A-6 / A-10 / P1）

- [x] **A-6 体积改造定稿：自包含 + 按需加载**｜插件｜**已完成**：入口拆成注册壳（44,782 B）
  + 界面 chunk（793,139 B，含 React Flow 连 d3 闭包，首次打开工作台才下载）；入口 **−94.6%**、
  总产物仅 +0.4%；**宿主零改动**（不再要求 `@xyflow/react` 平台词，装到任意 DSH 都有画布）。
  否决方案与根因记录见 `docs/archive/2026-10-31/A6-BUNDLE-EXTERNALIZE.md`｜R-NFR-1、R-NFR-3
- [x] **A-10 模型流重试恢复**｜宿主 profile（用户态配置）｜**已完成**：真问题不是插件没挂
  （`@deepseek-ai/dsh-llm-retry` 早在 base bundle 且未禁用），而是 profile 的 `retryPolicy` 段丢失
  → 回落到框架默认（5 次/500ms）。按 fork 台账 **R26** 恢复 `normal` + 8 次 + 退避 1s→20s；
  宿主侧加回归守卫（`packages/bundle/base/tests/base.spec.ts`）｜R-NFR-5
- [x] **P1 发布 v1.0.0**｜插件｜**已完成**：版本三处同步 `1.0.0`；发布说明
  `docs/archive/2026-10-31/RELEASE-NOTES-v1.0.0.md`、数据迁移说明 `docs/MIGRATION-SCHEMA-V4.md`、3 分钟演示脚本
  `docs/archive/2026-10-31/DEMO-3MIN.md`、示例项目包 `examples/hello-workbench/`（真实导出实现生成 + 导入验收测试
  `tests/example-package.test.ts`）、界面交接 `docs/archive/2026-10-31/HANDOFF-UI-DETAILS.md`；tag
  `v1.0.0-workbench-78`
- [x] **发布门禁补齐**｜插件｜**已完成**：`@vitest/coverage-v8` 未声明导致 `gate.sh` 第 5 步
  `MISSING DEPENDENCY` → 声明后 **5/5 全绿**（822 passed / 5 skipped；覆盖度 83.83·72.46·83.2·86.81）
- [x] **零花费导出冒烟**｜插件｜**已完成**：`scripts/smoke-export.ts` 用 ffmpeg 本地合成夹具走真实
  导出：成片 76,309 B / 3000 ms + 封面帧 + 随片 SRT + 自动登记素材 + 台账 succeeded，**0 次模型调用**
- [x] **自包含 chunk 真机核对**（2026-10-23 20:32）：宿主壳已回退不含 `@xyflow/react`，
  启动图插件行 `external: null`；入口 39,347 B 走 `require.async("./client.Workbench.js")`；
  chunk 200/778,226 B 注册为 `client.Workbench.js`；画布 **5 节点 / 2 边 / 1 viewport** 渲染正常
  → 「装到任何 DSH 都有画布」在真实 Electron 宿主上成立
- [ ] **真实生成验收（owner）**：图片 1 次 + 视频 1 次（产生费用），留任务 id 与产物路径

## 14. 收口轮（2026-10-31，`v1.0.1-workbench-79`）

> 目的：为「快速创作页面重做」腾出干净基线。本轮**不改任何功能行为**，只做清场 + 进度整理 + 收口。
> 权威现状快照见 `STATUS-2026-10-31.md`，新路线见 `ROADMAP.md`。

- [x] **收口快照落库**：`docs/STATUS-2026-10-31.md`——能力现状 / 12 条硬约束（每条带证据）/ 未做清单 / 下一轮规划输入
- [x] **死代码清场**：删 25 个未使用 locale key（zh/en 同步；`fusionCrop{X,Y,Width,Height}` 由模板字符串动态拼接，保留）+ 5 条无引用 `.iv-*` 样式规则；**无文件级死代码**（103 个源文件逐个反查引用，零孤儿）
- [x] **文档归档**：20 份一次性过程文档 → `docs/archive/2026-10-31/`；活文档收敛到 11 份并逐个改好引用（含 `REQUIREMENTS` / `RELEASE` / `UI-POLISH-PLAN` 与两处代码注释）
- [x] **过时脚本删除**：`check-scope.mjs`（双轨越界自检，双轨已结束）、`agent-restart.sh` / `agent-stop.sh`（一次性运维脚本）
- [x] **路线图重排**：`ROADMAP.md` 以「快速创作页面重做」为主线；其余能力转冻结；模块级删减清单交由 owner 拍板
- [x] **账本回填**：上一版 `ROADMAP` 里 10-21 的过期 ❌ 项（参数下拉 / 多参考图 / 进度 / 导出历史 / 模板 / 批量操作 / 片段手柄）真实状态写入快照第 2 节
- [x] **版本与 tag**：`package.json` / `src/version.ts` 同步 `1.0.1`；tag `v1.0.1-workbench-79`；Harness 子模块指针同步
- 说明：本轮不动领域层（`src/workbench/*`）、宿主 RPC、测试护栏；五道门全绿后提交

## 15. 快速创作重做与各分区迭代（2026-11-12 ～ 2026-12-03，全部完成）

> 10-31 收口后 owner 拍板「先重做快速创作，其余冻结维护」，实际执行中又因为用户逐轮反馈扩展到
> 剧集重构、三 pane 重设计、提示词库与画布交互。本节的每条都已落地并有测试；验收数字按当时
> 各轮汇报（最新基线见 §16）。详细经过见 `CHANGELOG.md` 的 1.0.2 ～ 1.0.8 与各日期条目。

### 15.1 快速创作重做（R7，v1.0.2 ～ v1.0.8）

- [x] **R7-1 快速创作页一屏闭环**｜插件｜生图 / 融合生图 / 生视频三页签，提示词→参数→模型→生成→结果同屏；`QUICK-CREATE-REDESIGN.md` 为规划书，代码落在 `Workbench.tsx` 的 paneCreate｜回归：`tests/client-*.test.tsx` 8 条行为契约保留｜R-QCK-*｜§14 收口
- [x] **R7-2 生成中为 Cancel 与已耗时**：AbortSignal 一路递到宿主；服务商不给百分比就不伪造进度｜`test:` `client-episodes` 等｜R-QCK-4｜R7-1
- [x] **R7-3 入口按钮加大 + 参数条只留「已覆盖」徽章**｜插件｜`.iv-defaults-actions .iv-btn` 28px/12px；宿主回滚 `defaultsBuiltin`，`data-default-source` 保留排障用｜`test:` `workbench.client` 重写｜R-CFG-1｜R7-1
- [x] **R7-4 两组分区页签统一规格**：`.iv-quick-tabs--minor .iv-btn` 对齐 `.iv-tab`（32px / 0 12px / body 字），靠左起排；`client-design-system` 加同规格断言｜R-NFR-3｜R7-1
- [x] **R7-5 浮层不吞噬点击**：凡覆盖顶栏 `.iv-top`（`-webkit-app-region:drag`）的浮层整层 `no-drag`——帮助 / 模型详情 / 预览放大 / 画布最大 / 连接弹层；CDP 测不出来，靠真机几何定位｜`test:` `client-design-system` 门禁｜R-NFR-3｜R7-1
- [x] **R7-6 更新提示（L1）**：`update/check` RPC 查 npm latest（官方源→镜像回落，30 分钟缓存）；顶栏「新版 vN」胶囊、帮助浮层检查与去更新（经 `pluginNavigation.openBundle` 交 DSH 官方流程）｜`test:` `rpc-new-endpoints`｜R-NFR-6｜v1.0.7

### 15.2 剧本 / 分镜 / 剧集（v1.0.8 + 12-02 各轮）

- [x] **S-1 分镜六字段全链路**：`shotSize/lighting/dialogue/sound/camera/finalPrompt` 六字段贯通「剧生成分镜 / 集生成段 / 段生成分镜」三条路径（集生成段顺带自动出分镜），没有的留空不编造；`finalPrompt` 为工作流节点提示词的唯一优先来源｜`test:` `episode-shot-fields`、`client-shot-fields`｜R-SCR-*｜R7-1
- [x] **S-2 旧宿主六字段兜底**：Electron 启动时加载 RPC bundle，新逻辑磁盘更新不进内存；客户端 API 边界统一补字段 + `shot-fields.ts` 避 chunk 同步 require 门禁 + 生成结果回填 `storyboards/save`｜`test:` `client-shot-fields`｜R-NFR-2｜S-1
- [x] **S-3 分镜卡片 / 表格双视图**：表格逐格编辑与重均分时长，卡片结构化字段；「合成最终提示词」确定性拼接可重复执行、结果可手改；「重拆本镜」接 `storyboard/replan`｜`test:` `client-episodes`｜R-SCR-*｜S-1
- [x] **S-4 一段一集一画布**：顶部集选择器同时驱动剧本页与画布；工作流 id `wfl-ep-<episodeId>`；切集前 dirty 保存 + 自动保存竞态保护；一键导入本集工作流复用 `workflows/sync-episode`，幂等覆盖不追加｜`test:` `client-workflow-per-episode`、`client-episodes`｜R-FLW-*｜S-1
- [x] **S-5 三处交互修正**：去掉分隔线与折行；「同步到工作流」外露可重复点击不耗 token、每次用最新分镜覆盖；「开始分段」支持自定义段数（集/段/镜三处摘要按括号显示，自动模式回显「（自动）」）｜`test:` `client-episodes`、`client-script-tabs`｜R-QCK-*｜S-1
- [x] **S-6 文案与 405 提示**：`pipelineScriptLabel` 改「本集创意」；`/image-video` 未注册导致 HTTP 405 时工作台与连接弹层改显「完全退出 DSH 重开」指引，不再甩 transport failure 原文｜`test:` `client-rpc-transport`｜R-NFR-4｜R7-1

### 15.3 素材 / 资源 / 预览 / 提示词库（12-02 各轮）

- [x] **M-1 剧集资源同款列表**：「剧集全部资源」→「剧集资源」，列表形态与「本集已选」一致；数据取全剧所有资源（含各集未用），搜索 + 加入本集｜`test:` `client-series-resources-list`｜R-MED-*｜S-4
- [x] **M-2 高级资源视图删除**：`ResourceFoldersPanel.tsx` 与其测试移除；类型分栏 / 新建资源 / 行内参考图 / 使用记录 / 改名一并去掉｜`test:` 资源相关 5 份重写｜R-MED-*｜M-1
- [x] **M-3 素材入本集同步入本剧**：按路径复用或新建 `ResourceRecord`，`resourceRefs` 与老 `assetRefs` 去重；分类改资源本体 `folder` 单一口径，本集/本剧/其它集同文件或同资源双向同步；宿主 `resolveRefCategory` folder 优先｜`test:` `client-resource-*`、`workbench-episodes`｜R-MED-*｜M-2
- [x] **M-4 预览放大与 mp4 播放（三轮）**：放大态解除主题层 `height:clamp()` 压制；新增 `media-kind.ts` 扩展名优先归一化（记录 kind 只兜底）统一所有预览入口；结果卡与素材行播放徽标改成真按钮、点一下送进预览自动播；`previewAsset` 加 `autoplay` 与 `previewAutoplayPath` ref 避 effect 抢先复位｜`test:` `client-preview-media-kind`（5 例）、`client-modern-theme`｜R-QCK-*｜R7-1
- [x] **M-5 提示词库**：新增独立面板（列表 / 搜索 / 分类筛选 / 编辑弹窗 / 删除确认 / 使用），快速创作与提示词页均可「存入提示词库」；`prompts/list|save|remove|check|extract` 端点带 `category`/`source`；目录统一到 `WorkbenchStore.directory` 并对旧目录只读迁移；项目包携带 `prompts[]`，不足 10 条用 `DEFAULT_PROMPTS` 补齐，导入同 id 另存不覆盖｜`test:` `client-prompt-library-panel`、`prompts-library`、`project-package`｜R-QCK-*｜R7-1

### 15.4 画布节点体验（12-03 两轮）

- [x] **W-1 引用展示与断链**：检视器「引用」区列出上游入边来源（图标 + 类型 + 产出名），每条可删——`applyGraph` 删边进撤销栈并写回文档；无入边显示空态｜`test:` `workflow-canvas.client`｜R-FLW-2｜S-4
- [x] **W-2 「只跑这个节点」语义修正**：`RunOptions.exactOnly` = 恰好这些节点、不连带下游（原 `only` 是重试闭包语义），链路 client.api → RPC `workflows/run.exactOnly` → `selectRunNodes`；「运行流程」仍跑全图｜`test:` `workbench-runner`、`workbench-rpc-endpoints`｜R-FLW-4｜W-1
- [x] **W-3 节点自定义名**：`WorkflowNode.label?`（60 字、空串回落），检视器标题位直接编辑，卡片 / 引用 / aria-label 同步，JSON 往返保留｜`test:` `workflow-canvas.client`、`workflow-io`｜R-FLW-2｜W-1
- [x] **W-4 引用缩略图**：有 `outputPath` 的引用按扩展名显示图片 / 视频首帧缩略图（44×30、contain），无产出显示节点图标｜`test:` `workflow-canvas.client`｜R-FLW-2｜W-3
- [x] **W-5 以图生图**：新增 `PortKind='image'`，`image-generate` 改 `image→image` 端口（收文本 / 图片 / 素材，不收视频，守住 B1 跨镜回连护栏）；执行器 `upstreamImageOutput()` 取上游图片产物作 `image` 参数｜`test:` `workflow-catalog`、`workbench-runner`、`workbench-episode-sync-export`｜R-FLW-1｜W-1

### 15.5 本轮验证基线（2026-12-03 收口态）

- 收口当时全量：227 文件通过 | 3 跳过，1553 用例通过 | 5 跳过，0 失败；最新基线见 §16.2。
- 未做真机复核的条目（M-4 第三次、W-1～W-5）需在宿主重启后按 CHANGELOG 的「真机建议」逐项点验；其余条目均有现场证据（见 CHANGELOG 对应轮次）。

## 16. 一镜一分镜节点与引用选择器（2026-12-03）

### 16.1 需求与落地

- [x] **W-6 分镜节点语义重写**：`storyboard` 从「分镜数=4」规划节点改为**一镜一节点**——输入 `prompt`/`ratio`/`size`/`refs`/`shotSize`/`lighting`/`dialogue`/`sound`/`camera`/`duration`，输出 `any`；`NODE_EXECUTORS` 加 `compose`，纯计算不调模型｜`test:` `workflow-storyboard-node`｜R-FLW-2｜W-5
- [x] **W-7 最终提示词即节点结果**：新增 `storyboard-prompt.ts`（`composeStoryboardPrompt` / `storyboardPromptText`），卡片像图片产物一样展示合成结果，改输入实时更新；下游 `upstreamTexts()` 从分镜节点读，`buildArgs` 按行去掉同步副本的重合内容｜`test:` `workflow-storyboard-node`、`workbench-episode-sync-export`｜R-FLW-4｜W-6
- [x] **W-8 检视器按下游激活属性**：连图片节点才显示比例/尺寸，连视频节点才额外显示秒数，面板顶部用胶囊标出激活的下游；无下游时全显｜`test:` `client-workflow-storyboard`｜R-FLW-2｜W-6
- [x] **W-9 同步结构与字段同步**：`buildEpisodeWorkflow` 每镜 `sb → img → vid` 三节点（幂等），七字段仍留 image/video 副本供双向回写；画布改分镜输入同步副本并重算 `finalPrompt`，签名纳入分镜节点｜`test:` `workflow-storyboard-node`、`workflow-node-semantics`｜R-FLW-1｜W-7
- [x] **W-10 引用节点缩略图补全**：卡片只认 `params.path` 导致旧数据/剧本引用写入的素材只有 id 时缩略图空白；新增 `referencePathFor()` 按 id 回查素材/资源目录，播种与运行记录 effect 共用，目录异步到达也刷新；视频引用改画首帧 + 播放徽标而非文件名条带｜`test:` `client-workflow-node-semantics`｜R-FLW-2｜W-9
- [x] **W-11 素材选择器重做**：窄下拉改成 360px 弹层内两列网格卡片（大缩略图 + 名称 + 文件名），标题栏/关闭按钮、按名称与路径搜索、一键清空、↑↓/Enter/Esc 键位；Esc 只关浮层｜`test:` `client-workflow-node-semantics`、`client-design-system`｜R-NFR-3｜W-10
- [x] **W-12 换素材后卡片即时刷新**：选择只改 params 不改播种，运行记录 effect 的依赖不含 params，导致缩略图停在旧文件；加入引用节点 params 指纹（`id/path/assetId/resourceId`）作重算依赖｜`test:` `client-workflow-node-semantics`｜R-FLW-2｜W-11
- [x] **W-13 浮层脱离检视器**：`position:fixed` + 按触发按钮 rect 计算视口坐标与 480px 宽度，下方空间不足翻到上方，resize/scroll 重定位；卡片缩略图 76→92px，检视器 266→300px｜`test:` `client-workflow-node-semantics`、`client-design-system`｜R-NFR-3｜W-12
- [x] **台账与体积**：CHANGELOG 新条目、`scripts/bundle-budget.mjs` 抬总基线到 `1_545_000 / 345_000`（无新增依赖、入口未变、增长全在懒加载 chunk）、样式版本 `2026-12-03.6`｜—｜R-NFR-5｜W-6
- [x] **W-15 视频「点哪里都能播」**：素材行（行/缩略图/文件名/播放徽标）、剧集与本集资源行、画布节点产物统一走 `openMediaPreview()`，视频音频直接进播放器；`WorkflowCanvas.onPreview` 加第三参数 `autoplay`；预览块折叠时点击自动展开；预览舞台首帧整块变 `button`；新增 `openedAssetId` 让「当前素材」与生成表单的 `selectedId` 解耦（看片不污染参考素材）｜`test:` `client-preview-media-kind`、`client-series-resources-list`、`workflow-canvas.client`｜R-FLW-2｜W-14
- [x] **W-14 去掉节点「引用（JSON）」**：`storyboard`/`image-generate`/`video-generate` 的 `refs` 参数全部移除，分镜同步不再写 `JSON.stringify(shot.refs)`，文案键 `paramRefs` 中英两份一并删除；画布引用语义只看连线，旧图里的 `refs` 由 `normalizeGraph` 白名单自动丢弃；`ShotRecord.refs`（剧本侧数据）保留不动｜`test:` `workflow-storyboard-node`、`workbench-episode-sync-export`｜R-FLW-2｜W-13

- [x] **W-16 分镜属性切集 / 切剧不丢**：画布播种从「只看 `record.id`」改为「`id` + 内容指纹（节点/边数 + 每节点 `[id, params]`）」，一集一画布 id 固定导致切回来不重播的问题解决；新增 `selfPushed` 标记区分「画布自己回写」与「外部换图」，避免用户输入被 record 回灌清空；取图 effect 只认属于本剧的集（`episode.projectId === project.id`），堵掉跨项目集 id 算出别集 `wfl-ep-*` → 新建空图 → 覆盖原图的链路；切集保存改为「图存在就写 + 失败重试一次 + 仍失败不换图」｜`test:` `client-workflow-episode-persist`（新建三例）｜R-FLW-1｜W-15
- [x] **W-17 宿主侧用例时序抖动清零**：`workflow-storyboard-node`、`workflow-node-semantics`、`host-media-generate`、`structured-logs`、`e2e-final`、`workbench-tools` 共 7 处固定 `sleep(60~150ms)` 改轮询到「运行不再 running」；渲染队列轮询改看 `queued`（排队中 `status` 也是 `running`）｜—｜R-NFR-5｜W-16

- [x] **W-18 输入一闪就没（画布回灌回路）**：播种 effect 退回只看 `record.id`——上一轮用它判「id + 内容指纹」制造了自激回灌（每次回写都生成新 `record` → 指纹变 → 重播 → 用盘上旧值覆盖 `nodes` 并 `setSelectedIds([])`，表现为输入清空 + 检视器消失）；取图 / 运行 / 重命名三个 effect 的依赖从 `activeProject` 对象收窄到 `activeProject?.id`（轮询每 5s 换引用会重跑取图）；自动保存不再无条件用宿主返回值回灌，只在画布内容自提交后未变时接受，否则重新标 dirty 补存｜`test:` `client-workflow-episode-persist`（+3 例）｜R-FLW-1｜W-16

### 16.2 本轮验证基线（2026-12-03）

- 全量：**232 文件通过 | 3 跳过，1591 用例通过 | 5 跳过，0 失败**（`pnpm exec vitest run --maxWorkers=2 --retry=0`）。
- typecheck、设计门禁、构建、体积门禁均通过；入口 29,830 B / gzip 10,080（预算 30,000 / 10,200），总产物 1,842,717 B / gzip 411,883（预算 1,854,000 / 414,000）。
- 真机建议：宿主完全退出重开后，①三类节点（分镜 / 图片生成 / 视频生成）检视器里不应再有「引用（JSON）」；②素材行任意位置点击、资源行、画布视频节点产物点开都直接进播放；③**在任一节点属性框里连续输入，字必须留住、检视器不能消失**（W-18 的核心，本轮最该点验的一条）；④填好分镜属性后切集、切剧再切回来，节点与属性都还在。
