# dsh-image-video — 长期项目约定

## 验证口径（每次实质改动都要走）

- `pnpm run typecheck` → 定向 vitest → 全量 `pnpm exec vitest run --maxWorkers=2 --retry=0` → `pnpm exec tsdown` → `pnpm run check:bundle`。
- **`check:bundle` 量磁盘上的 `lib/`**（在 `.gitignore`）：不先 `tsdown` 就跑门禁，数字永远是上次构建的（曾连续六轮误判「只超 185 B」，实际超 33 KB）。**改完界面/渲染代码必须 `tsdown && check:bundle` 一起跑**；预算在 `scripts/bundle-budget.mjs`（raw 2,030,000 / gzip 464,000）。
- 最新基线：**258 文件 / 1776 通过 / 5 跳过 / 0 失败**；总产物 raw 2,059,686 / gzip 470,072。`live-*` 跳过数随环境变量浮动，别误判回归。
- 汇报如实给数字（含 skipped）；失败先说失败。

## 代码约定

- 文案在 `src/client/locales.ts`：中英字典 + `WorkbenchLocaleKey` 联合类型**三处同步**；改完 grep 旧串。
- 前端状态在 `src/client/workbench-store.ts`：按集隔离内存快照 + localStorage 草稿（`image-video:script-draft:<episodeId>`）。**新增浏览器存储型状态必须在 `tests/setup-dom.ts` 的 `afterEach` 清理**（曾致全量 4 例红）。填草稿前先 `switchPipelineEpisode(api, episodeId)`，否则落在空 id 键上被目标集空草稿覆盖。
- 宿主 `src/host/rpc.ts`，客户端 `src/client/api.ts`；新端点同步 `docs/API-SURFACE.md` + `CHANGELOG.md`。
- 测试替身 `tests/client-fake-api.ts`；`data-episode-*` / `data-workflow-*` / `data-timeline-*` 是契约，别随手改。替身**不校验** `assetPath`，宿主 `normalizeTimelineTracks` 会拒空路径：片段必须引用 `outputs/list` 真实 path 或留空，数据层测试再用宿主校验器过一遍。
- **产出路径取 basename 一律 `split(/[\\/]/)`**。宿主在 Windows 给反斜杠路径，只按 `/` 切会得到整条路径，`/outputs/D%3A%5C...` 被 `src/media-route.ts` 单段名校验拒成 404（画布缩略图破图）。
- **CSS 是模板字符串，注释里别写反引号**（会提前闭合，报 `TS1005 ',' expected`）。`border-radius` / `z-index` 只取令牌，`client-design-system` 有裸值门禁。改样式字符串必须 bump `WORKBENCH_STYLE_VERSION` / `MODERN_THEME_VERSION`。
- **`.iv-top` 是拖拽区（`-webkit-app-region:drag`），Electron 按几何算、不看 z-index**：铺到顶栏的浮层必须整层 `no-drag`，否则按钮被当「拖窗口」。已覆盖 `.iv-details-mask` / `.iv-help-mask` / `.iv-preview-backdrop` / `.iv-dock-preview--expanded` / `.iv-workflow--max` / `.iva-backdrop`。**自动化测不出来**，只能真机点或读几何。

## 领域与渲染决策

- **两套时长坐标别混**：`durationMs` 是**源内**截取长度（导出 `-t` 用），时间轴占用是 `effectiveDurationMs = durationMs / speed`。「按时间轴毫秒切一刀」（`timeline-cut.ts` / `edits.ts`）要把 Δ 乘 `speed` 换算源内、`inMs` 同口径前移，否则变速片段越删越短。切在中间一分为二：右半新 id、转场丢弃（上一段是同素材左半，交叉淡化会闪）、关键帧左移再裁、fade 收敛。多片段操作只能**整轨快照**撤销。
- **转场不缩短总时长**：`timelineDurationMs` = 各轨 `startMs+effectiveDurationMs` 最大值，不扣 `xfade`；成片 A 段 `tpad` 末帧多给尾巴与 B 开头混叠。否则画布/预览/字幕/音轨全漂移。每段 `tpad` 补齐 + `trim` 截到段长：**素材短要定格补齐**，用 `warnings` 点名片段。
- **缩略图一律 `object-fit:contain`** + `var(--iv-monitor)` 底色——职责是「认得出是哪一张」，cover 会把 3:4 / 9:16 裁成横带。唯一例外 `.iv-clip-thumb`（胶片条铺满）。
- **两套间距令牌不同**：`workbench-style.ts` 的 `.iv` 是 2/4/6/8/10/12；`modern-theme.ts` 重定义为 3/6/8/10/14/18（后注入生效）。主题层原间距用 `--iv-sp-1`；`.iva*` 用 `--iva-sp-*`。
- **分镜引用必须真的变成生成输入**：`shot.refs` 经 `shot-refs.ts` 的 `resolveRefImages` → `generateRefArgs` → `media/generate.images`。资源取 `assetPaths ?? [assetPath]` 全带（首图=底图）、素材只收图片、上限 4 张、跳过原因 `missing`/`not-image`/`limit` 且界面点名。**只给图片模式**（视频侧只有单张 `image`，注入会钉死画面）。所有「生成一镜」入口（分镜卡/宫格/画布/队列）走同一对函数。别改用 `media/compose`：不写任务账本、不带 `shotId`，take 登记会丢。
- **生成队列（P2-1）**：单镜生成与一键生成共用 `use-generation-queue`，单飞键「模式:镜id」、并发 2（夹 1..4）、`queued` 取消不花钱而 `running` 取消只丢结果（RPC 已发出）、迟到结果必须丢、重试保留原 `seq`、**结算后不删执行体**（删了重试只能报「任务没有执行体」）。`EpisodeWorkspace` 的全局 `busy` 只管保存/拆段/同步这类改数据操作，别把生成塞进去。状态机见 `docs/P2-1-生成队列状态机评审稿.md`；provider 健康度未做（宿主返回不带 `provider`）。
- **改一镜必须走 `persistShotChange(owner, shotId, update)`**：宿主 `saveStoryboard` 整组覆盖，漏带同组镜头等于删镜头。`update` 返回原对象即无改动、不发 RPC。替身曾静默丢 `takes`/`activeTakeId`，已按宿主白名单补收。
- **一镜一分镜节点**：`storyboard` 输入 prompt/ratio/size/refs/五项字段/duration，`compose` 纯计算合成最终提示词，下游从 `upstreamTexts()` 读；同步图 `sb → img → vid → preview`。生成节点七字段是回写副本，改分镜要同步副本并重算 `finalPrompt`；下游去重**按行**判（`includes(整段)` 会因字段顺序漏判）。`storyboard.output` 是 `any`，别为 sb→video 放宽 `PORT_ACCEPTS.media`。
- **节点上没有「引用（JSON）」参数**：画布引用语义**只有连线**。`ShotRecord.refs` / `SegmentRecord.refs` 是剧本侧数据，别跟着删；旧 `refs` 由 `normalizeGraph` 白名单丢弃。
- **画布播种只认 `record.id`，绝不按内容判换代**：每次 `onChange` 回写都生成新 `record`，按指纹判换代 → 重播 → 盘上旧值覆盖 `nodes` 并清空选中，用户看到「输入一闪就没」。`selfPushed` 类标记不可靠。模板市场整图替换走独立 `replaceRevision` effect。代价：同集在别处改过、切回不自动刷新。
- **effect 依赖别放 `find` 出来的对象**：统一轮询每 5s 换新数组，引用变就重跑。只随项目切换跑的写 `activeProject?.id`。**派生自 params 的 `outputPath` 必须把 params 指纹放进依赖**，否则换素材卡片停在旧图。
- **自动保存不能无条件回灌画布**：提交的是 800ms 前的 `pending` 快照，等待期用户还在敲字。只在「自提交后没再变过」时接受回流；保存期间又改要重新标 `dirty`（否则 effect 被跳过，再没人写）。
- **替身必须仿真宿主**：①`saveWorkflow` 过 `normalizeGraph`；②真跨进程往返有延迟（同步 resolve 让 `pending` 来不及变旧）。
- **跨项目集 id 会污染工作流 id**：`wfl-ep-<别集id>` 查不到 → 新建空图 → 落库 → 切回原剧时覆盖原集图。取图前过滤 `episode.projectId === project.id`；集列表放 `episodesRef`，别进取图 effect 依赖。
- **宿主用例禁止固定 sleep**：统一 `pollUntil` 到「不再 running」；渲染队列要判 `queued`（排队中 `status` 也是 `running`）。
- **画布↔时间轴只靠 `shotId`**：整集入轨只补缺、不重排（改过起点/转场原样保留）；更新按「轨道 id + 片段 id + shotId」三元组，只换 `assetPath`。`focusNodeRequest` 要等 `seededId.current === record.id`。`runs` 两模式都保留。
- **音频轨同时接视频（取音）与独立 wav/mp3**：同一条 amix→loudnorm→aac 链，不加「来源类型」字段。成片声音只来自音频轨；监视器 `<audio data-timeline-monitor-audio>` 同口径。preview 节点执行器不做。
- **宫格是二维布局，别套 `VirtualList`**（按行窗口化 + 固定 `rowHeight`）：现用 `MAX_GRID_CELLS=120` 封顶 + 如实写「只显示前 N 格」。行数 `max(列数, ceil(镜数/列数))`，4 镜 3 列 = 3 行 9 格，别改紧凑排。审核态按集存内存快照不入库；整表入轨先过 `gridSyncGuard`。
- 单集 `episode.json` v2 含 `storyboards` + `resourceRefs`/`assetRefs`；导入**新建一集**、id 全量重发、不覆盖现有集。「同步到工作流」幂等：`wfl-ep-<集id>`，逐镜 image→video + preview，整图 upsert。
- 工作流 JSON 入口 `src/client/workflow-io.ts` + `src/workbench/workflow-adapters.ts`：兼容 dsh 原生 / ComfyUI UI / ComfyUI API / `manifest.json`。映射不了保留 `external`（原始 JSON 存 config），可见可导回但**不可运行**。导出仍 dsh 原生，**单向兼容**。
- **引用节点缩略图不能只认 `params.path`**：旧数据常只有 assetId/resourceId，统一走 `referencePathFor()`，播种与 run effect 共用；视频引用画首帧 + 播放徽标。选择器浮层 `position:fixed` + 按钮 rect 算视口（480px），Esc 在 window 捕获层只关浮层。
- **媒体预览一律「点媒体就播」**：全走 `previewAsset()` → `openMediaPreview()`。`onPreview(path, kind, autoplay?)` 第三参只在视频传，图片保持两参（有用例按精确参数断言）。`previewAsset()` 先展开折叠的 `panePreview` 再滚动——「点了没反应」先查是不是折着的。
- **素材行点击不抢 `selectedId`**：行高亮与参考按钮读 `currentAsset = selectedAsset ?? openedAssetId`，`openedAssetId` 只由「点开看」写入。素材候选要同时覆盖素材库与输出目录；灰按钮必须带 `title` + 指路文案。
- `pitch/` 本地维护不入库。三份 `*-PANE-REDESIGN.md` 是历史设计稿，代码已由 R1–R13 落地，别按旧纪要回改。

## 用户偏好

- 中文、简洁随意；先给结论，缺口要明说。交付要能独立读懂。

## 环境

- ffmpeg 两份：宿主 `~/.dsh/tools/ffmpeg/bin/ffmpeg.exe`（9.0.2，`DSH_FFMPEG_PATH` 优先）与本机 `C:/ffmpeg/bin`（6.1.1）。**真机用例一律从 `tests/ffmpeg-path.ts` 取 `FFMPEG`**。
- Esc 分层按焦点 pane：document 捕获 → window 捕获（时间轴检查器）→ window 冒泡（画布检视器/预览）。新 pane 快捷键别挂冒泡。
- 主按钮统一 `.iv-btn--cta`（34px）；同层级页签同规格（剧本 `.iv-tab` 与快速创作 `--minor` 都是 32px / `0 12px` / `--iv-fs-body`）。
- **改完 `lib/index.js` 必须重启宿主**：Electron 启动时加载 RPC bundle。判断方法真机点一次生成看返回字段。
- 真机入口 `dsh-app://app/`，CDP 9222 `/json/list` 取 `webSocketDebuggerUrl`；卡 `Loading plugins…` 时 `touch lib/client/plugin.js`。
- 宿主仓库 `D:/li/deepseek-harness` 与插件仓库独立。push 已设 `http.version=HTTP/1.1` + `postBuffer=500MB`；SSL 握手失败重试 1–3 次即可。图标改 `apps/desktop/resources-fork/` 后 `pnpm run render:fork-icons` 并重新打包。
