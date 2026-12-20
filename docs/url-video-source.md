# 提取提示词 · 视频 URL 源

「提取提示词」页现在除了引用素材库/输出目录里的本地文件，还可以直接粘贴**视频 URL**。
粘贴后可以点「添加 URL」/ 回车把它收进引用列表；**也可以不点，直接点「提取提示词」**——合法的 http(s) 链接会在提取开始时自动收为正式引用并参与下载。
同一个输入框支持两类链接：

- **平台页面 / 分享链接**：抖音、B站、YouTube、小红书、微信视频号（实验性）。
- **视频直链**：路径以 `.mp4` / `.mov` / `.m4v` / `.webm` 结尾，或服务端返回 `video/*` 的直接地址。

URL 会计入页面的 8 个引用上限。提取时宿主先下载视频，再照常使用：

- 逆向 Skill（普通提取）；
- 深度逆向（`rea-video`）；
- 默认文本模型 / 宿主视觉模型。

因此 URL 源不是另一套分析流程，只是把「本地视频」换成了「从视频 URL 取得本地视频」。

## 平台链接：video-downloader Skill

平台链接通过 [kangarooking/kangarooking-skills 的 video-downloader](https://github.com/kangarooking/kangarooking-skills/tree/main/video-downloader) 解析并下载。插件只调用它的**下载阶段**：

```bash
python3 scripts/download_video.py <url> \
  --output-dir <outputs>/url-downloads \
  --download-quality 1080p \
  --asr none --vision none --no-wechat-auto-login
```

- `--asr none` / `--vision none`：不启用 ASR，不启用 Doubao/LongCat 视觉分析，不隐式上传云端。
- 解析结果里的 `video_path` 被发布到 `outputs/` 顶层（硬链接，失败时复制），并刷新产物列表。
- 下载缓存/中间产物留在 `outputs/url-downloads/`，可以复用。
- 之后交给 `prompts/extract` 的现有抽帧、逆向外壳和提示词模型处理。

### 安装

仓库自带脚本：

```bash
bash scripts/install-video-downloader.sh
```

脚本会把上游仓库的 `video-downloader` 目录稀疏检出到 `.tools/kangarooking-skills`（已在 `.gitignore` 中）。依赖：

- Python 3.10+
- `ffmpeg` / `ffprobe`
- `yt-dlp`（B站 / YouTube / 小红书）
- 手动 Playwright 授权仅微信视频号需要

macOS 可执行：

```bash
brew install ffmpeg yt-dlp
python3 -m pip install playwright   # 只有微信视频号需要
```

### 配置

`cordis.patch.yml` / 插件配置：

```yaml
videoDownloader:
  script: ''        # 留空自动查找；也可以指向 <skill>/scripts/download_video.py 或 skill 目录
  python: python3
  quality: 1080p    # 1080p / 720p / 480p / best；缺档位时由 skill 回退最高可用
```

环境变量（优先级高于配置）：

- `VIDEO_DOWNLOADER_SCRIPT`：脚本路径或 skill 目录
- `VIDEO_DOWNLOADER_DIR`：skill 目录
- `VIDEO_DOWNLOADER_PYTHON`：Python 解释器

自动查找位置包括仓库 `.tools/kangarooking-skills`、`~/.local/share/kangarooking-skills`、
`~/.config/kangarooking-skills`、`~/.codex/skills`、`~/.claude/skills`、`~/.agents/skills`、
`~/.dsh/skills` 等。

> 同名但只支持 YouTube 的简单 `download_video.py` 不会被误认：宿主会检查脚本包含
> `--vision` / `--download-quality` / `--output-dir`，必须像 video-downloader 2.x 的 CLI。

## 直链

非平台域名不要求安装 Skill：宿主直接 `fetch` 视频流写入 `outputs/`。
如果链接返回 `text/html`（普通网页）或非视频 Content-Type，会明确拒绝并提示使用平台链接/视频直链。

## 页面行为

- 「视频 URL」输入框 +「添加 URL」按钮；回车也可以添加。
- URL 显示在引用列表里，带可点击的外链和删除按钮；计入 `(n/8)`。
- 非法协议（非 http/https）、重复 URL、超过 8 个都会给出提示，不写入引用列表。
- 提取结果仍自动复制到剪贴板；单个 URL/本地素材失败不阻断其他引用。
- 取消提取会中止当前下载/模型请求，且停止后续素材。
- URL 下载成功但模型提取失败时，下载的视频仍保留在 `outputs/`，可从产物/添加引用里继续使用。

## 边界与注意事项

- 平台下载能力依赖上游 Skill、平台接口和 `yt-dlp`；需要登录、cookie 或验证码的平台，
  上游可能失败并返回原因。插件不绕过 DRM、付费访问或平台权限控制。
- YouTube 等平台可能要求更新 `yt-dlp`、登录态或 cookie；失败时插件会如实显示上游错误。
  可先确认 `yt-dlp` 能独立下载该链接，或更新 `yt-dlp` / 提供 cookie 后再用。
- 在没有 cookie 时 YouTube 可能报「Sign in to confirm you're not a bot」。上游 Skill 会自动回退到
  `--cookies-from-browser chrome`；macOS 上这要求运行插件的进程能访问钥匙串并读取 Chrome 的
  登录 cookie。实测更新 `yt-dlp` 后，带 Chrome cookie 的下载可通过；无 cookie 仍可能被要求登录。
- 微信视频号是上游实验性能力，可能需要解析 API 或授权；插件默认传 `--no-wechat-auto-login`，
  不在后台自动弹浏览器。
- 只下载用户有权下载/存档的视频。`--asr none --vision none` 只保证本插件不启用语音/视觉
  云分析；平台请求本身仍会访问视频站点。
- 未安装 Skill 时，平台链接会报错并给出安装提示；直接视频 URL 仍可用。
