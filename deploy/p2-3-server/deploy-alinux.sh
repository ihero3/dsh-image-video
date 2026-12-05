#!/usr/bin/env bash
# P2-3 审片服务 · Alibaba Cloud Linux 4 适配版部署（在目标服务器上以 root 执行）
# =============================================================================
# 为什么单独有一份：`install.sh` 假设 Debian 系（apt-get / sites-available），
# 而目标机是 Alinux 4（dnf、nginx 用 conf.d、没有 node）。四处差异都在这份里处理：
#   1. Node 用官方二进制解到 /opt/node22（不污染系统包管理，也不依赖 NodeSource 源）
#   2. nginx 配置写 /etc/nginx/conf.d/（这台机器没有 sites-available）
#   3. 端口默认 8088：127.0.0.1:8080 已被 sub2api 占用
#   4. 证书分两步：先只开 80（ACME + 反代），DNS 生效后再签证书上 443
#
# 用法：
#   bash deploy-alinux.sh            # 装服务 + 开 80
#   bash deploy-alinux.sh --cert     # DNS 生效后签证书并开 443
set -uo pipefail

DOMAIN=${DOMAIN:-review.threevideo.com}
PORT=${PORT:-8088}
EMAIL=${EMAIL:-}
APP_DIR=/opt/p2-3
DATA_DIR=/var/lib/p2-3
NODE_DIR=/opt/node22
NODE_BIN=$NODE_DIR/bin/node
# 文件名必须排在 sub2api 之后：nginx 把**第一个** listen 80 的 server 当默认站，
# 叫 `p2-3-review.conf` 会抢走默认站，直接访问 IP 的人看到的就是审片 404。
CONF=/etc/nginx/conf.d/zz-p2-3-review.conf
WEBROOT=/var/www/certbot
HERE=$(cd "$(dirname "$0")" && pwd)

say() { printf '\033[36m[p2-3]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[p2-3]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[p2-3]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = "0" ] || die "要用 root 跑"
command -v nginx >/dev/null 2>&1 || die "没有 nginx"
[ -x "$NODE_BIN" ] || die "没有 $NODE_BIN（先装 Node 22 到 $NODE_DIR）"

# 现有站点先备份一份配置目录，出问题能整目录回滚
BACKUP=/root/p2-3-nginx-backup-$(date +%Y%m%d%H%M%S)

# ---------------------------------------------------------------- 证书（第二阶段）

if [ "${1:-}" = "--cert" ]; then
  say "申请证书 $DOMAIN"
  install -d -m 0755 "$WEBROOT"
  if [ -n "$EMAIL" ]; then
    certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" \
      || die "证书申请失败：确认 $DOMAIN 已解析到本机、80 端口放行（大陆节点还要备案）"
  else
    certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" --non-interactive --agree-tos \
      --register-unsafely-without-email || die "证书申请失败"
  fi
  [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ] || die "证书文件没出现"
  say "证书已签发，改写配置为 80 跳转 + 443 反代"
  cp -a "$CONF" "$CONF.bak.$(date +%Y%m%d%H%M%S)"
  cat > "$CONF" <<EOF
# 由 deploy/p2-3-server/deploy-alinux.sh 生成（第二阶段：HTTPS）
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    location /.well-known/acme-challenge/ { root $WEBROOT; }
    location / { return 301 https://\$host\$request_uri; }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name $DOMAIN;

    ssl_certificate     /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:P23:10m;

    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options nosniff always;

    # 代理片上限 300MB，反代留余量；应用层会先给 413 的人话
    client_max_body_size 320m;
    # 直传与下载都走流式：不让 nginx 先攒到临时盘再转发
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
  nginx -t || { cp -a "$CONF.bak.$(date +%Y%m%d%H%M%S)" "$CONF" 2>/dev/null; die "nginx -t 不通过"; }
  systemctl reload nginx || die "reload 失败"
  say "✓ https://$DOMAIN 已就绪"
  curl -fsS --max-time 15 "https://$DOMAIN/healthz" && echo
  exit 0
fi

# ---------------------------------------------------------------- 1. 用户与目录

if ! id -u p2-3 >/dev/null 2>&1; then
  say "创建系统用户 p2-3"
  useradd --system --user-group --home "$DATA_DIR" --shell /usr/sbin/nologin p2-3 || die "建用户失败"
fi
install -d -o p2-3 -g p2-3 -m 0750 "$DATA_DIR"
install -d -o root -g root -m 0755 "$APP_DIR"
install -o root -g root -m 0644 "$HERE/server.mjs" "$APP_DIR/server.mjs"
say "程序已放到 $APP_DIR/server.mjs"

# ---------------------------------------------------------------- 2. systemd

say "写 systemd 单元（$PORT，只监听回环）"
sed "s|/usr/bin/env node|$NODE_BIN|" "$HERE/p2-3.service" > "/etc/systemd/system/p2-3.service"
install -d -m 0755 /etc/systemd/system/p2-3.service.d
cat > /etc/systemd/system/p2-3.service.d/override.conf <<EOF
[Service]
Environment=PORT=$PORT
Environment=DATA_DIR=$DATA_DIR
Environment=PUBLIC_BASE=https://$DOMAIN
EOF
systemctl daemon-reload
systemctl enable --now p2-3 >/dev/null 2>&1
systemctl restart p2-3
sleep 2
systemctl is-active --quiet p2-3 || { journalctl -u p2-3 -n 40 --no-pager; die "服务没起来"; }
if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null; then
  say "健康检查通过 http://127.0.0.1:$PORT/healthz"
else
  journalctl -u p2-3 -n 40 --no-pager
  die "进程在跑但 /healthz 不通"
fi

# ---------------------------------------------------------------- 3. nginx（先只开 80）

say "备份现有 nginx 配置到 $BACKUP"
cp -a /etc/nginx/conf.d "$BACKUP" 2>/dev/null || warn "备份失败（继续）"

install -d -m 0755 "$WEBROOT"
cat > "$CONF" <<EOF
# 由 deploy/p2-3-server/deploy-alinux.sh 生成（第一阶段：仅 HTTP）
# 只服务这一个子域；现有站点配置一概不动
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    location /.well-known/acme-challenge/ { root $WEBROOT; }

    client_max_body_size 320m;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF

if ! nginx -t; then
  rm -f "$CONF"
  die "nginx -t 不通过，已撤掉新配置（现有站点未受影响）"
fi
systemctl reload nginx || die "nginx reload 失败"
say "80 已接入 $DOMAIN → 127.0.0.1:$PORT"

say "本机反代自检（Host 头模拟）"
curl -fsS --max-time 10 -H "Host: $DOMAIN" "http://127.0.0.1/healthz" && echo

say "下一步（DNS 生效后）：bash $HERE/deploy-alinux.sh --cert"
