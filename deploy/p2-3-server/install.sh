#!/usr/bin/env bash
# P2-3 审片服务 · 一键部署（在目标服务器上以 root 执行）
# =============================================================================
# 做四件事，**不碰**服务器上已有的站点配置：
#   1. 建系统用户 `p2-3`、目录 `/opt/p2-3`（程序）与 `/var/lib/p2-3`（数据）
#   2. 确保有 Node ≥ 22.5（没有才装；已有就复用）
#   3. 装 systemd 单元并启动（只监听 127.0.0.1:8080，不直接暴露公网）
#   4. 反向代理 + HTTPS：
#        - nginx 正在跑 → 写独立 server 块 + certbot 申请证书（与现有站点共存）
#        - 否则 → 装 Caddy（自动证书，配置最省）
#
# 用法：
#   sudo DOMAIN=review.threevideo.com EMAIL=you@example.com bash install.sh
#
# 前置（脚本会检查并告诉你缺哪条）：
#   - 域名 A 记录已指向本机公网 IP
#   - 安全组放行 22 / 80 / 443
#   - 大陆节点需完成 ICP 备案，否则 80/443 会被云厂商拦截
set -uo pipefail

DOMAIN=${DOMAIN:-review.threevideo.com}
EMAIL=${EMAIL:-}
PORT=${PORT:-8080}
APP_DIR=/opt/p2-3
DATA_DIR=/var/lib/p2-3
SERVICE=p2-3

say() { printf '\033[36m[p2-3]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[p2-3]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[p2-3]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = "0" ] || die "要用 root 跑：sudo bash install.sh"
[ -f "$(dirname "$0")/server.mjs" ] || die "找不到 server.mjs（在 deploy/p2-3-server 目录里执行）"

# ---------------------------------------------------------------- 1. 用户与目录

if ! id -u p2-3 >/dev/null 2>&1; then
  say "创建系统用户 p2-3"
  useradd --system --user-group --home "$DATA_DIR" --shell /usr/sbin/nologin p2-3
fi
install -d -o p2-3 -g p2-3 -m 0750 "$DATA_DIR"
install -d -o root -g root -m 0755 "$APP_DIR"
install -o root -g root -m 0644 "$(dirname "$0")/server.mjs" "$APP_DIR/server.mjs"
say "程序已放到 $APP_DIR/server.mjs"

# ---------------------------------------------------------------- 2. Node

need_node=1
if command -v node >/dev/null 2>&1; then
  version=$(node -p 'process.versions.node' 2>/dev/null || echo 0)
  major=${version%%.*}
  minor=$(echo "$version" | cut -d. -f2)
  if [ "${major:-0}" -gt 22 ] || { [ "${major:-0}" -eq 22 ] && [ "${minor:-0}" -ge 5 ]; }; then
    need_node=0
    say "复用已有 Node $version"
  else
    warn "已有 Node $version，低于 22.5（没有 node:sqlite），将安装 22 LTS"
  fi
fi
if [ "$need_node" = "1" ]; then
  command -v apt-get >/dev/null 2>&1 || die "没有 apt-get：请手动安装 Node ≥ 22.5 后重跑"
  say "安装 Node 22 LTS（NodeSource）"
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates >/dev/null
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null || die "NodeSource 源不可达"
  apt-get install -y -qq nodejs >/dev/null || die "Node 安装失败"
  say "已安装 Node $(node -v)"
fi

# ---------------------------------------------------------------- 3. systemd

say "写 systemd 单元并启动"
install -m 0644 "$(dirname "$0")/p2-3.service" "/etc/systemd/system/$SERVICE.service"
# 端口 / 数据目录 / 公网基址用 drop-in 覆盖，单元文件本身保持通用
install -d -m 0755 "/etc/systemd/system/$SERVICE.service.d"
cat > "/etc/systemd/system/$SERVICE.service.d/override.conf" <<EOF
[Service]
Environment=PORT=$PORT
Environment=DATA_DIR=$DATA_DIR
Environment=PUBLIC_BASE=https://$DOMAIN
EOF
systemctl daemon-reload
systemctl enable --now "$SERVICE" >/dev/null
sleep 1
systemctl is-active --quiet "$SERVICE" || {
  journalctl -u "$SERVICE" -n 30 --no-pager
  die "服务没起来（日志见上）"
}
if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null; then
  say "健康检查通过：http://127.0.0.1:$PORT/healthz"
else
  die "进程起来了但 /healthz 不通，检查 journalctl -u $SERVICE"
fi

# ---------------------------------------------------------------- 4. 反代 + 证书

if systemctl is-active --quiet nginx; then
  say "检测到 nginx 在跑：写独立 server 块（不影响现有站点）"
  install -m 0755 "$(dirname "$0")/nginx-site.sh" /tmp/p2-3-nginx-site.sh
  DOMAIN="$DOMAIN" EMAIL="$EMAIL" PORT="$PORT" bash /tmp/p2-3-nginx-site.sh || die "nginx 配置失败"
else
  say "未检测到 nginx：使用 Caddy 自动 HTTPS"
  if ! command -v caddy >/dev/null 2>&1; then
    command -v apt-get >/dev/null 2>&1 || die "没有 apt-get：请手动安装 Caddy 后重跑"
    apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https >/dev/null
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
      | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg 2>/dev/null || die "Caddy 源不可达"
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
      > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq
    apt-get install -y -qq caddy >/dev/null || die "Caddy 安装失败"
  fi
  install -d -m 0755 /var/log/caddy
  install -d -o caddy -g caddy -m 0755 /var/log/caddy 2>/dev/null || true
  sed "s/review\.threevideo\.com/$DOMAIN/g; s/127\.0\.0\.1:8080/127.0.0.1:$PORT/g" \
    "$(dirname "$0")/Caddyfile" > /etc/caddy/Caddyfile
  systemctl enable --now caddy >/dev/null
  systemctl reload caddy || systemctl restart caddy
  say "Caddy 已加载 /etc/caddy/Caddyfile"
fi

# ---------------------------------------------------------------- 收尾自检

say "公网自检：https://$DOMAIN/healthz"
if curl -fsS --max-time 15 "https://$DOMAIN/healthz" >/dev/null 2>&1; then
  say "✓ HTTPS 通了。下一步：在客户端点「导出审片包并上传」"
else
  warn "HTTPS 暂时不通，按顺序排查："
  warn "  1) 域名解析：dig +short $DOMAIN 是否等于本机公网 IP"
  warn "  2) 安全组：80/443 是否放行"
  warn "  3) 备案：大陆节点未备案会被拦 80/443"
  warn "  4) 证书：journalctl -u caddy -n 50（或 certbot certificates）"
fi
say "数据目录 $DATA_DIR（SQLite + media），保留期 90 天，每小时自动清理过期审片"
