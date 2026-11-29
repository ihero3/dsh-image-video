/**
 * 真机用例共用的 ffmpeg 路径。
 *
 * 这些用例以前各自写死 `/opt/homebrew/bin/ffmpeg`，等于把它们锁在当初那台 Mac 上：
 * 换到 Windows / Linux 就是满屏 `spawn /opt/homebrew/bin/ffmpeg ENOENT`，
 * 看起来像功能坏了，实际只是路径不对。
 *
 * 这里改走宿主自己的解析顺序（`DSH_FFMPEG_PATH` → PATH → 常见安装位置，见
 * `src/media/ffmpeg.ts`）——测试用的查找逻辑与产品运行时是同一份，不再分叉。
 *
 * 没装 ffmpeg 时 `FFMPEG` 退回 PATH 上的 `ffmpeg`，用例会如实报 ENOENT；
 * 想按环境跳过就自己看 `hasFfmpeg`。
 */
import { probeFfmpeg } from '../src/media/ffmpeg.ts'

const probe = await probeFfmpeg()

/** 解析到的 ffmpeg 可执行文件。 */
export const FFMPEG = probe.path ?? 'ffmpeg'

/** 是否真的找到可用的 ffmpeg（缺它时用例没有意义）。 */
export const hasFfmpeg = probe.available
