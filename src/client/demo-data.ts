/**
 * 首次启动自动加载的演示数据（demo seed）。
 *
 * 这里放的是**内容**而不是 UI 文案：剧本、镜头提示词、时间轴字幕都按一支真实短片来写，
 * 所以不进 `locales.ts`，也没有中英两套。外壳提示才需要国际化。
 *
 * 设计取舍：
 * - 演示数据经现有 RPC 落库，和用户手动创建的记录完全同构——可编辑、可导出、可生成、
 *   刷新后还在。不做"只读展示层"：看起来像真的却什么都点不动，反而砸招牌。
 * - 不写死模型 id。宿主的健康检查才会下发当前可用模型，写死会让用户点「生成」直接报错。
 * - 素材路径留空，镜头处于「已规划、待生成」状态；这正好把用户引到生成按钮上，
 *   也是产品真实支持的 planned 状态，不伪造不存在的产物文件。
 */

import { newWorkbenchId, type MotionKeyframe, type ProjectRecord, type ResourceKind } from '../workbench/records.ts'
import { WORKFLOW_TEMPLATES } from '../workbench/workflow.ts'
import type { MotionCard, RoleCard, VoiceCard } from './workbench-store.ts'
import type { WorkbenchApi } from './api.ts'

/** 只加载一次的标记。`tests/setup-dom.ts` 不自动清它，用例要显式清。 */
export const DEMO_STORAGE_KEY = 'image-video:demo-seeded'

export const DEMO_PROJECT_NAME = 'DEMO · 霓虹雨夜'
export const DEMO_EPISODE_TITLE = '第 1 集 · 雨夜回眸'
export const DEMO_WORKFLOW_NAME = 'DEMO · 剧本到成片生产线'
export const DEMO_TIMELINE_NAME = 'DEMO · 霓虹雨夜 30s'

/**
 * 演示剧本：三段式结构，每一场都给出画面、动作与情绪，
 * 让「剧本 → 分段 → 分镜」这条链路一眼能看懂。
 */
export const DEMO_SCRIPT = `《霓虹雨夜》概念短片 · 30 秒

场一 · 建立（0–10s）
雨后的城市像一块被擦亮的黑镜。青紫霓虹在高楼之间流动，信号灯由红转绿。镜头贴着湿漉漉的柏油路面缓缓抬起，倒影里先出现一双黑色长靴，再露出整条空街。空气里有细密的雨丝。

场二 · 回眸（10–20s）
小雨撑着黑伞站在路口。雨丝斜穿过灯牌的青与紫，在她脸侧划出两道流动的光。身后传来脚步声，她慢慢回过头——伞沿的一颗水珠恰好落进光里，时间像被拉长了半拍。

场三 · 雨停（20–30s）
雨停了。伞收拢，霓虹的倒影在她脚边一点点散开。她抬头看向楼与楼之间那道窄窄的天空。画面右下角浮出片名：霓虹雨夜。`

/** 一条演示资源（资源库 / 集级引用共用）。 */
interface DemoResourceSpec {
  readonly kind: ResourceKind
  readonly name: string
  readonly note: string
  readonly folder: string
  readonly keyframes?: readonly MotionKeyframe[]
}

/** 一条演示镜头。 */
interface DemoShotSpec {
  readonly imagePrompt: string
  readonly videoPrompt: string
  readonly durationSec: number
  /** 引用哪几条资源的 key（对应 DEMO_RESOURCES 下标）。 */
  readonly uses: readonly number[]
}

/** 一条演示分段：一段提示词 + 一组镜头。 */
interface DemoSegmentSpec {
  readonly promptText: string
  readonly durationSec: number
  readonly shots: readonly DemoShotSpec[]
}

/**
 * 资源库样例。特意覆盖 role / scene / prop / style / motion-track 五类，
 * 展示资源库的分文件夹管理与「轨迹资源带关键帧」这条独特能力。
 */
const DEMO_RESOURCES: readonly DemoResourceSpec[] = [
  {
    kind: 'role', name: '小雨', folder: '角色',
    note: '主角，二十多岁，短发，米色风衣。眼神克制；回眸是本片的情绪锚点。多镜生成时请保持同一套五官与发型。',
  },
  {
    kind: 'scene', name: '雨夜霓虹街口', folder: '场景',
    note: '雨后城市路口，湿柏油强反射，青紫霓虹灯牌，窄楼夹出一线天空。全片主场景。',
  },
  {
    kind: 'prop', name: '黑伞', folder: '道具',
    note: '哑光黑色长柄伞，伞沿挂水珠。第二场的关键道具，回眸时水珠落进光里。',
  },
  {
    kind: 'style', name: '冷调霓虹电影感', folder: '风格',
    note: '35mm 变形宽银幕，浅景深，体积雨丝，青紫高对比，轻胶片颗粒。全片统一色调。',
  },
  {
    kind: 'motion-track', name: '缓慢推镜', folder: '运镜',
    note: '低机位起，缓慢上摇并推进，收在主体面部。对应第二场的回眸镜头。',
    keyframes: [
      { tMs: 0, x: 0.5, y: 0.82, scale: 1 },
      { tMs: 2500, x: 0.5, y: 0.6, scale: 1.12 },
      { tMs: 5000, x: 0.52, y: 0.48, scale: 1.28 },
    ],
  },
]

/** 两条画面提示词：中文叙事 + 英文影视术语，贴近真实 AI 绘图工作流。 */
const DEMO_SEGMENTS: readonly DemoSegmentSpec[] = [
  {
    promptText: '【场一 · 建立】雨夜城市空镜，湿柏油倒映青紫霓虹，镜头贴地缓缓上摇，空无一人',
    durationSec: 10,
    shots: [
      {
        durationSec: 5,
        imagePrompt: '雨夜城市街口空镜，湿漉漉的柏油路面倒映青紫色霓虹，低机位贴地视角，远处信号灯由红转绿，35mm 变形宽银幕，体积雨丝，浅景深，电影级高对比，轻胶片颗粒 --ar 16:9',
        videoPrompt: '镜头从柏油路面的霓虹倒影缓缓上摇，雨丝斜落，倒影随雨点轻微涟漪，远处车灯流过，24fps 电影感运动',
        uses: [1, 3],
      },
      {
        durationSec: 5,
        imagePrompt: '空荡的雨夜街道，一双黑色长靴走入画面下沿，霓虹灯牌在积水里拉出长条倒影，冷青与洋红双色照明，浅景深，35mm 电影感 --ar 16:9',
        videoPrompt: '长靴踩过积水向前两步，水花轻溅，镜头保持低机位不动，霓虹倒影被脚步切开又合拢',
        uses: [1, 3],
      },
    ],
  },
  {
    promptText: '【场二 · 回眸】小雨撑黑伞站在路口，雨丝穿过灯牌的光，听见脚步声后缓缓回眸',
    durationSec: 10,
    shots: [
      {
        durationSec: 5,
        imagePrompt: '年轻女性小雨撑黑色长柄伞站在雨夜路口，短发米色风衣，青紫霓虹灯牌从两侧打光，雨丝斜穿过光束，伞沿挂着水珠，中近景，浅景深，电影感 --ar 16:9',
        videoPrompt: '镜头缓慢推近，雨丝从画面左侧斜落，霓虹光在脸上流动，主体保持静止，只有伞面被风吹得微动',
        uses: [0, 1, 2, 3, 4],
      },
      {
        durationSec: 5,
        imagePrompt: '小雨回眸的瞬间特写，伞沿一颗水珠正落进霓虹光里，眼神克制，背景灯牌虚化成青紫光斑，85mm 浅景深，电影级眼神光 --ar 16:9',
        videoPrompt: '回眸动作慢半拍完成，水珠沿伞沿坠落并定格在光中，镜头极缓推近，背景光斑轻微散焦',
        uses: [0, 2, 3, 4],
      },
    ],
  },
  {
    promptText: '【场三 · 雨停】雨停，黑伞收拢，霓虹倒影在脚边散开，片名浮出',
    durationSec: 10,
    shots: [
      {
        durationSec: 5,
        imagePrompt: '雨停后的街口，小雨收拢黑伞，积水中的霓虹倒影正慢慢散开，楼与楼之间露出一线夜空，冷调收尾画面，宽银幕构图 --ar 16:9',
        videoPrompt: '伞缓缓收拢，水面倒影由清晰转为涟漪散开，镜头轻微上抬露出天空，节奏放缓',
        uses: [0, 1, 2, 3],
      },
      {
        durationSec: 5,
        imagePrompt: '雨夜街口远景，主体背对镜头走向街道深处，画面右下角留出片名空间，青紫霓虹渐暗，电影片尾质感 --ar 16:9',
        videoPrompt: '主体向远处走去，身形逐渐融入霓虹，画面缓慢淡出，右下角浮出片名字幕',
        uses: [1, 3],
      },
    ],
  },
]

/** 时间轴字幕：三场旁白，与时间轴视频轨一一对应。 */
const DEMO_SUBTITLES: readonly string[] = [
  '雨停之后，城市才露出它的倒影。',
  '她回过头，像接住一句迟到的告别。',
  '霓虹散开，雨也就停了。',
]

/** 生成好的演示数据 id，供 UI 之后定位与清理。 */
export interface DemoRecordIds {
  readonly projectId: string
  readonly episodeId: string
  readonly workflowId: string
  readonly timelineId: string
  readonly resourceIds: readonly string[]
}

/** 读演示标记；存储被禁用时按「已处理」处理，避免每次启动都重试。 */
export function hasDemoBeenSeeded(): boolean {
  try {
    return localStorage.getItem(DEMO_STORAGE_KEY) === '1'
  } catch {
    return true
  }
}

/** 写演示标记，失败不抛（无痕模式只是会重复提示，不影响功能）。 */
export function markDemoSeeded(): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, '1')
  } catch {
    // 无痕模式忽略
  }
}

/** 清演示标记，供「重新载入演示」使用。 */
export function clearDemoSeeded(): void {
  try {
    localStorage.removeItem(DEMO_STORAGE_KEY)
  } catch {
    // 无痕模式忽略
  }
}

/**
 * 把演示数据逐条写进宿主仓储。
 *
 * 不使用 `episodes/import`：那条链路虽然能一次导入整集，但演示更需要每一步都拿到真实 id，
 * 也更容易在失败时定位是哪一步出了问题。
 *
 * @param api - 已连接的工作台 API。
 * @returns 新生成的记录 id。
 * @throws 任一步失败时向上抛，由调用方决定提示方式；已建的项目会尽力回滚，不留空壳。
 */
export async function seedDemo(api: WorkbenchApi): Promise<DemoRecordIds> {
  const project = await api.createProject(DEMO_PROJECT_NAME)
  try {
    return await seedDemoInto(api, project)
  } catch (error) {
    // 半截项目比没有更糟：用户看到一堆空壳，刷新后又被标记挡住不再重试。
    // 回滚失败也不吞原始错误——界面要把真正的失败原因报给用户。
    try { await api.removeProject(project.id) } catch { /* 保留原错误 */ }
    throw error
  }
}

/** 往已建好的项目里填演示内容；失败交给 {@link seedDemo} 回滚。 */
async function seedDemoInto(api: WorkbenchApi, project: ProjectRecord): Promise<DemoRecordIds> {
  const resourceIds: string[] = []
  for (const spec of DEMO_RESOURCES) {
    const created = await api.createResource({
      projectId: project.id,
      kind: spec.kind,
      name: spec.name,
      note: spec.note,
      folder: spec.folder,
      ...spec.keyframes === undefined ? {} : { keyframes: spec.keyframes },
    })
    resourceIds.push(created.id)
  }

  const episode = await api.createEpisode(project.id, { title: DEMO_EPISODE_TITLE })
  await api.updateEpisode(episode.id, { script: { text: DEMO_SCRIPT } })

  // 集级引用：五条资源全部挂上，界面「集 · 资源引用」区直接有内容可看。
  for (const [index, resourceId] of resourceIds.entries()) {
    await api.episodeResources(episode.id, 'add', {
      resourceId,
      category: DEMO_RESOURCES[index]!.kind,
      order: index + 1,
    })
  }

  for (const spec of DEMO_SEGMENTS) {
    const segment = await api.createSegment(episode.id, {
      promptText: spec.promptText,
      durationSec: spec.durationSec,
      refs: spec.shots[0]!.uses.map((resourceIndex, order) => ({
        kind: 'resource' as const,
        id: resourceIds[resourceIndex]!,
        order: order + 1,
      })),
    })
    await api.saveStoryboard({
      segmentId: segment.id,
      shots: spec.shots.map((shot, shotIndex) => ({
        id: newWorkbenchId('shot'),
        order: shotIndex + 1,
        durationSec: shot.durationSec,
        imagePrompt: shot.imagePrompt,
        videoPrompt: shot.videoPrompt,
        refs: shot.uses.map((resourceIndex, order) => ({
          kind: 'resource' as const,
          id: resourceIds[resourceIndex]!,
          order: order + 1,
        })),
      })),
    })
  }

  // 工作流：拿内置「文案 → 分镜 → 首帧 → 视频 → 预览」六节点模板实例化，
  // 再把示例参数换成这部短片自己的内容，保证图一打开就能读、能跑。
  const template = WORKFLOW_TEMPLATES.find(candidate => candidate.id === 'copy-to-video')
    ?? WORKFLOW_TEMPLATES[0]!
  const workflowId = newWorkbenchId('wfl')
  const workflow = await api.saveWorkflow({
    id: workflowId,
    projectId: project.id,
    name: DEMO_WORKFLOW_NAME,
    nodes: template.nodes.map((node, index) => ({
      id: `${workflowId}-${index}`,
      kind: node.kind,
      position: { x: (index % 3) * 260, y: Math.floor(index / 3) * 190 },
      params: {
        ...node.params ?? {},
        ...DEMO_WORKFLOW_PARAMS[node.kind] ?? {},
      },
    })),
    edges: template.edges.map(([from, to]) => ({
      id: `${workflowId}-${from}-${to}`,
      source: `${workflowId}-${from}`,
      target: `${workflowId}-${to}`,
    })),
  })

  // 时间轴：视频 / 音频 / 字幕三轨齐全，带淡入淡出、跨段转场与字幕样式。
  // 宿主的规范化会拒绝没有 assetPath 的视频/音频片段（"needs an assetPath"），
  // 所以媒体片段只引用 outputs 里确实存在的产物；本机还没有产物时留空轨道，
  // 不编造路径——用户生成完素材后自己把片段拖进来就能用。
  const outputs = await api.listOutputs().catch(() => [])
  const videoPaths = outputs.filter(output => output.kind === 'video').map(output => output.path)
  const audioPaths = outputs.filter(output => output.kind === 'audio').map(output => output.path)
  const timeline = await api.saveTimeline({
    projectId: project.id,
    name: DEMO_TIMELINE_NAME,
    frameRate: 24,
    burnSubtitles: true,
    exportFormat: { width: 1920, height: 1080, frameRate: 24 },
    tracks: [
      {
        id: 'v1', kind: 'video',
        clips: videoPaths.length === 0 ? [] : DEMO_SUBTITLES.map((_, index) => ({
          id: `demo-video-${index + 1}`,
          assetPath: videoPaths[index % videoPaths.length]!,
          startMs: index * 10_000,
          durationMs: 10_000,
          fade: index === 0 ? 500 : undefined,
          ...index > 0 ? { transition: 'fade' as const, transitionDurationMs: 500 } : {},
        })),
      },
      {
        id: 'a1', kind: 'audio', fadeMs: 600, crossfadeMs: 400, duckingDb: -12,
        clips: audioPaths.length === 0 ? [] : [{
          id: 'demo-audio-1', assetPath: audioPaths[0]!, startMs: 0, durationMs: 30_000,
        }],
      },
      {
        id: 's1', kind: 'subtitle', language: 'zh',
        clips: DEMO_SUBTITLES.map((text, index) => ({
          id: `demo-sub-${index + 1}`,
          text,
          startMs: index * 10_000 + 800,
          durationMs: 8_400,
          style: { fontSize: 42, color: '#ffffff', position: 'bottom' },
        })),
      },
    ],
  })

  return {
    projectId: project.id,
    episodeId: episode.id,
    workflowId: workflow.id,
    timelineId: timeline.id,
    resourceIds,
  }
}

/** 把模板节点参数换成演示短片自己的内容；没列的节点沿用模板默认值。 */
const DEMO_WORKFLOW_PARAMS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'creative-input': {
    brief: '30 秒概念短片《霓虹雨夜》：雨夜空镜、撑伞回眸、雨停收尾。冷调霓虹，电影感。',
  },
  'script': {
    text: '镜头一：雨夜街口空镜，霓虹倒影；镜头二：小雨撑伞回眸，水珠落进光里；镜头三：雨停，伞收拢，片名浮出。',
  },
  'storyboard': { shots: 6, note: '3 段 × 2 镜，每镜 5 秒，冷调霓虹' },
  'image-generate': {
    prompt: '雨夜霓虹街口，小雨撑黑伞回眸，青紫双色光，湿柏油倒影，35mm 变形宽银幕，浅景深，电影感',
  },
  'video-generate': {
    prompt: '镜头缓慢推近，雨丝斜落，霓虹光流动，回眸慢半拍，电影感 24fps',
    duration: 5,
    compare: false,
  },
  'preview': {},
}

/**
 * 剧本页「素材提取 / 音色 / 轨迹」三个分区的演示卡片。
 * 这些是 UI 草稿（按集隔离），由调用方在 seed 后写进 workbench-store。
 */
export function buildDemoRoleCards(): readonly RoleCard[] {
  return [{
    id: newWorkbenchId('role'),
    name: '小雨',
    prompt: '小雨，二十多岁，短发，米色风衣，雨夜霓虹街头，中近景，浅景深，电影感',
    defaultPrompt: '短发，米色风衣，眼神克制，五官在全部镜头保持一致',
    imageModel: '', skillId: '', skillIds: [], size: '', style: '', pose: '', lens: '',
    styleNote: '冷调霓虹，青紫双色打光',
    cropEnabled: false,
  }]
}

export function buildDemoVoiceCards(): readonly VoiceCard[] {
  return [{
    id: newWorkbenchId('voice'),
    name: '小雨（旁白）',
    prompt: '年轻女声，气声偏多，语速偏慢，克制而带一点怅然；适合雨夜独白',
    voiceId: '',
    speed: 0.92,
    pitch: 1,
    emotion: '平静',
  }]
}

export function buildDemoMotionCards(): readonly MotionCard[] {
  return [
    {
      id: newWorkbenchId('motion'),
      name: '缓慢推镜',
      note: '低机位起，缓慢上摇并推进，收在主体面部；用于第二场回眸',
      preset: 'push',
      keyframes: [
        { tMs: 0, x: 0.5, y: 0.82, scale: 1 },
        { tMs: 2500, x: 0.5, y: 0.6, scale: 1.12 },
        { tMs: 5000, x: 0.52, y: 0.48, scale: 1.28 },
      ],
    },
    {
      id: newWorkbenchId('motion'),
      name: '上摇建立',
      note: '贴着湿柏油路面起，缓慢上摇露出整条空街；用于第一场建立镜头',
      preset: 'tiltUp',
      keyframes: [
        { tMs: 0, x: 0.5, y: 0.9, scale: 1 },
        { tMs: 2500, x: 0.5, y: 0.62, scale: 1 },
        { tMs: 5000, x: 0.5, y: 0.35, scale: 1 },
      ],
    },
  ]
}

/** 供「快速创作」页的提示词输入框预填，让用户一眼看到可以直接改着玩。 */
export const DEMO_QUICK_PROMPT = '雨夜霓虹街头，撑黑伞的女孩回眸，青紫双色光，湿柏油倒影，电影感'
