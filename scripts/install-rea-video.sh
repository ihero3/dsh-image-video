#!/usr/bin/env bash
# 安装 rea-video CLI（提取提示词 → 深度逆向用）。可选；不装也能用模型同口径分析。
# 需要 Python >= 3.10；优先用 uv tool，其次 pipx。首次运行会下载音频/语音模型。
set -euo pipefail

spec='rea-video[ocr,asr] @ git+https://github.com/JuneYaooo/rea-video'

if command -v uv >/dev/null 2>&1; then
  exec uv tool install --python 3.12 "$spec"
fi
if command -v pipx >/dev/null 2>&1; then
  exec pipx install "$spec"
fi

echo '找不到 uv 或 pipx。请先安装：https://docs.astral.sh/uv/ ，或手动执行：' >&2
echo "  pip install --user \"$spec\"" >&2
exit 1
