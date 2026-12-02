# dsh-image-video — 长期项目约定

## 验证口径（每次实质改动都要走）

- `pnpm run typecheck`（两份 tsconfig）
- 定向 vitest → 全量 `pnpm exec vitest run --maxWorkers=2 --retry=0`
- 必要时 `pnpm exec tsdown` 打包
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
