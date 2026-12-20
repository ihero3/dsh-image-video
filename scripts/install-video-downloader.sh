#!/usr/bin/env bash
# 安装 kangarooking video-downloader Skill（提取提示词的视频 URL 源用）。
# 只下载该 Skill；抖音/YouTube/B站等平台解析由它完成。需要 Python >= 3.10、
# ffmpeg/ffprobe、yt-dlp。脚本只是复制上游目录到本地，不修改上游代码。
set -euo pipefail

repo='https://github.com/kangarooking/kangarooking-skills.git'
target="${1:-.tools/kangarooking-skills}"

if [ ! -d "$target/.git" ]; then
  mkdir -p "$(dirname "$target")"
  git clone --depth 1 --filter=blob:none --sparse "$repo" "$target"
  git -C "$target" sparse-checkout set video-downloader
elif [ ! -f "$target/video-downloader/scripts/download_video.py" ]; then
  git -C "$target" sparse-checkout set video-downloader
fi

script="$target/video-downloader/scripts/download_video.py"
if [ ! -f "$script" ]; then
  echo "安装失败：没有找到 $script" >&2
  exit 1
fi

echo "已安装 video-downloader：$script"
missing=0
for bin in python3 ffmpeg ffprobe yt-dlp; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "缺少依赖：$bin" >&2
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  echo "macOS 可执行：brew install ffmpeg yt-dlp；Python 需 3.10+" >&2
  exit 1
fi

python3 - <<'PY'
import sys
if sys.version_info < (3, 10):
    raise SystemExit('video-downloader 需要 Python 3.10+，当前：' + sys.version.split()[0])
PY
echo "依赖检查通过。插件会自动查找 ${script}；也可在配置里设置 videoDownloader.script。"
