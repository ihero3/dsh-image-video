/**
 * 生成云端技能库 B2 的官方种子数据。
 *
 * 真源是本仓的 `src/workbench/skills.ts`（云端协议已收录 director / reverse / production，共 8 条）
 * 与 `src/workbench/workflow.ts`（内置工作流模板）。用 Node 22 的
 * `--experimental-strip-types` 直接导入 TypeScript，避免手抄正文导致漂移：
 * 逐字一致性由 `tests/skill-seed-parity.test.ts` 再钉一道门禁。
 *
 * 用法：
 *   node --experimental-strip-types scripts/export-skill-library-seed.mjs \
 *     --out ../threerouter-sub2api/backend/cmd/skill-library-seed/seed.generated.json
 *
 * 目标目录必须已存在；不自动建目录，免得路径写错还以为成功了。
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { SkillLibrary } from '../src/workbench/skills.ts'
import { WORKFLOW_TEMPLATES, WORKFLOW_SOURCE_HANDLE, WORKFLOW_TARGET_HANDLE } from '../src/workbench/workflow.ts'

const VERSION = '1.0.0'
const OFFICIAL = 'official'
const BUILTIN = 'builtin'

const { values } = parseArgs({
  options: {
    out: { type: 'string', default: '../threerouter-sub2api/backend/cmd/skill-library-seed/seed.generated.json' },
  },
  strict: true,
})

const temp = await mkdtemp(join(tmpdir(), 'skill-library-seed-'))
const library = new SkillLibrary({ directory: temp })
const allBuiltins = (await library.list()).filter(record => record.builtin)

// 云端种子协议收录 director / reverse / production（见相邻仓 domain.IsSkillKind）。
// 这里保留白名单：以后本仓再加新 kind 时，先确认云端协议，避免整份种子被拒收。
const CLOUD_SKILL_KINDS = ['director', 'reverse', 'production']
const builtins = allBuiltins.filter(record => CLOUD_SKILL_KINDS.includes(record.kind))
const localOnly = allBuiltins.filter(record => !CLOUD_SKILL_KINDS.includes(record.kind))

if (builtins.length !== 8) {
  throw new Error(`云端种子应为 8 条内置技能（director 2 / reverse 5 / production 1），实际 ${builtins.length} 条；请先核对 skills.ts`)
}
if (localOnly.length > 0) {
  console.log(`跳过 ${localOnly.length} 条云端协议未收录的技能：${localOnly.map(record => record.id).join('、')}`)
}

const KIND_LABELS = { director: '导演库', reverse: '逆向库', production: '制作库' }

const definitions = builtins.map(record => ({
  slug: record.id,
  kind: record.kind,
  name: record.name,
  description: record.description,
  prompt: record.prompt,
  version: VERSION,
  visibility: OFFICIAL,
  origin: BUILTIN,
  labels: [KIND_LABELS[record.kind] ?? '技能库', '内置'],
}))

// 典型提示词：本地 `prompts.ts` 是导出预设（尺寸/帧率），不是提示词预设。
// 这里给出两条可直接编辑的最小模板；fields/category 为空时**省略**而不是给 null
// （本地 tryPrompt 遇 fields:null 会拒收整条，见 2026-12-09 B1 踩坑记录）。
const presets = [
  {
    slug: 'prompt-shot-polish',
    name: '镜头描述润色',
    text: '把下面这段镜头描述改写成可直接送生图/生视频模型的提示词：主体、构图、景别、光线、色调各写一句，不要添加原文没有的角色或情节。\n\n原文：{{input}}',
    category: '分镜',
    version: VERSION,
    visibility: OFFICIAL,
    origin: BUILTIN,
    labels: ['分镜', '内置'],
  },
  {
    slug: 'prompt-subtitle-polish',
    name: '字幕文案润色',
    text: '把下面的字幕文案改成适合短视频的短句：每句不超过 18 个字，保留原意与语气，不新增事实。\n\n原文：{{input}}',
    category: '字幕',
    version: VERSION,
    visibility: OFFICIAL,
    origin: BUILTIN,
    labels: ['字幕', '内置'],
  },
]

const templateNames = {
  'copy-to-video': '文案转视频',
  'image-to-video': '图片转视频',
  'reference-remake': '参考视频复刻',
  'quick-image': '快速出图',
  'quick-video': '快速出片',
  storyboard: '分镜流水线',
  'production-line': '生产线',
  cover: '封面图',
}

// 模板节点没有 id/position，直接落地会被 normalizeGraph 拒收（"workflow node needs a non-empty id"）。
// 这里按模板下标补齐稳定的 id 与横向布局，连线换成完整 WorkflowEdge。
const workflows = WORKFLOW_TEMPLATES.map(template => {
  const nodeIds = template.nodes.map((_, index) => `${template.id}-n${index}`)
  return {
    slug: `wf-${template.id}`,
    name: templateNames[template.id] ?? template.id,
    description: `内置工作流模板：${template.id}`,
    nodes: template.nodes.map((node, index) => ({
      id: nodeIds[index],
      kind: node.kind,
      position: { x: index * 260, y: 0 },
      params: node.params ?? {},
    })),
    edges: template.edges.map(([from, to]) => ({
      id: `${nodeIds[from]}->${nodeIds[to]}`,
      source: nodeIds[from],
      target: nodeIds[to],
      sourceHandle: WORKFLOW_SOURCE_HANDLE,
      targetHandle: WORKFLOW_TARGET_HANDLE,
    })),
    version: VERSION,
    visibility: OFFICIAL,
    origin: BUILTIN,
    labels: ['工作流模板', '内置'],
  }
})

const seed = {
  schemaVersion: 1,
  source: 'dsh-image-video',
  version: VERSION,
  definitions,
  presets,
  workflows,
  packs: [
    {
      slug: 'official-starter',
      name: '官方入门包',
      description: `本地内置的 ${definitions.length} 条技能、${presets.length} 条提示词与 ${workflows.length} 个工作流模板，开箱即用。`,
      version: VERSION,
      visibility: OFFICIAL,
      origin: BUILTIN,
      labels: ['官方', '入门'],
      skillSlugs: definitions.map(entry => entry.slug),
      presetSlugs: presets.map(entry => entry.slug),
      workflowSlugs: workflows.map(entry => entry.slug),
    },
  ],
}

const out = resolve(process.cwd(), values.out)
await writeFile(out, `${JSON.stringify(seed, null, 2)}\n`, 'utf8')
console.log(JSON.stringify({
  out,
  counts: {
    definitions: definitions.length,
    presets: presets.length,
    workflows: workflows.length,
    packs: seed.packs.length,
  },
}, null, 2))
