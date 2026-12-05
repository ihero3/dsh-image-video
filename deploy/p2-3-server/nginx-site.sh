#!/usr/bin/env bash
# 服务器上已有 nginx 时，用这份脚本加一个独立 server 块 + Let's Encrypt 证书。
# 由 install.sh 调用；也可以单独跑：
#   sudo DOMAIN=review.threevideo.com EMAIL=you@example.com bash nginx-site.sh
#
# 纪律：**只新增文件**，不改现有站点；三步走，每一步失败都停：
#   ① 只开 80（含 ACME 校验路径）→ reload
#   ② certbot webroot 申请证书
#   ③ 换成 80 跳转 + 443 反代的完整配置 → reload
# 一上来就写 443 引用证书的文件，会在证书还没签发时 `nginx -t` 失败——那是先后顺序问题。
set -uo pipefail

DOMAIN=${DOMAIN:-review.threevideo.com}
EMAIL=${EMAIL:-}
PORT=${PORT:-8080}
SITE=/etc/nginx/sites-available/p2-3-review.conf
WEBROOT=/var/www/certbot

say() { printf '\033[36m[p2-3/nginx]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[p2-3/nginx]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[p2-3/nginx]\033[0m %s\n' "$*" >&2; exit 1; }

[ -d /etc/nginx/sites-available ] || die "nginx 目录结构与预期不同（没有 sites-available）"
command -v nginx >/dev/null 2>&1 || die "没有 nginx"

install -d -m 0755 "$WEBROOT"

apply() {
  nginx -t || { rm -f /etc/nginx/sites-enabled/p2-3-review.conf; die "nginx -t 不通过，已撤掉新配置（现有站点未受影响）"; }
  systemctl reload nginx || die "nginx reload 失败"
}

# ---------------------------------------------------------------- ① 只开 80

say "第一步：只开 80（ACME 校验 + 跳转）"
cat > "$SITE" <<EOF
# 由 deploy/p2-3-server/nginx-site.sh 生成（第一阶段：仅 HTTP）
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    location /.well-known/acme-challenge/ {
        root $WEBROOT;
    }

    location / {
        # 证书还没签时也给一句人话，而不是默认站点的 404
        default_type text/plain;
        return 503 "p2-3 review server: HTTPS 还没就绪（正在申请证书）\n";
    }
}
EOF
ln -sfn "$SITE" /etc/nginx/sites-enabled/p2-3-review.conf
apply
say "80 已启用"

# ---------------------------------------------------------------- ② 申请证书

if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  say "证书已存在，跳过申请"
else
  if ! command -v certbot >/dev/null 2>&1; then
    command -v apt-get >/dev/null 2>&1 || die "没有 certbot，也没有 apt-get"
    say "安装 certbot"
    apt-get update -qq && apt-get install -y -qq certbot >/dev/null || die "certbot 安装失败"
  fi
  say "申请证书（webroot）"
  if [ -n "$EMAIL" ]; then
    certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" \
      || die "证书申请失败：确认 $DOMAIN 已解析到本机、80 端口放行（大陆节点还要备案）"
  else
    certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" --non-interactive --agree-tos \
      --register-unsafely-without-email \
      || die "证书申请失败：给 EMAIL=you@example.com 重跑"
  fi
fi

# ---------------------------------------------------------------- ③ 完整配置

say "第三步：80 跳转 + 443 反代"
cat > "$SITE" <<EOF
# 由 deploy/p2-3-server/nginx-site.sh 生成；只服务审片子域
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    location /.well-known/acme-challenge/ {
        root $WEBROOT;
    }

    location / {
        return 301 https://\$host\$request_uri;
    }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name $DOMAIN;

    ssl_certificate     /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;

    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options nosniff always;

    # 代理片上限 300MB，反代留一点余量；应用层会先给 413 的人话
    client_max_body_size 320m;
    # 直传与下载都是流式：不要让 nginx 先攒到临时盘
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
apply
say "已启用 https://$DOMAIN（独立站点文件 $SITE）"

if systemctl list-timers --all 2>/dev/null | grep -q certbot; then
  say "certbot 续期 timer 已存在"
else
  warn "没看到 certbot 续期 timer：检查 systemctl list-timers 'certbot*'"
fi
