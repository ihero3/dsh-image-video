/**
 * 版本检查的宿主半边：比较、registry 回落、缓存与失败分类。
 *
 * 这里不打真网络：`checkForUpdate` 的 fetch 是注入的，registry 顺序也是入参——
 * 用例能精确摆出"官方源超时、镜像答上了"这种现场。
 */
import { describe, expect, it } from 'vitest'
import {
  checkForUpdate, compareVersions, isNewerVersion, resetUpdateCheckCache, UPDATE_NOTES_URL,
} from '../src/host/update-check.ts'
import type { UpdateFetch } from '../src/host/update-check.ts'
import { createWorkbenchHandler } from '../src/host/rpc.ts'

/** 一个只认 `/<registry>/dsh-image-video/latest` 的 fetch 替身。 */
function fakeFetch(answers: Record<string, string | number | Error>): { fetch: UpdateFetch; calls: string[] } {
  const calls: string[] = []
  const fetch: UpdateFetch = async (input) => {
    calls.push(input)
    const registry = input.replace(/\/dsh-image-video\/latest$/, '')
    const answer = answers[registry] ?? new Error(`no answer for ${registry}`)
    if (answer instanceof Error) throw answer
    if (typeof answer === 'number') return { ok: false, status: answer, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => ({ version: answer }) }
  }
  return { fetch, calls }
}

describe('version comparison', () => {
  it('orders numeric segments and treats a release as newer than its prereleases', () => {
    expect(compareVersions('1.0.7', '1.0.8')).toBeLessThan(0)
    expect(compareVersions('1.0.10', '1.0.9')).toBeGreaterThan(0)
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0)
    expect(compareVersions('1.0.7', '1.0.7-beta.1')).toBeGreaterThan(0)
    expect(compareVersions('1.0.7-beta.2', '1.0.7-beta.10')).toBeLessThan(0)
  })

  it('never calls a new version when either side is unparseable', () => {
    expect(isNewerVersion('1.0.8', '1.0.7')).toBe(true)
    expect(isNewerVersion('1.0.7', '1.0.7')).toBe(false)
    expect(isNewerVersion('1.0.6', '1.0.7')).toBe(false)
    expect(isNewerVersion('nightly', '1.0.7')).toBe(false)
  })
})

describe('update check', () => {
  it('answers from the first registry that replies, and keeps the notes link', async () => {
    resetUpdateCheckCache()
    const host = fakeFetch({ 'https://registry.npmjs.org': '1.0.8' })
    const status = await checkForUpdate({ installed: '1.0.7', fetch: host.fetch })
    expect(status).toMatchObject({
      package: 'dsh-image-video', installed: '1.0.7', latest: '1.0.8', newer: true, registry: 'https://registry.npmjs.org',
    })
    expect(status.notesUrl).toBe(UPDATE_NOTES_URL)
    expect(status.problem).toBeUndefined()
  })

  it('falls back to the mirror when the official registry does not answer', async () => {
    resetUpdateCheckCache()
    const host = fakeFetch({ 'https://registry.npmjs.org': 503, 'https://registry.npmmirror.com': '1.0.8' })
    const status = await checkForUpdate({ installed: '1.0.7', fetch: host.fetch })
    expect(status.registry).toBe('https://registry.npmmirror.com')
    expect(status.latest).toBe('1.0.8')
    expect(status.newer).toBe(true)
  })

  it('reports a network problem instead of throwing when every registry fails', async () => {
    resetUpdateCheckCache()
    const host = fakeFetch({})
    const status = await checkForUpdate({ installed: '1.0.7', fetch: host.fetch })
    expect(status.newer).toBe(false)
    expect(status.latest).toBeUndefined()
    expect(status.problem).toBe('network')
  })

  it('caches a successful answer and honours force', async () => {
    resetUpdateCheckCache()
    const host = fakeFetch({ 'https://registry.npmjs.org': '1.0.8' })
    let clock = 1_000
    const options = { installed: '1.0.7', fetch: host.fetch, now: () => clock }
    await checkForUpdate(options)
    clock += 60_000
    await checkForUpdate(options)
    expect(host.calls).toHaveLength(1)
    await checkForUpdate({ ...options, force: true })
    expect(host.calls).toHaveLength(2)
  })

  it('does not cache a failed answer', async () => {
    resetUpdateCheckCache()
    const failing = fakeFetch({})
    await checkForUpdate({ installed: '1.0.7', fetch: failing.fetch })
    const answers = fakeFetch({ 'https://registry.npmjs.org': '1.0.8' })
    const status = await checkForUpdate({ installed: '1.0.7', fetch: answers.fetch })
    expect(status.latest).toBe('1.0.8')
  })
})

describe('update/check endpoint', () => {
  it('forwards force to the injected check and returns its answer', async () => {
    const seen: boolean[] = []
    const handler = createWorkbenchHandler({
      provider: 'threevideo', outputsDir: '/tmp/outputs',
      store: {} as never, registry: {} as never, runner: {} as never, renders: {} as never,
      updateStatus: async (force) => {
        seen.push(force)
        return {
          package: 'dsh-image-video', installed: '1.0.7', latest: '1.0.8', newer: true,
          checkedAt: '2026-11-28T00:00:00.000Z', notesUrl: UPDATE_NOTES_URL,
        }
      },
    })
    const result = await handler('update/check', { force: true }, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    expect(seen).toEqual([true])
    if (result.ok) expect(result.value).toMatchObject({ latest: '1.0.8', newer: true })
  })
})
