/**
 * 存储写路径的内存与写放大护栏（宿主 OOM 修复）。
 *
 * 事故现场：生成剧本时几百次 create/update 逐次全量写盘，客户端收尾补全又对每张分镜表
 * 并发 `storyboards/save`；旧实现每次 save 都在入队前序列化一份整文档字符串并持有在
 * promise 链上，宿主 4 GB 堆在约 200 秒内被打满（FATAL ERROR: JavaScript heap out of memory）。
 *
 * 钉住三件事：
 * ① 并发 save 合并为「最多一次在途写 + 一次尾写」，且所有改动最终都落盘；
 * ② `batch()` 把 N 次写折叠为 1 次，且批内异常也会保留已改内容再抛出；
 * ③ 落盘文件仍是可解析 JSON，`.bak` 镜像最新成功状态（硬链接 / 复制回退均可用）。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { WorkbenchStore } from '../src/workbench/store.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })

async function temp(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-save-batch-'))
  dirs.push(directory)
  return directory
}

describe('store write batching / coalescing', () => {
  it('coalesces concurrent saves into at most an in-flight write plus one trailing write', async () => {
    const directory = await temp()
    const store = new WorkbenchStore({ directory })
    const before = store.writeCount
    const count = 40
    await Promise.all(Array.from({ length: count }, (_, index) => store.createProject(`并发项目 ${index}`)))
    // 旧实现是 40 次逐份全量写盘；合并后最多 1 次在途 + 1 次尾写
    expect(store.writeCount - before).toBeGreaterThanOrEqual(1)
    expect(store.writeCount - before).toBeLessThanOrEqual(2)
    const reopened = new WorkbenchStore({ directory })
    expect((await reopened.listProjects()).length).toBe(count)
  })

  it('collapses a batch of mutations into a single disk write', async () => {
    const directory = await temp()
    const store = new WorkbenchStore({ directory })
    const before = store.writeCount
    const count = 30
    await store.batch(async () => {
      for (let index = 0; index < count; index += 1) {
        await store.createProject(`批内项目 ${index}`)
      }
    })
    expect(store.writeCount - before).toBe(1)
    const reopened = new WorkbenchStore({ directory })
    expect((await reopened.listProjects()).length).toBe(count)
    // 落盘内容仍可解析，且 .bak 镜像最新成功状态
    const raw = await readFile(join(directory, 'workbench.json'), 'utf8')
    expect(JSON.parse(raw).projects).toHaveLength(count)
    const backup = await readFile(join(directory, 'workbench.json.bak'), 'utf8')
    expect(JSON.parse(backup).projects).toHaveLength(count)
  })

  it('flushes partial batch work before rethrowing the original error', async () => {
    const directory = await temp()
    const store = new WorkbenchStore({ directory })
    const before = store.writeCount
    await expect(store.batch(async () => {
      await store.createProject('先成功的一集')
      await store.createProject('再成功的一集')
      throw new Error('中途失败')
    })).rejects.toThrow('中途失败')
    expect(store.writeCount - before).toBe(1)
    const reopened = new WorkbenchStore({ directory })
    expect((await reopened.listProjects()).map(project => project.name).sort()).toEqual(['先成功的一集', '再成功的一集'])
  })

  it('skips disk writes when a save carries no change', async () => {
    const directory = await temp()
    const store = new WorkbenchStore({ directory })
    await store.createProject('只保存一次')
    const before = store.writeCount
    await store.batch(async () => {
      // 只读，不产生改动 → 不应触发落盘
    })
    expect(store.writeCount).toBe(before)
  })
})
