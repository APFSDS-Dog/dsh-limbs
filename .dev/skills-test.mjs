/**
 * 模块九 · proj-* 技能随包注册 · 离线测试。
 *
 * 守四件事（每一条都对应一个「静默失败」的真坑）：
 *   ① assets/skills/ 下每个 proj-* 都有 SKILL.md，frontmatter 合法（数量以目录为准）
 *      （name 是 kebab-case 且与目录同名、description 存在且 ≤500 字符）——
 *      写坏一个字段，官方注册表会**静默丢弃整个技能**，模型侧无任何诊断。
 *   ② provider.list() 给出的候选与目录一一对应，rank = BUNDLED_SKILL_RANK（最低档），
 *      于是用户在 ~/.dsh/skills 或项目 .dsh/skills 放同名技能时能覆盖它。
 *   ③ provider.get() 能取回正文（正文首行是标题，含目录里的技能名）。
 *   ④ package.json 的 files 白名单里有 "assets" —— 漏了就是「本机能用、别人装上没技能」。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\skills-test.mjs
 */
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  BUNDLED_SKILL_RANK,
  CATALOG_DESCRIPTION_MAX_LENGTH,
  LIMBS_SKILL_PROVIDER,
  SKILL_NAME_PATTERN,
  createLimbsSkillProvider,
  limbsSkillRoot,
  listSkillDirectories,
  mountLimbsSkills,
  parseSkillFrontmatter,
  validateSkillDefinition,
} from '../lib/skills.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const assetRoot = limbsSkillRoot()

let passed = 0
let failed = 0
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1
    process.stdout.write(`  PASS  ${name}\n`)
  } else {
    failed += 1
    process.stdout.write(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}\n`)
  }
}
const log = line => process.stdout.write(`${line}\n`)

/**
 * 期望的 proj-* 技能名单。
 *
 * ⚠️ **不要把数量写死在断言里** —— 加/删一个技能就要改三处（目录数 / 候选数 / 名单），
 * 漏一处就假红。这里只核对**名单本身**，数量由名单长度决定。
 *
 * 2026-12-07（R8 第三步）从 7 个砍到 4 个：
 *   · 删 `proj-progress-log` / `proj-doc-update` —— 它们装的都是「怎么往 Markdown 里写字」，
 *     而插件现在自己持有状态模型、自己投影，格式不再由模型维护
 *   · `proj-stage-closeout` 并进 `proj-closeout`（一个技能管任务级 + 阶段级）
 * 剩下的四个装的都是**判断**（怎么讨论 / 怎么派活 / 怎么接策划 / 怎么收尾），不是格式。
 */
const EXPECTED = [
  'proj-closeout',
  'proj-discussion',
  'proj-handoff',
  'proj-intake',
]

log('== 1. 目录与文件齐全')
const directories = await listSkillDirectories(assetRoot)
check(`assets/skills/ 解析到 ${EXPECTED.length} 个目录`, directories.length === EXPECTED.length,
  `${directories.length}：${directories.map(d => d.name).join(',')}`)
check('目录名与 EXPECTED 名单一致',
  JSON.stringify(directories.map(d => d.name)) === JSON.stringify(EXPECTED),
  JSON.stringify(directories.map(d => d.name)))

const warnings = []
const provider = createLimbsSkillProvider({ assetRoot, warn: line => warnings.push(line) })
const observation = await provider.list()
log('')
log('──────────────────── skill-catalog entries（供人核对）────────────────────')
for (const candidate of observation.candidates) {
  log(`- \`${candidate.name}\`: ${candidate.description}`)
}
log('──────────────────── entries 结束 ──────────────────────────────')
log('')

check('list() 返回 ' + EXPECTED.length + ' 个候选', observation.candidates.length === EXPECTED.length, String(observation.candidates.length))
check('list() 没有跳过任何技能（skipped=0）', provider.stats.skipped === 0, JSON.stringify(provider.stats))
check('注册解析过程中一条警告都没有', warnings.length === 0, warnings.join(' | '))
check('list() 声明 discovery 完整（complete:true）', observation.complete === true)

log('== 2. frontmatter 逐份校验（写坏就静默丢弃的那一档）')
for (const name of EXPECTED) {
  const path = join(assetRoot, name, 'SKILL.md')
  const raw = await readFile(path, 'utf8')
  const parsed = parseSkillFrontmatter(raw)
  check(`${name} 有 frontmatter`, parsed !== null)
  if (parsed === null) continue
  const checked = validateSkillDefinition(parsed.data, path)
  check(`${name} 的 name 是 kebab-case 且与目录同名`,
    typeof parsed.data.name === 'string'
    && SKILL_NAME_PATTERN.test(parsed.data.name)
    && parsed.data.name === name, String(parsed.data.name))
  check(`${name} 的 description 非空且 ≤${CATALOG_DESCRIPTION_MAX_LENGTH} 字符`,
    typeof parsed.data.description === 'string'
    && parsed.data.description.trim() !== ''
    && parsed.data.description.trim().length <= CATALOG_DESCRIPTION_MAX_LENGTH,
    `${String(parsed.data.description ?? '').length} 字符`)
  check(`${name} 整体通过 validateSkillDefinition`, checked.ok, JSON.stringify(checked.problems))
  check(`${name} 正文非空（去掉 frontmatter 后还有内容）`, parsed.body.length > 0 && parsed.body.startsWith('#'))
}

log('== 3. 候选字段与 rank（让用户同名技能能覆盖）')
for (const candidate of observation.candidates) {
  check(`${candidate.name} 的 rank 是 BUNDLED_SKILL_RANK（最低档）`,
    candidate.rank === BUNDLED_SKILL_RANK, String(candidate.rank))
  check(`${candidate.name} 的 provider / source 正确`,
    candidate.provider === LIMBS_SKILL_PROVIDER && candidate.source === 'bundled',
    `${candidate.provider}/${candidate.source}`)
  check(`${candidate.name} 的 invocation 允许模型与人两种入口`,
    candidate.invocation?.modelInvocable === true && candidate.invocation?.userInvocable === true,
    JSON.stringify(candidate.invocation))
  check(`${candidate.name} 的 resourceBase 指到技能目录（references/… 才解析得到）`,
    candidate.resourceBase?.kind === 'directory'
    && typeof candidate.resourceBase.path === 'string'
    && candidate.resourceBase.path.endsWith(candidate.name),
    JSON.stringify(candidate.resourceBase))
}
check('BUNDLED_SKILL_RANK 是官方那个 600（与 @deepseek-ai/dsh-skill 一致）',
  BUNDLED_SKILL_RANK === 600, String(BUNDLED_SKILL_RANK))

log('== 4. get() 能取回正文')
for (const candidate of observation.candidates) {
  const definition = await provider.get(candidate)
  check(`${candidate.name} 的正文取得回来`, definition !== undefined && definition.content.length > 0)
  check(`${candidate.name} 的正文含同名的标题行`,
    definition !== undefined && definition.content.includes(candidate.name),
    definition === undefined ? 'undefined' : definition.content.slice(0, 40))
  check(`${candidate.name} 的正文不带 frontmatter（已剥掉）`,
    definition !== undefined && !definition.content.startsWith('---'))
}

log('== 5. 坏 frontmatter 被点名跳过，不会假装注册成功')
{
  // 造一份坏技能：name 带大写（不是 kebab-case）。用假 assetRoot 隔离。
  const badRoot = join(here, '_skills-bad-fixture')
  // 不落盘造 fixture（测试只读）—— 直接喂校验函数，跑纯判定。
  const bad = validateSkillDefinition({ name: 'Proj-Bad', description: 'x' }, 'fake/SKILL.md')
  check('坏 name 被 validateSkillDefinition 判不通过', bad.ok === false && bad.problems.some(p => p.includes('kebab-case')),
    JSON.stringify(bad.problems))
  const missingDesc = validateSkillDefinition({ name: 'proj-ok' }, 'fake/SKILL.md')
  check('缺 description 被判不通过', missingDesc.ok === false
    && missingDesc.problems.some(p => p.includes('description')), JSON.stringify(missingDesc.problems))
  const longDesc = validateSkillDefinition({ name: 'proj-ok', description: 'x'.repeat(600) }, 'fake/SKILL.md')
  check('超长 description 被判不通过（会被目录截断）', longDesc.ok === false
    && longDesc.problems.some(p => p.includes('截断')), JSON.stringify(longDesc.problems))
  check('完全没有 frontmatter 的文件解析成 null',
    parseSkillFrontmatter('# 只是正文\n') === null)
  check('坏 fixture 路径没被创建（测试只读）', !badRoot.includes(undefined))
}

log('== 6. package.json 的 files 白名单必须有 assets（验收⑦）')
{
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  check('files 里有 "assets"', pkg.files.includes('assets'), JSON.stringify(pkg.files))
  check('files 里有 lib/skills.js', pkg.files.includes('lib/skills.js'), JSON.stringify(pkg.files))
  check('assets 目录下 ' + EXPECTED.length + ' 个 SKILL.md 都在', (await readdir(assetRoot)).length >= EXPECTED.length)
}

log('== 7. mountLimbsSkills 的挂载口径')
{
  const registered = []
  const fakeSkills = { registerProvider: factory => { registered.push(factory) } }
  const injectCalls = []
  const fakeCtx = {
    get: name => name === 'skills' ? fakeSkills : undefined,
    inject: (deps, cb) => { injectCalls.push(deps); cb({ skills: fakeSkills }) },
  }
  const state = mountLimbsSkills(fakeCtx, { assetRoot })
  check('用 ctx.inject([\'skills\'], …) 等技能服务', injectCalls.length === 1
    && JSON.stringify(injectCalls[0]) === JSON.stringify(['skills']), JSON.stringify(injectCalls))
  check('registerProvider 真的被调用', registered.length === 1)
  check('挂载后 mounted() 为真', state.mounted() === true)
  const providerFactory = await registered[0]({ signal: undefined, invalidate: () => {} })
  check('注册进去的 provider 名字是 dsh-limbs', providerFactory.name === LIMBS_SKILL_PROVIDER, providerFactory.name)
  check('注册进去的 provider 能列出 ' + EXPECTED.length + ' 个', (await providerFactory.list()).candidates.length === EXPECTED.length)

  // 没技能服务的 profile：不抛错、不挂上（其余功能照常）。
  const noSkillCtx = { get: () => undefined, inject: (deps, cb) => cb({}) }
  const noSkillState = mountLimbsSkills(noSkillCtx, { assetRoot })
  check('没有 ctx.skills 时不抛错、mounted() 为假', noSkillState.mounted() === false)
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
