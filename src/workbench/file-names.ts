/**
 * 文件名净化（纯函数，无 node 依赖）。
 *
 * 项目包目录名与审片包文件名用**同一口径**：中文/字母/数字/下划线/连字符保留，
 * 其余（`/`、`：`、空格、标点）统一换成 `-`，连续 `-` 与首尾 `-` 去掉，最长 60 字。
 *
 * 单独成文件是为了让浏览器侧也能引：`package.ts` 依赖 `node:crypto` 与 `node:fs`，
 * 客户端只要一个拼名字的函数，不该为它把宿主依赖打进 bundle。
 */

/**
 * 把任意名字净化成可安全落盘的一段。
 * @param name - 原始名字（项目名 / 时间轴名）。
 * @returns 净化后的名字；净化完为空时退回 `project`。
 */
export function safeName(name: string): string {
  return name.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project'
}
