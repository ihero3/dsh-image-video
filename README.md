# 🎨 dsh-image-video — AI 文生图 / 文生视频插件 for DeepSeek Harness

**为 DeepSeek Harness 对话模型注册 `generate_image` / `generate_video` / `generate_speech` / `clone_voice` 四个工具：文生图、文生视频、语音合成（TTS）与语音克隆。模型在对话中自主决策调用，生成结果自动下载到本地 `outputs/`，图片经 attachment 服务内嵌渲染——对话即创作，无需离开终端。**

> DSH 生态有丰富的工具插件，但缺少一个轻量、即装即用的图/视频/语音创作入口。dsh-image-video 填补这个空白：四个工具、四家图像视频服务商 + 一个语音网关、零外部依赖，热插拔即用。

> **更新插件**：工作台右上角「?」→「版本」→「检查更新」（发现新版会给出「去更新」，跳到 DSH 插件页完成升级）；也可以在 DSH「插件」页对本插件点「更新」。设计与后续计划见 [docs/UPDATE-NOTICE-PLAN.md](docs/UPDATE-NOTICE-PLAN.md)。

## 提示词辅助 Skill

插件内置四个相互独立的提示词辅助 skill，均注册到 DSH skills 服务（provider=`dsh-image-video`，source=`bundled`，用户与模型均可调用）：

- `prompt-expand`（生图可选）：中文优先的粗稿扩写，按需控制复杂度；
- `prompt-optimize`：主体 / 环境 / 光线 / 构图四维优化；
- `prompt-visualize`：抽象情绪与概念转具体视觉描述；
- `video-prompt-assist`（视频可选）：结合首帧/尾帧、参考视频（续写或复刻）与高级生成参数生成视频提示词，要求用自然语言描述素材角色（禁止 `@图片1` / `@视频1` 编号语法）。

所有生图/生视频统一经过 `generate_image` / `generate_video` → `PromptSkillService` 管道：**只有用户显式选择**（`/skill` 命令、模型加载、`promptSkill` 参数或快速创作/工作流下拉）时才加载该 skill；**没选就不加载任何技能、不做提示词优化**，原提示词直接进入生成（视频仍由宿主追加 `Generation Settings` 参数段）。不再有默认 `prompt-expand` / `video-prompt-assist`，界面的技能下拉空项显示「技能选择（可选）」。`ctx.get('skills')` 不可用或注册失败时，没选技能按原链路静默跳过；显式选择的内置 skill 缺失按降级处理，显式选择的其它不可用 skill 响亮报错。快速创作与工作流生图/生视频节点都支持选择内置 skill 或云端/工作台技能库中的技能。

视频快速创作额外支持多张「参考图」（可用于替换参考视频中的人物、锁定身份或风格），与首帧/尾帧/参考视频独立、同样支持多选、拖拽排序和删除。全插件参考图统一从 1 开始标号（`参考图1`、`参考图2`……），编号方法收口在 `src/workbench/reference-images.ts`；界面徽标与提示词上下文共用同一口径。

## 核心特性

- **首次打开自动带演示项目** — 工作台为空时自动落库《霓虹雨夜》30 秒短片的全套数据（剧本 / 分段 / 分镜 / 资源 / 工作流 / 时间轴），可编辑可生成可导出；提示条一键直达四个模式，随时清除或重新载入，不会碰用户已有剧集
- **图片单次提交与幂等找回** — `imageTransport: auto` 优先使用异步任务；提交超时/5xx 时只按 `request_id` 反查原任务，默认不盲目重提、不换模型、不生成候选，异步端点未启用时安全降级同步单次提交
- **可选品牌水印（默认关闭）** — 用户在工作台「设置」里勾选启用并填写自己的水印名称后，之后生成的**图片和视频**都会叠加同一套水印；不启用或名称为空就不加水印。图片在写入 `outputsDir` 和附件前内存合成，视频下载后用 ffmpeg 叠加（失败保留原视频）；桌面交互流直接展示最终水印产物，并透出传输方式、提交次数与后处理元数据
- **四个工具，自然语言触发** — 模型在对话中自主决策何时调用 `generate_image` / `generate_video` / `generate_speech` / `clone_voice`，无需手动指令
- **语音三件套：合成 / 克隆 / 长文本异步** — `generate_speech` 走网关 `/audio/speech`（OpenAI 兼容 + 语气指令 + 多人对话参考音频），`clone_voice` 上传样本走 `/files/upload` + `/voice_clone` 得到可复用音色，长文本自动切 `/t2a_async_v2` 异步任务；克隆音色持久化在工作台数据目录，界面下拉即可选
- **四家服务商 + 按模型家族自动路由** — Threevideo（聚合器，默认）、万象 wanx（阿里云百炼）、MiniMax 官方平台、Seedance2.5（火山引擎）；显式指定模型时按家族关键词自动选择直连商，Threevideo 永远兜底，回退链透明写入 notes
- **异步任务不阻塞对话** — `TaskManager` 基于 `ctx.effect()` 托管轮询生命周期，插件卸载时自动取消排队任务、清理定时器，杜绝内存泄漏
- **工作台任务全部后台执行（2026-12-26）** — 生成、文本处理、转写、导出、云同步等长任务统一提交到宿主账本（`background/*` + `media/generate` 的 `wait:false`）；**切页面、组件卸载、刷新浏览器都不中断宿主执行**。切回来后顶栏「后台任务（N）」与任务面板仍按宿主账本显示在飞 / 已完成状态，快速创作与本集生成还会把页签内进度、结果与本批计数接回来。媒体生成由宿主队列并发排队（默认 2 路），通用任务分文本 / 媒体 / 文件三道各 2 路并行；任务面板支持取消排队中的任务。大载荷（base64 音频/剧本）不复制进 `workbench.json`，仅当前进程内有效，重启后如实标记无法恢复，不拿空载荷乱跑
- **图片内嵌渲染** — 图片字节经 attachment 服务持久化，附件引用走 `presentationMeta` UI-only 通道，模型只见文本摘要，纯文本模型照常工作
- **参考图自动瘦身** — 本地参考图大于 4MB 时先等比缩到长边 2560、转 JPEG(q88) 再提交，避免手机原图的 data URL 撞网关体积上限/超时；小图与远程 URL 原样透传
- **凭证缝引用，不内联明文** — 每个服务商可只声明 `apiKeyEnv`（凭证引用名），生成时经 `ctx.credentials` 现读；桌面端登录写入的 Key 因此可直接复用，明文 `apiKey` 仍优先于引用
- **媒体模式注入** — composer 切到「图片 / 视频」tab 时，插件在用户轮次进入模型请求前追加一条指令（`agent/pre-step`），要求模型直接调用生成工具并带出当前生效参数；子代理不继承该模式
- **统一异常分类** — `GenerationError` 五类错误（auth / quota / task / timeout / network），可重试错误指数退避，不可重试错误即时中止
- **声明式服务依赖** — `inject = ['tools']` 顶部声明 + `ctx.inject(['attachments'])` 显式注入，不假设其他插件内部实现

## 能力概览

| 工具 | 能力 | 服务商 | 异步轮询 | 对话渲染 |
|---|---|---|---|---|
| `generate_image` | 文生图 + **图生图**（可选 `image` 参考图入参） | **Threevideo**（默认）/ 万象 wanx / MiniMax 官方 / Seedance2.5 | 同步或异步（自动适配） | 图片经 `presentationMeta` 内嵌渲染；模型只见文本摘要 |
| `generate_video` | 文生短视频 + 图生视频（首帧驱动，上限 30s）+ **视频编辑**（`media[].video` 参考视频 + 编辑意图提示词，保留原片动作换主体） | **Threevideo**（默认）/ 万象 wanx / MiniMax 官方 / Seedance2.5 | 始终异步轮询，不阻塞对话 | 本地文件路径 + 源地址 |
| `generate_speech` | 文本转语音（TTS）：音色、语气指令、语速/音调/音量、多人对话参考音频；长文本自动异步 | **Threevideo / Threerouter** 网关（`qwen-audio-3.1-tts-flash` / `speech-2.8-hd` / `deepseek-tts` …） | 短文本同步；超阈值自动走 `/t2a_async_v2` 轮询 | 音频落 `outputs/`，结果含路径/时长/实际模型/音色 |
| `clone_voice` | 语音克隆：上传 10s–2min 人声样本复刻音色，返回 `mmxvc_…` 音色 id 供 `generate_speech` 复用 | **Threevideo / Threerouter** 网关（`/files/upload` + `/voice_clone`） | 同步（上传 + 建音色） | 音色 id + 展示名，持久化到工作台音色库 |

## Provider 矩阵

| 服务商 | 渠道 | 文生图 | 图生图 | 文生视频 | 备注 |
|---|---|---|---|---|---|
| **Threevideo**（默认，聚合器） | threevideo.com Bearer Key | ✅ `/images/generations` 同步（默认 `qwen-image-3.0`） | ✅ 同端点 `image` 参考图字段（默认 `qwen-image-3.0-pro`；2026-09 文档：/images/edits 已移除） | ✅ 已验证（MiniMax-H3 / wan 系） | 生图走 OpenAI Images 标准结构（url/b64_json 双形态 + 顶层 url 兼容）；视频走 `/v1/media/generations` + 轮询 |
| **万象 wanx**（阿里云百炼） | DashScope `sk-` Key | ✅ 已验证（wanx2.1-t2i-turbo） | ✅ **已实测**（wanx2.1-imageedit，`base_image_url` 字段，参考图宽度须 512–4096px） | —（原实测模型已下线；视频统一走 threevideo） | i2i 为 description_edit 异步任务；图片同步/异步自适应；视频始终异步 |
| **MiniMax 官方平台** | platform.minimaxi.com Key | ✅ `image-01`（待 key 实测） | ✅ `subject_reference` 主体一致性（待 key 实测） | ✅ 适配器已实现（video-generation v2，待 key 实测） | 图片同步返回 **base64**（无 URL），插件直接落盘；i2i 语义为「保留主体换场景」，每次仅 1 张参考图；Hailuo 系视频；缺省注入 `768P` |
| **Seedance2.5**（火山引擎 Ark） | ARK API Key | ✅ 适配器已实现（即梦 3.0） | ✅ Seedream 4.0 `image` 入参（待 key 实测） | ✅ 适配器已实现 | 图片同步返回 URL（24h 有效立即下载）；i2i 默认模型自动切换 Seedream 4.0（3.0 不支持参考图）；显式关组图与水印；视频走异步任务 |

## 模型家族路由

显式指定 `model` 参数时，插件按厂商关键词（小写包含匹配，一条规则覆盖一个家族）构建候选服务商序列，按序尝试提交：

| model 含关键词 | 家族 | 候选服务商（有序） |
|---|---|---|
| `minimax` / `hailuo` | MiniMax | `minimax`（官方直连）→ `threevideo`（图片+视频） |
| `doubao` / `seedance` / `seedream` | 火山方舟 | `seedance`（直连）→ `threevideo` |
| `wan`（覆盖 `wan*` 与 `wanx*`） | 通义万相 | `wanx`（百炼直连）→ `threevideo` |
| 无命中（自定义模型） | 未知 | 仅配置链 + `threevideo` |

候选序列 = **配置链服务商**（composer 会话选定 > 配置默认 > 激活服务商，配置优先）→ 家族直连商 → **threevideo 聚合器兜底**（其目录覆盖所有家族的模型）。回退规则：

- 提交阶段「模型不被该服务商接受」类错误（模型不存在 / 能力缺失，判定见 `isModelNotAcceptedError`）会先在同一服务商内换能力兼容的备选模型，再（图片链路）换下一候选服务商；
- **上游明确额度 / 余额不足**（HTTP 402、429，或 400 / 403 明确返回 `insufficient_quota` / 余额不足文案，判定见 `isQuotaExhaustedError`）且服务端在创建任务前已拒绝（4xx、非 409）时，同样自动切换备选模型：视频默认模型为 threevideo 内置 `seedance-2.0-mini`（2026-12-24 起），换模型固定在同一服务商 threevideo 内按能力兼容顺序（happywan → wan3-video → minimax-h3 …；参考视频只换支持参考视频的 happywan → wan3-video，带分辨率/宽高比/多关键帧约束时只换支持该约束的模型）；图片先换同服务商兼容模型，再按候选服务商序列兜底；
- 403 **分组/模型未开通该能力**（threevideo 实测：`permission_error`「Image generation is not enabled for this group」，文档语义 403=无该分组/模型权限或未开通生图 `allow_image_generation`）视为「该候选无法服务此请求」，同样回退下一候选；
- 鉴权 Key 无效（401）、无权限语义的 403、网络 / 超时错误、5xx、提交状态未知**响亮失败不回退**，不掩盖配置错误，也绝不重复扣费；
- 拿到任务 ID 之后的任何失败**不回退**，绝不重复生成、双重扣费；
- 回退链写入结果 `notes` 透明告知：已自动改用哪个模型、原模型失败原因、当前可换用的其它模型，以及「可在调用参数指定 `model` 或修改默认模型」的提示；快速创作结果卡与服务商任务账本也会显示说明。

新模型（wan3.0、qwen-video、minimax 新版本等）无需逐个登记即自动命中家族规则，维护点只按厂商关键词。

## 结果透明与配置自证

- **每次调用自报身份（固定标准输出）**：`generate_video` / `generate_image` 的可见文本固定包含**提示词、服务商、实际发给上游的模型名**（未指定模型时显示服务商内置默认的实际值）、生成模式、时长参数、分辨率与 `notes`（时长被丢弃、候选回退链）。「这次用了哪个服务商、哪个模型、有没有降级」直接看结果即可，不必去服务商后台对账，也不必从配置推断。配合桌面客户端 keyed toolview（消费 `presentationMeta` 的 `localPath`/`prompt` 渲染内嵌播放器），构成「**提示词 + 播放器 + 结果块**」的固定标准输出：任何人安装本插件即自动获得，无需任何配置。
- **启动即打印生效配置**：插件 `apply()` 向宿主日志写一行生效配置摘要（`provider` / `defaultVideoProvider` / `defaultImageProvider` / `defaultVideoModel` / `defaultImageModel` / `defaultVideoDuration` / `outputsDir` / 各服务商 key 是否已配置），**绝不包含 key 明文**。多 profile（web / desktop）场景可直接从日志确认哪个 patch 层生效。

## 快速开始

### 1. 安装

```sh
# npm 安装（推荐；走预构建包，不需要本机构建）
dsh plugin --profile web add dsh-image-video

# GitHub 远程安装（会执行 prepare 构建，需要允许该包的构建脚本）
dsh plugin --profile <profile> add github:ihero3/dsh-image-video
```

- 插件市场（awesome-dsh-plugin，合并/索引刷新后生效）搜索「三视AI制片厂」或「Three Video AI Studio」即可找到并安装，npm 包名仍是 `dsh-image-video`。
- 现有 npm 别名：`video-gen`、`image-video`、`dsh-generate-video`（安装别名即安装主包）。
- GitHub 仓库地址是 <https://github.com/ihero3/dsh-image-video>；GitHub 仓库名只支持 ASCII 字母、数字和 `.`、`-`、`_`，所以中文名只能做显示名/搜索名，不能作为 `github.com` 的仓库路径。中文名 `三视AI制片厂` 由插件市场条目描述与包内显示名/关键词提供，不需要用户输入中文 URL。

### 1.1 桌面端界面（1.0 起）

1.0 起插件带前端工作台（`package.json` 的 `dsh.client`，Web 与 Desktop 共用同一份产物）：

- 侧栏入口「三视AI制片厂」打开创作工作台：剧集 / 素材 / 任务 / 导出，以及对话里的生成结果卡；
- 工作台右上角的**连接服务**（链条图标）就是填 Key 的地方：账号登录，或「自带 Key」页签粘贴后点「测试连接」；界面只显示余额与 Key 末四位，明文不下发；
- 头部条带与「当前生效参数」条都当窗口标题条用：双击空白处进入 / 退出全屏。

0.3.x 是纯后端插件，没有前端产物，所以「已安装插件」里只有一行开关、界面里什么都不会多出来——那不是安装失败。

### 1.2 从 0.3.x 升级

| 差异 | 0.3.1 | 1.0.x |
|---|---|---|
| 界面 | 无前端产物，只有「已安装插件」里一行开关 | 工作台 + 连接弹层（`dsh.client`） |
| 凭证 | 只能明文写 `apiKey`，读不到宿主凭证库 | 支持 `apiKeyEnv` 引用（如桌面端登录写入的 `THREEVIDEO_API_KEY`），明文 `apiKey` 仍优先 |
| 服务商 | 仅聚合器 | 聚合器（默认）+ wanx / minimax / seedance 直连，按模型家族自动路由 |
| 未配 Key 时 | 每次调用才在本地抛错 | 调用同样响亮失败，且**插件加载时就 warn 一次**，指明去「连接服务」或 patch 里补凭证 |

`apiKey` / `baseURL` / `defaultImageModel` 等字段名未变，旧配置可原样沿用；0.3.x 的 `provider: threerouter` 与 `threerouter: { apiKey }` 从 1.0.4 起在加载时自动归一为 `threevideo`，无需手改。

> 反过来注意：**0.3.1 无法读取新配置**。如果「已安装插件」里显示的版本是 0.3.x 而 patch 里已写 `provider: threevideo`，启用时会报 `ValidationError ... expected "threerouter" ... but got "threevideo"`。请升级到 1.0.5（0.3.1 已标记 deprecated），升级后旧值同样可用。

### 2. 配置 API Key

在 profile 的 `cordis.patch.yml` 中覆盖默认配置（`~/.dsh/profiles/<profile>/cordis.patch.yml`）：

```yaml
- id: image-video
  config:
    provider: threevideo             # threevideo（默认，聚合器） | wanx | minimax | seedance
    threevideo:
      apiKey: !!js process.env.THREEVIDEO_API_KEY
      baseURL: ''
    wanx:
      apiKey: !!js process.env.DASHSCOPE_API_KEY
      baseURL: ''
    minimax:
      apiKey: !!js process.env.MINIMAX_API_KEY   # 官方平台 key，可选（无则自动跳过该候选）
      baseURL: ''
    seedance:
      apiKey: ''
      baseURL: ''
    defaultImageSize: '1024*1024'      # 百炼接口要求 * 分隔
    defaultVideoDuration: 5
    timeoutMs: 60000
    pollIntervalMs: 5000
    pollTimeoutMs: 1800000
    retryTimes: 3
    outputsDir: './outputs'
    imageTransport: auto              # auto | async（强制） | sync（强制同步）
    imageUnknownStatePolicy: fail     # fail（默认）| resubmit-same-key
    watermark:
      enabled: false                   # 默认关闭；在工作台「设置」里启用并填写水印名称后生效
      text: ''                         # 水印名称；留空不加水印（图片/视频共用）
      position: bottom-right
      opacity: 0.68
      fontSizeRatio: 0.032
      marginXRatio: 0.028
      marginYRatio: 0.012
      glowEnabled: true
      glowColor: '#ffffff'
      glowBlurRatio: 0.18
```

凭证建议通过环境变量注入（`!!js process.env.XXX`），不要明文写入配置文件。DSH 凭证系统支持 `~/.dsh/.credentials.yaml` 和 `~/.dsh/.env` 两种来源。

### ffmpeg（时间轴导出需本机安装）

时间轴导出 MP4 依赖**本机 ffmpeg**。插件在导出前会探测 `DSH_FFMPEG_PATH` → `PATH` → 常见安装位置，并检测版本与 H.264/AAC 编码器；缺失 / 无权限 / 缺编码器都会在界面给出可操作提示，而不是抛栈。

按你的系统安装：

- **macOS**：`brew install ffmpeg`
- **Windows**：`winget install ffmpeg`（或 `choco install ffmpeg`）；也可从 [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) 下载 essentials 静态包解压后使用
- **Linux**：`apt install ffmpeg`（Debian/Ubuntu）或 `brew install ffmpeg`（Homebrew on Linux）

若装在非标准路径，设环境变量指向可执行文件后**重启宿主**生效：

```sh
# macOS / Linux
export DSH_FFMPEG_PATH=/path/to/ffmpeg

# Windows（用户级，持久化，在 PowerShell 中执行）
# [Environment]::SetEnvironmentVariable('DSH_FFMPEG_PATH', 'C:\path\to\ffmpeg\bin\ffmpeg.exe', 'User')
```

> Windows 上 `installHint()` 不会提示 `brew install`（那是 macOS 命令）；装好后在 `C:/ProgramData/chocolatey/bin`、`C:/ffmpeg/bin`、`C:/tools/ffmpeg/bin` 或 `~/scoop/shims` 下的 `ffmpeg.exe` 会被自动探测到。

### 3. 运行

```sh
# headless 模式（一次性任务）
dsh --profile headless "帮我画一只赛博朋克风格的猫，1080*1080"

# 交互式模式（持续对话）
dsh --profile <profile>
```

模型会自主决策调用 `generate_image` 工具：

```
用户：帮我画一只赛博朋克风格的猫，1080*1080

模型（调用 generate_image）：
  prompt: "赛博朋克风格的猫"
  size: "1080*1080"

→ 图片保存到 outputs/<时间戳>-<随机>.png
→ 附件引用经 presentationMeta 持久化，客户端可内嵌渲染
→ 模型收到文本摘要（路径 / 服务商 / 尺寸 / 大小）
```

**文生视频：**

```
用户：生成一段 5 秒的海浪拍打沙滩视频

模型（调用 generate_video）：
  prompt: "海浪拍打沙滩"
  duration: 5

→ 后台轮询任务状态（不阻塞对话）
→ 完成后视频保存到 outputs/<时间戳>-<随机>.mp4
→ 对话返回文件路径
```

**图生视频（让图片动起来）：**

```
用户：参考这张图 /path/photo.png 生成一段视频

模型（调用 generate_video）：
  prompt: "让画面自然地动起来"
  image: "/path/photo.png"
  duration: 5

→ 本地路径自动编码为 data URL（http(s)/data URL 原样透传）
→ 存在 image 时构图由首帧决定，但宽高比仍按「显式 aspectRatio > 全局当前生效比例 > 内置默认 9:16」解析并随 image 一起提交 `ratio`（上游是否按比例裁切以模型为准）
→ 完成后视频首帧即该图片
```

`generate_video` 的比例优先级（2026-12-30 用户明确）：显式 `aspectRatio` > 全局当前生效值（运行时覆盖 > settings > 内置默认 `9:16`）> 兜底 `9:16`；无论文生视频、参考图、首帧还是参考视频，最终比例都会同步写入提示词 Generation Settings 并提交给上游（Threevideo 带 media/image 也发 `ratio`）。图片同理：显式 `size` > 全局当前生效图片尺寸（`config.defaultImageSize`，如 `3:4` 会归一成 `1152*1536`）> 内置默认 `1024*1024`（1:1）。

`resolution` 为可选分辨率档位；插件按模型给出三档：`wan3-video` / `happywan` 为 `480P/720P/1080P`（默认 `720P`），`minimax-h3` / `MiniMax-H3` / `MiniMax-H3-Highspeed` 为 `480P/768P/2K`（默认 `768P`）。留空时适配器自动注入模型默认值，不支持的值由上游响亮报错。图生视频的字段映射：threevideo `image`、wanx `input.img_url`、Seedance content 数组 `image_url` 块、MiniMax 官方 `first_frame_image`（MiniMax/Seedance 分支按官方协议实现，未在真实账号验证）。

**视频编辑（参考视频换主体 / 改元素）：**

```
用户：把这段视频里的人物换成图片里的人  /path/source.mp4  /path/person.png

模型（调用 generate_video）：
  prompt: "编辑视频1：把视频1里的人物替换成图片1中的人物，保持镜头运动与人物动作不变"
  media: [
    { video: "/path/source.mp4", type: "reference_video" },
    { image: "/path/person.png", type: "reference_image" }
  ]

→ 存在参考视频且未显式指定 model 时：用户全局默认视频模型在能力清单内就按配置（系统默认 `seedance-2.0-mini`），否则回落清单首项 `seedance-2.0-mini`；aspectRatio 缺省跟随全局当前生效比例（无覆盖时 `9:16`，显式选比例优先）、duration=-1（保持原片时长）
→ 本地素材在客户端预处理：图片按需压到长边 1600 的 JPEG，视频压到 ≤15 秒 / 720p / CRF 32
→ 完成后视频保存到 outputs/，并缺省额外产出一条「原片 / 复刻」对比片
```

**原片 / 复刻对比片（缺省自动生成）**：存在参考视频时，`generate_video` 缺省（`compare: true`）额外产出一条对比片，把原片与复刻结果并进同一画布直接对照，路径同时出现在结果文本与 `output.comparePath`。

**语音合成（TTS）：**

```
用户：把这段旁白念出来，用温柔一点的语气：雨夜街头，林夏撑伞走来。

模型（调用 generate_speech）：
  text: "雨夜街头，林夏撑伞走来。"
  voice: "longanhuan_v3.1"
  instruction: "用温柔的语气，语速稍慢"
  format: "wav"

→ 同步调用网关 POST /audio/speech，响应体直接是音频字节
→ 保存到 outputs/<时间戳>-<随机>.wav；时长优先 ffprobe 实测，其次 WAV 头解析，
   都拿不到时才按字数估算并在结果里标注「估算」
→ 结果固定回报：本地路径、时长、实际模型、实际音色、封装与透明告知
```

长文本（`mode: auto` 且字数超过 `tts.asyncThresholdChars`，默认 800）自动改走异步：`POST /t2a_async_v2` 拿 `task_id` → 轮询 `GET /query/t2a_async_query_v2?task_id=…` → 成功后按 `download_url`（或 `file_id` → `/files/retrieve`）下载落盘。任务超时只报告 `task_id`，**绝不重新提交**。

**语音克隆（复刻音色）：**

```
用户：用这段录音 /path/sample.wav 复刻一个音色，叫「林夏」

模型（调用 clone_voice）：
  audio: "/path/sample.wav"
  voiceId: "linxia001"
  name: "林夏"

→ POST /files/upload（multipart，purpose=voice_clone、model=speech-2.8-hd）
→ POST /voice_clone（file_id + voice_id + 试听文本）→ 返回 mmxvc_… 音色 id
→ 音色写入工作台数据目录的 voice-clones.json，界面下拉与 generate_speech 都能直接用

用户：用林夏的音色念这句：欢迎来到雨夜街头。

模型（调用 generate_speech）：
  text: "欢迎来到雨夜街头。"
  voice: "mmxvc_…"     # 上一步克隆出来的 id
```

**语音配置（`tts` 段，全部可留空）：**

| 字段 | 默认 | 说明 |
|---|---|---|
| `tts.apiKey` / `tts.apiKeyEnv` | 空 | 留空时**回落激活服务商的凭证**（语音与生图/生视频同一网关账号） |
| `tts.baseURL` | 空 | 留空跟随激活服务商的 `baseURL`；语音路由未部署在某站点时可指到另一站点 |
| `tts.model` | 空（内置 `qwen-audio-3.1-tts-flash`） | 同步合成模型 |
| `tts.cloneModel` | 空（内置 `speech-2.8-hd`） | 语音克隆模型 |
| `tts.defaultVoice` | 空 | 默认音色；留空按模型兜底（`deepseek-tts`→`stella`、`speech-2.8-hd`→`male-qn-qingse`） |
| `tts.responseFormat` | `mp3` | `mp3/wav/pcm/flac/ogg/aac` |
| `tts.instruction` | 空 | 默认语气指令（如「用温柔的语气，语速稍慢」） |
| `tts.asyncThresholdChars` | `800` | 超过该字数时工具自动改走异步（0 = 从不自动切换） |
| `tts.voices` | `[]` | 预设音色清单（复刻音色由宿主另行持久化） |

> **部署差异（2026-11-27 实测）**：语音路由（`/v1/files/upload`、`/v1/voice_clone`、`/v1/t2a_async_v2`）在
> `www.threerouter.com` / `api.threerouter.com` 已部署，在 `www.threevideo.com` 仍返回 404；两站的
> `/v1/audio/speech` 目前都返回 `502 Audio speech request failed`（网关到上游的 TTS 通道未通）。
> 因此语音能力可先用 `tts.baseURL` 指到已部署语音路由的站点，并关注服务端上游通道恢复；
> 客户端侧的错误会如实带出网关原文（如 `MiniMax upstream request failed（base_resp 1000）`），
> 不会伪装成「合成成功」。

工作台 RPC 侧同一能力以 `voice/*` 端点暴露（`voice/status`、`voice/plan`、`voice/synthesize`、`voice/clone`、`voice/synthesize-async`、`voice/async-status`，见 `docs/API-SURFACE.md`），时间轴「配音卡片」与剧本页「音色」分区直接消费它们。

**拼接方向按原片画幅自动选择**：竖屏（3:4、9:16，即 `height ≥ width`）**左右并排**，横屏（4:3、16:9，即 `width > height`）**上下堆叠**——竖屏再上下堆叠会得到极端细长的画面、横屏再左右并排会得到极端宽扁的画面，两者都难以观看。判据见 `src/compare.ts` 的 `resolveCompareLayout`。

对比片两侧等比缩放放进同一格（单格高度取 720 与原片高度的较小值）、统一 30fps、按较短者截断；命中常见系统字体时叠加 `ORIGINAL` / `AI RECREATED` 角标（字体全部未命中则不加，合成照常完成）。合成失败**只写进 `notes`**，不影响已经下载完成的复刻结果。

**视频编辑的能力与边界**：`wan3-video` 是 All-in-One 视频模型，按 `input.media[].type` 与提示词意图自动路由任务类型——`reference_video` + 含编辑意图的提示词（"替换""改成""去掉"等）即「保留原片构图与动作、只改写指定元素」，**不需要额外的控制参数**（该模型没有 depth/pose 控制入参，深度等信息由服务端自原片自行提取）。上游文档声明：参考视频单段 ≤15 秒、最多 5 段、总时长 ≤15 秒、单文件 ≤100MB；**插件本地只强制**「单段 ≤15 秒」与「压缩后 ≤6MB」（`REFERENCE_VIDEO_MAX_BYTES`），其余不做事前拦截；参考图最多 10 张、单张 ≤20MB；`reference_*` 与 `first_frame`/`last_frame` 不可混用。

**本地素材为何要压缩**：threevideo **没有文件上传端点**（2026-09-22 探测 `/v1/files`、`/v1/uploads`、`/v1/assets` 全 404），本地视频/图片只能以 data URL 提交，而过大的请求体会被网关拒绝（生图端点实测 2.4MB 载荷连续 502、≤1MB 稳定通过）。因此插件在客户端完成压缩，并对压缩后仍超过 6MB 的参考视频**响亮报错**（提示改用公网 URL 或裁短），而不是提交一个必然失败的巨型请求体。

**图生图（参考图）语义差异**：`image` 入参各家模型行为不同——threevideo `/images/edits`（gpt-image-2 等）按提示词自由编辑；方舟 Seedream 4.0+ 按参考图编辑/组图（默认模型自动切换为 Seedream 4.0，3.0 不支持参考图）；MiniMax `subject_reference` 是**主体一致性**（保留人物/主体特征换场景换动作），且每次仅支持 1 张参考图、官方示例仅网络 URL（本地图转 data URL 传入待实测）。尺寸默认 **3:4**（`config.defaultImageSize`，接受比例写法 `3:4`/`16:9`/`1:1`）：qwen/wan 系自动换算为上游要求的 `宽*高`（长边 1536、32 对齐，如 3:4→1152*1536，实测 `3:4` 原样透传会被千问 400）；threevideo（OpenAI 系）/ 方舟系换算为 `宽x高`；MiniMax 比例写法原样透传。**实测约束**：百炼 `wanx2.1-imageedit` 参考图宽度须 512–4096px（过小先放大再调用）；其文字渲染弱（拼写易错），需要精准文字时建议生成后本地合成（如 ffmpeg drawtext）；千问图像默认开启 prompt_extend+思考模式，出图约 1–5 分钟，超时已按官方建议抬到 600s。

**时长与模型能力**：调用时传入的 `duration` 会按模型能力表决定是否下发——命中 `VIDEO_DURATION_UNSUPPORTED` 的模型会被丢弃（不发给上游，避免 `duration customization is not supported` 报错），并在结果 `notes` 中透明注明，实际时长由上游模型默认决定。当前已接入模型均未登记为不支持自定义时长（MiniMax 系支持 4–15 秒）；能力表见 `src/runtime-defaults.ts` 的 `VIDEO_DURATION_UNSUPPORTED`，按上游实测维护。

## 目录结构

```
dsh-image-video/
├── package.json              # 依赖定义 + dsh.bundle manifest + build/prepare/prepublishOnly 脚本
├── cordis.patch.yml          # bundle 层插件清单（image-video 行 + 默认 config）
├── locale/                   # npm / 插件市场本地化显示名（meta.title、meta.description）
├── lib/                      # 构建产物（npm 包包含；Git 源码安装由 prepare 构建）
├── tsconfig.json             # TypeScript 配置
├── tsdown.config.ts          # 构建配置（build 脚本调用）
├── README.md
└── src/
    ├── index.ts              # 主入口：name / inject / Config / apply
    ├── config.ts             # 配置 Schema（Schemastery）
    ├── http-client.ts        # 统一 HTTP 客户端 + 异常分类 + 可配置重试
    ├── task-manager.ts       # 异步任务管理器（ctx.effect 托管轮询生命周期）
    ├── media.ts              # 媒体下载 / 落地 / 摘要文本 / presentationMeta
    ├── media/
    │   └── tts.ts            # 语音服务：/audio/speech、/files/upload、/voice_clone、/t2a_async_v2
    ├── providers/
    │   ├── types.ts          # ProviderAdapter 接口 + 通用类型
    │   ├── threevideo.ts    # Threevideo API 适配器（默认服务商，聚合器：图片+视频）
    │   ├── wanx.ts           # 万象（wanx）API 适配器
    │   ├── minimax.ts        # MiniMax 官方平台适配器（video-generation v2 + image_generation）
    │   └── seedance.ts       # Seedance2.5 API 适配器
    ├── workbench/
    │   └── voice-clones.ts   # 复刻音色库（voice-clones.json，克隆 id 不丢）
    └── tools/
        ├── generate-image.ts # generate_image 工具注册
        ├── generate-video.ts # generate_video 工具注册
        └── speech.ts         # generate_speech / clone_voice 工具注册
```

## 配置

插件配置通过 Schemastery 暴露，可在 profile 的 `cordis.patch.yml` 或 `--patch` 覆盖层中按 `id: image-video` 覆盖。完整字段：

| 字段 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `provider` | `'threevideo' \| 'wanx' \| 'minimax' \| 'seedance'` | `threevideo` | 激活的服务商，切换后立即生效（HMR） |
| `threevideo.apiKey` | `string` | `''` | Threevideo API Key；`provider=threevideo` 时必填（也可只填 `apiKeyEnv`） |
| `threevideo.apiKeyEnv` | `string` | `''` | 凭证引用名；`apiKey` 留空时经 `ctx.credentials` 解析（如桌面端登录写入的 `THREEVIDEO_API_KEY`），留空表示不使用引用 |
| `threevideo.baseURL` | `string` | `''` | Threevideo 自定义接口地址，留空用默认端点 |
| `wanx.apiKey` | `string` | `''` | 万象 API Key；`provider=wanx` 时必填 |
| `minimax.apiKey` | `string` | `''` | MiniMax 官方平台 API Key；`provider=minimax` 或模型家族路由命中时使用，留空自动跳过该候选 |
| `wanx.baseURL` | `string` | `''` | 万象自定义接口地址，留空用默认端点 |
| `seedance.apiKey` | `string` | `''` | Seedance2.5 API Key；`provider=seedance` 时必填 |
| `seedance.baseURL` | `string` | `''` | Seedance2.5 自定义接口地址，留空用默认端点 |
| `defaultImageProvider` | `'' \| 'threevideo' \| 'wanx' \| 'seedance'` | `''` | 默认图片服务商，留空跟随激活服务商，adapter 用其内置默认模型 |
| `defaultVideoProvider` | `'' \| 'threevideo' \| 'wanx' \| 'seedance'` | `''` | 默认视频服务商，留空跟随激活服务商，adapter 用其内置默认模型 |
| `defaultImageModel` | `string` | `''` | 默认图片模型，留空用服务商内置默认（模型取值链：调用参数 > 工作台运行时默认 > 此配置 > 内置默认） |
| `defaultVideoModel` | `string` | `''` | 默认视频模型，留空用服务商内置默认（threevideo 内置 `seedance-2.0-mini`；调用参数 > 工作台运行时默认 > 此配置 > 能力自动路由 > 内置默认；参考视频/续写自动模式只使用 `REFERENCE_VIDEO_CAPABLE_MODELS` 内的模型，未显式时按该配置（在清单内），否则清单首项 `seedance-2.0-mini`；显式选择优先） |
| `reaVideo.command` | `string` | `'rea-video'` | 提取提示词深度逆向用的 rea-video CLI；留空停用 CLI 取证（仍走模型同口径分析） |
| `reaVideo.vlm` | `boolean` | `false` | 是否给 rea-video `decompose` 传 `--vlm`（需要 rea-video 自己的 VLM 环境变量） |
| `videoDownloader.script` | `string` | `''` | 视频 URL 下载用的 `video-downloader` 脚本/目录；留空自动查找（`.tools/kangarooking-skills` 等）；安装见 [docs/url-video-source.md](docs/url-video-source.md) |
| `videoDownloader.python` | `string` | `'python3'` | 运行 `video-downloader` 的 Python 解释器 |
| `videoDownloader.quality` | `'1080p' \| '720p' \| '480p' \| 'best'` | `'1080p'` | 平台视频下载画质偏好；缺档位由 skill 回退最高可用 |
| `defaultImageSize` | `string` | `'3:4'` | 全局默认图片尺寸/比例（`3:4` / `16:9` 等比例会归一成协议 `宽*高` 串；也接受 `1152*1536` 这种直接尺寸） |
| `defaultVideoDuration` | `number` | `5` | 默认视频时长（秒），范围 1–30（上限由上游模型校验） |
| `timeoutMs` | `number` | `60000` | 单次 HTTP 请求超时（毫秒） |
| `pollIntervalMs` | `number` | `5000` | 视频任务轮询间隔（毫秒） |
| `pollTimeoutMs` | `number` | `1800000` | 视频任务整体轮询超时（毫秒，默认 30 分钟）；超时只停止等待、不重新提交，并提示任务号 |
| `retryTimes` | `number` | `3` | 可重试错误的最大重试次数（鉴权/配额错误不重试） |
| `outputsDir` | `string` | `'./outputs'` | 生成媒体落地目录（相对路径基于进程 cwd） |
| `imageTransport` | `'auto' \| 'async' \| 'sync'` | `'auto'` | 图片传输；auto 优先异步，异步端点未启用时降级同步 |
| `imageUnknownStatePolicy` | `'fail' \| 'resubmit-same-key'` | `'fail'` | 提交超时/5xx 状态未知时的策略；默认只反查、不重提 |
| `watermark.enabled` | `boolean` | `false` | 是否在落盘/附件前叠加品牌水印（图片和视频；默认关闭） |
| `watermark.text` | `string` | `''` | 水印名称（用户自定义）；留空不加水印 |
| `watermark.position` | `'top-left' \| 'top-right' \| 'bottom-left' \| 'bottom-right'` | `'bottom-right'` | 水印锚点 |
| `watermark.opacity` | `number` | `0.68` | 水印透明度，0–1 |
| `watermark.fontSizeRatio` | `number` | `0.032` | 字号相对图片宽度比例 |

### 凭证缝引用（`apiKeyEnv`）

每个服务商的凭证块都支持 `apiKeyEnv`：`apiKey` 留空时按该引用经宿主的 `credentials` 服务解析（`ctx.credentials.resolve(credentialRef(ref))`）。取值优先级为「明文 `apiKey` > 引用解析值」，两者都取不到时按未配置响亮报错。用途是让部署只在配置里声明引用名，把明文留给宿主凭证存储——桌面端登录 Threevideo 后写入的 `THREEVIDEO_API_KEY` 因此可直接复用：

```yaml
- id: image-video
  config:
    provider: threevideo
    threevideo:
      apiKeyEnv: THREEVIDEO_API_KEY   # 不内联明文
```

候选服务商过滤按「明文或引用任一非空」判定，只声明引用的服务商不会被跳过。

### baseURL 与聚合器域名

`threevideo.baseURL` 留空时用默认端点 `https://www.threevideo.com/v1`。历史配置里可能写过同一聚合器方的其它域名（如 `https://api.threerouter.com/v1`、`https://www.threerouter.com/v1`），直接填进 `baseURL` 即可。插件不做跨域名猜测或回退：Key 只发给你配置的那一个地址，能生成哪些模型取决于该 Key 所属分组在服务商后台的开通情况。

### 媒体模式注入（`mediaMode`）

桌面 composer 的媒体 tab 通过回环路由 `POST /image-video/defaults` 写入 `mediaMode`（`text` / `image` / `video`）。当它为 `image` / `video` 时，插件在 `agent/pre-step` 监听里向本步追加一条插件来源的指令消息（`source.kind = 'image-video.media-mode'`），要求模型直接调用对应生成工具、并告知当前生效的尺寸/风格/比例/时长；`text` 与未设置不注入。门控：只在 `next()` 成功且本步确实带来新的用户输入时注入（工具循环的后续步不重复），子代理（`origin === 'subagent'`）不继承主会话的媒体模式。
| `watermark.marginXRatio` / `marginYRatio` | `number` | `0.028` / `0.012` | 水平/垂直边距比例 |
| `watermark.glowEnabled` | `boolean` | `true` | 是否启用柔光描边 |
| `watermark.glowColor` / `glowBlurRatio` | `string` / `number` | `'#ffffff'` / `0.18` | 描边颜色与模糊半径比例 |

## 图片渲染设计

`generate_image` 的工具结果**只向模型返回文本摘要**（本地路径、服务商、尺寸、大小），不把图片作为 `image` 内容块注入工具结果。原因：纯文本模型或网关不支持图片输入时，生成图片后的下一轮请求会直接 400。

图片字节通过 attachment 服务持久化，附件引用经 `output.presentationMeta` 写入 `tool/result` 事件的 `meta` 字段——**持久化但对模型不可见**，客户端可消费它做内嵌渲染：

- **模型可见**：文本摘要（`render` 产物）
- **UI 可见**：`meta` 中的图片附件信息（`presentationMeta` 产物）
- 图片文件始终落地 `outputs/` 目录
- 图片水印在内存合成、唯一写盘入口之前；视频水印在下载后原地替换（失败保留原视频）；两者 UI 读取 `localPath` 时看到的都是最终水印产物
- `presentationMeta` 同时透出 `transport`、`submitAttempts`、`postprocess`、`requestId`，桌面媒体卡片会展示传输方式、物理提交次数和后处理链路

## 服务依赖

插件通过官方服务插槽声明依赖，不假设其他插件内部实现：

| 依赖 | 声明方式 | 必需性 | 提供方 |
|---|---|---|---|
| `tools` | `inject = ['tools']` 顶部声明 | 插件必需，缺失则不加载 | dsh-base |
| `attachments` | `ctx.inject(['attachments'], cb)` | `generate_image` 必需，`generate_video` 不依赖 | dsh-base 的 `attachment-local` |
| `credentials` | `ctx.get('credentials')`（可选） | 可选：缺失时 `apiKeyEnv` 引用解析为未配置，显式 `apiKey` 仍可用 | dsh 的 credentials 服务 |
| `agents` | `ctx.inject(['agents'], cb)`（可选） | 可选：缺失时不做媒体模式注入，工具本身照常注册 | dsh-base 的 agent 循环 |
| `webServer` | `ctx.inject(['webServer'], cb)`（可选） | 可选：缺失时跳过 outputs 只读路由与 defaults 热更新路由 | 桌面宿主 |

`generate_image` 通过 `ctx.inject` 显式声明 attachment 服务依赖：服务挂载时注册工具，服务撤销时 fiber dispose 自动注销。`generate_video` 始终注册。`cordis.patch.yml` 用 `- insert` 新增 `image-video` 行，不覆盖任何现有插件行，升级保持组合兼容。

## 异常处理

统一封装的 `GenerationError` 分类捕获，返回友好中文提示：

| 错误种类 | 触发条件 | 是否重试 |
|---|---|---|
| `auth` | HTTP 401/403，API Key 无效或无权限 | 否 |
| `quota` | HTTP 429，配额耗尽或限流 | 否 |
| `task` | 任务逻辑错误（参数非法、服务端任务失败） | 否 |
| `timeout` | 请求超时或任务被取消 | 取消不重试；超时重试 |
| `network` | 网络抖动、5xx 服务端错误 | 是 |

可重试错误按指数退避重试，次数由 `retryTimes` 控制。

服务端在创建任务前说明「该模型对当前分组不可用」（如 `Model "qwen-image-3.0" is not available for this group`）时，提示会换成可操作版本：指出分组未开通该模型、建议改 `defaultImageModel` / `defaultVideoModel` 或到服务商后台开通，并保留服务端原文供核对。这类错误同时视为「该候选无法服务此请求」，会按候选序列换下一家（见「模型家族路由」）。

## 开发 & 测试

### 前置

```sh
cd dsh-image-video
pnpm install --ignore-workspace --no-frozen-lockfile
```

### 单元测试

```sh
pnpm run test
```

34 个测试覆盖：

| 文件 | 覆盖 |
|---|---|
| `tests/config.test.ts` | 配置 schema 默认值校验、provider 凭证解析、非法输入拒绝 |
| `tests/http-client.test.ts` | HTTP 状态码 → `GenerationError` 分类映射（401→auth / 429→quota / 500→network） |
| `tests/media.test.ts` | `Content-Type` → 扩展名推断、JPEG/PNG/WEBP/MP4 映射 |
| `tests/providers.test.ts` | 万象wanx/Seedance 适配器集成测试：mock `fetch`，覆盖 submit→query 成功路径 + 状态流转 + 异常分类 |

### 类型检查 + 构建

```sh
pnpm run typecheck   # tsc --noEmit
pnpm run build       # tsdown 输出 lib/index.js + 类型
```

### DSH 安装验证

```sh
dsh plugin --profile <profile> add /absolute/path/to/dsh-image-video
dsh --profile <profile> --dump-config | grep -A3 "dsh-image-video"
```

预期输出出现 `# == dsh-image-video` 分层和 `image-video` 插件行。

### 常见排错

| 症状 | 解决 |
|---|---|
| `pnpm run test` 报 lockfile out of date | 重跑 `pnpm install --ignore-workspace --no-frozen-lockfile` |
| vitest 里 fetch 真实发网请求 | 用 `vi.stubGlobal('fetch', ...)`，`afterEach` 调 `vi.unstubAllGlobals()` |
| DSH 启动报 `cannot find module dsh-image-video` | 若用 `link:` 本地路径安装，改过 `src/` 后需跑 `pnpm run build` 让 `lib/` 与源码同步；npm 安装无需构建（包内已有 `lib/`），Git 源码安装会执行 `prepare` 构建，需允许构建脚本 |
| 生成图片但对话无内嵌渲染 | 确认 profile 包含 `attachment-local`；图片文件始终可在 `outputs/` 查看 |
| 装了插件但界面里没有入口 / 调用报「没有任何已配置 API Key 的服务商」 | 0.3.x 没有前端产物；1.0.x 请在工作台右上角「连接服务」里填 Key，或在 `cordis.patch.yml` 配 `apiKey` / `apiKeyEnv`。插件加载时也会 warn 这一条 |
| 「已安装插件」里开关已打开，左栏仍没有入口 | 先确认装的是 1.0.x（0.3.x 没有前端产物）。1.0.2 及更早版本在部分宿主上会因旧右栏服务的注册时机卡住浏览器启动，升级到 **1.0.3** 后重启 DSH 即可 |
| `模型不可用（HTTP 404）：…未开通该模型` | 该 Key 所属分组没开通这个模型：换 `defaultImageModel` / `defaultVideoModel`（或在调用参数里指定 `model`），或到服务商后台为当前分组开通 |
| `size is not in the correct format` | 百炼接口要求 `*` 分隔（如 `1024*1024`），不是 `x`；插件已自动转换 |

## 服务商 API 参考

- **Threevideo**：[统一媒体生成 API](https://threevideo.com/)（`/v1/media/generations` 创建 → `/v1/media/{id}` 轮询 → `/v1/media/{id}/content` 下载）
- **万象 wanx（阿里云百炼 DashScope）**：[文生图](https://help.aliyun.com/zh/model-studio/text-to-image-guide) / [文生视频](https://help.aliyun.com/zh/model-studio/video-generation)
- **Seedance2.5（火山引擎 Ark）**：[文生图](https://docs.volcengine.com/docs/85621/1616429) / [文生视频](https://docs.volcengine.com/docs/82379/1520757)

## 依赖

- `@deepseek-ai/cordis`（peer）：插件框架
- `@deepseek-ai/dsh-tools`（peer）：`defineTool` 工具注册
- `@deepseek-ai/dsh-attachment`（peer，可选）：图片附件持久化服务
- `@deepseek-ai/dsh-llm`（peer）：ContentBlock 类型
- `@deepseek-ai/schemastery`：配置 Schema

## 诚实声明

模型输出质量由服务商模型决定，插件负责正确传参、可靠轮询和异常分类。API Key 仅在本地使用，不上传任何远程服务。本插件不附属于阿里云或火山引擎。使用各服务商 API 前请确认其服务条款。

## 目录收录授权 / Directory listing

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库，并在该站展示插件信息。

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display plugin information on that site.

## License

[MIT](LICENSE)
