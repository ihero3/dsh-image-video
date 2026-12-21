#!/usr/bin/env node
/**
 * Publish thin "alias" meta-packages for dsh-image-video.
 *
 * Each alias package has no runtime code of its own: it declares the same
 * `dsh.bundle.patch` (a row named `dsh-image-video`, id `image-video`) and
 * depends on `dsh-image-video` with a caret range. Installing an alias pulls
 * the real plugin; the package name just broadens npm discoverability and
 * keeps up with the main package through the dependency range. The alias's own
 * version is bumped in lockstep with the main package so npm shows a fresh
 * version next to the main one.
 *
 * Usage:
 *   node scripts/publish-aliases.mjs                 # direct publish all aliases (needs a direct-publish token)
 *   node scripts/publish-aliases.mjs --stage         # stage all aliases for a 2FA batch approval
 *   node scripts/publish-aliases.mjs --dry-run       # check registry state only
 *   node scripts/publish-aliases.mjs --emit <dir>    # write packages locally, don't publish
 *   node scripts/publish-aliases.mjs --only dshvideo,video-gen
 *
 * Since 2026, a bypass-2FA granular access token can only stage (`E_STAGE_REQUIRED`).
 * `--stage` uses npm@11.21.3 (npm >= 11.15 is required for `npm stage`) through npx and
 * prints the stage ids; an owner then approves them with 2FA on npmjs.com → Settings →
 * Staged Packages (batch approval covers all of them in one challenge).
 */
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REGISTRY = 'https://registry.npmjs.org'
const OFFICIAL = 'https://www.npmjs.com/package/dsh-image-video'

/**
 * Alternate npm names kept in sync with dsh-image-video.
 *
 * Unscoped names already taken by other publishers are intentionally absent
 * (dsh-video, videogen, dsh-video-gen, dsh-image, dsh-media, dsh-image-generation,
 * dsh-video-editor ...). npm also rejects four near-miss names as "too similar
 * to existing package" (dshvideo → dsh-video, dsh-videogen → dsh-video-gen,
 * dsh-imagevideo / dshimagevideo → dsh-image); those get a scoped twin under
 * the publisher's own `@threerouter` scope instead.
 */
export const ALIAS_PACKAGES = Object.freeze([
  'dsh-image-video-gen',
  'dsh-generate-video',
  'dsh-video-workbench',
  'dsh-media-workbench',
  'dsh-image-video-ai',
  'dsh-video-maker',
  'dsh-videogenerator',
  'image-video',
  'video-gen',
  '@threerouter/dsh-video',
  '@threerouter/videogen',
  '@threerouter/dsh-video-gen',
  '@threerouter/dshvideo',
  '@threerouter/dsh-videogen',
  '@threerouter/dsh-imagevideo',
  '@threerouter/dshimagevideo',
])

const { values: args } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    stage: { type: 'boolean', default: false },
    emit: { type: 'string' },
    only: { type: 'string' },
    registry: { type: 'string', default: REGISTRY },
  },
  allowPositionals: false,
})

const manifest = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
const script = await readFile(join(ROOT, 'cordis.patch.yml'), 'utf8')
const only = args.only === undefined ? undefined : new Set(args.only.split(',').map(value => value.trim()).filter(Boolean))
const aliases = ALIAS_PACKAGES.filter(alias => only === undefined || only.has(alias))

/** Registry metadata for one package name, or `undefined` when the name is free (404). Retries transient failures. */
async function registryPackage(name) {
  let lastError
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(`${args.registry}/${name.replace('/', '%2f')}`, {
        headers: { Accept: 'application/json' },
      })
      if (response.status === 404) return undefined
      if (!response.ok) throw new Error(`registry ${response.status} for ${name}`)
      return await response.json()
    } catch (error) {
      lastError = error
      if (attempt < 4) await new Promise(resolve => setTimeout(resolve, 1_500 * attempt))
    }
  }
  throw lastError
}

function aliasManifest(alias) {
  return {
    name: alias,
    version: manifest.version,
    description: `Alias package for dsh-image-video — ${manifest.description}`,
    type: 'module',
    // No code of its own: the row points at the dependency package, whose host
    // and client halves the loader resolves through the profile dependency closure.
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    files: ['cordis.patch.yml', 'README.md'],
    dependencies: { 'dsh-image-video': `^${manifest.version}` },
    keywords: ['dsh-plugin', 'dsh', 'deepseek-harness', 'dsh-image-video', 'alias'],
    author: manifest.author,
    license: manifest.license,
    homepage: manifest.homepage,
    repository: manifest.repository,
    bugs: manifest.bugs,
  }
}

function aliasReadme(alias) {
  return `# ${alias}

**${alias}** is an alternate npm name for [dsh-image-video](${OFFICIAL}) — a DeepSeek Harness plugin for image and video creation (text-to-image, image-to-image, text-to-video, image-to-video, TTS, voice cloning, plus a workbench with projects, storyboards, a workflow canvas and a timeline editor).

It installs the same plugin under this package name: this package depends on \`dsh-image-video\` and ships the same \`cordis.patch.yml\` row (plugin id \`image-video\`).

\`\`\`sh
dsh plugin --profile web add ${alias}
\`\`\`

Install only **one** of \`dsh-image-video\` or its alias packages in a profile — they all register the same plugin row.

Source, issues and releases: https://github.com/ihero3/dsh-image-video
`
}

async function writePackage(dir, alias) {
  await writeFile(join(dir, 'package.json'), `${JSON.stringify(aliasManifest(alias), null, 2)}\n`)
  await writeFile(join(dir, 'cordis.patch.yml'), script)
  await writeFile(join(dir, 'README.md'), aliasReadme(alias))
}

/** Extract the actionable npm error line from a failed publish. */
function shortError(result) {
  const text = `${result?.stderr ?? ''}\n${result?.stdout ?? ''}`.trim()
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean)
  return lines.find(line => /Package name too similar|previously staged|previously published|E40[34]|Forbidden|Conflict|stage/i.test(line))
    ?? lines.slice(-3).join(' | ')
}

const results = new Map()
const pending = new Set()
const npxCache = args.stage ? await mkdtemp(join(tmpdir(), 'dsh-alias-npx-')) : undefined

for (const alias of aliases) {
  const existing = await registryPackage(alias)
  const published = existing?.versions?.[manifest.version] !== undefined
  if (args['dry-run']) {
    results.set(alias, published ? `already@${manifest.version}` : existing === undefined ? 'free' : `exists latest=${existing['dist-tags']?.latest ?? '-'} (version ${manifest.version} not published)`)
    continue
  }
  if (args.emit !== undefined) {
    const dir = join(resolve(args.emit), ...alias.split('/'))
    await mkdir(dir, { recursive: true })
    await writePackage(dir, alias)
    results.set(alias, `emitted -> ${dir}`)
    continue
  }
  if (published) {
    const latest = existing['dist-tags']?.latest
    results.set(alias, latest === manifest.version ? `skip (already published ${manifest.version})` : `skip (version ${manifest.version} exists; latest=${latest ?? '-'})`)
    continue
  }
  const work = await mkdtemp(join(tmpdir(), 'dsh-alias-'))
  const cache = await mkdtemp(join(tmpdir(), 'dsh-alias-npm-'))
  let failure
  let stageId
  try {
    await writePackage(work, alias)
    const cliArgs = args.stage
      ? ['--yes', `--cache=${npxCache}`, 'npm@11.21.3', 'stage', 'publish', `--registry=${args.registry}`, `--cache=${cache}`, '--no-fund', '--no-audit']
      : ['publish', `--registry=${args.registry}`, `--cache=${cache}`, '--no-fund', '--no-audit']
    if (alias.startsWith('@')) cliArgs.push('--access', 'public')
    const result = spawnSync(args.stage ? 'npx' : 'npm', cliArgs, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    if (result.status !== 0) {
      failure = shortError(result)
    } else if (args.stage) {
      stageId = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.match(/staged with id ([0-9a-f-]{36})/i)?.[1]
    }
  } finally {
    await rm(work, { recursive: true, force: true })
    await rm(cache, { recursive: true, force: true })
  }
  if (args.stage) {
    if (failure === undefined) results.set(alias, stageId === undefined ? 'staged' : `staged id ${stageId}`)
    else if (/previously staged/i.test(failure)) results.set(alias, 'already staged')
    else results.set(alias, `FAILED: ${failure}`)
    continue
  }
  if (failure !== undefined && !/previously staged/i.test(failure)) {
    results.set(alias, `FAILED: ${failure}`)
    continue
  }
  // Published now, or an earlier publish already staged this version: wait for release below.
  pending.add(alias)
}

// npm may hold a newly published version behind `0.0.0-stage` for a while. Poll all
// pending names together (not one at a time) until listed or the wait budget runs out.
if (pending.size > 0) {
  const deadline = Date.now() + Number(process.env.ALIAS_PUBLISH_WAIT_MS ?? 120_000)
  const done = new Set()
  while (done.size < pending.size && Date.now() < deadline) {
    for (const alias of pending) {
      if (done.has(alias)) continue
      try {
        const meta = await registryPackage(alias)
        if (meta?.versions?.[manifest.version] !== undefined) done.add(alias)
      } catch {
        // transient registry failure — try again next round
      }
    }
    if (done.size < pending.size) await new Promise(resolve => setTimeout(resolve, 5_000))
  }
  for (const alias of pending) {
    results.set(alias, done.has(alias)
      ? `published ${manifest.version}`
      : `staged/pending ${manifest.version} (npm has not released it yet; re-check later)`)
  }
}

for (const alias of aliases) console.log(`${alias}: ${results.get(alias) ?? 'no result'}`)
if (npxCache !== undefined) await rm(npxCache, { recursive: true, force: true })
if (args.stage) console.log('\nStaged versions still need a 2FA approval: npmjs.com → Settings → Staged Packages (batch approval), or `npx npm@11.21.3 stage approve <id>`.')
