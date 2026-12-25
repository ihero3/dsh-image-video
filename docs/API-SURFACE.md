# RPC / HTTP 契约（A 维护，B 消费）

> 规则：A 每加/改一个端点，就在这里加一行；B 只按这里写 `src/client/api.ts`。
> 契约冻结：每次打 tag 前 24h 只修 bug、不加新端点。

## 已实现（阶段 1–8）

| 端点 | 入参 | 出参 | 备注 |
| --- | --- | --- | --- |
| `health` | — | `{plugin,version,channel,provider,outputsDir,at,defaults?,defaultsSources?,options?}` | `defaults` 为 7 字段生效默认值；`defaultsSources` 逐字段标注来源（`override` 工作台/composer 改过 / `settings` 来自 settings 持久默认 / `none` 都没有），界面只在 `override` 时挂「已覆盖」徽章；`options` 是编辑器白名单 |
| `update/check` | `{force?}` | `{package,installed,latest?,newer,checkedAt,registry?,notesUrl?,problem?,detail?}` | 查 npm 上有没有比运行版本新的 `dsh-image-video`；宿主进程内缓存 30 分钟，`force:true` 跳过；依次问 `registry.npmjs.org` → `registry.npmmirror.com`，失败也返回（`problem` 说明原因），界面据此提示；**只读**，更新动作交给 DSH 插件页 |
| `auth/health` | — | `{ready,credentials,signedIn,email?,username?,balance?,hasKey,keyLast4?,provider,providerLabel?,providers[{id,label,settable,testable,endpointEditable?}],providerStates?,lastProvider?,local?,registerUrl?,inviteUrl?}` | 登录闭环的宿主状态；`providerStates` 供界面逐行展示「{服务商} 连接正常 / Key 已配置 / 未配置」，其中 `verified` 来自长期配置，关闭弹层或重启后仍在；`registerUrl` 是上游首页（注册按钮直接跳转），`inviteUrl` 是带邀请码的注册页；余额取会话缓存，账号弹层打开/聚焦/每 30 秒再调 `auth/profile` 同步；**App 明文永不下发** |
| `auth/login` | `{email,password,turnstileToken?}` | `{success,email,username,balance,hasKey,keyLast4?,credentialsWritten,affCode?}` | 账号登录 → 自动创建/复用 Key → 写凭证缝；同一条通道按 `auth/` 前缀分流 |
| `auth/logout` | — | `{success}` | 清本插件的会话记录（`image-video/auth`）、撤销本插件写入的 Key，并把默认服务商移出「已验证」列表 |
| `auth/profile` | — | `{signedIn,email,username,balance,hasKey,keyLast4?,affCode?}` | 刷新账号资料；余额以 `/auth/me` 为准，`/user/aff` 失败不阻塞余额；未登录时 `auth/not-signed-in` |
| `auth/set-key` | `{apiKey,provider?,test?,baseUrl?}` | `{success,provider,keyLast4,configured,baseUrl?}` | 自带 Key 写凭证缝（`test:true` 先探活）；`baseUrl` 一并长期保存；本地模型允许空 Key 只存地址；只回末四位 |
| `auth/test-key` | `{apiKey?,provider?,baseUrl?}` | `{valid,testable,reason?,provider?,providerLabel?}` | 只做连通性测试，不写盘；`baseUrl` 可临时覆盖探测地址；成功的服务商会写进长期「已验证」集合，重开弹层仍显示「连接正常」；`testable:false` 表示该服务商没有已知探测端点 |
| `auth/key-state` | `{provider?}` | `{provider,configured,last4?,source?}` | 脱敏 Key 状态（有没有 / 末四位 / 来源层） |
| `auth/set-endpoint` | `{provider,baseUrl}` | `{provider,baseUrl}` | 长期保存 OpenAI 兼容接口根（如本地模型 `http://127.0.0.1:11434/v1`）；只接受 http(s)，自动去掉末尾斜杠 |
| `auth/reset` | `{provider?}` | `{success,provider,configured}` | 恢复默认配置：清该服务商的接口地址、已存 Key 与「已验证」状态；**不影响登录态** |
| `auth/invite-link` | — | `{url}` | 注册 / 邀请链接；登录后自动带上邀请码 |
| `projects/list` / `create` / `remove` / `rename` | 见 TASKS | project 记录 | 删除会级联资源/时间轴/运行记录 |
| `assets/probe` | `{path}` | `{path,spec{width?,height?,fps?,durationMs?,hasAudio}}` | `A44` 素材探测：**只允许 outputs 目录内或已登记素材**（防任意路径读取）；客户端 `api.probeAsset(path)` 在音视频素材入轨时回填真实 `durationMs`（探测失败回落 3s，不阻断入轨） |
| `assets/list` / `attach` / `remove` / `quick-add` | — | asset / `{removed}` / `{projectId,asset,timelineId?}` | `remove` 未带 `force` 时对被引用素材报错并列出引用位置；`quick-add` 供对话卡片使用 |
| `resources/list` / `create` / `remove` / `usage` | — | resource / `{removed}` / `{usage[]}` | 资源含 `scope`（V1 恒为 `project`）与轨迹关键帧 |
| `tasks/list` / `assign` / `cancel` | — | task 记录 | 取消会真的中止在飞生成 |
| `workflows/list` / `save` / `remove` / `run` / `runs` / `run-cancel` / `run-retry` / `sync-episode` | — | — | `run` 默认复用成功结果缓存；`run-retry` 只重跑失败节点及下游；`sync-episode` 把一集分镜同步成固定工作流 |
| `timelines/list` / `save` / `remove` / `render`（`{timelineId,priority?,retryTransient?,thumbnailAtMs?}`（`A126` 封面帧位置）（`A114` 瞬时失败自动重试一次，opt-in）） / `renders`（`{renders,sets}`，`A56` 成片集） / `render-cancel` | — | — | `render` 起导出任务；`renders` 轮询；`render-retry{renderId}` 复用原时间轴与原优先级重跑（`A59`）；`render-cancel` 杀 ffmpeg 并清理半成品；渲染任务带 `progressStep{current,total}`（`A41` 进度细分）、`progressEtaSec`（`A52` 预计剩余秒数，过早不给）；成功后 `summary` 可含 `segmentTimingsMs`/`slowestSegment`（`A57` 各段耗时）；任务成功后带 `summary`（`A37` 产物/规格/轨道概览，加法字段）；配置 `DSH_OUTPUT_MAX_FILES`/`DSH_OUTPUT_MAX_GB` 时摘要还会带 `retention` **建议**（`A38`，只报告不删除）；**轨道支持 `volume`(0–2) 与 `muted`**（A1，导出真实混音）；**`exportFormat`** `{width,height,frameRate(24/25/30/60),bitrateKbps?}` 可存可改，导出按此出片并**实测复核**（A2） |
| `timelines/validate` | `{timelineId?}` 或 `{document?}`（inline 上限：≤2MB / 片段 ≤400（与存储同源）/ 轨道 ≤50） | `{ok,issues[{code,message,trackId?,clipId?}]}` | `A34`+`A45` 一致性预检（含真实时长越界检测）：**未保存文档也能查**（界面拖拽/保存前用） |
| `presets/list` | — | `{presets[]}`（内置 `custom:false` + 自定义 `custom:true`） | `A31`+`A48` 导出预设 |
| `presets/save` | `{id?,name,width,height,frameRate,bitrateKbps?}` | `{preset}` | `A48` 自定义预设：名称 1–40 字且不重名，规格过校验 |
| `presets/remove` | `{id}` | `{removed}` | `A48` 删除自定义预设 |
| `diagnostics` | — | `{plugin{name,version}, provider, outputsDir, data{各实体条数,writeCount,fileBytes,runningRuns}, renders{running,queued,recent[]}, runs{running}, cache{nodeResults}, errors{errors[],errorCount}}` | `A9` 诊断快照：出问题不用翻日志；**不含**提示词/路径等敏感内容 |
| `assets/remove-many` | `{ids[],force?}` | `{removed,skipped[{id,reason}]}` | **`A-2`** 批量删除素材（单次 ≤200；不存在的 id 进 skipped 而不报错）|
| `assets/attach-many` | `{projectId,items[{path,kind?,bytes?}]}` | `{created,assets}` | **`A152`** 批量登记素材（单次 ≤200；kind 缺省按扩展名推断）|
| `media/import` | `{projectId,paths[]}` | `{imported,assets,skipped[{path,reason}]}` | **`A152`** 从本地路径批量导入媒体：**复制进 outputs**（保证 `/outputs` 预览可用），跳过不支持的类型并说明原因 |
| `storyboard/plan` | `{projectId,script,shots?,provider?,model?,skillId?,skillIds?}` | `{shots[],referencedResourceIds[],source,warnings[],entities?}` | **`A-7` / `B-20`** 剧本→分镜表：不传模型走确定性拆解（切句→分组→识别资源）；传 `provider`+`model` 走文本模型四步拆解（角色→道具→场景→分镜，实体提示词独立、分镜只引用名字）；每镜尽量带 `shotSize`/`lighting`/`dialogue`/`sound`/`camera`/`finalPrompt`（没有就留空，最后一项一定补上）；模型失败如实回落规则拆解并在 `warnings` 说明 |
| `storyboard/replan` | `{script,index,shots[],provider,model,entities?,skillId?,skillIds?}` | `{shots[],warnings?}` | **`B-20`** 局部重拆：只重写指定的一镜，其余镜头原样保留；镜号越界/无模型/无文本模型服务时如实报错 |
| `storyboard/frame-prompts` | `{durationSec,imagePrompt,videoPrompt?,shotSize?,lighting?,camera?,dialogue?,sound?,roles?,scenes?,props?,trajectories?,skillId?,skillIds?,provider?,model?}` | `{frames:[{second,framePrompt}],finalPrompt,source:'llm'\|'rule',warnings[]}` | 逐秒关键帧提示词：`second` 从 1 连续到 `durationSec`（1..30）；**只生成文本，不生成图片**；有文本模型走 JSON 契约解析，无模型/输出不合法时按规则回落并在 `warnings` 如实说明；资产名只从入参取，不自行编造 |
| `scripts/import` | `{path}` 或 `{fileName,base64}`（浏览器上传无真实路径） | `{script{fileName,text,bytes}}` | **`B-20`** 剧本文件导入：宿主解析 txt/md/docx/pdf；PDF 由 `pdfjs-dist` 经字体 `ToUnicode` 解码（中文不再乱码），无文字层的扫描件明确拒绝；单份文本上限 200 万字 |
| `exports/list` | `{projectId?,limit?}` | `{exports[]}` | **`A-11`** 导出历史（独立 `exports.json`，按项目过滤、默认 50 条）|
| `exports/record` | `{projectId,timelineId}` | `{export}` | **`A-11`** 记录一次导出（初始 `queued`）|
| `exports/update` | `{id,status?,outputPath?,bytes?,error?,elapsedSeconds?}` | `{export}` | **`A-11`** 更新导出状态/产物/失败原因 |
| `exports/reveal` | `{id}` | `{reveal:{ok,path,reason?}}` | **`B-16`** 在文件管理器里定位并选中该条导出的产物（只允许 `outputs/` 内的文件；失败如实给原因）|
| `prompts/list` | `{projectId?,episodeId?}` | `{prompts[]}` | **`A-5`** 提示词库（工作台目录下的独立 `prompts.json`，不动项目 schema；老版本 outputs 父目录的 `prompts.json` 自动只读迁移）；`category` 为单值分类（缺省「通用」）；**`episodeId` 只列本集提示词**（集重构 M4）|
| `prompts/save` | `{id?,name,text,category?,source?,projectId?,episodeId?}` | `{prompt}` | **`A-5`** 新增/更新提示词（名称/内容不能为空）；带 `episodeId` 即落本集提示词库 |
| `prompts/remove` | `{id}` | `{removed}` | **`A-5`** 删除 |
| `prompts/generate` | `{subject,kind?,note?,instructions?,skillId?,skillIds?,provider?,model?}` | `{text,warnings?}` | **`A-5`** 补充：给**单个主体**（角色 / 场景 / 道具）写一段可直接出图的提示词；`subject` 必填，`provider`+`model` 成对时由该文本模型生成，缺任一项如实报错。**宿主不落库**——存进本集提示词库 / 写进角色卡由界面决定 |
| `prompts/extract` | `{path\|url,skillId?,skillIds?,instructions?,provider?,model?,reaVideo?}` | `{text,warnings?,sourcePath?}` | **`A-5`** 图片/视频→提示词；`path` 与 `url` 二选一：`url` 为视频 URL，平台链接先经 `video-downloader` Skill 只下载（`--asr none --vision none`），非平台直链走 HTTP，下载后发布到 outputs 顶层并回传 `sourcePath`，再按 `path` 的同一套抽帧/逆向逻辑处理；`skillId`/`skillIds` 取逆向库技能正文作为提取指令（不传即适配器默认口径）；视频按时间轴抽最多 6 帧（每帧带时间点，图片单帧），不传 `provider`+`model` 时退回宿主视觉适配器（单帧）；**宿主既无文本模型又无视觉适配器时如实报错**（`R-BND-4` 不伪造）。`reaVideo:true` = 深度逆向（视频）：先跑本地 `rea-video decompose`（输出到 `outputs/rea-video/...`），把 summary/VIDEO.md/timeline 注入模型；CLI 缺失/失败回退模型同口径分析并在 text 开头写明；输出 Markdown 报告 + 逐镜提示词，末尾附报告链接；该模式不使用所选逆向 Skill，图片仍走普通提取 |
| `prompts/check` | `{text}` | `{report:{level:ok|warn|block,hits[],advice[]}}` | **`B-6`** 提示词风险校验 |
| `models/catalog` | `{refresh?: boolean}` | `{cards[],consistencyIssues[],generatedAt,live?}` | **`B-6`** 模型能力卡（与运行时能力常量自检）+ **服务商目录驱动**：探测成功时 `cards` 只返回 `GET /models` 里的生图/生视频模型（目录里新增但未登记能力的模型自动补 `unregistered:true` 的最小卡），目录里没有的旧卡不再下发；探测失败退回静态清单并标 `unknown`。`live` = `{probe:{attemptedAt,ok,ids[],reason?},targets{cardId:{status:available|missing|unknown,detail?}},models?:[{id,name,kind:'image'\|'video'\|'text'\|'audio'\|'other'}]}`，`models` 是 `/models` 原样目录；`refresh:true` 绕过 60s 缓存现场重探 |
| `defaults/options` | — | `{options}` | 默认值编辑器白名单（服务商/尺寸/风格/比例/时长范围，以及分辨率档位：兼容并集 `videoResolutions`、每模型三档 `videoResolutionOptions`、每模型默认 `videoResolutionDefaults`），与 `health.options` 同源；编辑器打开时现取一次 |
| `media/rewrite-prompt` | `{prompt,skillId,skillIds?,mediaMode,provider?,model?}` | `{text}` | 快速创建：按导演技能把提示词改写成纯文本；技能正文只当创作口径，输出格式压回纯文本。`provider`+`model` 可省略，宿主自动挑第一个可用文本模型；没有文本模型或技能不可用时如实报错，不静默退回原文 |
| `media/compose` | `{projectId,prompt,resourceIds[],size?,model?}` | `{path,asset,referencedImages,resourceIds}` | **`A-4`** 融合生图：按创作资源收集参考图（`assetPaths` 优先，回退 `assetPath`）与描述，一次生成并登记素材；**无生成适配器时如实报错** |
| `media/generate` | `{prompt,mediaMode?,size?,model?,image?,images?,duration?,aspectRatio?,resolution?,projectId?,wait?,continuation?,episodeId?,segmentId?,shotId?,promptSkill?}` | `{mediaMode,path,bytes?,provider?,model?,notes?,asset?,taskId?}` | **`A145`** 工作台内直接生成（复用对话同一对工具；给 `projectId` 时产物自动登记素材并写任务账本；**不自动重试**；**可取消**（`tasks/running` 取 id → `tasks/cancel`，取消后任务落 `cancelled`）；`wait:false` 立即返回 `{pending:true,taskId}`（**必须带 projectId**，视频这类长任务用它避免 RPC 干等）；**`continuation:true` 为显式「续写」意图（`B-4`，视频模式必须有参考视频，宿主校验，不静默降级）**；`episodeId/segmentId/shotId` 为**集归属**（就地生成时写进任务账本）；**`promptSkill` 为提示词辅助 skill**（生图显式传 `prompt-expand`/`prompt-optimize`/`prompt-visualize`，视频传 `video-prompt-assist` 或其它云端/技能库技能名；留空分别默认 `prompt-expand` / `video-prompt-assist`）；**`provider`/`model`/`notes` 是 `P2-1` 的 provider 回执**——工具自报的**实际**执行方与降级说明（如「模型自动路由回退」），任务账本结算时同步改写成实际值；工具没回报时**这三个字段不出现**（客户端按「未知」处理，别拿激活服务商顶替） |
| `media/ffmpeg` | `{path?}` | `{ffmpeg:probe}` | 带 `path` 时严格只查该副本（诊断） |
| `media/transcribe` | `{path,language?,model?,prompt?,textClean?}` | `{text,cues[],srt,language?,durationMs?,model,notes?,path,rawText?,rawCues?,textClean?}` | **`P1-6` 语音转写**：`path` 限 outputs 内或已登记素材；宿主先用 ffmpeg 抽 16k 单声道 wav（`-vn -ac 1 -ar 16000`），再 `POST {base}/audio/transcriptions`（multipart，OpenAI 兼容，默认 `whisper-1` + `verbose_json`）。`cues` 是**毫秒**字幕（`{index,startMs,endMs,text}`），`srt` 直接可喂 `subtitles/import`。**拿不到分段就 `cues:[]` + `notes` 说明，绝不编时间码**；不自动重试（按音频时长计费），仅当端点 400 且抱怨 `response_format` 时退回 `json` 重试一次。**`textClean`（2026-12-07）** 是可选文本后处理开关 `{punctuation?,mixedSpacing?,toSimplified?,sentenceSplit?}`：前三项改文本，`sentenceSplit` 会**按字数在原时间窗内估算时间码**并写进 `notes`（默认关）；开启后 `rawText`/`rawCues` 带出原文供对照，不传则原样返回（向后兼容） |
| `packages/export` / `import` / `export-resources` / `import-resources` | — | — | 导出**只允许写到 `packages/` 之下**（安全边界）；`A53` 起包格式 **v3**（含自定义预设，导入按名称去重），v1/v2 仍可导入；2026-12-02 起项目包带 `prompts[]`，不足 10 条时用固定默认提示词补齐，导入后落库 |
| `maintenance/integrity` | — | `{integrity}`（`A104` 完整性巡检：悬空素材引用/孤儿记录/悬空资源使用，只报告不修复）|
| `maintenance/archive` | `{olderThanDays?,dryRun?}` | `{archivedTasks,archivedRuns,estimatedBytes,dryRun,olderThanDays}`（`A94` 归档已结束的旧任务/运行记录到旁路文件，默认 dryRun）|
| `maintenance/retention` | `{maxBytes?,maxFiles?,keepNewest?,dryRun?}` | `{dryRun,deleted,plan{remove[],keptFiles,keptBytes,freedBytes,overQuota},hint}` | `A15` 输出配额清理：**默认 dryRun 只算不删**；被素材库引用的文件永不删 |
| `outputs/reveal` | — | `{reveal:{ok,path,reason?}}` | 在系统文件管理器里**打开本地产物目录**（人工清理用）：只在 Finder/资源管理器里定位，**不删除任何东西**；唤起失败时返回 `ok:false` + 原因，界面把路径给用户手动打开 |
| `outputs/list` / `maintenance/compact` | — | — | 清理重复素材记录 |

## 新增能力（给 B 用）

| 能力 | 契约 | 状态 |
| --- | --- | --- |
| 轨道音量/静音 | `timelines/save` 的 `tracks[].volume`(0–2) / `tracks[].muted` | ✅ A1 |
| 导出规格 | `timelines/save` 的 `exportFormat` `{width,height,frameRate,bitrateKbps?}`；导出按此出片并实测复核 | ✅ A2 |
| 撤销/重做 | **纯逻辑模块** `src/workbench/history.ts` 的 `HistoryStack<T>`（commit/commitWith/undo/redo/peekUndo/peekRedo/reset）→ B 包一层 React hook 即可 | ✅ A3 |
| 渲染排队 | `timelines/renders` 任务多出**加法字段** `queued?`/`queuePosition?`（`status` 仍是 running，不破坏编译）；`timelines/render-cancel` 可取消排队项 | ✅ A4 |

> 时间轴片段支持 `speed`(0.25–4) / `speedCurve`(`in|out|in-out`，仅视频片段；总时长不变、`speed` 仍是平均倍率，缺省不写、旧文档逐字节不变) / `fade`(0–2000ms) / `crop{x,y,width,height}` / `transition`(`fade|wipeleft|circleopen`) + `transitionDurationMs`(0–2000，缺省 400)（`A13`/`A13b`，可选字段，不改变 schemaVersion）。
> **表现力加法字段（`P1-3`，2026-12-04，可选、不改变 schemaVersion）**：
> - 视频/音频片段 `keyframes?: ClipKeyframe[]`（**≤24 条**，`atMs` 升序、同一时间点不许重复、落在 0–有效时长内；每帧至少要有一个属性；`opacity` 0–1 / `scale` 1–3（只放大不缩小）/ `x`·`y` ±50（百分比）/ `volume` 0–2。**稀疏**：同一帧只写设了的属性，各属性独立成曲线；只有一帧 = 该属性全程常量）。`ease?: in|out|in-out` 是加法字段：二次缓动，作用于**本帧到下一帧**这一段；缺省不写 = 线性，旧文档插值与导出表达式逐字节不变。越界/重复/超出数量/未知缓动一律**拒收**，不做静默截断。
> - 视频片段 `color?: ClipColorGrade{preset?: warm|cool|mono|vivid|film|none, brightness −1–1, contrast 0–2, saturation 0–3, hue −180–180}`；恒等值（亮度 0 / 对比 1 / 饱和 1 / 色相 0）不落库，全为缺省时该字段整体不写。
> - 音频轨 `beatGrid?: {bpm: 40–240, offsetMs: 0–1800000}`（`P1` BGM 节拍网格，加法字段）：只存 BPM 与第一拍相位，拍点由 `beat-grid.ts` 的 `beatTimes` 随时算出（3 分钟 120BPM 有 360 拍，全写成 `cutPoints` 会撞 200 上限）；缺省不写 = 没检测过，旧文档逐字节不变；非音频轨、BPM 越界一律拒收。拍点与手打 `cutPoints` 一起参与手柄吸附。
> - 字幕片段 `style` 增补 `outlineWidth`(0–20) / `outlineColor`(`#rrggbb`) / `backgroundColor`(`#rrggbb`) / `backgroundOpacity`(0–1) / `boxPadding`(0–40)：`outlineColor` 只在同一样式里有 `outlineWidth` 时才保留（否则无效果、直接丢弃，不报错）；`backgroundColor` 存在时缺省的 `backgroundOpacity`/`boxPadding` 分别补 0.6 / 8，保证「设了底色就有可见色块」。
>
> 导出映射：关键帧 → ffmpeg 表达式（缩放/位移走按帧 `scale`+`pad`+`crop`，不透明度走 `blend` 与纯黑混合，音量走 `volume=…:eval=frame`）；调色 → `colorbalance`/`eq`/`curves`/`hue` 组合；字幕 → drawtext 的 `borderw`/`bordercolor`/`box`/`boxcolor@alpha`/`boxborderw`。**无关键帧/无调色的片段滤镜链与旧版逐字节一致**。
>
> 数据文件带 `schemaVersion`（当前 **4**）：读入时按迁移链自动升级，**只升不降**（更高版本会拒绝打开并提示升级插件），迁移前自动备份 `workbench.json.pre-migrate-v<N>`。

## Agent 工具面（`src/tools/workbench.ts`）

- `workbench_projects` / `workbench_assets` / `workbench_workflow` / `workbench_tasks` / `workbench_timeline`
- 工作流动作：`list | save | templates | from-template | run | runs | run-cancel | run-retry`（`A10` 新增 `templates`/`from-template`，模板含 `drama-series` 漫剧单集）
- 字幕轨支持 `language`，时间轴支持 `burnLanguage`（`A42`，只烧选定语言；缺省烧全部）；
- 音轨支持 `fadeMs`(0–5000) 淡入淡出、`crossfadeMs`(0–3000) 相邻片段交叉淡化（`A30`）、`duckUnderTrackId` + `duckingDb`(-30..0) 侧链压缩（`A33`）；音轨还支持 `cutPoints`（毫秒数组，升序去重，0–1800000，最多 200 个，缺省不写；界面拖手柄时吸附，导出不改变任何参数）与 `voiceEnhance`（`clean` / `strong`，仅音频轨，缺省不写；导出在轨内拼接后、淡入淡出前插入 `highpass → afftdn → deesser → equalizer → acompressor`，不设预设时滤镜链与旧版逐字节一致）。时间轴文档支持 `normalizeLoudness`（`A20`，缺省关）。
- 时间轴动作：`list | add-clip | add-subtitles | split-clip | copy-clip | trim | drop-clip | set-format | set-track | export`（`A24` 新增 `split-clip`(clipId,atMs) / `copy-clip`(clipId,startMs?,track?)）（`A14` 新增 `add-subtitles`：一段台词按句切分并按字数分配时间，入参 `text`/`startMs?`/`endMs?`/`maxChars?`）
- 任务动作：`list | renders | cancel | render-cancel`
- 护栏：单次片段 ≤20；**不提供**项目/素材级删除（`T6-5`，只在 UI 里做）

## B 申请区（B 写需求，A 认领）

| 需求 | 用途 | 状态 |
| --- | --- | --- |
**怎么写一条能被我直接认领的申请**（照下面这行格式）：

| 想要什么（端点/字段/动作，写具体名字） | 界面要做什么（一句话） | 期望入参/出参 | 状态 |
| --- | --- | --- | --- |
| （示例）`timelines/save` 增加 `track.duckingDb` | 旁白压背景音乐 | `{duckingDb: number}`；导出按 `sidechaincompress` 处理 | 示例 |
| `media/generate` 转发 `media[]`（每项 `{image?,video?,type?,position?}`）与 `realPerson`（布尔）到 `generate_video` 工具 | 「尾帧图 / 参考视频」槽生效（B-3 客户端已接线，请求体已按 `media:[{image,type:'last_frame'},{video,type:'reference_video'}]` 发送） | 入参在现有 `media/generate` 上加两个字段；宿主原样拼进 `generate_video` 的 `media` 参数即可（工具侧 `last_frame`/`reference_video` 已实现，见 `src/tools/generate-video.ts`） | **已认领**（2026-10-25，宿主已转发；`tests/host-media-generate.test.ts` 钉住 `media[]`/`realPerson` 原样透传） |
| `media/compose`（A-4） | 融合生图：选角色+场景+物品 → 一次拼装生成（B-9 客户端已接线，见 `src/client/api.ts` 的 `composeMedia`） | 入：`{projectId, prompt, roles?: string[], scenes?: string[], props?: string[]}`（**资源 id**；宿主按 id 解析各自参考图、缺图降级为纯文生）；出：`{mediaMode?, path?, bytes?, asset?, taskId?, referencePaths?}`（与 `media/generate` 同构；`referencePaths` 可选回显真正用到的参考图） | **已认领**（2026-10-25，`media/compose` 已上线：按资源 id 解析参考图 + 缺图降级纯文生） |
| `prompts/extract` + `prompts/list` / `prompts/save` / `prompts/remove`（A-5） | 「提取提示词」逆向提取：引用图片/视频 → 提取要点 + 文本模型 → 编辑 → 入库 → 一键带入（客户端见 `src/client/api.ts` 的 `extractPrompt`/`listPrompts`/`savePrompt`/`removePrompt`） | `extract` 入：`{projectId?, assetId?, path?, skillId?, instructions?, provider?, model?}`；出：`{style?, subject?, material?, details?, text?}`（客户端缺字段容忍；`provider`+`model` 成对时由该文本模型读图，视频由 ffmpeg 均匀抽最多 6 帧并标注时间点；模型不可用时给清晰错误、**不伪造结果**）。`list` 出 `{prompts: PromptRecord[]}`，入可带 `{projectId?, episodeId?}`；`save` 入 `{id?, name, text, tags?, projectId?, episodeId?}` 出 `{prompt: PromptRecord}`；`remove` 入 `{id}` 出 `{removed: boolean}`。`PromptRecord = {id, name, text, tags?, projectId?, episodeId?, createdAt?}` | **已认领**（2026-10-25，`prompts/extract` + 提示词库 CRUD 已上线；模型不可用时不伪造结果） |
| `pipelines/compose`（与 `pipelines/run`）支持显式 `resourceIds?: string[]`；编排结果回显 `matchedResources?: {name,resourceId,kind}[]` | 「一键成片」物料**手动挑选** + 自动匹配结果可见（B-18 已交付缺失清单 `missingResources` 与快速登记；手动指派与 matched 回显缺契约） | 入参在现有 `pipelines/compose|run` 上加一个可选字段：给了就按指定资源编排（缺 id 仍走剧本自动匹配）；出参在 `PipelineDiagnostics` 加一个可选数组（**加法字段**，旧宿主不返回时客户端不渲染该区） | **已认领**（2026-10-26：`pipelines/compose|run` 支持 `resourceIds`，编排结果回显 `matchedResources`；未知 id 如实提醒） |
| | | | |

**当前待认领：0 条**（2026-10-26 全部认领：`media/generate` 转发 `media[]`/`realPerson`；A-4 `media/compose`（含 B-3 姿态/镜头/裁剪）；A-5 提示词库；B-18 `pipelines/*` 的 `resourceIds` + `matchedResources`）。
已就绪、无需申请的新契约（直接接）：`workflows/run.only`（部分运行，2026-11-27）、`workflows/run.exactOnly`（恰好这些节点、不带下游，2026-12-03）、`track.fadeMs`、`timeline.normalizeLoudness`、`clip.speed/fade/crop/transition/transitionDurationMs`、`clip.keyframes?/color?`（2026-12-04，`P1-3` 表现力）、`subtitle.style.outlineWidth/outlineColor/backgroundColor/backgroundOpacity/boxPadding`（2026-12-04；`position` 另于 2026-12-15 增加 `bottom-safe`，渲染落在 `h*0.78`，旧值坐标不变）、`clip.shotId?`（2026-12-04，分镜回链加法字段；空串/非字符串拒收，旧片段不补默认值）、`shot.takes?/activeTakeId?`（2026-12-04，分镜重拍产物；`id`/非空 `assetPath`/`kind` 必填，`taskId` 作幂等键，最多 20 条；指向不存在 take 的 `activeTakeId` 静默丢弃）、`voice-synthesize` 节点（2026-12-04，`planned` → `runnable`；复用 `generate_speech`，产物登记 audio 资产；宿主缺语音工具时节点如实失败）、
`timelines/save.exportFormat`、`maintenance/retention`、`diagnostics.outputs`、`diagnostics.renders.stats`、`workflow templates/from-template`、`timeline add-subtitles`（`speaker?` 参数把说话人写进字幕片段）、`clip.speaker?`（2026-12-15，字幕说话人加法字段；去空白、空串不写、超过 12 字拒收，供「按说话人分色」）。
 |

## 分镜引用 → 生成参考图（客户端口径，2026-12-04 `P1-4` 补全）

分镜卡 / 宫格重拍的「引用」不再只是记账：`src/workbench/shot-refs.ts` 把 `shot.refs` 按 `order` 展开成
**有序去重的图片路径**，作为 `media/generate` 的 `images` 发出（首图=底图）。契约与边界：

- **只给图片模式**：视频模式宿主只认单张 `image`（图生视频首帧），隐式传会把画面钉死在定妆照上，
  因此 `generateRefArgs('video', …)` 恒返回 `{}`。视频侧要参考素材走 `media[]`（`B-3`）或画布连线。
- **每个引用怎么展开**：`kind=resource` 取 `assetPaths ?? [assetPath]`（全部带上，保持原顺序）；
  `kind=asset` 只收 `kind==='image'`。同一路径（认反斜杠）只带一次。
- **上限 4 张**（`MAX_REFERENCE_IMAGES`）：超出的引用记 `limit`，界面点名「n 条未带上」，不静默截断。
- **不改提示词**：本链路只补图片路径。资源描述拼词是 `media/compose` 那条链（`roles/scenes/props` → 拼装
  `composedPrompt`）的事，两条链互不污染；混合引用（资源 + 素材）也走 `media/generate`，
  因为它保留任务账本 / `shotId` 归属 / 取消能力，换成 `media/compose` 会把这些丢掉。

## 完整端点表（A71 补齐）

> 由 `tests/rpc-contract-drift.test.ts` 守护：`src/host/rpc.ts` 里的每个端点都必须出现在本文档，
> 否则测试直接红。下面按资源分组，参数为必填项，返回为成功时的 `value` 结构。

### 项目与素材

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `projects/list` | — | `{projects}` |
| `projects/create` | `{name}` | `{project}` |
| `projects/rename` | `{projectId,name}` | `{project}` |
| `projects/remove` | `{projectId}` | `{removed}` |
| `projects/cloud-list` | — | `{projects:[{id,clientKey,name,role,latestRevision,updatedAt?}]}`（P2-3 L2：GET 根 `/v1/projects`，复用 www 登录态；未登录明确报错，不发匿名请求。列表必须带 `clientKey` 才能反查远端 id） |
| `projects/cloud-create` | `{name,clientKey}` | `{project:{id,clientKey,name,role,latestRevision}}`（P2-3 L2：POST `/v1/projects`，按 (owner,clientKey) 幂等；新建 201、命中既有 200，客户端不区分） |
| `projects/cloud-pull` | `{projectId,revision?}` | `{modified:true,snapshot}` / `{modified:false}`（P2-3 L2：GET `/v1/projects/:id/sync?revision=`，带 revision 且相同 → 宿主回 `modified:false`（HTTP 304），**不等于**远端是空项目） |
| `projects/cloud-push` | `{projectId,baseRevision,contentHash,summary,syncJson}` | `{revision}`（P2-3 L2：PUT `/v1/projects/:id/sync`。`baseRevision` 冲突抛 `WorkbenchRpcError('SYNC_CONFLICT')`，`details.conflict.current` 带远端 `syncJson`、`details.conflict.yours.summary` 带本地摘要；只读差异展示用，绝不自动合并） |
| `projects/cloud-revisions` | `{projectId}` | `{revisions:[{revision,summary,accountName,createdAt}]}`（P2-3 L2：GET `/v1/projects/:id/revisions`，最近 10 条，不下发正文） |
| `projects/cloud-members` | `{projectId,email,role}` | `{member:{projectId,userId,email,role}}`（P2-3 L2：POST `/v1/projects/:id/members`，仅 owner；邮箱须是已注册 www 用户，否则 404） |
| `projects/cloud-media-list` | `{projectId}` | `{media:[{id,kind,fileName,bytes,durationMs,width,height,revision,accountName,createdAt,url?}],webUrl}`（P2-4 L3-A：GET `/v1/projects/:id/media`。`url` 是服务端现签的短过期下载地址；`webUrl` = 网页端只读页面 `https://www.threevideo.com/projects/<id>`，由宿主按 `cloudBaseUrl` 拼） |
| `projects/cloud-media-upload` | `{projectId,path,revision?}` | `{media:{...}}`（P2-4 L3-A：宿主按 `path` 做「申请地址 → 流式直传 → 确认」三步，`path` 必须在 outputs 目录内。超 1 GB 报 `MEDIA_TOO_LARGE`(413)、确认时对象没落桶报 `MEDIA_NOT_UPLOADED`(409)，两者都已回滚掉待确认行） |
| `projects/cloud-media-delete` | `{projectId,mediaId}` | `{deleted}`（P2-4 L3-A：DELETE `/v1/projects/:id/media/:mediaId`，DB 行与对象一起删；viewer 由服务端 403） |
| `projects/cloud-local` | `{projectId}` | `{snapshot:{syncJson,contentHash,summary,assets,missing}}`（P2-3 L2-E：本地快照，由 `toSyncSlice(manifest)` 产出，与导出项目包同源；不复制素材、不写盘） |
| `projects/cloud-base-read` | `{projectId}` | `{base:{revision,syncJson,contentHash,savedAt} \| null}`（P2-3 L2-E：上次同步基线，落 workbench 目录 `.sync/<projectId>.base.json`；`null` = 本机没有基线，**不是**远端版本 0） |
| `projects/cloud-base-save` | `{projectId,revision,syncJson,contentHash?}` | `{saved}`（P2-3 L2-E：提交/拉取成功后落基线；先写 tmp 再 rename，半截写入不会变成"有基线但解析不了"） |
| `projects/duplicate` | `{projectId,name?}` | `{project}`（P2-3 L2-E：冲突「另存为新项目」；只复制记录、不复制媒体文件，时间轴/集/工作流/资源换新 id 并同步改引用） |
| `projects/cloud-import` | `{syncJson,nameSuffix?}` | `{imported:ImportResult}`（P2-3 L2-E：把远端 `syncJson` 导入为**新项目**，structure-only + 缺素材占位；首次拉取与冲突「拉取后重做」共用，原项目不改） |
| `assets/list` | `{projectId?,kind?}` | `{assets}`（缺省 `projectId` 返回全局素材库；所有剧集都能选） |
| `assets/attach` | `{projectId,path,kind?,prompt?}` | `{asset,created}` |
| `assets/quick-add` | `{projectId,path?}` | `{asset,created}`（自动推断种类） |
| `assets/remove` | `{projectId,assetId}` | `{removed}` |
| `assets/project-stats` | — | `{stats}`（`A132` 按项目统计占用：素材数/总字节/被引用字节/时间轴数，按占用降序）|
| `assets/size-report` | `{topN?}` | `{size}`（`A116` 体积排行：Top N/总量/中位数/占比，标注是否未使用）|
| `assets/duplicates` | `{maxHashFiles?}` | `{duplicates}`（`A112` 内容去重：按大小分组、仅同大小算 sha256；给出建议保留项与可回收字节，只报告不删除）|
| `assets/usage` | `{projectId?}` | `{summary,assets}`（素材利用率：从未被时间轴使用的排前面，`A82` 只报告不删除）|

### 资源与用法记录

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `resources/list` | `{projectId, kind?, folder?}` | `{resources, folders}`（`folders` = 该项目已用分类；`folder` 过滤，空=未分类） |
| `resources/update` | `{id,name?,note?,assetPath?,assetPaths?,roleCard?}` | `{resource}` | **`A153`** 改资源：改名/备注/参考图；`assetPath: null` 清除，**不传则保留**；`roleCard` 传对象整卡替换、`null` 清除、不传保留 |
| `resources/create` | `{projectId, kind, name, note?, folder?, assetPath?, assetPaths?, roleCard?}` | `{resource}`（**P1 人设卡**：`roleCard` = `{identity?,goal?,secret?,relation?,twistIdentity?}`，每项 ≤200 字，空串即不写；`note` 仍只放外观） |
| `resources/update` | `{id, name?, note?, folder?, assetPath?, assetPaths?, roleCard?}`（`folder: null` 清除） | `{resource}`（**`B-7`** 扁平分类；`roleCard` 整卡替换 / `null` 清除 / 不传保留） |
 `{projectId,kind,name?}` | `{resource}` |
| `resources/remove` | `{resourceId}` | `{removed}` |
| `resources/usage` | `{resourceId?}` | `{usage}` |

### 工作流

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `workflows/list` | `{projectId}` | `{workflows}` |
| `workflows/save` | `{projectId,id?,name,nodes,edges}` | `{workflow}` |
| `workflows/remove` | `{workflowId}` | `{removed}` |
| `workflows/run` | `{workflowId,only?:string[],exactOnly?:boolean}`（`only` 非空字符串数组；缺省部分运行 = 这些节点 + 全部下游（重试语义），`exactOnly:true` = **恰好这些节点、不带下游**（画布「只跑这个节点」省 token）；未选中节点在记录里标 `skipped / not part of this run`） | `{run}` |
| `workflows/runs` | `{projectId,workflowId?}` | `{runs}`（`nodeRuns[].note` 是执行说明：视频节点会写「首帧承接上一镜尾帧（x.mp4）」或「…尾帧提取失败/取不到，已回落到本镜首帧图」，便于核对跨镜连续性；不影响成败判定） |
| `workflows/run-cancel` | `{runId}` | `{cancelled}` |
| `workflows/run-retry` | `{runId}` | `{run}`（复用上次产物的成功节点） |
| `workflows/sync-episode` | `{episodeId}` | `{workflow}`（分镜逐镜映射成 `storyboard → image-generate → video-generate`，末尾 `preview`；storyboard 是一镜一节点，提示词/比例/尺寸/引用/景别/光照/对白/音效/运镜/秒数都是输入，`compose` 执行器纯计算合成最终提示词供下游引用；**每个镜头的每条资源引用额外映射成一个 `resource-reference` 节点**，连到该镜的 `image-generate` 与 `video-generate` 作为上游输入（`asset` 端口，`shotId`/`resourceId` 作回写定位键；只有 `refs` 里的资源 id，不凭空造）；image/video 只留 `prompt` 一个提示词字段（不再有 `finalPrompt`）与景别/光照/对白/音效/运镜/秒数副本；**各镜 `video-generate` 按整集镜头顺序串成一条链**（`vid-N → vid-N+1`，跨段连续，`media → media` 端口兼容），执行时下游视频节点抽上游成片的**尾帧**当自己的首帧（覆盖本镜首帧图），抽不到就回落本镜首帧图并记进 `nodeRuns[].note`；工作流 id 按集固定 `wfl-ep-<id>`，任意集都能同步、重复同步幂等；**分镜节点的 `ratio` 取宿主运行时 `videoAspectRatio`**（白名单校验，非法/缺省回落 `16:9`），竖屏项目不再被写死横屏） |
| `workflows/sync-shot-fields` | `{workflowId}` | `{updated:number}` —— 画布→剧本反向同步：按节点 `shotId` 把景别/光照/对白/音效/运镜/秒数回写**已存在**镜头（storyboard 节点属性也参与，生成节点副本后写覆盖；不增删镜头、不改顺序；字段无变化时 0 次写盘；生成节点的 `prompt` 是给模型的提示词，不回写镜头 `finalPrompt`） |
| `timelines/detect-beats` | `{assetPath}`（时间轴里的素材相对路径，宿主按 `outputs` 解析） | `{bpm, offsetMs, confidence}` —— `P1` BGM 节拍检测：ffmpeg 解码单声道 16 位 PCM（22050Hz，最多 5 分钟）→ 能量起音 → 自相关 + 梳状打分估 60–180 BPM → 相位搜索给出第一拍偏移；**不落库**（拍点由界面写回轨道 `beatGrid`）。ffmpeg 不可用或节拍不稳时直接报错，不返回编造的 BPM |
| `pipelines/compose` | `{projectId, script, mode?, shots?, shotDurations?, duration?, imageModel?, videoModel?, ratio?, strictResources?, styleNote?, resourceIds?, provider?, model?, skillId?}` | `{pipeline: {workflowId, name, mode, shots, nodes, warnings, missingResources, matchedResources}}` —— **只编排不跑**（零花费；`P0-2`） |
| `pipelines/run` | 同上 | `{pipeline, run}` —— 编排并立刻起跑（剧本 → 分镜 →（生图）→ 生视频） |
| `voice/status` | `{}` | `{voice: {available, provider, reason?, voices, defaultVoice?, model?, cloneModel?, baseURL?, asyncThresholdChars?}}` —— 语音可用性：`voices` 合并「配置的预设音色 + 已复刻音色」（复刻音色 `kind:'clone'`，id 形如 `mmxvc_…`）；未配置凭证时 `available:false` + 可操作原因 |
| `voice/plan` | `{timelineId}` | `{plan: {lines:[{clipId,text,chars,slotMs,estimatedMs,warning?}], totalChars, estimatedMs, warnings}, voice}` —— 字幕→配音计划（零花费、只读） |
| `voice/synthesize` | `{text, voiceId?, model?, speed?, pitch?, volume?, instruction?, responseFormat?, references?: Array<{audioUrl}|string>}` | `{audio: {audioPath, bytes, durationMs, durationEstimated, contentType, format, model, voiceId, notes?}}` —— 同步合成（`POST /audio/speech`），音频落 `outputs/`；凭证缺失时**明确拒绝**（`tts/not-ready` + 可操作原因）。`references` 用于多人对话/音效参考 |
| `voice/clone` | `{audioPath? \| audioBase64?, filename?, voiceId?, name?, text?, model?}` | `{clone: {voiceId, name, model, fileId, voice}}` —— 语音克隆：样本走 `audioPath`（outputs 内或已登记素材）或 `audioBase64`（浏览器上传，宿主写临时文件后即删）；内部先 `POST /files/upload`（`purpose=voice_clone`）再 `POST /voice_clone`，返回的 `voiceId` 可直接作为 `voice/synthesize` 的 `voiceId` |
| `voice/synthesize-async` | 同 `voice/synthesize` | `{task: {taskId, status:'submitted', model}}` —— 长文本异步合成（`POST /t2a_async_v2`）；**不自动重提** |
| `voice/async-status` | `{taskId, text?}` | `{task: {taskId, status:'running'\|'succeeded'\|'failed', model, audio?, error?}}` —— 轮询 `GET /query/t2a_async_query_v2?task_id=…`；`succeeded` 时音频已落盘（`audio` 结构同 `voice/synthesize`）。`text` 仅用于拿不到真实时长时按字数估算 |

### 时间轴与导出

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `timelines/list` | `{projectId}` | `{timelines}` |
| `review/export` | `{timelineId}` | `{render, review}`（**`P2-3` L1 审片包**：起一个**代理档位**渲染任务——长边压到 640、码率 800k、帧率沿用时间轴——并在成片旁落 `<基名>.srt` 与 `<基名>.review.json`；清单含项目/时间轴/时长/锚点（`shot` 或 `clip`，按时间轴占用排序）与**已存评论**（再导一次会带上评审人写回来的意见，不抹掉）。**本地产物，不上传、不需要账号**；没有画面片段直接报错，不渲黑屏）|
| `review/notes` | `{timelineId}` | `{notes:[ReviewNote]}`（**`P2-3` L1**：这条时间轴上保存的审片评论；读不出来按「还没有评论」处理，评论丢了不该连带时间轴打不开）|
| `review/notes-import` | `{timelineId, path?, base64?}` | `{notes, added, duplicates, rejected[]}`（**`P2-3` L1**：导入评审人带回来的评论。**校验用当前时间轴**重算锚点与时长，不信文件里自报的 `targets`——那可能来自旧版片子；`path` 给桌面壳、`base64` 给网页壳（浏览器读不到本地文件）；每条被拒带 `index` + `reason` + 人话，不静默少几条；导入即落 `workbench.json`，**不进 `timeline.json`**）|
| `review/notes-save` | `{timelineId, notes:[ReviewNote]}` | `{notes:[ReviewNote]}`（**`P2-3` L1**：**整份**写回评论，目前只给「标记已处理 / 撤销」用。形状不对一律报错并指出第几条（空正文 / 未知锚点 / 时间码越界 / id 重复 / 超 2000 条）——整份覆盖时静默丢等于替用户删评审意见。**不校验目标是否还在时间轴上**：片段删了评论仍是「孤儿」要留着，面板会点名「目标已失效」）|
| `review/upload` | `{timelineId, renderId?, baseUrl?}` | `{share, shares, reviewUrl, reviewId, uploadedBytes, subtitleUploaded, notesImported, notesSkipped[], warnings[]}`（**`P2-3` L1 上传**：把已导出的审片包换成一条链接。走 `POST /v1/reviews` → 直传 `uploadUrl`（流式，300 MB 不进内存）→ 传字幕 → `finalize` 四步；**清单以渲染时 `<基名>.review.json` 边车为准**——导出后又改过剪辑，若按当前时间轴重算锚点，评审人的评论会落在错镜头上，边车丢了才退回重算并写进 `warnings`；**字幕以同名 `.srt` 是否存在为准**；评论随包上行但**剥掉 `resolved`**（作者本地状态不上行）；`renderId` 缺省 = 最近一次完成的审片包，指定时必须是带 `.review.json` 的渲染；链接记进 `workbench.json`（`manageToken` **不落盘**，一次审片一条链接）。默认地址 `https://www.threevideo.com`（审片已并入主站，路由在根 `/v1/reviews`，与网关 `/v1/*` 同级），可用 `DSH_REVIEW_BASE_URL` 覆盖）|
| `review/shares` | `{timelineId}` | `{shares:[ReviewShare]}`（**`P2-3` L1**：这条时间轴发出去过的审片链接，新的在前、最多 10 条；界面上「重开还能再发一次」靠它，不必重传代理视频）|
| `timelines/render-ratios` | `{timelineId, ratios: string[], priority?, thumbnailAtMs?}` | `{timelineId, slices:[{ratio,width,height}], jobs[], warnings[]}` | **`B-5`** 多比例切片：9:16/1:1/4:3 各导出一次（只编码，不重新生成）|
| `timelines/save` | `{projectId,id?,tracks,frameRate?,burnSubtitles?,exportFormat?,normalizeLoudness?,burnLanguage?}` | `{timeline}` |
| `subtitles/export` | `{timelineId,trackId?,format?}` | `{srt,cues}`（`A118` 导出标准 SRT）|
| `subtitles/import` | `{timelineId,srt,format?,trackId?,offsetMs?,replace?}` | `{timeline,imported,skipped}`（`A118` 导入 SRT 为字幕片段）|
| `timelines/split-clip` | `{timelineId,clipId,atMs}` | `{timeline,leftId,rightId}` | **`A-9`** 客户端分割片段（此前只有工具动作）|
| `timelines/copy-clip` | `{timelineId,clipId}` | `{timeline}` | **`A-9`** 客户端复制片段 |
| `timelines/duplicate` | `{timelineId,name?}` | `{timeline}`（`A86` 整条复制为副本：片段 id 重新生成、素材共享、名字自动去重）|
| `timelines/remove` | `{timelineId}` | `{removed}` |
| `timelines/validate` | `{timelineId?}` 或 `{document?}`（inline ≤2MB / 片段 ≤400 / 轨道 ≤50） | `{ok,issues}` |
| `timelines/render` | `{timelineId,priority?,resolution?,fps?,aspect?,retryTransient?,thumbnailAtMs?,subtitleFormat?,publish?}` | `{render}`（`resolution`/`fps`/`aspect` 是导出条档位：`480`/`768`/`1080`/`2k`/`default`、`24`/`25`/`30`/`60`、`landscape`/`portrait`/`square`/`vertical`；宿主换算成 `exportFormat` **只作用于本次导出**，不改时间轴；未知档位直接报错，`B2`。`1080` 档是 `P2-4` 平台预设的落点：抖音/视频号短边 1080 竖屏 = 1080×1920、B 站/YouTube = 1920×1080。`publish` 见下方说明）|
| `timelines/preflight` | `{timelineId, qc?}` | `{ok,issues,estimate,usage,summaryLine, qc?, qcNotes?}`（`A84` 导出前体检：问题+体积+素材浪费一次给全。**`F-64` 加法字段**：传 `qc: true` 才解码素材做质检——`qc:[{kind:'black'\|'silence'\|'loud', message, assetPath, trackId?, clipId?, startMs?}]`（`startMs` 是**时间轴**位置，按 `inMs`/`speed` 换算，落不到片段时没有该字段），`qcNotes` 如实说明 ffmpeg 不可用 / 素材过多（最多 8 个）/ 解码失败 / 截断；质检只给建议，`ok` 仍只表示结构问题。不传 `qc` 时返回与旧版逐字段一致）|
| `timelines/estimate` | `{timelineId,width?,height?,frameRate?,bitrateKbps?,resolution?,fps?,aspect?}` | `{estimate}`（时长/规格/比例/预估体积；覆盖分辨率时码率自动重估，`A80`；档位与 `timelines/render` 同口径，显式 `width/height/frameRate` 优先，`B2`）|
> **发布级导出 `publish`（`P2-4`，2026-12-04，加法字段）**：`{platform, title?, description?, tags?, coverAtMs?, fileName?}`。
> - `platform` 必须是 `douyin` / `channels` / `xiaohongshu` / `bilibili` / `youtube` / `generic` 之一（未知值**入队前就拒**，别等编码完才说没生效）；
> - 宿主据此产出：**规范文件名**（`<项目>-<集>-<平台后缀>.mp4`，项目名是集名前缀时自动去重、非法字符折 `-`、总长 ≤96 字）、**平台封面**（按该平台 `coverWidth×coverHeight` 抽帧，等比缩放后补边，不拉伸）、**交付清单** `<同名>.json`（`schemaVersion`/平台/规格/时长/字节/文件清单/文案/提示）；随片 SRT 与老流程一致；
> - `title`/`description` 支持 `{project}` `{episode}` `{date}` `{shots}` 占位符；**超限只进清单的 `publishWarnings`，不截断正文**（悄悄改用户文案比提示更糟）；
> - `fileName` 只给文件名，含 `\` 或 `/` 直接拒（RPC 入参不可信）；
> - `render` 结果多出 `coverPath?` / `manifestPath?`（加法字段）；不传 `publish` 时行为与旧版完全一致（时间戳文件名、只有 480 宽缩略图、不写 json）。

| `timelines/render-retry` | `{renderId}` | `{render,retriedFrom}`（复用原时间轴、优先级与**原导出规格**，`B2`） |
| `timelines/renders` | `{projectId?}` | `{renders,sets}`（`sets` 为成片集聚合） |
| `renders/overview` | — | `{overview}`（`A90` 队列全景：running/queued/recent/throughput + 诊断失败数 + `recentItems`（`A128` 最近成片：视频/封面/字幕路径））|
| `timelines/render-cancel` | `{renderId}` | `{cancelled}` |

### 任务（生成任务）

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `tasks/list` | `{projectId?,episodeId?,limit?}` | `{tasks}`（可按集过滤） |
| `tasks/running` | — | `{tasks}`（进行中的生成任务） |
| `tasks/assign` | `{taskId,resourceId}` | `{task}` |
| `tasks/cancel` | `{taskId}` | `{cancelled}` |

### 集 / 分段 / 分镜（剧集四层结构）

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `episodes/list` | `{projectId}` | `{episodes}`（空剧集首次访问自动补建第 0 集） |
| `episodes/create` | `{projectId,title?,no?,card?}` | `{episode}`（集号从 0 起，缺省取最大值 +1；冲突如实报错；`card` 同 `episodes/update` 的分集表卡片口径，缺省无卡） |
| `episodes/get` | `{id}` | `{episode}`（含剧本、分段、分镜与两类引用） |
| `episodes/update` | `{id,no?,title?,remark?,card?,script?}` | `{episode}`（`no` 可改，按剧集内唯一校验；`script` 可传正文或 `{text}`；`remark:null` 清空备注；`card` 是分集表卡片 `{logline,goal?,conflict?,payoff?,hook?,paywall?}`——`logline` 必填、文本字段上限 200 字、`paywall` 只收布尔，传 `card:null` 清空卡片、不传则不动） |
| `episodes/remove` | `{id,force?}` | `{removed}`（有归属任务时需 `force`；只删元引用，`outputs` 文件保留） |
| `episodes/reorder` | `{projectId,order}` | `{episodes}`（集号重编为 0..n-1） |
| `jobs/start` | `{projectId,script,provider?,model?,skillId?}` | `{job}`（按集标记切片建任务，不调模型；同剧本重复调用返回同一任务） |
| `jobs/step` | `{jobId,retryNo?,provider?,model?}` | `{item}`（一次只跑一集：出分段分镜→立即落库→写回状态；默认只跑 pending，`retryNo` 才重放失败集） |
| `jobs/run-worker` | `{jobId,provider?,model?}` | `{started,jobId}`（后台跑完整个任务：秒回 ack，宿主异步循环逐集生成并落库；前端改用 `jobs/status` 轮询进度，不再 await 长 RPC，避免连接超时；已取消的任务不会启动；`started:false` 表示已有 worker 在跑） |
| `jobs/status` | `{jobId}` | `{job?}`（读进度：每集状态、episodeId、失败原因、校验结果） |
| `jobs/list` | `{projectId}` | `{jobs}`（列出项目任务，最新在后；`PipelineCard` 挂载时据此找回进行中的 job 接回进度 = 断点续跑，已收敛的不接回） |
| `jobs/stop` | `{jobId}` | `{job}`（取消任务） |
| `jobs/review` | `{jobId}` | `{review}`（机械校验：段落缺失/重点未认领/时长越界，写回任务） |
| `episodes/split` | `{episodeId,provider,model,script?,segments?,imageModel?,videoModel?,skillId?,skillIds?}` | `{episode,created}`（把剧本交给所选文本模型按剧情拆段并逐段落库；`script` 缺省用已保存的正文，`segments` 给定时要求模型严格拆成 1–40 段、多给截断少给不编造；新段继承传入的模型/Skill，并**顺带自动拆出该段分镜**，每镜带上分镜表结构与最终提示词；新建分镜**预填无歧义资源引用**（同名冲突跳过留用户手选）并**按规则生成逐秒帧**，`framesSource:'rule'`；输出不可解析或宿主无文本模型时如实报错，已落库的段保留） |
| `episodes/generate` | `{projectId,episodeId?,script?,brief?,provider?,model?,episodes?,segments?,shots?,shotDurationSec?,episodeTargetSec?,imageModel?,videoModel?,skillId?,skillIds?}` | `{episodes,warnings?,usedSkillIds?,skillDigest?}`（剧本 → 集 → 分段 → 分镜一次落库；有文本模型时由模型写剧本并拆分，数量缺省 1 集 / 3 段 / 4 镜；**单集目标时长 `episodeTargetSec`（30–300 秒，归一后）按「时长 ÷ 每镜秒数」反推每段镜数并写进提示词，镜头合计与目标偏差 >10% 只进 `warnings`、不改结构**；缺省镜长 4 秒（短剧 3–5 秒预设）；没有模型时按规则拆已有剧本，只有 `brief` 则如实报错；**有文本模型时先跑资产富化再落分镜**（角色/场景/服装/道具提取 → 建资源并写提示词 → 按名称补分镜引用），因此分镜落库时资源库已有新资产可引；没选模型时跳过富化，不脑补引用；每镜尽量写 `shotSize`/`lighting`/`dialogue`/`sound`/`camera`/`blocking`/`finalPrompt`，没有就留空；新建分镜**预填无歧义资源引用**（同名冲突跳过留用户手选）并**按规则生成逐秒帧**，`framesSource:'rule'`；集号从 0 起、段 / 镜顺序 1..n；结果是追加语义，不覆盖已有分段 / 分镜） |
| `episodes/suggestCounts` | `{script?,brief?,provider,model}` | `{episodes,segments,shots}`（**建议集数**：文本模型按剧本 / 一句话创意估集数、每集段数、每段镜数；三个整数夹取到合法区间后回填界面，用户仍可手改；不落库；没选模型、素材为空或输出不可用时如实报错） |
| `episodes/outline` | `{projectId?,script?,brief?,episodes?,provider?,model?,skillId?,skillIds?}` | `{episodes,warnings,source,usedSkillIds?,skillDigest?}`（**步一分集表**：只出每集 `{title,card}`，不写正文、不分段、不分镜、不落库；`card` 为 `{logline,goal?,conflict?,payoff?,hook?,paywall?}`，`logline` 必填；有模型按剧情切集（`episodes` 显式给出时按该集数），没模型但有剧本按原文「第 N 集」标记 / 句群规则切分并返回 `source:'rules'` + warning（只填标题与梗概），只有 `brief` 又没模型时如实报错；模型输出不可用且有剧本时回落规则并记 warning） |
| `episodes/rhythm-check` | `{projectId,episodeId?}` | `RhythmReport`（**节奏体检**：纯规则、零模型、只读 store；`episodeId` 缺省检查整个项目并按集号排序，给了只查这一集；返回 `findings[{ruleId,severity,message,episodeIndex,segmentIndex?,shotIndex?}]` / `checkedEpisodes` / `skipped` / `limits`；空集不计入 `checkedEpisodes`；没有 `card` 的集只进 `skipped`，不拿缺表当缺钩子；`rhythm-paywall-missing` 只在整项目检查时评估；findings 永不阻断生成 / 导出） |
| `entities/extract` | `{script,category,provider,model,instructions?,skillId?,skillIds?}` | `{items,warnings?}`（剧本实体提取：`category` = `role/scene/prop`，把当前集剧本交给文本模型，返回 `{name,note}` 候选；同名去重、最多 20 条；剧本为空、无文本模型、输出不可解析时如实报错） |
| `episodes/enrich-assets` | `{projectId,episodeIds,provider,model,categories?,skillId?,skillIds?}` | `{resources,prompts,linkedShots,warnings,usedSkillIds?,skillDigest?}`（**`F-20`** 生成剧本后的资产自动富化：读这些集的剧本（`script.text` 为空时用分段拼接）→ 逐类走 `entities/extract` → 同名同种资源跳过、其余 `resources/create` 并把 `prompts/generate` 的结果写进 `note` → 再按分镜提示词文本用 `autoLinkResourceRefs` 补 `shot.refs` 并落库。**全程只产文本、不出图**；单类提取或单条提示词失败只进 `warnings` 不中断；`categories` 缺省 `role/scene/costume/prop`，出现未知值如实报错；没有剧本、没有选模型如实报错，不静默返回空） |
| `episodes/resources` | `{id,action,resourceId?,category?,order?}` | `{refs}`（`action` = `list/add/remove/move`；剧集级资源库引用，只存 id） |
| `episodes/assets` | `{id,action,assetId?,category?,order?}` | `{refs}`（全局素材库引用，只存 id） |
| `episodes/export` | `{episodeId}` | `{export}`（只导这一集：`outputs/episodes/<id>/episode.json` + `files/` 里被本集镜头引用的素材副本；缺失文件记进 `missing`；清单 v2 含 `storyboards` 与两类引用，v1 只有分段） |
| `episodes/export-screenplay` | `{projectId}` | `{screenplay:{path,markdown,episodes}}`（**编剧协作包**：`outputs/screenplay/<projectId>/screenplay.md`，一份 Markdown 含分集表 / 人物小传 / 场景表 / 连续性清单；纯文本、零模型、零付费，缺字段写「—」或「未填」不阻断；分集表取分集卡、人物小传取角色资源 `roleCard`+`note`、场景表取分段 `sceneHeading`/`charactersPresent`/镜头数、连续性清单按场次生成「谁知道什么 / 道具在谁手 / 服装伤痕 / 时间线」核对模板） |
| `episodes/import` | `{projectId,base64?,path?}` | `{imported: {episode,warnings}}`（导入单集 JSON：浏览器传 `base64` 文本，桌面壳可传 `path`；**只新建集**、集号追加、实例 id 全量重发，不覆盖现有集；v1 清单缺分镜时给 warning；非合法 JSON / 格式版本不符如实报错） |
| `segments/list` | `{episodeId}` | `{segments}` |
| `segments/create` | `{episodeId,promptText?,sceneHeading?,charactersPresent?,durationSec?,order?,imageModel?,videoModel?,skillId?,skillIds?,skillDigest?,refs?}` | `{segment}`（时长 1–180 秒，缺省 30；`sceneHeading` = `{intExt?:int|ext|int-ext,location?≤40,timeOfDay?:day|night|dawn|dusk}`，接受内景 / 外景 / 内外景与日 / 夜 / 黎明 / 黄昏别名并归一；`charactersPresent` = 角色名数组，去重、≤12 个、单项 ≤20 字；缺省不写，镜头继承场次属性） |
| `segments/update` | `{id,promptText?,sceneHeading?,charactersPresent?,durationSec?,order?,imageModel?,videoModel?,skillId?,skillIds?,skillDigest?,refs?}` | `{segment}`（改 `order` 即移动位置；`sceneHeading:{}` / `charactersPresent:[]` 清空场次标记，不传则不动） |
| `segments/remove` | `{id}` | `{removed}`（同段分镜一并删除） |
| `segments/reorder` | `{episodeId,order}` | `{segments}` |
| `storyboards/list` | `{episodeId}` | `{storyboards}` |
| `storyboards/get` | `{id}` | `{storyboard}` |
| `storyboards/save` | `{segmentId,id?,episodeId?,skillId?,skillIds?,skillDigest?,shots}` | `{storyboard}`（无 `id` 新建、有 `id` 整组替换；回填分段的 `storyboardId`；镜头可带 `blocking` 站位短文本，空串不写，进 `finalPrompt` 合成与工作流分镜节点；可带 `speaker` 说话人（对白结构化，去空白、空串不写），有值时最终提示词合成「对白/旁白：说话人：台词」，旧镜头无该字段合成结果逐字节不变；`episodes/generate` 在模型只给「林夏：你来了」前缀时复用 `splitDialogue` 拆出 `speaker`，配音行优先读该字段） |
| `storyboards/remove` | `{id}` | `{removed}`（清掉分段的 `storyboardId` 回填） |

**多技能叠加字段口径（P0+P1，覆盖所有调模型的技能入口）**：`skillIds` 是按注入顺序排列的技能 id 列表（第一条为主技能，最多 3 条，合计正文 40,000 字上限）；`skillIds` 出现（含空数组）时完全以它为准，未提供才回落旧的单值 `skillId`。未知 / 禁用 / kind 不符的技能跳过并把原因写进 `warnings`，不静默丢弃；`usedSkillIds` 与 `skillDigest`（sha256）回报实际注入的技能与正文摘要，落库到分段 / 分镜只在新字段出现时写，旧工程零迁移。各端点白名单写死在宿主：创作类端点（剧本 / 富化 / 拆段 / 分镜 / 逐秒帧 / 提示词生成与改写 / 一键编排）接受 `production` 或历史 `director`——界面选择器统一读 `production` 库（内置制作技能在内），只认 `director` 会误伤默认技能；`prompts/extract` 只接受 `reverse`。此处 `skillIds` 与 `skills/export-pack` 的同名字段**语义不同**：后者表示「打包哪些技能」，两者不会出现在同一载荷里。详细协议见 `docs/多技能叠加协议详细设计.md`。

### 文本模型（剧本自动拆段）

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `llm/models` | — | `{models,failures}`（宿主 `ctx.llm` 的服务商目录；每项含 `provider/providerName/id/name`；单个服务商取目录失败只记进 `failures`，不拖垮其它） |

### 双技能库（导演库 / 逆向库）

技能落盘在工作台数据目录的 `skills/<kind>/<id>/skill.json`，启用状态在 `skills/index.json`，覆盖 / 删除前复制到 `skills/_backup/`。内置技能（director / reverse 各 ≥2）只读，但可以禁用。

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `prompt-skills/list` | — | `{skills:[{name,description,mediaMode,default}]}` | 提示词辅助 skill 列表：四个内置 skill（图片：`prompt-expand` 默认 / `prompt-optimize` / `prompt-visualize`；视频：`video-prompt-assist` 默认）；`ctx.get('skills')` 不可用时返回空数组，不报错 |
| `skills/list` | `{kind?,enabled?}` | `{skills}`（`kind` 缺省列两库；`enabled:true` 只要启用中的） |
| `skills/get` | `{id}` | `{skill}` |
| `skills/save` | `{id?,kind,name,description?,prompt}` | `{skill}`（用户技能新建 / 修改；内置技能拒绝） |
| `skills/import` | `{kind,source}` | `{skill}`（`source` 是绝对本地路径（目录 / `.json` / `.zip`）或 `https://` URL；限 20MB，zip 拒绝路径穿越） |
| `skills/toggle` | `{id,enabled}` | `{skill}`（内置技能也可禁用） |
| `skills/remove` | `{id}` | `{removed}`（先备份；内置技能拒绝） |
| `skills/reveal` | `{id}` | `{reveal}`（在文件管理器里打开技能目录） |
| `skills/export-pack` | `{skillIds?,includeBuiltins?,projectId?,name?,version?,author?}` | `{pack:{path,bytes,checksum,name,version,author?,skills,prompts,workflows}}`（写成 `packages/skill-packs/<包名>-v<版本>.json`；`includeBuiltins` 默认关——内置技能是插件自带的；给了 `projectId` 才带该项目的提示词与工作流模板，否则只带全局提示词、不带模板；`author` 是可选署名，≤60 字、控制字符折空格，**不填就不写这个键**，填了进校验和） |
| `skills/inspect-pack` | `{path?,base64?,projectId?}` | `{inspection}`（**只读**；识别不了的文件不抛错而是 `compatible:false` + `reason`，界面能直接把原因摆在按钮旁。`checksum.matches:false` 只警告不拦——包被改过要告知，但拦不拦由用户判断。包里有 `author` 时回带（脏署名只截断+警告，不拒整包）） |
| `skills/import-pack` | `{path?,base64?,projectId?}` | `{imported:{skills,prompts,workflows,copied,rejected}}`（同 id 一律**生成副本**，内置 id 永不占用；没有 `projectId` 时包里的工作流模板进 `rejected` 并说明原因，不静默丢弃） |
| `skills/cloud-list` | — | `{packs:[{id,slug,name,description,version,visibility,origin,updatedAt}]}`（B3：GET `/api/v1/skills/packs`，复用 www 登录态；未登录明确报错，不发匿名请求） |
| `skills/cloud-definitions` | `{force?}` | `{definitions:[{slug,kind,name,description,version,origin,labels,sourceUrl?}],total}`（B6：GET `/api/v1/skills/definitions?limit=1000`。宿主按登录态缓存整批（当前 907 条），**正文不回给界面**；`force:true` 才重拉。切分类/搜索/分页全在界面本地做） |
| `skills/cloud-import-definition` | `{slug}` | `{skill,copied}`（B6：按 slug 从宿主缓存取正文写入本地技能库；同 id 已存在则生成 `<id>-copy-N`，不覆盖用户改过的版本。云端找不到 slug 直接报错，不凭空造条目） |
| `skills/cloud-sync` | `{id,version?,projectId?}` | `{imported,pack:{name,version,checksum,skills,prompts,workflows},subscribed,subscribeError?}`（B3：GET `/api/v1/skills/packs/:id` 取原料 → 插件 `buildSkillPack` 拼包 → 复用 `skills/import-pack`，同 id 生成副本。B4：导入成功后 `POST /api/v1/skills/subscribe` 记下「我手上有这一版」；订阅失败**不推翻导入结果**，只回 `subscribed:false` + 原因） |
| `skills/cloud-subscriptions` | — | `{subscriptions:[{packSlug,available,name?,version?,lockedVersion?,visibility?,fingerprint?,outdated,counts?}]}`（B4：GET `/api/v1/skills/sync`；只回版本与内容指纹，包内容按需再取。`available:false` 表示包已删除或对我不可见，记录仍在。老服务端 404 时降级为空清单） |
| `skills/cloud-teams` | — | `{teams:[{id,name}]}`（B5：GET `/api/v1/teams`，读 www 的 `{data:{items}}` 分页壳；投稿时选目标团队） |
| `skills/cloud-submit` | `{teamId,path?,base64?,slug?}` | `{submission:{id,slug,name,version,status,counts},rejected}`（B5：POST `/api/v1/skills/submit`。用 `planSkillPackImport` 规范化三段条目，**不落本地库**；包里被拒收的条目原样带回。投出去的是 `status=pending` 的待审包，团队成员审核通过前只有作者可见） |
| `skills/cloud-submissions` | `{teamId}` | `{submissions:[{id,slug,name,version,visibility,status?,reviewNote?,selfReviewed?,updatedAt}]}`（B5：GET `/api/v1/skills/submissions?teamId=`，默认取 pending+rejected；已通过的包在团队库里，不重复列） |
| `skills/cloud-submission` | `{id}` | `{submission:{pack:{id,slug,name,version,visibility,status?,reviewNote?,selfReviewed?},counts,skills:[{kind,name,description,prompt}],prompts:[{name,text}],workflows:[{name,nodes,edges}]}}`（B5：GET `/api/v1/skills/submissions/:id`。待审包的条目是作者私有内容，只有这条路径能读到全文；工作流只回节点/连线数，画布 JSON 不下发） |
| `skills/cloud-review` | `{packId,decision:'approve'\|'reject',note?}` | `{pack:{id,slug,name,version,visibility,status?,reviewNote?}}`（B5：POST `/api/v1/skills/review`。驳回必须写 note，宿主层提前挡一道；权限由服务端现查——member 及以上，viewer 只能看） |
| `skills/cloud-promote` | `{packId}` | `{pack:{id,slug,name,version,visibility,status?,reviewNote?}}`（B5：POST `/api/v1/skills/promote`。仅平台管理员；非管理员由服务端 403，界面如实显示，插件不猜自己是不是管理员） |

### 技能包（`P2-2`）

一份 JSON（不是 zip）：技能包里全是文本，没有字节资产，单文件能看、能 diff、能贴进聊天窗口。

```
{
  "formatVersion": 1, "plugin": "dsh-image-video", "pack": "skill-pack",
  "name": "狐狸包", "version": "1.0.0", "exportedAt": "2026-12-04T…",
  "skills":   [{ "kind": "director", "id": "fox", "name": "…", "description": "…", "prompt": "…" }],
  "prompts":  [{ "id": "prm-1", "name": "…", "text": "…", "category": "…", "fields": {} }],
  "workflows":[ { "name": "一镜到底", "nodes": [ … ], "edges": [ … ] } ],
  "checksum": "sha256(前七项，键序无关)"
}
```

- **幂等**：条目按 `kind`→`id` / `id` / `name` 排序，`checksum` 走 `stableStringify`（键序无关），同一批输入两次导出**逐字节相同**。
- **逐条拒收**：id 带路径字符、提示词超长、`kind` 不是 director/reverse、同包内重复 id —— 只拒这一条并报 `skills[3]` 这样的位置，不废整包。
- **条数上限**：技能 200 / 提示词 200 / 模板 50（防止一份"包"把库塞爆）。
- **归属关系不随包走**：`prompt.projectId` / `episodeId` 是本机关系，导入后是全局提示词。
- **不做**：云市场、签名证书、按需拉取。信任模型是"用户自己拿到的文件"。

### 项目包

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `packages/export` | `{projectId,targetDir,nameSuffix?}` | `{manifestPath}`（目标必须在 `packages/` 之下） |
| `packages/inspect` | `{packageDir,verifyFiles?}` | `{inspection}`（`A96` 只读预检：版本兼容/项目信息/缺失素材/同名冲突，不落地数据）|
| `packages/import` | `{packageDir,nameSuffix?,structureOnly?}` | 导入结果（项目/素材/缺失清单/提示词条数） |
| `packages/export-resources` | `{targetDir}` | `{manifestPath}`（全量资源包） |
| `packages/import-resources` | `{packageDir}` | 导入结果（跳过统计） |

### 维护与诊断

| 端点 | 参数 | 返回 |
| --- | --- | --- |
| `media/ffmpeg` | — | `{available,path?,message?}` |
| `diagnostics` | — | `{logs,outputs,renders,logFiles}`（`A100` 落盘日志文件与体积）|
| `maintenance/retention` | `{dryRun?}` | 保留计划（默认 `dryRun:true`，只算不删） |
| `presets/list` | — | `{presets}`（内置 `custom:false` + 自定义 `custom:true`） |
| `presets/save` | `{id?,name,width,height,frameRate,bitrateKbps?}` | `{preset}` |
| `presets/remove` | `{id}` | `{removed}` |

## HTTP 路由（非 RPC，由 webServer 提供）

| 路由 | 方法 | 说明 |
| --- | --- | --- |
| `/outputs/<文件名>` | GET / HEAD | **只读**返回 outputs 目录里的媒体文件。仅单段文件名、防目录遍历、扩展名白名单（mp4/mov/webm/png/jpg/jpeg/webp/gif）；**支持 `Range`**（206 + `content-range` + `accept-ranges`，视频拖动需要）；只在宿主绑定 `127.0.0.1` 时注册（0.0.0.0 不暴露到局域网）|
| `/image-video/defaults` | GET / POST | 运行时默认值覆盖（`R-CFG-2`，工作台「当前生效参数」编辑器走这条）。GET 返回「覆盖 ?? settings 持久默认 ?? 内置兜底」合并视图；POST body 为对象，仅收已知键，`null` / `''` 清除覆盖回落，未知键或非法值 400。**水印两字段（2026-12-22）**：`watermarkEnabled`（布尔，工作台开关）、`watermarkText`（字符串，trim 后 1-40 字，空串清除覆盖）；与其余默认值同属内存态，改后立即生效、重载回落 settings，不触发宿主重启。生图工具执行时现取这两字段覆盖 `config.watermark` 的开关与文字（位置/字号/透明度/柔光仍来自持久配置）|

> 真机证据（2026-10-20，`dsh-app://app`）：`HEAD /outputs/<png>` → 200 + `image/png`；
> `GET` 带 `Range: bytes=0-99` → **206** + `content-range: bytes 0-99/1843275` + `accept-ranges: bytes`。
> 结论：**同源相对路径在桌面端可直接用**，客户端不需要改写 host/端口。
