#!/usr/bin/env bash
# 备份 P2-3：SQLite 在线快照 + 媒体目录打包，保留 14 天。
# 建议 cron：每天 04:17
#   17 4 * * * root DEST=/var/backups/p2-3 bash /opt/p2-3/backup.sh >> /var/log/p2-3-backup.log 2>&1
#
# 为什么不用 `cp p2-3.sqlite`：WAL 模式下直接拷主文件可能缺最新事务。
# `VACUUM INTO` 是 SQLite 的在线快照，不阻塞写入，产物是单文件可直接打开。
set -euo pipefail

DATA_DIR=${DATA_DIR:-/var/lib/p2-3}
DEST=${DEST:-/var/backups/p2-3}
KEEP_DAYS=${KEEP_DAYS:-14}
STAMP=$(date -u +%Y%m%dT%H%M%SZ)

mkdir -p "$DEST"

# 优先用 sqlite3 CLI；没有就用 Node（部署时一定装了 Node）
if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$DATA_DIR/p2-3.sqlite" "VACUUM INTO '$DEST/db-$STAMP.sqlite'"
else
  node --experimental-sqlite -e '
    const { DatabaseSync } = require("node:sqlite")
    const [dbPath, out] = process.argv.slice(1)
    const db = new DatabaseSync(dbPath)
    db.exec(`VACUUM INTO ${JSON.stringify(out)}`)
    db.close()
  ' "$DATA_DIR/p2-3.sqlite" "$DEST/db-$STAMP.sqlite"
fi

# 媒体只打包，不压缩成单文件绝对路径（保留 rv_* 目录结构，恢复时直接解到 DATA_DIR）
if [ -d "$DATA_DIR/media" ]; then
  tar -C "$DATA_DIR" -czf "$DEST/media-$STAMP.tar.gz" media
fi

# 过期清理（只删本脚本产出的文件名，别误删别的备份）
find "$DEST" -maxdepth 1 -type f \( -name 'db-*.sqlite' -o -name 'media-*.tar.gz' \) -mtime +"$KEEP_DAYS" -delete

echo "$(date -u +%FT%TZ) backup ok: $DEST/db-$STAMP.sqlite"
