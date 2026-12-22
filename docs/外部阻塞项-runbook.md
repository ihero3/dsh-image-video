# 外部阻塞项处置 runbook（N-02 / N-03 / N-04）

> 这三项曾共同卡在外部（owner 授权 / 上游网关 / 公网环境），本文记录每项"卡在哪、本地已做到哪、解除条件是什么、解除后怎么验"，避免反复讨论"做不做"。**2026-12-13 状态：N-02 实验后判死、N-04 已解除 ✅、仅 N-03 仍卡在"没有转写上游"。** 状态以 `需求功能台账.md` 为准。

## N-02　P1-2 低清两段式预览

**状态：2026-12-13 真机实验后判死，不做（不再是"卡外部"）。**

**原设想**：先出低清预览（更快更省），确认构图再出正式版。

**实验怎么打的**：同模型（一款已下线的 wan 文生视频模型）、同 prompt、同 `ratio:16:9`、同 5s，唯一变量是显式传 `resolution:"480P"`（合法档位来自 `VIDEO_RESOLUTIONS = ['480P','768P','2K']`）。

**结果（两个变量都没变）**：

| | 不传 resolution | `resolution:"480P"` |
|---|---|---|
| 实物分辨率 | 1920×1080 | **1920×1080（不变）** |
| 后台实扣 | $1.005 | **$1.005（不变）** |
| 完成耗时 | ~87s | 88s（不变） |

**结论**：本网关的"降档"参数是装饰性的——既不降分辨率、也不降价、也不提速。两段式想要的三个收益（更糊的快速预览 / 更便宜以便多试 / 更快以便迭代）**一个都拿不到**，因此做不出任何用户价值。台账 N-02 已标"实验后判死、不再排期"。

**将来什么情况可以重开**：换成真支持分辨率档位的服务商（例如明确按档位计价的 provider），或本网关后台推出按档位计费的转写/视频档。重开前必须先用同法做控制变量实验，不要凭参数名相信"低清更省"。

## N-03　P1-6 上游 ASR 502

**卡在哪**：上游网关 `POST /v1/audio/transcriptions` 自 2026-12-05 起返回 502，**2026-12-13 用有效 Key 复测仍然 502**。端点不恢复，"30 秒口播生成可用字幕"这条验收就不成立。断句目前按字符比例估算时间，不是重新对齐音频——这点必须如实写进 `notes`，不能冒充精准对齐。

**2026-12-13 真机复测证据（比 12-05 那次更明确，已定位到网关侧配置缺失）**：

| 探针 | 结果 | 说明 |
|---|---|---|
| 空表单（无 file） | 400 `file field is required` | 路由存在、参数校验正常 |
| 缺 `model` | 400 `model is required` | 同上 |
| `file` 传 URL 字符串 | 400 `file field is required` | 只收 multipart 文件 |
| 63KB MP3 + `whisper-1` | **502** `Audio file request failed`（**66ms**） | 见下方分析 |
| 1 秒静音 WAV | **502**（66ms） | 与文件大小/格式无关 |
| `gpt-4o-transcribe` / `whisper-large-v3` / `sensevoice-v1` | **502**（各 66ms） | **与模型名无关** |
| `speech-2.8-hd`（网关内存在的 TTS 模型） | 502（**501ms**） | 唯一耗时不同的一例 |
| `GET /v1/models` 全量 23 个模型 | **不含任何转写模型** | 只有 `speech-2.8-hd`、`qwen-audio-3.1-tts-*` 等 TTS |

三条判据指向同一结论：**网关侧没有可用的转写上游**（下方"上游能力实测"已逐家证实）。
1. 任何模型名都在 **~66ms** 内 502——真做 3.8 秒音频转写不可能这么快，请求根本没送到真正的转写上游；
2. 502 由网关自己的 `nginx/1.30.4` 直接返回（不是上游透传），带 `X-Request-Id`，`error.type = api_error`；
3. 该分组的模型清单里**一个转写模型都没有**（只有 TTS），与"未配置转写能力"吻合；同一分组下异步生图也因"未开对象存储"而禁用。

**本地已做到（2026-12-13，已尽力，剩余确实只能等对方）**：
- `src/media/asr.ts` 坚持**不重试**硬口径：`retryTimes: 0`，5xx / 502 属"提交状态未知"（见 `http-client.ts`）——转写按时长计费，自动重试会重复扣费、还会掩盖上游故障。
- 502 / 5xx 给出**明确报错文案**：指出上游网关不可用、本地不自动重试、可稍后手动重试 / 确认端点 / 换 baseURL，并保留服务端原文与 status/code（`explainAsrUpstreamError`）；401 / 400 不被误包装。
- **新增：自动抓取响应头 `X-Request-Id`**（`GenerationError.requestId`，`http-client.ts` 四条请求路径都带上）。502 报错里直接输出「网关请求号（X-Request-Id）：…」——提工单不用再靠"大概几点出错"。
- 报错文案里写明"**若换任何 model 都是同样 502、且几十毫秒内返回，说明网关侧转写通道未配置，需联系服务商开通**"，避免用户反复换模型白试。
- 无 `segments` 时 `cues: []` + `notes`，绝不编时间码。

**解除条件（二选一，都是自家侧动作）**：
- **补一个支持 OpenAI 兼容 `/audio/transcriptions` 的上游账号**（SiliconFlow `FunAudioLLM/SenseVoiceSmall` / Groq `whisper-large-v3` / 官方 `whisper-1`），并把模型加入该分组可调度清单——最快，拿到 key 当分钟就能通；
- 或给 sub2api 写 DashScope paraformer 专用适配器（现有 `llm-…aliyuncs.com` 账号可用），工作量大，不建议先做。

**开通确认信号**：`GET /v1/models` 里出现转写模型（当前 23 个模型中一个都没有）。

**解除后怎么验**：用一段 30 秒中文口播跑 `createAsrService().transcribe()`，判据：返回 `segments` 有真实起止秒、`cues` 非空、`srt` 可被现有导入链路解析；若只回全文则确认 `cues: []` 且 `notes` 如实说明，不判失败但记为"拿不到时间码"。真机一旦通，把 N-03 升 ✅ 并在 `CHANGELOG.md` 留实测数字。

### 上游能力实测（2026-12-13，服务器 `123.56.241.127` 上直接打）

**这一步才是结论性的：网关自身没有任何一家上游能做转写。** 用 1 秒静音 wav 逐家直打 `{origin}/v1/audio/transcriptions`（各家自己的 key，成本≈0、无隐私内容）：

| 上游 base_url | 结果 | 说明 |
|---|---|---|
| `api.deepseek.com` | **404** `Not Found (request_id: …)` | 无该端点 |
| `api.lingyuncx.com` | **404** `Model 'whisper-1' not found` | 模型不存在 |
| `api.minimax.cn` | **404** `404 page not found` | 无该端点 |
| `api.threerouter.com` | **403** `region_blocked`（4.7s） | CN 地区被拒 |
| `llm-56b54at6epuoypgs.cn-beijing.maas.aliyuncs.com` | **404**（空体） | 百炼 MaaS 不支持该路径 |
| `www.tokenservices.store` | **403** `no access to model whisper-1` | 该 token 无权限 |

⇒ **结论：不是"通道没开"，是"根本没有能转写的上游"**。加模型映射、换 model 名都无用，必须补一个支持 OpenAI 兼容 `/audio/transcriptions` 的上游（推荐 SiliconFlow `FunAudioLLM/SenseVoiceSmall`、Groq `whisper-large-v3`、官方 `whisper-1`）。

### 网关侧两个可修项（自有代码，`D:/li/threerouter-sub2api`）

1. **`backend/internal/handler/media_gateway_handler.go:176`（及 119 同类）吞掉真实错误**：
   ```go
   if err != nil {
       mediaErrorResponse(c, http.StatusBadGateway, "api_error", "Audio file request failed")
   }
   ```
   `err` 既不落日志也不进响应，导致「无可用上游账号（2ms）」与「上游 404（400ms）」在客户端和 ops 日志里**长得一模一样**，只能靠耗时猜。建议：`slog` 记原始 `err`（含 request id），并按类分行——无账号 → `404 model_not_found` + "该分组未配置转写上游"；上游 4xx → 回 502 但消息带上游状态码。**属生产发版改动，需 owner 同意后再做。**
2. **频道模型清单与上游能力脱节**：`channels/channel_model_pricing` 只有 7 条文本模型定价，图片/视频/TTS 由媒体目录另出，而转写既不在定价表、也不在任何上游账号的模型清单里——`GET /v1/models` 因此不会出现任何转写模型（可作为"已开通"的验收信号）。

## N-04　P2-3 L2 元数据镜像 / 审片域名公网最后一跳

**状态：2026-12-13 已解除 ✓（不再需要新子域，也不需要动 DNS）**

**决策（owner 2026-12-13 拍板）**：放弃为 `review.threevideo.com` 申请子域，审片直接走**主站公网域名** `https://www.threevideo.com/review/<id>`。

理由，两条都是硬事实：
1. `review.threevideo.com` 在权威 NS（阿里云 `dns17.hichina.com`）上是 **NXDOMAIN**，记录从来没有建过；而服务器上那把 OSS 专用 AK 调 `alidns` API 直接 `Forbidden.RAM`（RAM 子账号只授了 `reviews/*` 桶），**本地没有加记录的权限**。
2. 审片早已并入主站后端（`src/workbench/review-upload.ts` 头注释：路由在**根** `/v1/reviews`，走主站登录态建包），独立 Node 服务那条线已被取代。既然业务本来就在 www 上，**再开一个子域只会多一套证书和解析要维护**。

**所以"公网最后一跳"实际不缺任何东西**：主站证书有效期到 2027-03-09（`threevideo.com` + `www.threevideo.com`），CSP 已带 `media-src 'self' https:`（`requiredCSPDirectiveValues` + `DefaultCSPPolicy` + `deploy/config.example.yaml` 三处都在）。

**2026-12-13 实测证据（全部经真实公网，`curl --resolve` 钉到 123.56.241.127）**：

| 项 | 结果 |
|---|---|
| 审片页 `GET /review/<id>` | **200**，`Content-Security-Policy` 含 `media-src 'self' https:`，`X-Frame-Options: DENY` |
| 公开详情 `GET /v1/reviews/<id>` | 200；`media.proxyUrl` 是**跨域 presigned OSS 直链**，`media.vttUrl` **同源**（避开 `<track>` 撞 CORS） |
| 预签名视频 Range | `bytes=0-1023` → **206**，`Content-Range: bytes 0-1023/52418` |
| 字幕 `GET /v1/reviews/<id>/subtitle.vtt` | 200 `text/vtt` |
| 评论提交 `POST /v1/reviews/<id>/notes` | **201**，回读详情 `notes` 计数 +1（**必须带 `targetKind` + `targetId`**，缺 `targetKind` 会 422 `UNKNOWN_TARGET_KIND`） |
| 真浏览器解码 | `video.readyState=4`、`videoWidth=1280×720`、`duration=30`、`error=null`、mp4 响应两次 **206** → `ok: true` |
| L2 元数据 `GET /v1/projects` | **401 JSON**（端点在线、要求组级登录态；完整同步流程已于 2026-12-11 验收 23/23） |

**验法（可复跑）**：
1. 服务端 9 项：生产机上 `python3 l3-review-play.py /tmp/l3demo.mp4`（脚本在 `threerouter-sub2api/deploy/`，一次性账号 + 建包 + 直传 + finalize + 公开详情 + Range + 字幕），跑完 `--cleanup` 清对象与账号。
2. 浏览器层：`node deploy/probe-review-play.mjs https://www.threevideo.com/review/<id> --resolve www.threevideo.com=123.56.241.127`。**`curl` 的 206 证明不了 CSP 不拦**——`<video>` 被 `Media load rejected by URL safety check` 挡掉时 curl 一切正常、readyState 恒 0，所以这条必须用真浏览器跑。脚本内已避开两个坑：本机 fake-IP DNS（用 `--resolve`）与 `await video.play()` 永久 pending（不 await，改轮询 + seek）。

**遗留（不影响功能，等 owner 决定是否停）**：`123.56.241.127` 上还有旧的独立审片服务 `p2-3.service`（`127.0.0.1:8088`）+ `/etc/nginx/conf.d/zz-p2-3-review.conf`（`server_name review.threevideo.com`，仅 80）。因为该子域 NXDOMAIN，这份配置实际不会被任何公网请求命中，留着等于死配置 + 一个多跑的进程。要收就 `systemctl disable --now p2-3 && rm /etc/nginx/conf.d/zz-p2-3-review.conf && systemctl reload nginx`；数据在 `/var/lib/p2-3`（SQLite + 媒体），删之前先备份。
