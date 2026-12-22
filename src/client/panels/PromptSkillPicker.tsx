/**
 * 提示词辅助 skill 选择器：未选择时使用对应媒体类型的默认 skill
 * （图片 prompt-expand，视频 video-prompt-assist），可选内置 prompt skill
 * （来自 DSH skills 服务）或工作台技能库里的 production/云端 skill。
 */
import { useEffect, useState } from 'react'
import type { PromptSkillOption, WorkbenchApi } from '../api.ts'
import type { SkillRecord } from '../../workbench/skills.ts'
import { promptSkillLabel, type WorkbenchLocaleKey } from '../locales.ts'

interface PromptSkillPickerProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  /** 当前选的 skill 名/id；`''` = 该媒体类型的默认 skill。 */
  readonly value: string
  readonly onChange: (skill: string) => void
  readonly disabled?: boolean
  /** 选择器只列该媒体类型的内置 prompt skill；缺省按图片处理。 */
  readonly mediaMode?: 'image' | 'video'
  readonly selectAttrs?: Readonly<Record<string, string>>
}

interface PromptSkillOptions {
  readonly promptSkills: readonly PromptSkillOption[]
  readonly librarySkills: readonly SkillRecord[]
}

const optionsCache = new WeakMap<WorkbenchApi, Promise<PromptSkillOptions>>()

function loadOptions(api: WorkbenchApi): Promise<PromptSkillOptions> {
  const cached = optionsCache.get(api)
  if (cached !== undefined) return cached
  const prompt = typeof api.listPromptSkills === 'function'
    ? api.listPromptSkills().catch(() => [])
    : Promise.resolve([])
  const library = typeof api.listSkills === 'function'
    ? api.listSkills('production', true).catch(() => [])
    : Promise.resolve([])
  const pending = Promise.all([prompt, library])
    .then(([promptSkills, librarySkills]) => ({ promptSkills, librarySkills }))
  optionsCache.set(api, pending)
  pending.catch(() => { optionsCache.delete(api) })
  return pending
}

export function PromptSkillPicker({ api, t, value, onChange, disabled = false, mediaMode = 'image', selectAttrs }: PromptSkillPickerProps) {
  const [options, setOptions] = useState<PromptSkillOptions | undefined>(undefined)

  useEffect(() => {
    let alive = true
    loadOptions(api)
      .then(loaded => { if (alive) setOptions(loaded) })
      .catch(() => { if (alive) setOptions({ promptSkills: [], librarySkills: [] }) })
    return () => { alive = false }
  }, [api])

  const promptSkills = (options?.promptSkills ?? []).filter(skill => skill.mediaMode === mediaMode)
  const librarySkills = options?.librarySkills ?? []
  const known = value === ''
    || promptSkills.some(skill => skill.name === value)
    || librarySkills.some(skill => skill.id === value)

  return (
    <select
      {...selectAttrs}
      className="iv-select iv-select--sm"
      value={value}
      disabled={disabled}
      onChange={event => onChange(event.target.value)}
    >
      <option value="">{t(mediaMode === 'video' ? 'quickVideoSkillDefault' : 'quickSkillDefault')}</option>
      {promptSkills.map(skill => (
        <option key={`prompt-${skill.name}`} value={skill.name} title={skill.description}>
          {promptSkillLabel(skill.name, t)}
        </option>
      ))}
      {librarySkills.map(skill => (
        <option key={`library-${skill.id}`} value={skill.id} title={skill.description}>{skill.name}</option>
      ))}
      {known ? null : <option value={value}>{value}</option>}
    </select>
  )
}
