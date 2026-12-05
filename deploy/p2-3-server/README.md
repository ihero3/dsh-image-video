# P2-3 审片服务（L1 云端那一半）

`docs/P2-3-后端需求.md` 的可运行实现：单机 Node + SQLite + 本机磁盘，反代负责 TLS。
**A 方案起步，接口按 B 方案写**——换 S3/MinIO 只改 `server.mjs` 里四个 `blob*` 函数。

```
浏览器（评审人）── HTTPS ──▶ nginx/Caddy ──▶ Node(127.0.0.1:8080) ──▶ SQLite
                                              └─▶ /var/lib/p2-3/media/rv_*/proxy.mp4
```

## 一、我拍的板（D2-a ~ D2-g）

| 项 | 决定 | 理由 |
| --- | --- | --- |
| D2-a 对象存储 | **本机磁盘**（`BlobStore` 接口按 S3 写） | 单机、月流量小；省掉跨云密钥与出网费。出网 >50 GB/月再迁 OSS，代码不动 |
| D2-b 域名 | **`review.threevideo.com`** | `threevideo.com` 当前解析到 114.55.105.55 跑着生产站（nginx + Stripe/Airwallex/腾讯验证码），**不能占用根域**，只加子域 A 记录 |
| D2-c HTTPS | nginx 在跑 → certbot（webroot）；否则 Caddy 自动证书 | 两条路都只新增配置，不碰现有站点 |
| D2-d 保留期 | **90 天** | 审片是短周期；评论回收后本地有副本，云端只做中转。`TTL_DAYS` 可改 |
| D2-e 口令 | **不加**：链接即凭据 | 评审人多为外部，加口令增加摩擦；写操作另有 `manageToken`。如需口令，在反代层加 basic auth |
| D2-f 下载 proxy | **允许** | 评审人常要转给别人；限速交给反代（单机默认不限） |
| D2-g 运维 | 你这台 root 单机 + systemd + 每日备份 | 不引入第三方运维；备份脚本与日志轮转都在本目录 |

另外三个实现层面的决定：
- **直传用 `manageToken`**（`PUT /v1/upload/:id?token=...`，30 分钟有效），不额外签发 upload token——客户端本来就只存一个管理凭证。
- **上传完成 ≠ 就绪**：`finalize` 校验文件与字幕后才 `ready`（与文档 §5.1 一致）。
- **网页端没有「标记已处理」**：后端也不接受 `resolved` 回写（I-2、§6.4）。作者在客户端本地标记，回传时按判重键跳过。

## 二、部署（在 123.56.241.127 上）

```bash
# 1) 把本目录传上去（在你本机执行）
scp -r deploy/p2-3-server root@123.56.241.127:/root/

# 2) 登录服务器
ssh root@123.56.241.127

# 3) 一键部署（会装 Node 22 / systemd / 反代证书，只新增配置）
cd /root/p2-3-server
DOMAIN=review.threevideo.com EMAIL=你的邮箱 bash install.sh
```

**前置条件（缺一条就跑不通，脚本会逐条报）**

1. DNS：在阿里云 DNS 给 `threevideo.com` 加一条 `A` 记录
   `review` → `123.56.241.127`（**不要动根域与 www 的现有记录**）
2. 安全组：放行 `22`、`80`、`443`
3. 备案：大陆节点未备案会被云厂商拦 80/443（`threevideo.com` 已有备案则子域同主体可用）
4. 系统：Ubuntu/Debian（有 `apt-get`）；已有 Node ≥ 22.5 可直接复用

## 三、验收

**本机（不依赖服务器，5 秒）**

```bash
cd deploy/p2-3-server
node smoke.mjs
```

用真 ffmpeg 造 1 秒代理片，走完：建包 → 直传 → 字幕 → 随包导入（含三种拒绝）→ finalize（SRT→VTT）→ manifest → Range 206 / HEAD / 416 → 播放页转义 → 网页留言 → 越界拒绝 → 未就绪 409 → notes.json 合并 → 删包 → 日志不含 token。**15 项**。

**服务器上（部署后）**

```bash
curl -fsS https://review.threevideo.com/healthz              # {"ok":true}
curl -sI https://review.threevideo.com/v1/reviews/nope        # 404 + JSON 错误
journalctl -u p2-3 -n 20 --no-pager                          # 只有 JSON 行，无 token
```

**人工走一遍**

1. 客户端（尚未接上传按钮）→ 先用脚本建包：

```bash
# 在服务器上直接造一个测试审片（把 /tmp/proxy.mp4 换成真代理片）
python3 - <<'PY'
import json, os, urllib.request
base = "http://127.0.0.1:8080"
body = {
  "projectName": "测试", "timelineId": "tml-1", "timelineName": "第1集",
  "durationMs": 4000, "frameRate": 30,
  "proxy": {"width": 640, "height": 360, "bitrateKbps": 800}, "subtitle": False,
  "targets": [
    {"targetKind": "clip", "targetId": "c1", "index": 1, "startMs": 0, "endMs": 2000},
    {"targetKind": "clip", "targetId": "c2", "index": 2, "startMs": 2000, "endMs": 4000},
  ],
}
req = urllib.request.Request(base + "/v1/reviews", data=json.dumps(body).encode(),
                             headers={"Content-Type": "application/json"})
created = json.load(urllib.request.urlopen(req))
print(created["reviewUrl"]); print("manageToken:", created["manageToken"])
open("/tmp/upload_url", "w").write(created["uploadUrl"])
PY

curl -X PUT -H 'Content-Type: video/mp4' --data-binary @/tmp/proxy.mp4 "$(cat /tmp/upload_url)"
curl -X POST -H "Authorization: Bearer <manageToken>" http://127.0.0.1:8080/v1/reviews/<id>/finalize
```

2. 浏览器打开 `reviewUrl`：视频能拖进度、字幕出现、能留言
3. `curl https://review.threevideo.com/v1/reviews/<id>/notes.json` 能看到刚写的评论

## 四、运维

| 事项 | 做法 |
| --- | --- |
| 日志 | `journalctl -u p2-3 -f`；反代日志 `/var/log/caddy/p2-3.log` 或 nginx access log |
| 备份 | `DEST=/var/backups/p2-3 bash /opt/p2-3/backup.sh`（建议加 cron，见脚本头） |
| 恢复 | 停服务 → 用备份 `db-*.sqlite` 覆盖 `p2-3.sqlite`（先删 `-wal/-shm`）→ 解 `media-*.tar.gz` 到 `/var/lib/p2-3` → 启动 |
| 保留期 | `systemctl edit p2-3` 改 `Environment=TTL_DAYS=`；每小时自动清过期 |
| 限速 | 应用内：建包 20/分/IP、留言 30/分/IP；要更严在反代加 `limit_req` |
| 容量 | 800kbps ≈ 6 MB/分钟，10 分钟片 60 MB；300 MB 上限；100 包/月 × 90 天 ≈ 18 GB |

## 五、还没做的

- **客户端上传按钮**：`reviewExport` 目前只导出本地三件套。下一步在宿主加 `review/upload`，读 `review.json` + `proxy.mp4` 调这里的 `POST /v1/reviews` → `PUT uploadUrl` → `notes:import` → `finalize`，把 `reviewUrl` 存进 `workbench.json`（一条时间轴一条链接）。
- **L2 元数据镜像**（`sync.json`）：等 L1 跑通再说，文档 §7 已写契约。
- **口令保护**：如需，在反代层加 basic auth，不要改应用。

## 六、安全提醒

- **改密码 / 换成 SSH key**：这次是明文口令登录，口令已经出现在聊天记录里。建议在服务器上 `passwd` 改掉，并把本地公钥写进 `~/.ssh/authorized_keys` 后关掉 `PasswordAuthentication`。
- 服务只监听 `127.0.0.1`，公网只能经反代进；`manageToken` 只存 SHA-256，明文仅建包时返回一次，**不进日志**。
- 审片页 `noindex,nofollow` + `frame-ancestors 'none'`；评论正文在页面与服务端都转义（`<` → `\u003c` 或 HTML 实体）。

## 七、与文档的已知偏差

| 文档 | 实现 | 说明 |
| --- | --- | --- |
| `uploadUrl` 为「预签名 PUT」 | 带 `manageToken` 的 `PUT /v1/upload/:id`，30 分钟有效 | A 方案没有对象存储预签名；行为等价（限时、仅作者可传），换 B 时替换这里即可 |
| `POST /v1/reviews` 返回 `{reviewId, reviewUrl, uploadUrl, uploadExpiresAt, manageToken}` | 同字段，若带 `notes` 多一个 `import:{imported,skipped}` | 加法字段，不影响客户端 |
| 保留期默认 30 天 | 90 天 | 我把「审片链接至少活过一个季度」放在省存储前面；`TTL_DAYS` 可改回 30 |
