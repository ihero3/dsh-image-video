/**
 * RPC 契约漂移检查（Track A / A71）。
 *
 * `docs/API-SURFACE.md` 是 Track B（同事）对接的唯一依据：新增端点却忘了写进文档，
 * 等于这个能力对同事不存在。这条测试把「rpc.ts 的 case 分支」和「文档」钉在一起。
 *
 * 另外两条**信息级**清单（不 fail，只 console.warn）：
 * - 宿主端点既不在 `api.ts` 的 `call(...)` 集合、也不在 agent 工具里 → 「仅实现、无客户端封装」；
 * - `api.ts` 暴露但 `src/client/` 零调用 → 「仅封装、无 UI 入口」。
 * 这两类正是 D3 / F1 / F2 / F3 这类断链长期隐身的原因：端点写进了文档、封装也齐全，
 * 但中间那层入口被流程变更悄悄拿掉。列出来让它们每次跑测试都浮出水面，而不是等体检报告发现。
 */
import { readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const RPC_SOURCE = join(import.meta.dirname, '..', 'src', 'host', 'rpc.ts')
const API_SOURCE = join(import.meta.dirname, '..', 'src', 'client', 'api.ts')
const CLIENT_DIR = join(import.meta.dirname, '..', 'src', 'client')
const TOOLS_SOURCE = join(import.meta.dirname, '..', 'src', 'tools', 'workbench.ts')
const API_DOC = join(import.meta.dirname, '..', 'docs', 'API-SURFACE.md')
// `docs/` 已从版本库移除（本地保留）：文档不在的克隆里整组跳过，
// 不因缺文件报 ENOENT，也不假装做过漂移检查。
const hasApiDoc = existsSync(API_DOC)

/** 端点字面量：两段，段内允许驼峰 / 数字 / 连字符（F4：`suggestCounts` 曾被旧正则漏掉）。 */
const ENDPOINT_PATTERN = /^ {4}case '([a-z][A-Za-z0-9-]*\/[A-Za-z][A-Za-z0-9-]*)':/gm
/** `call('endpoint')` 形式（含泛型参数）。 */
const CALL_PATTERN = /call(?:<[^>]*>)?\('([a-z][A-Za-z0-9-]*\/[A-Za-z][A-Za-z0-9-]*)'/g

/**
 * N3 逐条复核后确认「有意保留」的孤儿封装：UI 零调用是真的，但不是断链。
 * 只影响信息级清单的措辞（已知 vs 新增），不 fail；新增孤儿仍会单独告警。
 *
 * 分类依据见 docs/功能衔接断链体检报告.md 第十一节「N3 复核」。
 * 若将来某条真的接回了 UI，从本表移除即可（清单会自动少一项）。
 */
const KNOWN_ORPHANS: Readonly<Record<string, string>> = {
  // 明文可逆保留（CHANGELOG:1079「端点/字典/测试保留未删，可逆」）
  replanStoryboard: '重拆本镜：只删界面入口，端点/字典/测试保留可逆',
  generateEpisodes: '分集生成：牵涉宿主核心 generateEpisodesWithAssets 与大量用例，F1 已评估保留',
  // 宿主保留、客户端不再调用，且各有 host 契约测试（报告误判为"流程残留"）
  rewriteMediaPrompt: '提示词改写：被 promptSkill 参数取代，但 host-skill-stack.test.ts 覆盖 + 文档登记，端点保留',
  runPipeline: '一键编排：被两阶段队列取代，但 workbench-pipeline.test.ts 覆盖 + 文档登记，端点保留',
  // 通用 CRUD / 认证 API 面：宿主端点 + host 测试 + API-SURFACE 登记齐全，UI 恰好没接入口
  authProfile: '账号资料刷新：host-auth-connection.test.ts 覆盖，供登录态跟随用',
  authSetEndpoint: '本地模型接口根：host-auth-connection.test.ts 覆盖，供 local provider 用',
  addCloudProjectMember: '云端项目成员：服务端 membership 有实现，插件端成员管理 UI 未接（待产品确认）',
  listSegments: '分段列表：通用读取面，segments/list 端点登记',
  getStoryboard: '单条分镜读取：通用面，storyboards/get 端点登记',
  getSkill: '单条技能读取：通用面，workbench-skills.test.ts 覆盖，skills/get 端点登记',
  removeStoryboard: '分镜删除：通用 CRUD，storyboards/remove 端点登记（待产品确认 UI 入口）',
  removeTimeline: '时间轴删除：通用 CRUD，workbench-rpc-endpoints.test.ts 覆盖',
  removeWorkflow: '工作流删除：通用 CRUD，workbench-rpc-endpoints.test.ts 覆盖',
  reorderEpisodes: '集重排：通用 CRUD，episodes/reorder 端点登记（待产品确认 UI 入口）',
  // 12-02 资源面板精简有意移除 UI，但 store 能力被 package.ts 内部使用，端点不可删
  removeResource: '资源删除：store 能力被 package.ts 导入清理使用，端点 workbench-rpc-endpoints.test.ts 覆盖',
  listResourceUsage: '资源使用记录：store 能力被 package.ts 打包导出使用，resources/usage 端点登记',
  listResourcesWithFolders: '带分类的资源列表：12-02 资源面板精简有意移除 UI，端点保留',
}

function collectClientFiles(dir: string): Promise<string[]> {
  return readdir(dir, { withFileTypes: true }).then(async entries => {
    const files: string[] = []
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) files.push(...await collectClientFiles(full))
      else if (/\.tsx?$/.test(entry.name)) files.push(full)
    }
    return files
  })
}

describe.skipIf(!hasApiDoc)('rpc endpoints are documented (A71 / F4)', () => {
  it('every endpoint implemented in rpc.ts appears in API-SURFACE.md', async () => {
    const source = await readFile(RPC_SOURCE, 'utf8')
    const doc = await readFile(API_DOC, 'utf8')
    // 只取"端点 case"（4 空格缩进 + xx/yy 形式），排除内部 switch
    const endpoints = [...new Set([...source.matchAll(ENDPOINT_PATTERN)].map(match => match[1]!))]
    expect(endpoints.length).toBeGreaterThan(20) // 兜底：正则本身别失效
    // F4：驼峰端点必须进检出集合（旧正则漏掉 episodes/suggestCounts）
    expect(endpoints).toContain('episodes/suggestCounts')
    const missing = endpoints.filter(endpoint => !doc.includes(endpoint))
    expect(missing, `以下端点没写进 docs/API-SURFACE.md：${missing.join('、')}`).toEqual([])
  })

  it('informational: surface endpoints and api methods with no caller', async () => {
    const [rpcSource, apiSource, toolsSource, doc] = await Promise.all([
      readFile(RPC_SOURCE, 'utf8'), readFile(API_SOURCE, 'utf8'),
      readFile(TOOLS_SOURCE, 'utf8'), readFile(API_DOC, 'utf8'),
    ])
    const endpoints = [...new Set([...rpcSource.matchAll(ENDPOINT_PATTERN)].map(match => match[1]!))]
    const called = new Set([...apiSource.matchAll(CALL_PATTERN)].map(match => match[1]!))
    // agent 工具里的端点字符串也视为有调用方（注释 / 提示词 / 预设 id 说明）
    const toolMentions = (endpoint: string): boolean => toolsSource.includes(endpoint)
    const facadeOnly = endpoints.filter(endpoint => !called.has(endpoint) && !toolMentions(endpoint))
    if (facadeOnly.length > 0) {
      console.warn(`[contract-drift] 仅宿主实现、无客户端封装的端点 ${facadeOnly.length} 个：${facadeOnly.join('、')}`)
    }

    // api.ts 暴露的方法，在 src/client（除 api.ts 自身）零调用 → 断链候选
    const ifaceStart = apiSource.indexOf('export interface WorkbenchApi {')
    const ifaceEnd = apiSource.indexOf('\n}', ifaceStart)
    const iface = ifaceStart >= 0 && ifaceEnd > ifaceStart ? apiSource.slice(ifaceStart, ifaceEnd) : ''
    const methods = [...new Set([...iface.matchAll(/^  (\w+):/gm)].map(match => match[1]!))]
    const clientFiles = (await collectClientFiles(CLIENT_DIR)).filter(path => !path.endsWith('api.ts'))
    const clientTexts = await Promise.all(clientFiles.map(path => readFile(path, 'utf8')))
    const clientText = clientTexts.join('\n')
    const uiOrphans = methods.filter(name => !new RegExp(`\\.${name}\\s*\\(`).test(clientText))
    if (uiOrphans.length > 0) {
      // N3 逐条复核（2026-12-22）：以下封装的"UI 零调用"是已知且有意的状态，不是断链。
      // 逐条理由记在 KNOWN_ORPHANS 里（测试源码），避免这份清单变成每次刷屏的噪音——
      // 噪音会淹没真正的新断链（F2 的 suggestEpisodeCounts 就是这样隐身了很久）。
      const known = uiOrphans.filter(name => name in KNOWN_ORPHANS)
      const novel = uiOrphans.filter(name => !(name in KNOWN_ORPHANS))
      if (known.length > 0) {
        console.warn(`[contract-drift] 已知有意保留的孤儿封装 ${known.length} 个（理由见 KNOWN_ORPHANS）：${known.join('、')}`)
      }
      if (novel.length > 0) {
        console.warn(`[contract-drift] ⚠️ 新增孤儿封装 ${novel.length} 个（未复核，可能是断链）：${novel.join('、')}`)
      }
    }

    // 信息级清单：不因孤儿存在而 fail（设计如此的 agent-only / 可逆保留端点本就在此列）。
    // 只钉住扫描机制本身有效：方法集合非空，且文档里登记的端点确实被检出。
    expect(methods.length).toBeGreaterThan(50)
    const documentedEndpoints = endpoints.filter(endpoint => doc.includes(endpoint))
    expect(documentedEndpoints.length).toBe(endpoints.length)
    // 白名单不能写死不存在的方法名：== 接口里仍有的方法子集（防止删方法后白名单陈旧）。
    expect(Object.keys(KNOWN_ORPHANS).every(name => methods.includes(name))).toBe(true)
  })
})
