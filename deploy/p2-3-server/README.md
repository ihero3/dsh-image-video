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

## 二、部署（在 123.56.241.127 上，2026-12-05 实测）

实际机器是 **Alibaba Cloud Linux 4**，与 `install.sh` 的假设有四处差异，所以用 `deploy-alinux.sh`：

| 差异 | 影响 |
| --- | --- |
| 没有 `apt-get`（只有 `dnf`） | 不能走 NodeSource 脚本，Node 改为官方二进制解到 `/opt/node22` |
| nginx 用 `conf.d`，没有 `sites-available` | 配置写 `/etc/nginx/conf.d/`，不再 `ln -s` |
| `127.0.0.1:8080` 被 `sub2api` 占用 | 审片服务用 **8088** |
| 已有 `threerouter.com` / `yaokong.com` 站点 | 只新增一个 server 块，整目录先备份 |

```bash
# 本机
tar -czf /tmp/p2-3.tgz -C deploy p2-3-server
scp /tmp/p2-3.tgz root@123.56.241.127:/root/

# 服务器
cd /root && tar xzf p2-3.tgz && cd p2-3-server
bash deploy-alinux.sh          # ① 装服务 + 开 80（8088 端口，写 zz-p2-3-review.conf）
bash deploy-alinux.sh --cert   # ② DNS 生效后：签证书 + 换成 80→443
```

**两个必须记住的细节**

1. **配置文件名 `zz-p2-3-review.conf` 不能省。** nginx 把 `conf.d/*.conf` 里**第一个** `listen 80` 的 server 当默认站。叫 `p2-3-review.conf` 排在 `sub2api` 前面，会抢走默认站——直接访问 IP 的人看到的是审片服务的 404，而现有站点「看起来没坏」。实测踩过。
2. **`PUBLIC_BASE` 决定建包返回的绝对地址。** 它设成 `https://…` 时，返回的 `uploadUrl` 就是 https；域名未解析、443 还挂在别家证书上时，上传会以证书不匹配失败。所以在证书签发前只能验到 80（见下方 `SMOKE_BASE`）。

**前置条件（缺一条就跑不通）**

1. DNS：阿里云 DNS 给 `threevideo.com` 加 `A` 记录 `review` → `123.56.241.127`（**不动根域与 www**）
2. 安全组放行 `22`、`80`、`443`（已验证 80/443 对外可达）
3. 备案：`threevideo.com` 根域已在大陆节点服务，子域同主体可用。**实测云侧确实在按备案拦**：拿一个未备案域名（`review.123.56.241.127.nip.io`）打这台机器的 80，返回 `403 Non-compliance ICP Filing`——所以子域必须挂在 `threevideo.com` 下，用别的域名绕不过去

## 三、验收

**本机（不依赖服务器，5 秒）**

```bash
cd deploy/p2-3-server
node smoke.mjs
```

用真 ffmpeg 造 1 秒代理片，走完：建包 → 直传 → 字幕 → 随包导入（含三种拒绝）→ finalize（SRT→VTT）→ manifest → Range 206 / HEAD / 416 → 播放页转义 → 网页留言 → 越界拒绝 → 未就绪 409 → notes.json 合并 → 删包 → 日志不含 token。**15 项**。

**服务器上（部署后，证书签发前也能验：经 nginx 走一遍完整协议）**

```bash
# 让本机把域名解析到自己，绕开还没配的公网 DNS；跑完删掉这行
echo "127.0.0.1 review.threevideo.com" >> /etc/hosts
# 注意：此时 PUBLIC_BASE 仍是 https，返回的 uploadUrl 走 443 会撞别家证书，
# 故临时把 PUBLIC_BASE 改成 http 再验，验完改回来（见 override.conf）
SMOKE_BASE=http://review.threevideo.com SMOKE_PROXY=/root/proxy-smoke.mp4 node smoke.mjs
```

实测结果 **14/14**（打远端时「日志不含 token」那项按设计跳过）。
**线上契约测试（真实客户端模块 → 真实服务，证书签发前也能跑）**

`tests/live-review-upload.test.ts` 打的是真服务：四步顺序、`uploadedBytes` 与文件大小一致、字幕真的传上去、随包评论两条都被接收、`Range` 回 206 且 `Content-Range` 正确、播放页带 `subtitle.vtt`、评论里的 `<b>` 没以字面形式落进脚本块。

DNS 还没生效时，用 SSH 隧道把服务「搬到」本机端口，并临时把 `PUBLIC_BASE` 指向隧道入口——否则建包返回的绝对地址是 `https://`，上传会撞到 443 上别家证书：

```bash
# 服务器上：临时 drop-in
#   Environment=PUBLIC_BASE=http://127.0.0.1:18088   然后 systemctl restart p2-3
ssh -N -L 18088:127.0.0.1:8088 root@123.56.241.127          # 本机
DSH_REVIEW_LIVE_URL=http://127.0.0.1:18088 \
  pnpm exec vitest run tests/live-review-upload.test.ts       # 本机
# 跑完删掉 drop-in、恢复 PUBLIC_BASE、清 /var/lib/p2-3 的测试包
```

**这里藏着一个部署口径**：`PUBLIC_BASE` 必须等于客户端实际访问的地址。它一旦和入口地址不一致，建包返回的 `uploadUrl` 就会指到别处（https/别的域），上传在「证书不匹配」或「404」上失败，而建包本身是成功的——很容易误判成网络问题。

证书签发后，标准验法是：

```bash
curl -fsS https://review.threevideo.com/healthz               # {"ok":true}
curl -sI https://review.threevideo.com/v1/reviews/nope         # 404 + JSON 错误
journalctl -u p2-3 -n 20 --no-pager                           # 只有 JSON 行，无 token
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
| 日志 | `journalctl -u p2-3 -f`；反代日志走 nginx 的 access log（本项目不单独开文件） |
| 备份 | **cron 已装** `/etc/cron.d/p2-3`：每天 04:17，`DATA_DIR=… DEST=/var/backups/p2-3 bash /opt/p2-3/backup.sh`，日志 `/var/log/p2-3-backup.log`，保留 14 天 |
| 证书续期 | 同上 cron，`certbot renew --quiet --deploy-hook "systemctl reload nginx"`，每天 03:30 / 15:30 |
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
| 部署假设 Ubuntu + `install.sh` | 实际机是 Alinux 4，用 `deploy-alinux.sh` | 系统差异（dnf / conf.d / 端口 8088 / Node 路径）都在那一份里处理；`install.sh` 仍是 Debian 系通用版 |
| 反代配置名任意 | 必须 `zz-p2-3-review.conf` | 文件名决定 `conf.d` 载入顺序，nginx 取第一个 `listen 80` 的 server 作默认站，排前面会抢走现有站点的默认分流 |
| `uploadUrl` 为「预签名 PUT」 | 带 `manageToken` 的 `PUT /v1/upload/:id`，30 分钟有效 | A 方案没有对象存储预签名；行为等价（限时、仅作者可传），换 B 时替换这里即可 |
| `POST /v1/reviews` 返回 `{reviewId, reviewUrl, uploadUrl, uploadExpiresAt, manageToken}` | 同字段，若带 `notes` 多一个 `import:{imported,skipped}` | 加法字段，不影响客户端 |
| 保留期默认 30 天 | 90 天 | 我把「审片链接至少活过一个季度」放在省存储前面；`TTL_DAYS` 可改回 30 |
