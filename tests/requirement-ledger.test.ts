/**
 * 文档一致性：`docs/需求功能台账.md` 的已实现行必须有状态与证据，未做行必须标明原因。
 *
 * 起因：旧 `TASKS.md` 的进度表曾漂过（个别阶段写着 0 完成，其实早就做完了）。
 * 现在把「结论 + 证据」作为台账的硬约束：没有证据的行不允许挂在「已实现」里。
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const LEDGER_PATH = new URL('../docs/需求功能台账.md', import.meta.url)
// `docs/` 已从版本库移除（本地保留）：CI 检出没有台账时整组跳过，
// 不许因为缺文档就报 ENOENT，也不许在无文档时假装校验过。
const hasLedger = existsSync(LEDGER_PATH)
const LEDGER = hasLedger ? readFileSync(LEDGER_PATH, 'utf8') : ''
const rows = (prefix: string): string[] =>
  LEDGER.split('\n').filter(line => new RegExp(`^\\| ${prefix}-\\d+ \\|`).test(line))

describe.skipIf(!hasLedger)('需求功能台账 (docs consistency)', () => {
  it('记录了已实现能力，且每行都有状态、落点与证据', () => {
    const implemented = rows('F')
    expect(implemented.length).toBeGreaterThanOrEqual(10)
    const ids = new Set<string>()
    for (const line of implemented) {
      const cells = line.split('|')
      expect(cells).toHaveLength(7)
      const id = cells[1]?.trim() ?? ''
      expect(ids.has(id), `重复编号 ${id}`).toBe(false)
      ids.add(id)
      expect(['✅', '🟡']).toContain(cells[3]?.trim())
      expect(cells[4]?.trim().length, `${id} 缺主要落点`).toBeGreaterThan(0)
      expect(cells[5]?.trim().length, `${id} 缺证据`).toBeGreaterThan(0)
    }
  })

  it('明确未做的事项都标了原因，不与已实现编号混用', () => {
    const pending = rows('N')
    expect(pending.length).toBeGreaterThanOrEqual(5)
    for (const line of pending) {
      const cells = line.split('|')
      expect(cells).toHaveLength(6)
      expect(cells[3]?.trim()).toBe('⛔')
      expect(cells[4]?.trim().length, `${cells[1]?.trim()} 缺原因`).toBeGreaterThan(0)
    }
    const implementedIds = rows('F').map(line => line.split('|')[1]?.trim())
    const pendingIds = pending.map(line => line.split('|')[1]?.trim())
    expect(implementedIds.every(id => !pendingIds.includes(id))).toBe(true)
  })

  it('维护协议与变更记录都在，最近一次变更有日期', () => {
    expect(LEDGER).toContain('## 四、维护协议')
    expect(LEDGER).toContain('.workbuddy/skills/dsh-image-video-dev/SKILL.md')
    expect(LEDGER).toContain('pnpm run typecheck')
    expect(LEDGER).toContain('| 2026-12-08 |')
  })
})
