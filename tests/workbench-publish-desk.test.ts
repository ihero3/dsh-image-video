import { describe, expect, it } from 'vitest'
import {
  applyStepResult, buildPublishBatch, buildPublishPlan, canAutoPublish, canonicalJson, checkPlatformLimits,
  applyPublishApproval, applyPublishPost, classifyPublishFailure, COMPLIANCE_LEXICON_VERSION,
  complianceScan, computePublishRunProgress, createPublishRecord, DEFAULT_COMPLIANCE_LEXICON, defaultCoverTimes,
  exportPublishRecords, findDuplicatePublishRecord, fingerprintTimeline, fnv1a64Hex,
  isStepRerunnable, normalizeBatchTargets, normalizeExits, platformReadinessCard, publishCopyText,
  publishDedupeKey, publishRetryDelayMs, resolvePlatformDraft, shouldRetryPublishFailure,
  splitDraftTags, stepRequiresOverwriteNotice,
  validatePublishBatch, validatePublishPlan,
} from '../src/workbench/publish-desk.ts'
import { buildPublishMeta, PUBLISH_PLATFORMS, resolvePlatform } from '../src/workbench/publish-spec.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

const timeline: Pick<TimelineRecord, 'id' | 'projectId' | 'name' | 'frameRate' | 'tracks' | 'exportFormat' | 'burnSubtitles' | 'burnLanguage' | 'normalizeLoudness'> = {
  id: 'tl-1', projectId: 'pj-1', name: '霓虹雨夜-成片', frameRate: 30,
  tracks: [{ kind: 'video', clips: [{ id: 'c1', assetPath: 'outputs/a.mp4', startMs: 0, durationMs: 5000 }] }],
  exportFormat: { width: 1080, height: 1920, frameRate: 30 },
  burnSubtitles: false,
}

function plan(overrides: Partial<Parameters<typeof buildPublishPlan>[0]['draft']> = {}) {
  return buildPublishPlan({
    recordId: 'pub-1', timeline, durationMs: 5000, estimatedBytes: 8 * 1024 * 1024,
    nowIso: '2026-12-28T10:00:00.000Z',
    draft: { platform: 'douyin', title: '雨夜', description: '一段描述', tags: '#雨夜 赛博', ...overrides },
  })
}

describe('publish-desk 域层（P2-5.1a）', () => {
  it('canonicalJson 与指纹稳定：键序与 undefined 不影响结果，内容改动会变', () => {
    expect(canonicalJson({ b: 1, a: undefined, c: { z: 2, a: 3 } }))
      .toBe('{"b":1,"c":{"a":3,"z":2}}')
    expect(fnv1a64Hex('hello')).toMatch(/^[0-9a-f]{16}$/u)
    expect(fingerprintTimeline(timeline)).toBe(fingerprintTimeline({ ...timeline, updatedAt: 'later', name: '改名' } as never))
    expect(fingerprintTimeline(timeline)).not.toBe(fingerprintTimeline({ ...timeline, burnSubtitles: true }))
  })

  it('buildPublishPlan 生成不可变快照与幂等键，未知平台不抛错而产出阻断', () => {
    const first = plan()
    expect(first.copy).toEqual({ title: '雨夜', description: '一段描述', tags: ['雨夜', '赛博'] })
    expect(first.platformRev).toBe('2026-12-28')
    expect(first.dedupeKey).toBe(publishDedupeKey({
      timelineId: first.timelineId, timelineFingerprint: first.timelineFingerprint,
      platform: first.platform, specFingerprint: first.specFingerprint,
    }))
    expect(buildPublishPlan({
      recordId: 'pub-1', timeline, durationMs: 5000, nowIso: first.createdAt,
      draft: { platform: 'douyin', title: '雨夜', description: '一段描述', tags: '#雨夜 赛博' },
    }).dedupeKey).toBe(first.dedupeKey)

    const unknown = buildPublishPlan({
      recordId: 'pub-2', timeline, durationMs: 5000, draft: { platform: 'unknown' },
    })
    expect(unknown.preset).toBeUndefined()
    expect(validatePublishPlan(unknown).blocked.map(check => check.code)).toContain('unknown-platform')
    expect(validatePublishPlan(unknown).blocked.find(check => check.code === 'unknown-platform')?.message)
      .toBe('发布平台未选或未知，先在发布配置中选一个发布平台')
    expect(splitDraftTags(' #a，b  c #a ')).toEqual(['a', 'b', 'c'])
    expect(normalizeExits(undefined)).toEqual(['local'])
    expect(normalizeExits(['cloud-library', 'cloud-library'])).toEqual(['cloud-library'])
    expect(defaultCoverTimes(4000)).toEqual([500, 1000, 2000, 3000])
    expect(defaultCoverTimes(0)).toEqual([0])
  })

  it('四档检查：阻断 / 平台硬约束 / 建议 / 审片软闸门', () => {
    const base = plan({ exits: ['local', 'cloud-library', 'review-link'], plannedAt: '2026-12-28T10:30:00.000Z' })
    const result = validatePublishPlan(base, {
      hasVideoClips: true, ffmpegAvailable: true,
      cloudReady: false, cloudReason: '未登录云端',
      reviewShareCount: 10, pendingReviewNotes: 3, reviewNotesSyncedAt: '2026-12-28T09:00:00Z',
      preflightMessages: ['质检：发现 1 处黑屏'],
      nowIso: '2026-12-28T10:00:00.000Z',
    })
    expect(result.canRun).toBe(false)
    expect(result.blocked.map(check => check.code)).toEqual(['cloud-not-ready', 'review-share-limit'])
    expect(result.checks.some(check => check.tier === 'suggestion' && check.code === 'preflight')).toBe(true)
    expect(result.checks.some(check => check.tier === 'review-gate' && check.code === 'review-notes-pending')).toBe(true)

    const ok = validatePublishPlan(plan(), { hasVideoClips: true, ffmpegAvailable: true })
    expect(ok.canRun).toBe(true)
  })

  it('平台硬约束：时长/体积/帧率/话题命中，分辨率偏低只给建议', () => {
    const p = plan({ title: 'x'.repeat(60), tags: 't1 t2 t3 t4 t5 t6' })
    const hits = checkPlatformLimits(p, {
      actualDurationMs: 20 * 60 * 1000,
      actualBytes: 5000 * 1024 * 1024,
      actualFrameRate: 15,
      actualWidth: 720, actualHeight: 1280,
    })
    expect(hits.filter(check => check.tier === 'limit').map(check => check.code)).toEqual([
      'duration-exceeded', 'file-too-large', 'fps-too-low', 'tags-exceeded',
    ])
    expect(hits.filter(check => check.tier === 'suggestion').map(check => check.code)).toEqual(['resolution-below-recommended'])
    expect(validatePublishPlan(p).checks.some(check => check.code === 'copy-title')).toBe(true)
  })

  it('分辨率检查区分横竖屏：1920×1080 对视频号提示画幅不同而非「低于」', () => {
    const channels = plan({ platform: 'channels' })
    const rotated = checkPlatformLimits(channels, { actualWidth: 1920, actualHeight: 1080 })
    expect(rotated.map(check => check.code)).toEqual(['resolution-orientation-mismatch'])
    expect(rotated[0]?.message).toContain('横屏')
    expect(rotated[0]?.message).toContain('竖屏')
    expect(rotated[0]?.message).not.toContain('低于')
    expect(checkPlatformLimits(channels, { actualWidth: 1080, actualHeight: 1920 })).toEqual([])
    const bilibili = plan({ platform: 'bilibili' })
    expect(checkPlatformLimits(bilibili, { actualWidth: 1920, actualHeight: 1080 })).toEqual([])
    expect(checkPlatformLimits(bilibili, { actualWidth: 1280, actualHeight: 720 })
      .map(check => check.code)).toEqual(['resolution-below-recommended'])
  })

  it('就绪卡与交接文案如实反映字段状态与平台上限', () => {
    const preset = resolvePlatform('douyin')
    const meta = buildPublishMeta({ platform: preset, title: '雨夜', tags: ['雨夜'] })
    const card = platformReadinessCard(preset, meta)
    expect(card.studioUrl).toBe('https://creator.douyin.com')
    expect(card.fields.find(field => field.key === 'title')?.filled).toBe(true)
    expect(card.fields.find(field => field.key === 'description')?.filled).toBe(false)
    expect(card.limits.join(' ')).toContain('1080×1920')
    expect(publishCopyText({ title: '雨夜', description: '描述', tags: ['雨夜', '赛博'] }))
      .toBe('雨夜\n描述\n#雨夜 #赛博')
    expect(resolvePlatform('xiaohongshu').assistPolicy).toBe('confirm-to-publish')
    expect(resolvePlatform('generic').studioUrl).toBeUndefined()
    expect(PUBLISH_PLATFORMS.length).toBe(6)
  })

  it('步骤结果独立落账、幂等且按失败优先重算状态', () => {
    const record = createPublishRecord(plan({ exits: ['local', 'ready-package'] }))
    expect(record.status).toBe('draft')
    const running = applyStepResult(record, 'render', { status: 'running' })
    expect(running.status).toBe('running')
    const failed = applyStepResult(running, 'package', { status: 'failed', error: '文件缺失' })
    expect(failed.status).toBe('failed')
    expect(failed.steps.find(step => step.key === 'render')?.status).toBe('running')
    const done = applyStepResult(failed, 'render', { status: 'succeeded', at: '2026-12-28T10:00:01.000Z' })
    expect(done.status).toBe('failed')
    const retried = applyStepResult(done, 'package', { status: 'succeeded', at: '2026-12-28T10:00:02.000Z' })
    expect(retried.status).toBe('succeeded')
    expect(retried.steps).toHaveLength(record.steps.length)
    expect(applyStepResult(retried, 'package', { status: 'succeeded', at: '2026-12-28T10:00:02.000Z' }).steps)
      .toEqual(retried.steps)
  })

  it('canAutoPublish 守卫：授权、平台政策与防重复', () => {
    expect(canAutoPublish('douyin', { mode: 'auto-publish' })).toBe(false)
    expect(canAutoPublish('douyin', { mode: 'auto-publish', authorizedAt: '2026-12-28T10:00:00Z' })).toBe(true)
    expect(canAutoPublish('douyin', { mode: 'auto-publish', authorizedAt: '2026-12-28T10:00:00Z', done: true })).toBe(false)
    expect(canAutoPublish('xiaohongshu', { mode: 'auto-publish', authorizedAt: '2026-12-28T10:00:00Z' })).toBe(true)
    expect(canAutoPublish('generic', { mode: 'auto-publish', authorizedAt: '2026-12-28T10:00:00Z' })).toBe(false)
    expect(canAutoPublish('douyin', { mode: 'prefill-only', authorizedAt: '2026-12-28T10:00:00Z' })).toBe(false)
  })

  it('失败归因、幂等查重与单步重跑判定（P2-5.1b）', () => {
    expect(classifyPublishFailure('cloud', 'UNAUTHORIZED: 未登录')).toBe('auth')
    expect(classifyPublishFailure('cloud', 'MEDIA_TOO_LARGE 413')).toBe('cloud-conflict')
    expect(classifyPublishFailure('cloud', 'fetch failed ECONNREFUSED')).toBe('network')
    expect(classifyPublishFailure('package', 'ENOENT: 成片不存在')).toBe('file')
    expect(classifyPublishFailure('review', '审片上传被拒')).toBe('review')
    expect(classifyPublishFailure('render', '编码失败')).toBe('render')
    expect(classifyPublishFailure('slices', '未知异常')).toBe('unknown')

    const p = plan({ exits: ['local', 'cloud-library'] })
    const older = { ...createPublishRecord(p), createdAt: '2026-12-27T10:00:00.000Z' }
    const newer = { ...createPublishRecord(p), id: 'pub-2', createdAt: '2026-12-28T10:00:00.000Z' }
    expect(findDuplicatePublishRecord([newer, older], p)?.id).toBe('pub-2')
    expect(findDuplicatePublishRecord([older], plan({ platform: 'bilibili' }))).toBeUndefined()

    const running = applyStepResult(older, 'cloud', { status: 'running' })
    expect(isStepRerunnable(running, 'cloud')).toBe(false)
    expect(isStepRerunnable(running, 'slices')).toBe(false) // skipped 不可重跑
    const failed = applyStepResult(running, 'cloud', {
      status: 'failed', error: 'fetch failed', failureReason: 'network',
    })
    expect(isStepRerunnable(failed, 'cloud')).toBe(true)
    expect(stepRequiresOverwriteNotice(older, 'cloud')).toBe(false)
    const withOutput = { ...failed, artifacts: { outputPath: 'outputs/a.mp4' } }
    expect(stepRequiresOverwriteNotice(withOutput, 'render')).toBe(true)
  })

  it('合规小词表只提示可忽略，台账确认单与手动数据可导出（P2-5.3）', () => {
    const scan = complianceScan('全网最低价，绝对不骗你，绝对', ['最', '绝对', '全网最低'], ['全网最低'])
    expect(scan.version).toBe(COMPLIANCE_LEXICON_VERSION)
    expect(scan.hits).toEqual([{ term: '最', at: 2 }, { term: '绝对', at: 6 }])

    const p = plan({ platform: 'douyin', title: '全网最低价', description: '绝对靠谱' })
    const result = validatePublishPlan(p, { complianceLexicon: DEFAULT_COMPLIANCE_LEXICON })
    expect(result.canRun).toBe(true)
    expect(result.checks.filter(check => check.code.startsWith('compliance:')).map(check => check.code))
      .toEqual(['compliance:最', 'compliance:全网最低', 'compliance:绝对'])
    expect(result.checks.find(check => check.code === 'compliance:最')?.suggestion)
      .toBe('命中仅提醒，可判为误报忽略；是否违规以平台审核为准')
    const ignored = validatePublishPlan(p, {
      complianceLexicon: DEFAULT_COMPLIANCE_LEXICON,
      complianceIgnore: ['最', '全网最低', '绝对'],
    })
    expect(ignored.checks.some(check => check.code.startsWith('compliance:'))).toBe(false)

    const base = createPublishRecord(p)
    const withPost = applyPublishPost(base, 'douyin', {
      postUrl: 'https://www.douyin.com/video/1', accountAlias: '主号',
      metrics: { views: 1200, likes: 34, comments: 5, recordedAt: '2026-12-28T10:00:00Z', source: 'manual' },
    })
    expect(withPost.platformPosts?.douyin?.accountAlias).toBe('主号')
    expect(applyPublishPost(withPost, 'bilibili', { accountAlias: 'B站号' }).platformPosts?.douyin?.accountAlias).toBe('主号')
    const withApproval = applyPublishApproval(withPost, {
      reviewer: '张三', confirmedAt: '2026-12-28T10:05:00Z', pendingReviewNotes: 2,
    })
    expect(withApproval.approval?.pendingReviewNotes).toBe(2)

    const json = JSON.parse(exportPublishRecords([withApproval], 'json'))
    expect(json[0].platformPosts.douyin.metrics.views).toBe(1200)
    const csv = exportPublishRecords([withApproval], 'csv')
    expect(csv.split('\r\n')).toHaveLength(2)
    expect(csv).toContain('主号')
    expect(csv).toContain('1200')
    expect(csv).toContain('张三')
    const escaped = exportPublishRecords([{
      ...withApproval, timelineName: '带,逗号与"引号"',
    }], 'csv')
    expect(escaped).toContain('"带,逗号与""引号"""')
  })
})

describe('publish-desk 多平台批次（P2-5.2a）', () => {
  it('母版 + 逐平台覆盖 + 回退母版，各自规格/文案/封面与幂等键独立', () => {
    const master = {
      platform: 'douyin', title: '雨夜母版', description: '母版描述', tags: '科幻 赛博',
      coverAtMs: 500, exits: ['local', 'ready-package'] as const,
      targets: ['douyin', 'bilibili', 'channels', 'unknown-platform', 'douyin'],
      overrides: {
        bilibili: { useMaster: false, title: 'B站专题', coverAtMs: 2200 },
        channels: { useMaster: true, title: '不该生效' },
      },
    }
    expect(normalizeBatchTargets(master.targets, 'douyin')).toEqual(['douyin', 'bilibili', 'channels'])
    expect(normalizeBatchTargets(undefined, 'douyin')).toEqual(['douyin'])

    // 回退母版：useMaster=true 时逐字沿用母版
    expect(resolvePlatformDraft(master, 'channels').title).toBe('雨夜母版')
    expect(resolvePlatformDraft(master, 'bilibili')).toMatchObject({
      platform: 'bilibili', title: 'B站专题', description: '母版描述', tags: '科幻 赛博', coverAtMs: 2200,
    })

    const plans = buildPublishBatch({
      recordId: 'unused', timeline, durationMs: 5000, estimatedBytes: 8 * 1024 * 1024,
      nowIso: '2026-12-28T10:00:00.000Z', draft: master,
    }, (platform, index) => `pub-batch-${index}-${platform}`)
    expect(plans.map(item => item.platform)).toEqual(['douyin', 'bilibili', 'channels'])
    expect(plans.map(item => item.spec.width)).toEqual([1080, 1920, 1080])
    expect(plans.map(item => item.spec.height)).toEqual([1920, 1080, 1920])
    expect(plans[1]!.copy.title).toBe('B站专题')
    expect(plans[1]!.copy.tags).toEqual(['科幻', '赛博'])
    expect(plans[2]!.copy.title).toBe('雨夜母版')
    // 每条记录独立 id 与幂等键，互通不连坐
    expect(new Set(plans.map(item => item.recordId)).size).toBe(3)
    expect(new Set(plans.map(item => item.dedupeKey)).size).toBe(3)

    // 一条平台的封面/字数命中硬约束，不阻断其它平台
    const validation = validatePublishBatch(plans, { hasVideoClips: true, ffmpegAvailable: true })
    expect(validation.rows).toHaveLength(3)
    expect(validation.blockedPlatforms).toEqual([])
    expect(validation.runnable).toHaveLength(3)
    const tooLong = validatePublishBatch(plans.map((item, index) => index === 1
      ? buildPublishPlan({
        recordId: item.recordId, timeline, durationMs: 5000, nowIso: '2026-12-28T10:00:00.000Z',
        draft: { ...master, platform: 'bilibili', title: '标'.repeat(100), targets: ['bilibili'] },
      })
      : item), { hasVideoClips: true, ffmpegAvailable: true })
    expect(tooLong.blockedPlatforms).toEqual([]) // 超限只建议，不阻断
    expect(tooLong.rows[1]!.validation.checks.some(check => check.code === 'copy-title')).toBe(true)
  })
})

describe('publish-desk 有界自动重试（P2-5.2b）', () => {
  it('只重试 cloud/package 的网络类错误，≤2 次且可关', () => {
    expect(publishRetryDelayMs(0)).toBe(2000)
    expect(publishRetryDelayMs(1)).toBe(6000)
    const on = { enabled: true }
    expect(shouldRetryPublishFailure({ step: 'cloud', error: 'fetch failed', attempt: 0, options: on })).toBe(true)
    expect(shouldRetryPublishFailure({ step: 'cloud', error: 'fetch failed', attempt: 1, options: on })).toBe(true)
    expect(shouldRetryPublishFailure({ step: 'cloud', error: 'fetch failed', attempt: 2, options: on })).toBe(false)
    expect(shouldRetryPublishFailure({ step: 'cloud', error: 'fetch failed', attempt: 0, options: { enabled: false } })).toBe(false)
    expect(shouldRetryPublishFailure({ step: 'cloud', error: 'UNAUTHORIZED 未登录', attempt: 0, options: on })).toBe(false)
    expect(shouldRetryPublishFailure({ step: 'package', error: 'ETIMEDOUT', attempt: 0, options: on })).toBe(true)
    // 渲染/审片/切片可能已提交任务，不做盲目自动重来
    expect(shouldRetryPublishFailure({ step: 'render', error: 'fetch failed', attempt: 0, options: on })).toBe(false)
    expect(shouldRetryPublishFailure({ step: 'review', error: 'fetch failed', attempt: 0, options: on })).toBe(false)
    expect(shouldRetryPublishFailure({ step: 'slices', error: 'fetch failed', attempt: 0, options: on })).toBe(false)
  })
})

describe('publish-desk 生成就绪包进度视图（P2-5.8）', () => {
  it('渲染阶段取真实渲染百分比，不误用其它渲染任务的进度', () => {
    const base = createPublishRecord(plan({ exits: ['local', 'ready-package'] }))
    const running = applyStepResult(base, 'render', { status: 'running' })
    expect(computePublishRunProgress({
      record: running, renderId: 'render-1',
      renderJob: { id: 'render-1', percent: 40, status: 'running' },
    })).toMatchObject({ percent: 24, phase: 'render', status: 'running' })
    expect(computePublishRunProgress({
      record: running, renderId: 'render-1',
      renderJob: { id: 'review-1', percent: 99, status: 'running' },
    })?.percent).toBe(0)
    const done = applyStepResult(applyStepResult(running, 'render', { status: 'succeeded' }), 'package', { status: 'succeeded' })
    expect(computePublishRunProgress({ record: done })).toMatchObject({ percent: 100, phase: 'package', status: 'succeeded' })
  })

  it('步骤失败按已走完计，进度条不卡死并保留失败态', () => {
    const base = createPublishRecord(plan({ exits: ['local', 'ready-package'] }))
    const failed = applyStepResult(base, 'render', { status: 'failed', error: 'boom' })
    expect(computePublishRunProgress({ record: failed })).toMatchObject({ percent: 100, phase: 'render', status: 'failed' })
  })
})
