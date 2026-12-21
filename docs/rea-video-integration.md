# 提取提示词 · rea-video 深度逆向

「提取提示词」页新增 **深度逆向（rea-video）** 选项，把 [rea-video](https://github.com/JuneYaooo/rea-video) 的逐镜取证接进现有提取链路。

## 它做什么

勾选后，对**视频**引用：

1. 宿主优先调用本机 `rea-video decompose <视频> -o <输出目录> --lang zh`；
2. 读取 `summary`、`VIDEO.md`、`video/timeline.md`，作为确定性证据交给当前文本模型；
3. 文本模型按「制作方式 11 类 + 证据 + 包装/声音 + 真实素材 + 复刻路线 + 逐镜 imagePrompt/videoPrompt」输出中文 Markdown；
4. 结果自动复制到剪贴板，并附上 `outputs/rea-video/<视频名>-<时间>/report.html` 的报告链接。

没有 CLI 或 CLI 失败时不会阻断：文本模型仍按同一口径分析，结果开头会明确写「未找到 rea-video CLI / 取证失败」，并给安装地址。图片引用仍走原来的普通提取。

> 深度模式**不使用**当前选中的逆向 Skill；它的输出结构由 rea-video 口径决定。要按「视频分镜剧本逆向」等 Skill 的 JSON 格式提取，取消勾选即可。

## 安装（可选，但推荐）

需要 `ffmpeg` 和 Python ≥ 3.10。任选一种：

```bash
# uv（推荐）
uv tool install --python 3.12 "rea-video[ocr,asr] @ git+https://github.com/JuneYaooo/rea-video"

# 或 pipx
pipx install "rea-video[ocr,asr] @ git+https://github.com/JuneYaooo/rea-video"
```

首次运行会下载音频分离/说话人/语音识别模型（约 450 MB+），之后可离线使用。也可以不装 `[ocr,asr]`，基础依赖即可跑；字幕识别、说话人、ASR 会缺失。

## 配置

`cordis.patch.yml` 的 image-video 配置新增：

```yaml
reaVideo:
  # 可执行文件或绝对路径；留空 = 不用 CLI（模型同口径分析）。
  # 默认会自动找 PATH、~/.local/bin、/opt/homebrew/bin、仓库内 .tools/rea-video-venv。
  command: rea-video
  # 是否给 decompose 传 --vlm；需要 rea-video 自己的 VLM 环境变量（GEMINI_API_KEY / REA_VLM_*）。
  vlm: false
```

环境变量 `REA_VIDEO_BIN` 优先于配置。命令解析顺序：环境变量 → 配置 → PATH → 常见目录 → 仓库内开发 venv。

## 输出与失败

- 报告目录：`<outputsDir>/rea-video/<视频名>-<时间戳>-<随机>/`。
- 关键文件：`report.html`（完整报告）、`report.md`、`VIDEO.md`、`video/timeline.md`、`breakdown.json`、`shots/`。
- 结果文本尾部会附 `rea-video 工具取证摘要`（`rea-video summary`）和报告 Markdown 链接。
- CLI 退出码非 0、超时（20 分钟）或找不到命令，都只影响这次取证，不影响其他引用；结果会注明确切原因。
- 模型调用优先关闭思考（`reasoningEffort=off`，不支持时退到最低档），避免 `deepseek-flash` 这类推理模型把输出预算耗在思考上、正文为空；深度模式输出预算 16,384 tokens。若仍为空，错误会带 finish 原因和思考字数。
- 取消按钮会中止当前在飞的模型调用，并通过 RPC `AbortSignal` 杀掉 rea-video 子进程（POSIX 上按进程组杀，连同 ffmpeg 等子进程）。

## 本轮边界

- 没有自动安装第三方 Python 包；安装由用户/部署方决定。
- 没有把 rea-video 的 `survey`/`review` 看图复核任务接回当前文本模型；这一轮可配 `reaVideo.vlm` 让 CLI 自己跑 VLM，否则模型只拿到确定性摘要和抽帧。
- 界面暂不内嵌 report.html 预览；先给链接/路径。
- 深度模式按 rea-video 口径输出 Markdown，不套用所选逆向 Skill。

仓库也带了一个安装脚本（可选）：

```bash
bash scripts/install-rea-video.sh
```
