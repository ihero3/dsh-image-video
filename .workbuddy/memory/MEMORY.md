# dsh-image-video — 长期项目约定

## 验证口径（每次实质改动都要走）

- `pnpm run typecheck`（两份 tsconfig）
- 定向 vitest → 全量 `pnpm exec vitest run --maxWorkers=2 --retry=0`
- 必要时 `pnpm exec tsdown` 打包
- **`check:bundle` 量的是磁盘上 `lib/` 的产物**（`lib/` 在 `.gitignore`）。不先 `pnpm exec tsdown` 就直接跑门禁，数字永远是上一次构建的——2026-12-04 之前连续几轮都以为「只超 185 B 属既有欠账」，其实真实值已超 33 KB（P0-1~P1-2 六轮全没进账）。**改完界面/渲染代码要 `tsdown && check:bundle` 一起跑**。
- 汇报如实给数字（含 skipped）；失败先说失败，别宣称完成

## 代码约定

- 文案集中在 `src/client/locales.ts`：中英两份字典 + `WorkbenchLocaleKey` 联合类型，三处同步改；改完 grep 旧串确认无残留。
- 前端 UI 状态在 `src/client/workbench-store.ts`：按剧集隔离的内存快照 + localStorage 草稿（key `image-video:script-draft:<episodeId>`）。
- 宿主 RPC `src/host/rpc.ts`，客户端封装 `src/client/api.ts`；新增端点同步更新 `docs/API-SURFACE.md` 与 `CHANGELOG.md`。
- 测试替身 `tests/client-fake-api.ts`；全局隔离在 `tests/setup-dom.ts`（`afterEach` 清 `image-video:script-draft:*`，另有 ResizeObserver stub 与 `asyncUtilTimeout: 2000`）。**新增浏览器存储型状态必须在这里清理**，否则用例互相污染（曾导致全量跑 4 例失败）。
- `data-episode-*` / `data-workflow-*` / `data-pipeline-*` 等定位属性是测试契约，别随手改。
- 测试替身**不校验**时间轴片段的 `assetPath`；宿主 `normalizeTimelineTracks` 会拒空路径。凡是构造视频/音频片段，必须引用 `outputs/list` 里确实存在的 path，或留空片段；数据层测试要再用宿主校验器过一遍。
- 剧本页共享输入/导入文件按集存 localStorage（`image-video:script-draft:<episodeId>`）。往某集填草稿前必须先 `switchPipelineEpisode(api, episodeId)`，否则草稿落在空 id 键上，切集后被目标集的空草稿覆盖。
- **产出路径 → `/outputs/<文件名>` 一律用 `split(/[\\/]/)` 取 basename**（Workbench 的 `baseName()` / 画布的 `outputBaseName()`）。宿主在 Windows 上给反斜杠路径，只按 `/` 切会得到整条路径，`/outputs/D%3A%5C...` 被 `src/media-route.ts` 的单段名校验拒成 404（画布缩略图破图就是这么来的）。
- **`.iv-top` 是窗口拖拽区（`-webkit-app-region:drag`），Electron 的 drag region 按几何区域算、不看 z-index**：任何铺到顶栏的浮层（`fixed` + `inset:0` 之类）必须整层声明 `-webkit-app-region:no-drag`，否则浮层里的按钮点了会被系统当"拖窗口"。已覆盖 `.iv-details-mask` / `.iv-help-mask` / `.iv-preview-backdrop` / `.iv-dock-preview--expanded` / `.iv-workflow--max` / `.iva-backdrop`，`client-design-system` 有门禁用例。**这类 bug 自动化测不出来**——CDP/jsdom 的点击直接进渲染进程，绕过 OS 拖拽判定，只能真机点或读几何。

## 既定设计决策

- **宫格故事板（P1-2）是二维布局，别硬套 `VirtualList`**（2026-12-04 第五轮）：`VirtualList` 按行窗口化、固定 `rowHeight` 的 `<ul>`，宫格列数变化会让行高变，套不上。当前用 `MAX_GRID_CELLS=120` 封顶 + 界面如实写「只显示前 N 格（共 M 镜）」；要过 120 镜再补行级窗口化。排版口径：行数 `max(列数, ceil(镜数/列数))`，所以 4 镜 3 列 = 3 行 9 格（空格留白）——这是文档验收点名的形状，别改成紧凑排。审核态（通过/打回）按集存 `workbench-store` 内存快照，不入库；整表入轨先过 `gridSyncGuard`（每镜 3 节点，超 `MAX_WORKFLOW_NODES` 拒绝并说明）。
- **改一镜必须走 `persistShotChange(owner, shotId, update)`**（2026-12-04）：宿主 `saveStoryboard` 是整组覆盖，自己拼 `shots` 时漏带同组其他镜头就等于删镜头。重拍登记、宫格换 take / 重生成都共用它；`update` 返回原对象表示无需改动，不发 RPC。**测试替身 `saveStoryboard` 曾经静默丢弃 `takes`/`activeTakeId`**，导致重拍行为在用例里看不见——已按宿主白名单补收，别删那段。
- **CSS 是模板字符串，注释里不要写反引号**（2026-12-04 踩两次）：`workbench-style.ts` 整张表在一个 `` ` `` 里，注释里出现反引号会提前闭合，报错是 `TS1005 ',' expected` 而不是 CSS 错误，很难一眼看出。样式里 `border-radius` / `z-index` 只能取令牌（`--iv-r-pill` / `--iv-z-sticky` 等），`client-design-system` 有裸值门禁。
- **画布↔时间轴只靠 `shotId` 建桥**（2026-12-04，P1-5）：节点 `params.shotId` ↔ `clip.shotId`。整集入轨只补缺、不重排已有片段（用户改过起点/转场的必须原样保留）；片段更新按「轨道 id + 片段 id + shotId」三元组匹配，只换 `assetPath`，不动时长/速度/字幕，避免同镜头误伤。外部请求节点选中（`focusNodeRequest`）要等 `seededId.current === record.id` 才执行，否则切模式挂载时刚选中就被后面的播种 effect 清空。运行记录 `runs` 在 workflow/timeline 两个模式都要保留，离开画布模式别清空，否则时间轴看不到「可更新」提示。
- **画布播种只认 `record.id`，绝不能按内容判换代**（2026-12-03 定案，是当天反复踩出来的）：画布每次 `onChange` 回写都会生成新 `record` 对象，按「id + 内容指纹」判换代 → 指纹变 → 重播 → 用盘上旧值覆盖 `nodes` 并 `setSelectedIds([])`。用户看到的就是「输入一闪就没了、连检视器都跟着消失」。用 `selfPushed` 之类的标记去区分「自己推的 / 外部换的」不可靠——任何一次无关渲染都会把标记消耗掉。模板市场那种「同 id 整图替换」走独立的 `replaceRevision` effect（历史提交、保住撤销栈），别让播种 effect 掺和。代价：同一集在别处改过、切回来不自动刷新，这个取舍是明确的。
- **effect 依赖不要放从数组 `find` 出来的对象**（2026-12-03 现场坑）：`activeProject = projects.find(...)`，而统一轮询每 5s `setProjects(新数组)`，宿主每次返回新对象，引用一变 effect 就重跑（重读盘上的图、重拉运行记录）。凡是要「只在换项目时跑」的 effect，依赖写 `activeProject?.id`。
- **自动保存不能无条件用宿主返回值回灌画布**：提交的是 800ms 前的 `pending` 快照，等待期间用户还在敲字，直接 `setWorkflow(stored)` 会把新字换回旧值。只在「画布内容自提交后没再变过」时接受回流；保存期间又改了要重新标 `dirty`（置 `saving` 后 `workflowDirty` 为 false，effect 被跳过，不补标就再没人写这几笔）。
- **测试替身必须仿真宿主的这两点，否则相关 bug 永远逃过用例**：①`saveWorkflow` 过一遍 `normalizeGraph`（宿主按节点目录白名单重建 params）；②真的跨进程往返、有延迟（替身同步 resolve 会让 `pending` 快照来不及变旧）。`client-workflow-episode-persist.test.tsx` 里已按这个口径包了一层。
- **跨项目集 id 会污染工作流 id**（2026-12-03 现场坑）：切项目后 `activeEpisodeId` 可能还是上一部剧的集 id，拿它算 `wfl-ep-<别集的集id>` 查不到 → 新建空图 → 落库 → 下次切回原剧时覆盖原集图（用户看到「分镜属性没了」）。取图前必须过滤 `episode.projectId === project.id`。集列表快照放 `episodesRef`，别放进取图 effect 的依赖。
- **宿主侧用例禁止固定 sleep**：运行/渲染都是异步推进，`setTimeout(60~150ms)` 在并行或机器忙时随机红。统一轮询到「不再 running」，写法见各测试文件里的 `pollUntil`。渲染队列要判 `queued`——排队中的任务 `status` 也是 `running`，只看 status 会抢跑。

- 单集导出 `episode.json` v2：含 `storyboards` + `resourceRefs`/`assetRefs`；导入**新建一集**、id 全量重发、不覆盖现有集；v1 清单给分镜缺失提示。
- 「同步到工作流」确定性幂等：id `wfl-ep-<集id>`，逐镜 image→video 链 + 末尾 preview，整图 upsert 覆盖而非追加。
- 工作流 JSON 统一入口 `src/client/workflow-io.ts` + 适配层 `src/workbench/workflow-adapters.ts`：兼容 dsh 原生 / ComfyUI UI（`nodes`+`links`，LiblibAI 导出同构）/ ComfyUI API（`class_type`+`inputs`）/ 项目包 `manifest.json`。映射不了的节点保留为 `external`（原始 JSON 存 config），可见可导回但**不可运行**——没有执行引擎就不假装能跑。导出仍为 dsh 原生，**单向兼容**。
- 画布导入入口：文件选择、拖拽 `.json`/`.png`、Ctrl/Cmd+V 粘贴 JSON、PNG 元数据 `workflow`/`prompt` 还原。
- 比例/分辨率没有集级数据源，沿用节点默认值；模型与按镜引用写进生成节点（`refs` 元数据参数，不制造端口不匹配的连线）。
- 时间轴音频轨现在**同时接视频（取音）与独立音频文件（wav/mp3）**。渲染层 `buildRenderArgs` 对每个音轨输入取 `[N:a]`，两种来源同一条 amix→loudnorm→aac 链，不必给 clip 加「来源类型」字段（无消费者）。成片声音只来自音频轨；监视器 `<audio data-timeline-monitor-audio>` 同口径，播放头在音频片段上时视频静音。preview 节点执行器不做（画布只生成素材，成片走时间轴链）。
- `pitch/` 本地维护、不入库（已加 `.gitignore`）。三份 `*-PANE-REDESIGN.md` 是历史设计稿，代码已由 R1–R13 落地；别按旧纪要回改文档。
- **转场不缩短时间轴总时长**（2026-11-29 定案）：`timelineDurationMs` = 各轨 `startMs+effectiveDurationMs` 的最大值，不扣 `xfade` 重叠；成片里 A 段用 `tpad` 末帧多给一段尾巴与 B 开头混叠（offset = A 的内容末端）。否则画布/预览/字幕/音轨全都要跟着漂移，导出校验还会判「时长相差超过 1 帧」。
- 渲染每段都 `tpad` 末帧补齐 + `trim` 截到段长：**素材比片段短要定格补齐而不是产出短成片**，并用 `warnings`（加法字段）点名片段，别把原因甩给「解码失败」。
- **缩略图一律 `object-fit:contain`**（2026-11-29 定案）：`.iv-thumb` / `.iv-asset-thumb` / `.iv-ref-thumb` / `.iv-ref-cell .iv-ref-thumb` / `.iv-last-result-media` / `.iv-ref-picker-thumb` 全部 contain + `var(--iv-monitor)` 底色。缩略图职责是「认得出是哪一张」，cover 会把 3:4 / 9:16 产物裁成一条横带。唯一例外 `.iv-clip-thumb`（时间轴胶片条，铺满剪辑宽度）。新加缩略图别再写 cover。
- **两套间距令牌数值不同，别混用**：`workbench-style.ts` 的 `.iv` 是 2/4/6/8/10/12；`modern-theme.ts` 在 `.iv` 上重定义成 3/6/8/10/14/18（后注入生效）。主题层的 `gap` 想保持原样就换 `--iv-sp-1`（3px），换成 `--iv-sp-2` 会翻倍。`.iva*`（登录浮层）自成作用域，用 `--iva-sp-1/2/3`。
- **素材引用类候选要同时覆盖素材库与输出目录**：提取提示词的引用只吃文件路径，产物不必先登记；只认 `assets` 会让空库项目的按钮永远灰着。灰按钮必须带 `title` + 旁边一行指路文案。
- **删区间/切片段必须分清两套时长坐标**（2026-12-04 第十一轮）：`TimelineClip.durationMs` 是**源内**截取长度（导出 `-t` 用），时间轴占用是 `effectiveDurationMs = durationMs / speed`。所有「按时间轴毫秒切一刀」的实现（`timeline-cut.ts` 的 `cutTimelineRange`、`edits.ts` 的 `splitClipAt`）都要把 Δ 乘 `speed` 换算成源内，`inMs` 同口径前移；直接拿时间轴毫秒扣 `durationMs` 会让变速片段越删越短。切在片段中间要一分为二：右半新 id、转场丢弃（拆开后上一段是同素材左半，连续帧交叉淡化会闪）、关键帧左移再裁、fade 收敛。撤销这类多片段操作只能**整轨快照**回滚（单片段 `clipUndo` 盖不住）。
- **分镜引用必须真的变成生成输入**（2026-12-04 第十轮定案）：`shot.refs` 经 `src/workbench/shot-refs.ts` 的 `resolveRefImages` 展成有序去重路径，再由 `generateRefArgs` 交给 `media/generate.images`。规则：resource 取 `assetPaths ?? [assetPath]` 全带（首图=底图）、asset 只收 `kind==='image'`、上限 `MAX_REFERENCE_IMAGES=4`、跳过原因只有 `missing`/`not-image`/`limit` 三种且必须由界面点名。**只给图片模式**——宿主视频侧只有单张 `image`（=图生视频首帧），隐式注入会把画面钉死在定妆照上。新增任何「生成一镜」的入口（画布节点、宫格、批量、未来队列）都要走同一对函数，否则重拍出来的画面会丢一致性。别为了「拼词」去换 `media/compose`：它不写任务账本、不带 `shotId`，P0-4 的 take 登记与取消会一起丢。
- **一镜一分镜节点**（2026-12-03 定案）：`storyboard` = 一个镜头，输入 prompt/ratio/size/refs/五项字段/duration，`compose` 执行器纯计算合成最终提示词；卡片实时展示（不依赖运行），下游 image/video 从 `upstreamTexts()` 读它。同步图是 `sb → img → vid → preview`（每镜 3 节点 / 4 边）。生成节点上的七字段是回写副本，改分镜输入要同步副本并重算 `finalPrompt`；下游去重要**按行**判断（`includes(整段)` 会因字段顺序漏判）。storyboard 的 `output` 是 `any`，别为 sb→video 放宽 PORT_ACCEPTS.media（会让 script 直连 video）。
- **引用节点缩略图不能只认 `params.path`**（2026-12-03 现场坑）：旧工作流/剧本引用写入的节点常只有 assetId/resourceId，卡片会空白。统一走 `referencePathFor()`（path 优先，空则按 id 回查 referenceSources），播种与 run effect 共用；视频引用画首帧 + 播放徽标而非文件名条带。**派生自 params 的 `outputPath` 必须把 params 指纹放进 effect 依赖**，否则换素材卡片停在旧图（播种 effect 只在 `record.id` 变化时跑）。选择器浮层用 `position:fixed` + 触发按钮 rect 算视口坐标（480px 宽），别跟着 266px 检视器走被裁；Esc 在 window 捕获层拦住只关浮层。

## 用户偏好

- 中文、简洁随意；先给结论，缺口要明说。
- 交付要能独立读懂（中间过程在 UI 里是折叠的）。

## 环境（2026-11-29 起）

- ffmpeg 有两份：宿主托管的 `~/.dsh/tools/ffmpeg/bin/ffmpeg.exe`（9.0.2，`DSH_FFMPEG_PATH` 显式指定，优先级最高）与本机装的 `C:/ffmpeg/bin`（6.1.1，含 xfade/libx264/aac，已在默认候选表与用户 PATH 上）。
- **新增真机用例一律从 `tests/ffmpeg-path.ts` 取 `FFMPEG`**，别再写死 `/opt/homebrew/bin/ffmpeg`（历史上 14 个文件这么写，跨平台必红）。
- 基线现在是 **0 失败 / 1478 通过 / 5 跳过**（`live-*` 线上契约的跳过数按 `DSH_IMAGE_VIDEO_LIVE` 等环境变量浮动：R12 时 5 跳过、R13 起 8 跳过，通过数相应此消彼长，别误判成回归）。再看到红例，先分清是代码问题还是环境。
- 键盘 Esc 分层按**焦点所在 pane**：document 捕获（`useDialogFocus` 浮层）→ window 捕获（时间轴检查器）→ window 冒泡（画布检视器 / 预览）。新增 pane 级快捷键别挂在 window 冒泡，会被前置捕获监听抢走（曾导致 Esc 用例 `window spy: 0`）。
- 三页主按钮统一类 `.iv-btn--cta`（34px），`--sm/--lg` 只服务普通按钮层级差。改样式字符串必须 bump `WORKBENCH_STYLE_VERSION` / `MODERN_THEME_VERSION`，否则宿主热替换注入旧表。
- **同一层级的页签必须同规格**：剧本页 `.iv-tab` 与快速创作 `.iv-quick-tabs--minor .iv-btn` 都是「分区头模式页签」，现统一 32px / `0 12px` / `--iv-fs-body`；只在圆角与底色上区分（胶囊 vs 方角）。单边改尺寸前先并排比另一个。
- **改完 `lib/index.js` 必须重启 DSH 宿主**：Electron 进程启动时加载 RPC bundle，之后磁盘更新不会进内存；三条生成路径全在宿主，症状是"代码明明改了、界面生成结果仍是旧形状"。判断方法：在真机上真点一次生成看返回字段，不要只看磁盘产物或进程 inspector（ESM 插件不在 `Module._cache`，inspector 里 dynamic import 也不可用）。客户端 API 边界已有六字段兜底可顶住显示，但模型提示词/严格段数等新逻辑仍要重启才生效。
- 真机验证入口：DSH 桌面端在 `dsh-app://app/`，CDP 9222 `/json/list` 拿 page 的 `webSocketDebuggerUrl`，用 `Runtime.evaluate` + `Page.captureScreenshot` 实际操作。改完 `lib/` 若卡在 `Loading plugins…`（插件 bundle 404），`touch lib/client/plugin.js` 后刷新触发宿主重扫。
- **宿主仓库 `D:/li/deepseek-harness` 与插件仓库是两个独立 git 仓库**（300MB pack，走 GitHub HTTPS）。大仓库 push 在本机默认 `schannel` + HTTP/2 下会 `sideband packet disconnect` / `failed to receive handshake`；已设 `http.version=HTTP/1.1` + `http.postBuffer=500MB` 后稳定。仍在 SSL 握手阶段失败时，单纯重试 1–3 次就能过（网络抖动），别据此判断凭据坏了。图标改动在宿主仓库的 `apps/desktop/resources-fork/`，改完 `pnpm run render:fork-icons` 重生成，**必须重新打包/重启宿主**才生效。
- **节点上不再有「引用（JSON）」参数**（2026-12-03 定案）：`storyboard` / `image-generate` / `video-generate` 的 `refs` 参数已全部移除，分镜同步也不写 `JSON.stringify(shot.refs)`。画布上的引用语义**只有连线**，由检视器「引用」区列上游节点并可断链。`ShotRecord.refs` / `SegmentRecord.refs` 是剧本侧数据（导出清单、引用计数依赖），别跟着删。旧工作流里的 `refs` 由 `normalizeGraph` 按节点目录白名单自动丢弃，不需要迁移脚本。
- **媒体预览一律「点媒体就播」**（2026-12-03 定案）：素材行（行/缩略图/文件名/播放徽标）、剧集与本集资源行、画布节点产物、快速创作结果卡全部走 `previewAsset()` → `openMediaPreview()`，视频与音频直接进带控件的播放器，图片只展示。`WorkflowCanvas.onPreview(path, kind, autoplay?)` 的第三参数只在视频时传，图片保持两参老签名（有测试按精确参数断言）。不要再区分「点行只选中、点播放键才播」。
- **素材行点击不要抢生成表单的 `selectedId`**：`selectedAsset` 同时决定预览目标与「设为参考图/参考视频」的取值，点一下视频就把它挪走会顺手改掉生成表单。行高亮与参考按钮统一读 `currentAsset = selectedAsset ?? openedAssetId`，`openedAssetId` 只由「点开看」写入。
- `previewAsset()` 会先把折叠的 `panePreview` 展开，再 `setTimeout(0)` 滚动——任何「点了没反应」的预览入口，先查目标块是不是折着的。
