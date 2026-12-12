/**
 * Host half of dsh-limbs — 模块九：把随包的 `proj-*` 技能注册进插件（`ctx.skills`）。
 *
 * ── 为什么技能要进插件 ────────────────────────────────────────────────
 *
 * 这些是**跨项目**的工作流技能（收尾 / 讨论 / 派活交接 / 接策划），
 * 跟具体仓库无关。以前的做法是「每个仓库的 `.dsh/skills/` 各拷一份」，结果必然漂移
 * （2026-11-13 就坏过一次）。放进插件的 `assets/skills/` 后，插件装一次、所有工作区
 * 自动可用，也不需要往任何项目里拷。
 *
 * ⚠️ **别在这里写「共 N 个技能」**：数量以 `assets/skills/` 的目录为准，
 * 写死的数字加一个技能就过期（2026-12-05 审计：四处注释还写着 6，实际已是 7）。
 *
 * ── 做法照抄官方 `dsh-skill-office` ────────────────────────────────────
 *
 * 官方 BUNDLED 技能的形态就是「包里带 `assets/<name>/SKILL.md` + 一个
 * `registerProvider()` 的提供者」（`@deepseek-ai/dsh-skill-office` 的 `src/index.ts`）。
 * 本模块同款：目录在 `assets/skills/`，正文就是冷储存库里那些 SKILL.md 的原文，
 * `rank: BUNDLED_SKILL_RANK`（600，最低档）—— 于是**用户在 `~/.dsh/skills` 或项目
 * `.dsh/skills` 里放了同名技能时，用户那份按 rank 胜出，覆盖这份**。
 *
 * ── 三个坑（都已在离线测试里守）───────────────────────────────────────
 *
 *   ① frontmatter 不合法（name 不是 kebab-case / 缺 description）→ 官方注册表
 *      **静默丢弃**整个技能，模型侧没有任何诊断。所以这里对每个文件都校验，
 *      校验不过就**跳过并记日志**，绝不悄悄当「注册成功」。
 *   ② `package.json` 的 `files` 白名单漏了 `assets` → 本机能用、别人装上没技能。
 *      由 `.dev/skills-test.mjs` 与 `npm pack --dry-run` 两道守。
 *   ③ 描述超过 500 字符会被 skill-catalog 截断（官方 `catalogDescriptionMaxLength`
 *      默认 500）。所以这里也断言长度。
 *
 * ── 零依赖 ────────────────────────────────────────────────────────────
 *
 * 刻意不 import `@deepseek-ai/dsh-skill`：第三方插件装进 profile 时解析不到 dsh
 * 安装内的包。`registerProvider()` 收的是纯对象（见官方 `SkillProvider` 接口），
 * 只有 `BUNDLED_SKILL_RANK` 这个常量值要照抄 —— 它是个数字，2026-11-27 从
 * `dsh-skill/src/index.ts` 核过：`export const BUNDLED_SKILL_RANK = 600`。
 */

import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 官方 `BUNDLED_SKILL_RANK`（`@deepseek-ai/dsh-skill` 导出的常量，值 600）。 */
export const BUNDLED_SKILL_RANK = 600

/** 官方技能名文法：kebab-case（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）。 */
export const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** skill-catalog 对单条描述的截断上限（官方 `DEFAULT_CATALOG_DESCRIPTION_MAX_LENGTH`）。 */
export const CATALOG_DESCRIPTION_MAX_LENGTH = 500

/** 本 provider 在 `ctx.skills` 注册表里的唯一名字。 */
export const LIMBS_SKILL_PROVIDER = 'dsh-limbs'

/** 随包发布的技能根目录（`lib/` 的上一级 → `assets/skills/`）。 */
export function limbsSkillRoot() {
  return fileURLToPath(new URL('../assets/skills/', import.meta.url))
}

/**
 * 解析一份 `SKILL.md` 的 YAML frontmatter。
 *
 * 只认 `key: value` 单层标量（这些技能只用到 `name` / `description` /
 * `agent_created` 三个键）。**不引 yaml 依赖**：插件要能装进只带
 * cosmokit / schemastery 的 profile。
 *
 * @param {string} raw 文件全文
 * @returns {{data: Record<string, string|boolean>, body: string}|null} 没有 frontmatter 返回 null
 */
export function parseSkillFrontmatter(raw) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '') // BOM（`/^/` 是零宽匹配，去不掉 BOM；必须锚定 \uFEFF）
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (match === null) return null
  const data = {}
  for (const line of match[1].split(/\r?\n/)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const pair = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(line)
    if (pair === null) continue
    let value = pair[2].trim()
    if (/^(true|yes|on)$/i.test(value)) value = true
    else if (/^(false|no|off)$/i.test(value)) value = false
    else value = value.replace(/^['"]|['"]$/g, '')
    data[pair[1]] = value
  }
  return { data, body: text.slice(match[0].length).trim() }
}

/**
 * 校验一份技能的定义（照官方 `isSkillName` + 「requires name and description」）：
 * **任何一条不过，官方注册表就静默丢弃它**，所以这里必须逐条点名。
 *
 * @param {Record<string, unknown>} data frontmatter 数据
 * @param {string} path 文件路径（诊断用）
 * @returns {{ok: boolean, problems: string[], name?: string, description?: string}}
 */
export function validateSkillDefinition(data, path) {
  const problems = []
  const name = typeof data?.name === 'string' ? data.name : undefined
  const description = typeof data?.description === 'string' ? data.description.trim() : undefined
  if (name === undefined || name === '') problems.push('缺 name')
  else if (!SKILL_NAME_PATTERN.test(name)) problems.push(`name "${name}" 不是 kebab-case（官方判据 ${SKILL_NAME_PATTERN}）`)
  if (description === undefined || description === '') problems.push('缺 description')
  else if (description.length > CATALOG_DESCRIPTION_MAX_LENGTH) {
    problems.push(`description 超 ${CATALOG_DESCRIPTION_MAX_LENGTH} 字符（${description.length}），目录里会被截断`)
  }
  return { ok: problems.length === 0, problems, name, description, path }
}

/** 读并解析一份技能；读不到返回 null（文件缺失不是错误）。 */
async function readSkillFile(path) {
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch {
    return null
  }
  const parsed = parseSkillFrontmatter(raw)
  if (parsed === null) return { kind: 'invalid', problems: ['没有 YAML frontmatter'] }
  const checked = validateSkillDefinition(parsed.data, path)
  if (!checked.ok) return { kind: 'invalid', problems: checked.problems }
  return {
    kind: 'loaded',
    name: checked.name,
    description: checked.description,
    content: parsed.body,
    path,
  }
}

/**
 * 列出 `assetRoot` 下所有 `assets/skills/<name>/SKILL.md`。
 *
 * @param {string} assetRoot
 * @returns {Promise<Array<{name: string, path: string}>>}
 */
export async function listSkillDirectories(assetRoot) {
  let entries
  try {
    entries = await readdir(assetRoot, { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    out.push({ name: entry.name, path: join(assetRoot, entry.name, 'SKILL.md') })
  }
  out.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  return out
}

/**
 * 造一个 `ctx.skills` 的 provider（形状照官方 `SkillProvider`：`{name, list, get}`）。
 *
 * `list()` 的每个候选都是 `SkillCandidate`：
 * `{name, description, invocation, provider, source, rank, resourceBase, locator}`。
 * `resourceBase` 指到技能目录 —— 模型加载时才能解析 `references/…` 这类相对路径。
 *
 * @param {object} [options]
 * @param {string} [options.assetRoot] 技能根（默认随包 `assets/skills/`）
 * @param {(line: string) => void} [options.warn] 校验失败的诊断出口（默认 console.warn）
 * @returns {{name: string, list: Function, get: Function, stats: {loaded: number, skipped: number}}}
 */
export function createLimbsSkillProvider(options = {}) {
  const assetRoot = options.assetRoot ?? limbsSkillRoot()
  const providerName = options.provider ?? LIMBS_SKILL_PROVIDER
  const warn = options.warn ?? (line => console.warn(line))
  const stats = { loaded: 0, skipped: 0 }
  const reported = new Map()

  const report = (path, problems) => {
    const line = `[dsh-limbs] 技能 ${path} 不合规，已跳过（官方注册表会静默丢弃，这里点名）：${problems.join('；')}`
    if (reported.get(path) === line) return
    reported.set(path, line)
    try { warn(line) } catch { /* 诊断不能反噬挂载 */ }
  }

  return {
    name: providerName,
    stats,
    async list() {
      const candidates = []
      stats.loaded = 0
      stats.skipped = 0
      for (const entry of await listSkillDirectories(assetRoot)) {
        const read = await readSkillFile(entry.path)
        if (read === null) continue // 目录在、SKILL.md 没了 = 等于没装（官方同一口径）
        if (read.kind === 'invalid') {
          stats.skipped += 1
          report(entry.path, read.problems)
          continue
        }
        if (read.name !== entry.name) {
          stats.skipped += 1
          report(entry.path, [`frontmatter 的 name "${read.name}" 与目录名 "${entry.name}" 不一致`])
          continue
        }
        stats.loaded += 1
        candidates.push({
          name: read.name,
          description: read.description,
          invocation: { modelInvocable: true, userInvocable: true },
          provider: providerName,
          source: 'bundled',
          rank: BUNDLED_SKILL_RANK,
          resourceBase: { kind: 'directory', path: join(assetRoot, entry.name).split('\\').join('/') },
          locator: entry.path,
        })
      }
      return { candidates, complete: true }
    },
    async get(candidate) {
      const read = await readSkillFile(candidate.locator)
      if (read === null || read.kind !== 'loaded') return undefined
      return {
        name: read.name,
        description: read.description,
        invocation: candidate.invocation,
        provider: providerName,
        source: 'bundled',
        rank: candidate.rank,
        resourceBase: candidate.resourceBase,
        content: read.content,
      }
    },
  }
}

/**
 * 挂到 `ctx.skills`。**必须等 skills 服务出现**（`ctx.inject(['skills'], cb)`）：
 * 纯 TUI / 无技能的 profile 里 `ctx.get('skills')` 拿不到实例，直接调用会静默失败。
 *
 * @param {object} ctx 插件根 ctx
 * @param {object} [options] 透传给 `createLimbsSkillProvider`
 * @returns {{mounted: () => boolean, stats: object|undefined}}
 */
export function mountLimbsSkills(ctx, options = {}) {
  const state = { mounted: false, stats: undefined }
  const register = scope => {
    const skills = scope?.skills ?? (typeof ctx.get === 'function' ? ctx.get('skills') : undefined)
    if (skills === undefined || skills === null || typeof skills.registerProvider !== 'function') {
      console.warn('[dsh-limbs] 技能注册失败：ctx.skills 没有 registerProvider')
      return
    }
    const provider = createLimbsSkillProvider(options)
    try {
      skills.registerProvider(() => provider)
      state.mounted = true
      state.stats = provider.stats
    } catch (error) {
      console.warn('[dsh-limbs] 技能注册抛错', error)
    }
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['skills'], register)
  } else {
    register(ctx)
  }
  // `mounted()` 是函数而不是字段：`ctx.inject` 的回调**稍后**才跑，
  // 调用方在 apply() 结束那一刻读到的必然是 false。想知道结果就读函数。
  return { mounted: () => state.mounted, stats: () => state.stats }
}
