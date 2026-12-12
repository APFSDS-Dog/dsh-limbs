/**
 * Host half of dsh-limbs — 模块七：窗口交接（Handoff）。
 *
 * 三段（**一个模块，不拆插件**，见 Docs/design/MODULE7-HANDOFF.md §三）：
 *
 *   assemble  渲染热层四段，经 `agent/pre-step` 注入（**不是** system prompt 区段）
 *   lookup    按 id 取冷存档正文、按关键词 grep 账表
 *   commit    收尾：算 id → 拼账行与 devlog 正文 → **本轮只 dry-run，不落盘**
 *
 * ── 为什么走 `agent/pre-step` 而不是 `systemPrompt.section()` ────────────
 *
 * `systemPrompt.section()` 的 `PromptSection` 是 `{name, order, text}`，没有 cwd，
 * 注册落在插件 scope（全局）。拿它做按项目注入 = A 项目的任务账注入到 B 项目。
 * `agent/pre-step` 的回调里有 `agent`，`agent.session.header.cwd` 就是本项目根
 * （已在 `@deepseek-ai/dsh-session` 源码核实：`SessionHeader.cwd`）。
 *
 * ── 注入位次与频率（照抄官方 dsh-agent-instructions，不自创）──────────────
 *
 * 官方 `src/index.ts` 的 `ctx.on('agent/pre-step')`：
 *   const decision = await next()
 *   desired = await compose(...)                      // 内部读 cwd
 *   if (decision.kind === 'reject' || (step === 1 && decision.messages.length === 0)) {
 *     syncInbox(agent, messages, desired); return decision   // 挂 inbox 等下一轮
 *   }
 *   const i = decision.messages.findLastIndex(m => messages.includes(m))
 *   return { ...decision, messages: decision.messages.toSpliced(i + 1, 0, desired) }
 *
 * 频率：`agent/pre-step` 是**每步**钩子。每步注入会让 prompt 前缀持续变化，
 * 缓存命中率掉下来（决策记录 §8.2）。所以**每个 agent 只注入一次**（首步）。
 *
 * ── 零依赖 ────────────────────────────────────────────────────────
 *
 * 刻意不 import `@deepseek-ai/*`：第三方插件装进 profile 时解析不到 dsh 安装内的
 * 包（profile 的 node_modules 只有 cosmokit / schemastery）。所以消息对象按形状
 * 自己造，等价于 `createUserMessage({ content, source })` 的产物。
 */

import { randomBytes, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { splitTableCells } from './render.js'
import { LEDGER_STATUSES, TASK_ID_PATTERN } from './state.js'

// ─────────────────────────────────────────────────────────────────────
// 0. 常量
// ─────────────────────────────────────────────────────────────────────

/** 账表滑窗：渲染时截取最近 N 行（**视图，不是存储形态**，见决策记录 D2）。 */
export const LEDGER_RECENT_LIMIT = 10

/** 账行六列，顺序即格式（决策记录 D2）。 */
export const LEDGER_COLUMNS = ['id', 'title', 'status', 'conclusion', 'archive', 'next']

/**
 * 账表的两行表头（**唯一源**）。
 *
 * 为什么单独抽出来：模块八「账表为空 → 补第一行账」要往别人的账本里插表头，
 * 如果那边再抄一份字面量，改列名时两处必然漂移，而漂移的后果是「插进去的表
 * 跟解析器认不出同一张表」—— 那比不插更糟。
 */
export const LEDGER_TABLE_HEADER = '| id | 标题 | 状态 | 结论 | 存档 | next |'
export const LEDGER_TABLE_DIVIDER = '|---|---|---|---|---|---|'

/** 状态四值（真源在 `state.js`，这里 re-export 给下游，不另写一份）。 */
export { LEDGER_STATUSES }

/** 四段的键（英文键、中文值，决策记录 §8.1）。 */
export const DEVLOG_SECTIONS = ['goal', 'confirmed_facts', 'excluded_paths', 'todos']

/** `t-YYYYMMDD-NN`（真源在 `state.js`）。 */
export { TASK_ID_PATTERN }

/**
 * 模块七热层注入的**专属来源标识**（`source.kind`）。
 *
 * 官方 `MessageSourceMap` 是 merge-extensible 的和类型：每个生产者在自己模块里
 * 声明专属 kind（`agent-instructions` / `skill-catalog` / `runtime-context` /
 * `time-context` / `compact-checkpoint` …），没有共享的 catch-all `plugin` kind。
 * 2026-11-27 实测（见 `Docs/devlog/t-20261127-07_*`）：未知 kind 的 user/message
 * 在 Session 准入、V4 恢复校验、派生历史（compaction 摘要输入）三处都按
 * 「有 kind 就收」处理，不会被拒也不会被丢；UI 侧 `contextProducer` 的 default
 * 分支把未知 kind **直接当标签显示**，`ContextBody` 的 `form=null` 走 opaque 默认。
 * 所以这里不再借 `kind: 'user'`，而是声明自己的 kind —— 热层从此能被明确认出。
 */
export const HANDOFF_HOT_LAYER_KIND = 'limbs-hot-layer'

/**
 * 是否是模块七注入的热层消息。
 *
 * 用途：① 授权判定时排除它（热层正文里写着「要收尾请项目主说「任务收尾」」，
 * 拿它当授权 = 热层自己授权自己）；② 测试断言「热层认得出来、真人认不出来」。
 * 判据只看 `source.kind`，不看正文 —— 正文是可被改写的内容，kind 是生产者的声明。
 *
 * @param {object} source 消息的 `source`
 * @returns {boolean}
 */
export function isHandoffHotLayer(source) {
  return source !== null && typeof source === 'object' && source.kind === HANDOFF_HOT_LAYER_KIND
}

/**
 * 全局默认配置的落点（模块八 · C 段）：`<DSH_HOME>/dsh-limbs/defaults.yaml`。
 *
 * 三层优先级（低 → 高）：代码 `DEFAULT_HANDOFF_CONFIG` → 全局 defaults.yaml →
 * 项目 `.dsh/handoff.yaml`。文件**不存在 = 这一层没有覆盖**，行为与 C 段之前完全一致。
 */
export const HANDOFF_GLOBAL_CONFIG_PATH = join('dsh-limbs', 'defaults.yaml')

/**
 * 解析 `<DSH_HOME>`。优先用 Host 的 `dshHomePath` 服务（含 `~` 展开与规范化），
 * 拿不到才退回 `DSH_HOME` 环境变量。
 *
 * @param {object} [ctx]
 * @returns {string|null} 目录；都拿不到时 null（调用方据此降级）
 */
export function resolveDshHome(ctx) {
  if (typeof ctx?.get === 'function') {
    try {
      const resolveHome = ctx.get('dshHomePath')
      if (typeof resolveHome === 'function') {
        // `dshHomePath(...segments)` 返回的是拼好的绝对路径，所以传空取根。
        const root = resolveHome()
        if (typeof root === 'string' && root !== '') return root
      }
    } catch { /* 服务缺席，走回退 */ }
  }
  const fallback = process.env.DSH_HOME
  return typeof fallback === 'string' && fallback !== '' ? fallback : null
}

/**
 * 全局默认配置文件的绝对路径；拿不到 DSH_HOME 时返回 null。
 *
 * @param {object} [ctx]
 * @returns {string|null}
 */
export function globalHandoffConfigFile(ctx) {
  const home = resolveDshHome(ctx)
  return home === null ? null : join(home, HANDOFF_GLOBAL_CONFIG_PATH)
}

/**
 * 读全局默认层。**文件缺失不报错**，返回 `exists: false` + 收敛后的空配置。
 *
 * @param {object} [ctx]
 * @returns {Promise<{path: string|null, exists: boolean, raw: object, config: object,
 *   warnings: string[], found: boolean}>}
 */
export async function readGlobalHandoffConfig(ctx) {
  const path = globalHandoffConfigFile(ctx)
  if (path === null) {
    const empty = resolveHandoffConfig({})
    return { path: null, exists: false, raw: {}, config: empty.config, warnings: empty.warnings, found: false }
  }
  let text = null
  try {
    text = await readFile(path, 'utf8')
  } catch {
    const empty = resolveHandoffConfig({})
    return { path, exists: false, raw: {}, config: empty.config, warnings: empty.warnings, found: false }
  }
  const raw = parseHandoffYaml(text)
  const resolved = resolveHandoffConfig(raw)
  return { path, exists: true, raw, config: resolved.config, warnings: resolved.warnings, found: resolved.found }
}

/** 全局默认层只写与**代码默认**不同的项（与项目级同一个语义）。 */
export function renderGlobalHandoffYaml(config) {
  const lines = [
    '# 模块八 · **全局默认**配置（全机生效；本文件在 <DSH_HOME> 下，不进任何仓库）',
    '# 缺项 = 继承代码里的 DEFAULT_HANDOFF_CONFIG；只写与默认不同的项。',
    '# 优先级：代码默认 → 本文件 → 项目里的 .dsh/handoff.yaml',
    '#',
    '#   inject       热注入开关（默认 true）',
    '#   write        真写总开关（默认 false；这是全机默认，改它等于放宽所有项目的收尾闸）',
    '#   ledgerRecent 账表滑窗行数（默认 ' + LEDGER_RECENT_LIMIT + '）',
    '#   checkCommand 写后自检命令（默认空 = 自动探测 check-docs.ps1 / check_docs.py）',
    '',
  ]
  const value = config ?? {}
  if (value.inject !== DEFAULT_HANDOFF_CONFIG.inject) {
    lines.push('inject: ' + (value.inject === true ? 'true' : 'false'))
  }
  if (value.write !== DEFAULT_HANDOFF_CONFIG.write) {
    lines.push('write: ' + (value.write === true ? 'true' : 'false'))
  }
  if (value.ledgerRecent !== DEFAULT_HANDOFF_CONFIG.ledgerRecent) {
    lines.push('ledgerRecent: ' + Number(value.ledgerRecent))
  }
  if (typeof value.checkCommand === 'string' && value.checkCommand !== DEFAULT_HANDOFF_CONFIG.checkCommand) {
    lines.push('checkCommand: ' + value.checkCommand.trim())
  }
  return lines.join('\n') + '\n'
}

/**
 * 原子写全局默认层：同目录临时文件 → rename。失败时不留半截文件。
 *
 * 这是**全机生效**的写路径，所以比项目级多一步：先 `mkdir -p` 到
 * `<DSH_HOME>/dsh-limbs/`，写失败一律把错误抛给调用方，不吞。
 *
 * @param {object} ctx
 * @param {object} config 已收敛的配置
 * @returns {Promise<{path: string, text: string}>}
 */
export async function writeGlobalHandoffConfig(ctx, config) {
  const file = globalHandoffConfigFile(ctx)
  if (file === null) throw new Error('拿不到 DSH_HOME，无法写全局默认配置。')
  const text = renderGlobalHandoffYaml(config)
  await mkdir(dirname(file), { recursive: true })
  const temporary = file + '.' + process.pid + '.' + randomBytes(4).toString('hex') + '.tmp'
  await writeFile(temporary, text, 'utf8')
  await rename(temporary, file)
  return { path: file, text }
}

const DEFAULT_PROGRESS = 'PROJECT_PROGRESS.md'
const DEFAULT_STATUS = 'PROJECT_STATUS.md'
const DEFAULT_DEVLOG_DIR = 'Docs/devlog'

/**
 * 插件规则文件（Q17 / Q18，2026-12-04）。
 *
 * 相对项目根，**要入库**（不像 `.dsh/handoff.yaml` 那样挡掉）。
 * 优先级链（项目主原话）：**插件规则 > `AGENTS.md`（使用者自建）> 热注入**。
 */
export const LIMBS_RULES_PATH = '.dsh/limbs-rules.md'

/**
 * 读项目级插件规则。**不复用** `readTextIfExists`：这里要的是「结构化的所有权说明」，
 * 读不到不是错误 —— 老项目没有这份文件是常态。
 *
 * @param {string} projectRoot
 * @returns {Promise<{exists: boolean, path: string, text: string}>}
 */
export async function readLimbsRules(projectRoot) {
  const root = resolve(projectRoot)
  const full = join(root, ...LIMBS_RULES_PATH.split('/'))
  const text = await readTextIfExists(full)
  return {
    exists: typeof text === 'string' && text.trim() !== '',
    path: LIMBS_RULES_PATH,
    text: typeof text === 'string' ? text : '',
  }
}

/** 读文件：存在返回 utf8 正文，读不到返回 null（不抛错）。 */
async function readTextIfExists(file) {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return null
  }
}

/** 本文件所在目录的上一级 = 工程根（lib/ 与 tools/ 平级）。 */
const MODULE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// ─────────────────────────────────────────────────────────────────────
// 1. 账表 / 待拍板 / 快照 的解析
// ─────────────────────────────────────────────────────────────────────

/**
 * 按**位置**认账行，不按内容认。
 *
 * ⚠️ MODULE7 §八#2 的坑：第一版自检只认「以 `t-` 开头的行」，结果 `task-1`
 * 这种坏 id 整行漏检 —— 格式错了反而不报红。所以这里认「首格带反引号 +
 * 至少六列」。
 *
 * @param {string} markdown PROJECT_PROGRESS.md 全文
 * @returns {Array<{id: string, title: string, status: string, conclusion: string, archive: string, next: string}>}
 */
export function parseLedgerRows(markdown) {
  const rows = []
  for (const line of String(markdown ?? '').split(/\r?\n/)) {
    if (!/^\|\s*`/.test(line)) continue
    const cells = splitTableCells(line)
    if (cells.length < LEDGER_COLUMNS.length) continue
    const clean = cells.map(cell => cell.replace(/^`|`$/g, '').trim())
    rows.push({
      id: clean[0],
      title: clean[1],
      status: clean[2],
      conclusion: clean[3],
      archive: clean[4],
      next: clean.slice(5).join(' | '),
    })
  }
  return rows
}

/** 取某个二级标题（`## xxx`）下的正文，直到下一个同级或更高级标题。 */
function sectionBody(markdown, headingPattern) {
  const lines = String(markdown ?? '').split(/\r?\n/)
  const start = lines.findIndex(line => /^##\s/.test(line) && headingPattern.test(line))
  if (start < 0) return ''
  const out = []
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s/.test(lines[i])) break
    out.push(lines[i])
  }
  return out.join('\n')
}

/**
 * 取标题下的正文，**三级优先、二级兜底**（2026-12-04 修）。
 *
 * ⚠️ 为什么不能只认 `###`：这是**插件解析不出自己的模板**的真缺陷。
 * `handoff-create.js` 的模板里「待拍板清单」是 `## 二、待拍板清单`（二级），
 * 而旧实现只找 `### 待拍板`（三级）—— 于是每个**新建**出来的项目，
 * 热层注入里的「二、待拍板」永远是 `_§3.3 无待拍板条目。_`：
 * 模型看不到任何待拍板，就会把已经列出来问过的事再问一遍（决策记录 U3 第 2 段
 * 明确说这一段「全部，不剪」）。
 *
 * ⚠️ 第二个坑（同一轮踩出来的）：模板把 `### 已拍板` **放在** `## 二、待拍板清单`
 * **里面**。所以取二级节时不能一路收到下一个 `##`——那样会把「已拍板」整段
 * 吞进 `pending`，于是「待拍板」里混着已定的结论，模型照样会重问。
 * 正确切法：**遇到任何标题就停**，因为待拍板表本身不需要靠标题分段；
 * 「已拍板」要另起一次查找，它自己会命中那个三级标题。
 *
 * 判据顺序：
 *   ① 先找同名三级标题（老仓库补过 `### 待拍板（按编号，不重排）` 的形态）；
 *   ② 找不到再找二级（模板与多数老仓库用这个）；
 *   ③ 两边都没有才返回空串 —— 空串的语义是「真的没有待拍板」，不是「解析失败」。
 *      所以**两种层级都必须能认**，否则这个区别分不出来。
 *
 * @param {string} markdown 全文
 * @param {RegExp} headingPattern 标题文字要匹配的模式
 * @returns {string} 节内正文（不含标题行、不含子标题及其正文）
 */
function subsectionBody(markdown, headingPattern) {
  const lines = String(markdown ?? '').split(/\r?\n/)
  const at = (line) => {
    const m = /^(#{2,6})\s/.exec(line)
    return m === null ? 0 : m[1].length
  }
  // ① 三级优先
  let start = lines.findIndex(line => at(line) === 3 && headingPattern.test(line))
  // ② 二级兜底
  if (start < 0) start = lines.findIndex(line => at(line) === 2 && headingPattern.test(line))
  if (start < 0) return ''
  const out = []
  for (let i = start + 1; i < lines.length; i += 1) {
    // 任何标题都意味着「本节结束」——见上面第二个坑的说明。
    if (at(lines[i]) > 0) break
    out.push(lines[i])
  }
  return out.join('\n')
}

/**
 * §3.3 待拍板**全部，不剪**（漏一条就会重复问，决策记录 U3 第 2 段）。
 *
 * @param {string} markdown PROJECT_PROGRESS.md 全文
 * @returns {{pending: string, decided: string}}
 */
export function parsePendingDecisions(markdown) {
  return {
    pending: subsectionBody(markdown, /待拍板/).trim(),
    decided: subsectionBody(markdown, /已拍板/).trim(),
  }
}

/**
 * `PROJECT_STATUS.md` §二 实测快照（带核对日期），第 3 段。
 *
 * @param {string} markdown PROJECT_STATUS.md 全文
 * @returns {string}
 */
export function parseStatusSnapshot(markdown) {
  return sectionBody(markdown, /实测状态快照/).trim()
}

/** 从 `PROJECT_STATUS.md` 全文里取核对日期（`YYYY-MM-DD`），拿不到返回 null。 */
export function parseStatusCheckedAt(markdown) {
  const body = parseStatusSnapshot(markdown)
  const match = /核对日期[：:]\s*(\d{4}-\d{2}-\d{2})/.exec(body)
  return match === null ? null : match[1]
}

// ─────────────────────────────────────────────────────────────────────
// 2. devlog（冷存档）的解析
// ─────────────────────────────────────────────────────────────────────

/**
 * 按 `## <英文键>` 切四段。缺段不算错 —— 返回 null 由调用方决定说什么。
 *
 * @param {string} markdown devlog 全文
 * @returns {Record<string, string|null>}
 */
export function parseDevlogSections(markdown) {
  const text = String(markdown ?? '')
  const sections = {}
  for (const key of DEVLOG_SECTIONS) {
    const pattern = new RegExp('^##\\s+' + key + '\\s*$')
    const body = sectionBody(text, pattern).trim()
    sections[key] = body === '' ? null : body
  }
  return sections
}

/**
 * 渲染**插件规则**段（Q17 / Q18）：`.dsh/limbs-rules.md` 的全文，标在最前。
 *
 * 优先级链（项目主 2026-12-04 原话）：**插件规则 > `AGENTS.md` > 热注入**。
 * 「先被读到」这件事在模型眼里靠两样东西成立，缺一不可：
 *   ① **物理位置** —— 这段排在整个注入的最前面，不是塞在四段之后；
 *   ② **一句显式的优先级说明** —— 光靠位置不够：`AGENTS.md` 由 DSH 原生注入，
 *     它在上下文里的位置由宿主决定，插件管不了。所以要明写「冲突时以本段为准」，
 *      否则两份规则矛盾时模型只能猜。
 *
 * 文件不存在时返回 `''`（老项目是常态），不给空标题占位。
 *
 * @param {{exists?: boolean, path?: string, text?: string}} rules `readLimbsRules()` 的返回值
 * @returns {string} markdown，没有规则时是空串
 */
export function composeLimbsRules(rules) {
  if (rules?.exists !== true) return ''
  const body = String(rules.text ?? '').trim()
  if (body === '') return ''
  return [
    '【插件规则 · 优先级最高】',
    '',
    `来源：\`${rules.path ?? LIMBS_RULES_PATH}\`（项目级，由 dsh-limbs 读取并注入）。`,
    '',
    '> **优先级链：本段 > `AGENTS.md`（使用者自建）> 下方热注入。**',
    '> 同主题条目冲突时，以本段为准；本段没写的，才看 `AGENTS.md` 与热注入。',
    '',
    body,
    '',
  ].join('\n')
}

/**
 * 把一条账行渲染成六列 markdown。
 *
 * `存档` 列判定：**有冷存档就写 id，没有写 `—`** ——
 * 判据是「这份任务有没有 devlog」，**不是**它的状态。
 * （早期实现误用 `status === 'done'`：真机首跑就撞上——`doing` 的子任务明明写了
 * devlog，账行却标 `—`。`t-20261120-01` 那种「模块级父任务」才是真的没有 devlog。）
 *
 * @param {string} id
 * @param {object} entry
 * @param {{hasDevlog?: boolean}} [options] 不给则按「子任务默认有」处理
 */
export function renderLedgerRow(id, entry, options = {}) {
  const hasDevlog = options.hasDevlog ?? true
  // 表格单元格必须转义竖线与换行：账行是 Markdown 表格的一行，
  // 标题 / 结论 / next 里出现 `|` 会把六列拆成七八列（解析回来就错位）。
  const esc = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
  const cells = [
    `\`${esc(id)}\``,
    esc(entry.title),
    `\`${esc(entry.status)}\``,
    esc(entry.conclusion),
    hasDevlog ? `\`${esc(id)}\`` : '—',
    esc(entry.next),
  ]
  return '| ' + cells.join(' | ') + ' |'
}

/**
 * devlog 文件名的摘要上限（字）。账行标题本身就 ≤15 字，这里再兜一层，
 * 免得将来放宽标题限制时文件名跟着长成一句小作文。
 */
export const DEVLOG_SUMMARY_MAX = 15

/** Windows / POSIX 都不许出现在文件名里的字符（`\ / : * ? " < > |`）。 */
const FILENAME_ILLEGAL = /[\\/:*?"<>|]/g
/** 除空白以外的控制字符（0x00–0x1F、0x7F）：`\t`/`\n` 先按空白处理，剩下的直接删。 */
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

/**
 * 把账行标题收敛成文件名里的**内容摘要**（命名是
 * `t-YYYYMMDD-NN_<内容摘要>.md`，摘要写「这块做了什么」，不要「开发交接」这种空词）。
 *
 * 规则（顺序有讲究）：
 *   ① 空白（含制表 / 换行）→ `-`，连续空白压成一个
 *   ② 去掉文件名非法字符与其余控制字符 —— **先清洗再截断**：非法字符不该占 15 字配额
 *   ③ 收尾把首尾与重复的 `-` 合并，不留 `__` / `-_` 这类毛刺
 *   ④ 最后按**字数**（不是字节）截到 `DEVLOG_SUMMARY_MAX`
 *
 * 拿不到标题 → **抛错**，不返回「开发交接」之类的默认词：编出来的摘要会让
 * `ls Docs/devlog/` 那一列全是同一个空词，等于把「一眼看出干了啥」这个目的废掉。
 *
 * @param {unknown} title 账行「标题」列
 * @returns {string} 非空摘要
 */
export function devlogSummary(title) {
  const raw = typeof title === 'string' ? title : ''
  const summary = raw
    .trim()
    .replace(/\s+/g, '-')
    .replace(FILENAME_ILLEGAL, '')
    .replace(CONTROL_CHARS, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (summary === '') {
    throw new Error('devlog 摘要拿不到 title —— 不自己编，请先给账行标题')
  }
  // 截断按字数算（`Array.from` 走码点），中文不会被劈开；切在连字符上也要收掉。
  return Array.from(summary).slice(0, DEVLOG_SUMMARY_MAX).join('').replace(/-+$/g, '')
}

/**
 * devlog 的目标文件名（D3：`t-YYYYMMDD-NN_<内容摘要>.md`）。
 *
 * ⚠️ **摘要必须来自真实标题**：拿不到就抛（见 `devlogSummary`）。
 * 任何调用方都不许在这里塞默认词 —— 那是「静默编数据」。
 *
 * @param {string} id `t-YYYYMMDD-NN`
 * @param {string} title 账行「标题」列
 * @returns {string}
 */
export function devlogFileName(id, title) {
  return `${id}_${devlogSummary(title)}.md`
}

/** 项目级配置文件名（U5 / §5.6）。插件全局安装，配置必须落项目里。 */
export const HANDOFF_CONFIG_PATH = join('.dsh', 'handoff.yaml')

/**
 * 配置默认值。**真写默认关**。
 *
 * 与 `MODULE7` §5.4 的差异（要如实记）：那里说 Config 用 schemastery 的
 * `z.object({...})`。但这个插件刻意零依赖（装进 profile 后解析不到
 * `@deepseek-ai/*`，`@deepseek-ai/schemastery` 也不在 profile 的 node_modules 里），
 * 所以这里手写解析 + 手写默认值。代价：没有 schema 校验，改由 `resolveHandoffConfig()`
 * 逐字段收敛，坏值回退默认并记进 `warnings`。
 */
export const DEFAULT_HANDOFF_CONFIG = Object.freeze({
  /** 真写总开关。false = 一律不落盘（模型侧 limbs_* 与面板侧都只回显）。 */
  write: false,
  /** 热注入总开关（模块八新增，默认开）。false = assemble 一律不注入。 */
  inject: true,
  /** 写完跑哪个自检脚本。空串 = 自动探测。 */
  checkCommand: '',
  /** 账表滑窗行数（assemble 用）。 */
  ledgerRecent: LEDGER_RECENT_LIMIT,
})

/** 极简 YAML 解析：只支持 `key: value` 单层标量与 `#` 注释。够用就不引依赖。 */
export function parseHandoffYaml(text) {
  const out = {}
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim()
    if (line === '') continue
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(line)
    if (match === null) continue
    let value = match[2].trim()
    if (value === '') { out[match[1]] = ''; continue }
    if (/^(true|yes|on)$/i.test(value)) { out[match[1]] = true; continue }
    if (/^(false|no|off)$/i.test(value)) { out[match[1]] = false; continue }
    if (/^-?\d+$/.test(value)) { out[match[1]] = Number(value); continue }
    out[match[1]] = value.replace(/^['"]|['"]$/g, '')
  }
  return out
}

/**
 * 把磁盘值收敛成可信配置；坏值逐条回退默认，并留下 `warnings`。
 *
 * @param {object} [raw]
 * @returns {{config: object, warnings: string[], found: boolean}}
 */
export function resolveHandoffConfig(raw) {
  const warnings = []
  const config = { ...DEFAULT_HANDOFF_CONFIG }
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const found = Object.keys(source).length > 0

  if ('write' in source) {
    if (typeof source.write === 'boolean') config.write = source.write
    else warnings.push(`write=${JSON.stringify(source.write)} 不是布尔值，回退 false`)
  }
  if ('inject' in source) {
    if (typeof source.inject === 'boolean') config.inject = source.inject
    else warnings.push(`inject=${JSON.stringify(source.inject)} 不是布尔值，回退 true`)
  }
  if ('checkCommand' in source) {
    if (typeof source.checkCommand === 'string') config.checkCommand = source.checkCommand
    else warnings.push(`checkCommand 不是字符串，回退自动探测`)
  }
  if ('ledgerRecent' in source) {
    const value = Number(source.ledgerRecent)
    if (Number.isInteger(value) && value > 0 && value <= 100) config.ledgerRecent = value
    else warnings.push(`ledgerRecent=${JSON.stringify(source.ledgerRecent)} 不合法，回退 ${LEDGER_RECENT_LIMIT}`)
  }
  for (const key of Object.keys(source)) {
    if (!(key in DEFAULT_HANDOFF_CONFIG)) warnings.push(`未知配置项 ${key}（忽略）`)
  }
  return { config, warnings, found }
}

/**
 * 读项目级配置；文件缺失 = 用默认值（**不报错**）。
 *
 * 返回值里 `exists` 与 `found` **不是一回事**，别混：
 *   · `exists`  = `.dsh/handoff.yaml` 这个文件在不在（`readFile` 成功与否）
 *   · `found`   = 文件里有没有**任何**可解析的配置项（`resolveHandoffConfig` 的判据）
 * 一份只有注释的空配置文件是「存在但零配置项」：`exists=true` / `found=false`，
 * 此时生效值全是默认值。热注入的开关判据用的是 `exists`（见 `createHandoffAssembler`），
 * 因为「这个目录到底有没有声明过自己是本项目」只能由文件在不在回答。
 *
 * @param {string} projectRoot
 * @returns {Promise<{config: object, warnings: string[], path: string, exists: boolean, found: boolean}>}
 */
export async function readHandoffConfig(projectRoot) {
  const path = join(resolve(projectRoot), HANDOFF_CONFIG_PATH)
  let text = null
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return { ...resolveHandoffConfig({}), raw: {}, path, exists: false, found: false }
  }
  const raw = parseHandoffYaml(text)
  return { ...resolveHandoffConfig(raw), raw, path, exists: true }
}

/**
 * 真闸的三级生效配置：代码默认 → 全局 defaults.yaml → 项目 .dsh/handoff.yaml。
 * 项目显式写过的键优先；项目没写的继承全局；全局没写的继承代码默认。
 *
 * `ctx` 为 undefined 时退化成「只读项目级」（等价 `readHandoffConfig`）——
 * 离线测试直接调 `runXxx` 不传 ctx 时走这条，行为不变。
 *
 * @param {string} projectRoot
 * @param {object} [ctx] Host ctx（取 DSH_HOME 读全局 defaults.yaml 用）
 * @returns {Promise<object>} 形状同 readHandoffConfig，外加 sources / global
 */
export async function readEffectiveHandoffConfig(projectRoot, ctx) {
  const project = await readHandoffConfig(projectRoot)
  if (ctx === undefined || ctx === null) return project
  const global = await readGlobalHandoffConfig(ctx)
  const config = { ...DEFAULT_HANDOFF_CONFIG }
  const sources = {}
  for (const key of Object.keys(DEFAULT_HANDOFF_CONFIG)) sources[key] = 'code'
  for (const key of Object.keys(global.raw ?? {})) {
    if (key in config) { config[key] = global.config[key]; sources[key] = 'global' }
  }
  for (const key of Object.keys(project.raw ?? {})) {
    if (key in config) { config[key] = project.config[key]; sources[key] = 'project' }
  }
  return {
    ...project,
    config,
    sources,
    warnings: [...global.warnings, ...project.warnings],
    global: { path: global.path, exists: global.exists },
  }
}

// ── 权限档（U6 / §5.3）────────────────────────────────────────────────

/**
 * 读当前会话的权限档。**read-only 直接抛错**，绝不静默跳过（§八#6）。
 *
 * @param {object} ctx
 * @param {object} [session]
 * @returns {{mode: string, workspaceRoot: string|null}}
 * @throws {Error} 只读时
 */
export function assertWritablePolicy(ctx, session) {
  const service = typeof ctx?.get === 'function' ? ctx.get('sandboxPolicy') : undefined
  if (service === undefined || service === null || typeof service.resolve !== 'function') {
    // 服务缺席 ≠ 能写。按 fail-safe 处理：拿不到策略就不许写。
    throw new Error('拿不到 sandboxPolicy 服务，无法确认工作区可写；本次写入已取消。'
      + '（这是 fail-safe：宁可不写，也不静默当通过）')
  }
  const policy = service.resolve(session === undefined ? {} : { session })
  const mode = String(policy?.mode ?? '')
  if (mode === 'read-only') {
    throw new Error('工作区为只读（read-only），无法写入 Docs/devlog/ 与 PROJECT_PROGRESS.md；'
      + '请切到 workspace-write 后再说一次「任务收尾」。')
  }
  if (mode !== 'workspace-write' && mode !== 'danger-full-access') {
    throw new Error(`无法识别的权限档 ${JSON.stringify(mode)}；本次写入已取消。`)
  }
  return { mode, workspaceRoot: policy?.workspaceRoot ?? null }
}
