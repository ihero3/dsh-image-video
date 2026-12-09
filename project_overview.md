# project_overview.md（草稿 · 待用户确认）

> 状态：草稿。依据仓库实际代码逐条核实，不采信文档自述。引用采用 MLA 式文内标注（文件路径, 行号范围），文末附 Works Cited。
> 生成日期：2026-12-09。凡未读到的内容一律标注「未核实」，不推断。

---

## 一、项目定位与构建

本项目是 Cordis 插件 `image-video`，提供文生图、图生图、文生视频、图生视频与工作台界面。插件名与依赖声明见 (index.ts, 127-135)。

服务端入口为 `src/index.ts`，`apply(ctx, rawConfig)` 负责归一化配置、解析唯一输出目录、创建工作台存储与诊断收集器，并注册 `generate_image` / `generate_video` 工具 (index.ts, 151-165)。构建配置包含两套产物：Node/ESM 服务端入口 `src/index.ts` → `lib/`，浏览器/CJS 客户端入口 `src/client/plugin.ts` → `lib/client/plugin.js` (tsdown.config.ts, 77-101)。客户端入口只注册壳层文案，完整界面字典由懒加载 chunk 在加载后交回注册 (plugin.ts, 90-102)。

体积门禁采用双口径：`BUNDLE_BASELINE` 为 raw 30,000 / gzip 10,100，`BUNDLE_TOTAL_BASELINE` 为 raw 2,030,000 / gzip 464,000，预算为基线 ×1.2 (bundle-budget.mjs, 61, 157-165)。门禁要求改动渲染/界面代码后重新构建再检查，否则测到的是旧包 (bundle-budget.mjs, 150-156)。

## 二、分层与职责

| 层 | 位置 | 职责与依据 |
|---|---|---|
| 配置层 | `src/config.ts` | Schemastery schema；服务商联合类型含 threevideo / wanx / minimax / seedance（agent 报告核实，未逐行复核，标注「未逐行复核」） |
| 调度层 | `src/task-manager.ts`、`src/host/rpc.ts` | 异步任务账本与轮询；RPC 统一入口 `createWorkbenchHandler` (rpc.ts, 625-629) |
| 工具层 | `src/tools/generate-image.ts`、`generate-video.ts` | 生成工具注册（agent 报告核实，未逐行复核） |
| 模型适配层 | `src/providers/types.ts` 及 `threevideo.ts` / `wanx.ts` / `minimax.ts` / `seedance.ts` | `ProviderAdapter` 接口与各服务商实现（agent 报告核实，未逐行复核） |
| 提示词层 | `src/workbench/storyboard-prompt.ts`、`shot-prompt.ts`、`src/media/prompt-safety.ts` | 分镜提示词合成与提示词风控（agent 报告核实，未逐行复核） |
| 技能层 | `src/workbench/skills.ts` | 双技能库定义与磁盘持久化 (skills.ts, 1-11) |
| 客户端 UI | `src/client/Workbench.tsx`（8,875 行）、`src/client/panels/*`、`src/client/skill-tokens.tsx` | 主工作台与各面板；`data-workbench-pane` 共 13 个取值（agent 报告核实，未逐行复核） |

## 三、数据流

1. 生成请求：客户端 `Workbench.runGenerate()` 组装参数；若选了导演技能，先经 `api.rewriteMediaPrompt()` → 宿主 `media/rewrite-prompt` 用文本模型改写出纯文本提示词，再把改写结果交给 `api.generateMedia()` → 宿主 `media/generate` → 生成工具 → 服务商适配器 (Workbench.tsx, 1539-1611; rpc.ts, 2321-2351)。
2. 技能影响文本模型：客户端 `SkillTokenSelect` 把 `【@技能名】` 插入文本 → 调用前 `stripSkillTokens()` 清理 → 宿主 `resolveSkillPrompt()` 取技能正文 → 作为系统提示追加进分镜模型 (skill-tokens.tsx, 1-7, 67-91; rpc.ts, 610-623; storyboard-llm.ts, 75-98)。
3. 技能库持久化：`skills/<kind>/<id>/skill.json` 为清单，`skills/index.json` 存启用状态，`skills/_backup/` 存备份 (skills.ts, 1-7)。

## 四、快速创建现状（与本次需求直接相关）

- 入口：`mode === 'quick'` 分支 (Workbench.tsx, 4847)；根容器 `data-workbench-pane="paneCreate"` (4850)。
- 生成方式页签只剩 **生图** 与 **生视频** 两项，代码里不存在 `fusion` 页签 (Workbench.tsx, 4888-4910)。旧台账 `docs/快速创建.md` 仍写有「融合生图」，此处以代码为准。
- 提示词：生图用 `data-generate-prompt`，生视频用 `data-generate-prompt-video`，两者共用同一 `generatePrompt` state，提交时 `trim()` (Workbench.tsx, 1539-1541; agent 报告核实视频 textarea 位置，未逐行复核)。
- 提交参数：`mediaMode, prompt, projectId, episodeId?, image/images, media, realPerson, continuation, model, size / aspectRatio, duration, wait:false`；**不含 `skillId`，宿主 `media/generate` 也没有技能注入环节** (Workbench.tsx, 1561-1592; api.ts, 970-990; rpc.ts, 2321-2351)。
- 生成完成后 `finishGenerate()` 清空提示词，技能选择保留 (Workbench.tsx, 1531-1536)。
- 生图与生视频面板各有一个导演技能下拉（`data-generate-skill="image|video"`），候选来自 `directorSkills`（启用中的导演技能）；选中后提交前先调 `media/rewrite-prompt`，改写失败则中断生成并报错 (Workbench.tsx, 4888-4910, 1539-1611)。

## 五、技能子系统现状

- `SkillKind = 'director' | 'reverse'`，`SkillRecord` 含 `schemaVersion / id / kind / name / description / prompt / builtin / enabled / source / createdAt / updatedAt` (skills.ts, 20-23, 47-63)。
- 技能正文 `prompt` 的语义是**文本模型系统提示词**。内置导演技能明确要求「输出严格 JSON：{"shots":[...]}」，并把 `imagePrompt` / `videoPrompt` 作为 JSON 字段输出 (skills.ts, 108-115)。
- 导演技能在宿主侧仅在文本模型拆解时生效；未选文本模型时技能不应用并给出警告 (rpc.ts, 341-346)。
- 客户端 `directorSkills` 只保存启用中的导演技能，由 `reloadDirectorSkills()` 拉取，技能面板变更后刷新 (Workbench.tsx, 1348-1362)。
- 技能面板可导入、新建、启停、删除，未见编辑入口（agent 报告核实，未逐行复核）。

## 六、回归红线与已知限制

- `docs/快速创建.md` 登记 L1「模型能力卡刷新 + 展示」为用户实测验收锁定项，5 个文件默认只读，改动须先跑 21 条单测并做界面验收 (快速创建.md, 255-268)。
- 体积门禁的历史做法是把增长记入 CHANGELOG 并抬基线，而不是砍功能 (bundle-budget.mjs, 62-76, 150-157)。
- 技能正文含「输出严格 JSON」等结构化指令，直接拼进生图提示词会带来语义污染风险；此为本次需求的主要架构风险。

## 七、未核实项

- `src/config.ts`、`src/providers/*`、`src/tools/*`、`src/host/*` 的逐行职责尚未全部读取，表中相关内容来自只读调查agent的报告，标注为「未逐行复核」。
- 当前 `lib/` 实际产物体积未重新构建测量，因此不知道此刻门禁是否通过。
- 用户已确认「skill 选择」的语义：选导演技能后先用文本模型改写提示词，生图与生视频各用一个独立下拉；实现记录见 CHANGELOG 第三十一轮。

---

## Works Cited

- `src/index.ts`
- `tsdown.config.ts`
- `scripts/bundle-budget.mjs`
- `src/client/plugin.ts`
- `src/client/Workbench.tsx`
- `src/client/api.ts`
- `src/client/skill-tokens.tsx`
- `src/workbench/media-prompt.ts`
- `src/host/rpc.ts`
- `src/host/storyboard-llm.ts`
- `src/workbench/skills.ts`
- `docs/快速创建.md`
- `docs/API-SURFACE.md`
