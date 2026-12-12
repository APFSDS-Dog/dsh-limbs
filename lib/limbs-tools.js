/**
 * 新工具面（R8 / 第二步）：六个工具替掉旧的动作步工具。
 *
 * ── 为什么从「动作步」改成「意图」─────────────────────────────────────
 *
 * 旧工具按**动作步骤**切（lookup / dry-run / commit / request-token / …），
 * 于是「收尾」一件事要模型连调三次、中间还要等口令令牌。那是把**实现细节**
 * 暴露给了模型。
 *
 * 新工具按**意图**切：
 *
 *   limbs_state   读任意一段（账本 / 待拍板 / 已拍板 / 事实 / 任务 / 冷存档）
 *   limbs_close   收尾：一个动作写 task + 账行 + 重建投影
 *   limbs_facts   实测状态快照：整节替换（只核对事实、不记任务）
 *   limbs_edit    人写小节 / 前言正文：整段替换（改文档里的手工说明文字）
 *   limbs_decide  决策记账：待拍板 / 已拍板 / 重开
 *   limbs_render  手动重建投影（平时自动，出问题兜底）
 *
 * ── 闸 ────────────────────────────────────────────────────────────────
 *
 * 两道：① `.dsh/handoff.yaml` 里 `write: true` 才写（各 runXxx 里查）；
 *       ② 权限档（execute 层查 `assertWritablePolicy`，read-only 拒写）。
 * 令牌那一套去掉了 —— 自用单机、`state.json` 不进 git、投影可随时重建，
 * 防的是「模型自作主张写盘」，而这一件事 `write: true` 已经防住了。
 */

import { resolve } from 'node:path'
import { readdir, readFile, mkdir, writeFile, rename, unlink } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  readState,
  writeState,
  upsertLedger,
  upsertTask,
  upsertPending,
  lockDecision,
  reopenDecision,
  nextTaskId,
  nextDecisionId,
  isoDate,
  createEmptyState,
  LEDGER_STATUSES,
  TASK_ID_PATTERN,
  setFacts,
  withWriteLock,
} from './state.js'
import { renderAll, mergeLiteralFromDisk, splitSections, cell, DEFAULT_PROGRESS_LAYOUT, DEFAULT_STATUS_LAYOUT } from './render.js'
import { buildLayout, parseLegacyPending, parseLegacyLocked, parseLegacyStatus } from './migrate.js'
import { recoverFromDisk, hasRecovered } from './recover.js'
import { readEffectiveHandoffConfig, HANDOFF_CONFIG_PATH, assertWritablePolicy, LEDGER_RECENT_LIMIT } from './handoff.js'

// ─────────────────────────────────────────────────────────────────────
// 写盘前的真源安全检查（2026-12-12 修 P0）
// ─────────────────────────────────────────────────────────────────────

/**
 * 探测「磁盘上有生成类数据、真源却不存在」的旧项目。
 *
 * 为什么需要：`state.json` 不入库，新 clone / 新工作树 / `git clean` 之后必然没有它。
 * 此时直接收尾，`recover.js` 只能补回账表，**待拍板 / 已拍板 / 实测快照补不回** ——
 * 下一次投影就把它们抹成空白。有旧数据就必须先 `limbs_render migrate:true`。
 *
 * @param {string} projectRoot
 * @returns {Promise<string>} 形如「待拍板 3 条 / 已拍板 44 条」；没有则空串
 */
async function detectLegacyGeneratedData(projectRoot) {
  const parts = []
  try {
    const text = await readFile(join(projectRoot, 'PROJECT_PROGRESS.md'), 'utf8')
    const pending = parseLegacyPending(text).items
    const locked = parseLegacyLocked(text).items
    if (pending.length > 0) parts.push(`待拍板 ${pending.length} 条`)
    if (locked.length > 0) parts.push(`已拍板 ${locked.length} 条`)
  } catch { /* 没有这份文件就没什么可探测的 */ }
  try {
    const text = await readFile(join(projectRoot, 'PROJECT_STATUS.md'), 'utf8')
    const facts = parseLegacyStatus(text).items
    if (facts.length > 0) parts.push(`实测快照 ${facts.length} 条`)
  } catch { /* 同上 */ }
  return parts.join(' / ')
}

/**
 * 写盘前置检查：真源读坏了、或旧数据还没迁移，一律拒绝落盘。
 *
 * 返回 `null` = 可以写；返回对象 = 拒绝并用它当工具输出。
 *
 * @param {{exists: boolean, corrupt: boolean, readError: string|null, warnings: string[]}} read
 * @param {string} projectRoot
 * @param {{checkMissing?: boolean}} [options] `checkMissing` = 状态文件不存在时也要探测旧数据
 * @returns {Promise<{ok: false, text: string}|null>}
 */
async function guardStateForWrite(read, projectRoot, options = {}) {
  const tail = [
    '',
    '> 真源：`.dsh/limbs/state.json`',
    '> 它损坏时**先别写**：写盘会拿空状态重画投影，把已拍板与实测快照静默抹掉。',
    '> 处理顺序：① 备份 `.dsh/limbs/state.json`；② 修好 JSON 或删掉它；',
    '> ③ 删掉后调 `limbs_render`（`migrate: true`）从投影重建。',
  ].join('\n')
  if (read.corrupt === true) {
    return {
      ok: false,
      text: ['## ⛔ 状态文件损坏，本次不落盘', '',
        '`.dsh/limbs/state.json` 存在，但不是合法 JSON。', ...tail].join('\n'),
    }
  }
  if (typeof read.readError === 'string' && read.readError !== '') {
    return {
      ok: false,
      text: ['## ⛔ 状态文件读不出来，本次不落盘', '',
        `读盘错误：\`${read.readError}\``, ...tail].join('\n'),
    }
  }
  if (options.checkMissing === true && read.exists !== true) {
    const legacy = await detectLegacyGeneratedData(projectRoot)
    if (legacy !== '') {
      return {
        ok: false,
        text: [
          '## ⛔ 磁盘上有旧决策，但真源还不存在，本次不落盘',
          '',
          `检测到：${legacy}（在 Markdown 里，state.json 里没有）。`,
          '',
          '直接写会把它们当「不存在」重画掉。先迁移：',
          '',
          '1. 确认 `.dsh/handoff.yaml` 是 `write: true`',
          '2. 调 `limbs_render` 带 `migrate: true`（把旧 Markdown 读进状态模型，不改旧文件）',
          '3. 再回来重试本次操作',
        ].join('\n'),
      }
    }
  }
  return null
}

/** 工具输出契约：模型看到的是一段 Markdown 文本。 */
const TEXT_OUTPUT = {
  schema: { type: 'string' },
  render: (_args, value) => [{ type: 'text', text: String(value ?? '') }],
}

// ─────────────────────────────────────────────────────────────────────
// 写盘入参上限（2026-12-12 加固）
// ─────────────────────────────────────────────────────────────────────

/**
 * 防的是**模型一次塞爆 state.json**。
 *
 * `state.json` 是唯一真源：每次写工具都整份读进内存、改完整份写回；一条超长
 * 的 `value` / `body` 就能把它撑到几十 MB —— 之后每次收尾、每轮热注入都跟着
 * 变慢，投影还会渲染成一张没人读得动的表。上限取得**很宽松**（正常叙述远到
 * 不了），只拦异常输入；超限一律**拒绝并说清是哪一条**，不静默截断 ——
 * 截断会让人以为「写全了」，那比报错更坏。
 */
const MAX_FACTS_ITEMS = 200
/** 快照单条上限（按字符）：`name` 是一行标签，`value` / `how` 是一句实测与依据。 */
const MAX_FACT_NAME_CHARS = 80
const MAX_FACT_VALUE_CHARS = 300
const MAX_FACT_HOW_CHARS = 300
/** 人写小节正文上限（按 UTF-8 字节，中文不低估）。 */
const MAX_EDIT_BODY_BYTES = 64 * 1024
/** 收尾账行两列上限（按字符）：结论与 next 都是「一句话」。 */
const MAX_CLOSE_CONCLUSION_CHARS = 500
const MAX_CLOSE_NEXT_CHARS = 500
/** 收尾四段（goal / confirmed_facts / excluded_paths / todos）各自的字节上限。 */
const MAX_CLOSE_SECTION_BYTES = 16 * 1024

/** 按**字符**（码点）数长度 —— 与 `title` 的 15 字口径一致，emoji 不算两个。 */
const charCount = (text) => Array.from(String(text ?? '')).length
/** 按 UTF-8 **字节**数算大小（`'中'.length === 1` 但占 3 字节，别用 length 低估）。 */
const byteCount = (text) => Buffer.byteLength(String(text ?? ''), 'utf8')

export const STATE_TOOL_NAME = 'limbs_state'
export const CLOSE_TOOL_NAME = 'limbs_close'
export const RENDER_TOOL_NAME = 'limbs_render'
export const DECIDE_TOOL_NAME = 'limbs_decide'

/** 默认项目根（拿不到会话 cwd 时的兜底 —— 不是「本仓库」的意思，见 applyLimbsTools）。 */
const MODULE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 两份会被投影重写的文档（人写小节的回收来源）。 */
const LITERAL_SOURCES = [
  ['progress', 'PROJECT_PROGRESS.md', 'progressPreamble', DEFAULT_PROGRESS_LAYOUT],
  ['status', 'PROJECT_STATUS.md', 'statusPreamble', DEFAULT_STATUS_LAYOUT],
]

/**
 * 磁盘上「明显是生成类」的小节标题。回收新增小节时跳过它们 ——
 * 否则用户把账表标题改成「甲、干活记录」，整张表会被当成 literal 再画一遍。
 */
const GENERATED_HEADING = /任务账|账本|进度账|待拍板|已拍板|已定|快照|工程身份|项目身份/

/**
 * 把磁盘上人写小节的正文收进 `state.layout`。
 *
 * 三种情况：
 *   ① **首次**（layout 为空）：磁盘有文件就从它建布局（保留人写小节），
 *      没有就用默认布局 —— 这是新项目第一次收尾的路径；
 *   ② layout 已有：同标题的 literal 小节用磁盘正文覆盖（人改 → 保留）；
 *   ③ 磁盘上多出来的、不像生成类的小节：追加成 literal（人新加的「备注」等）。
 *
 * 写盘前必须跑一次：否则「人在 Markdown 里改了『当前阶段』」会在下一次
 * 收尾 / 重建投影时被 state 里的旧正文盖掉。返回 `changed` 供调用方决定
 * 要不要把 state 重新落盘（不改就不写，避免无谓 mtime 变动）。
 *
 * @param {string} projectRoot
 * @param {object} state
 * @returns {Promise<{state: object, changed: boolean}>}
 */
async function syncLiteralFromDisk(projectRoot, state) {
  let next = state
  let changed = false
  for (const [key, file, preambleKey, defaultLayout] of LITERAL_SOURCES) {
    let text = null
    try {
      text = await readFile(join(projectRoot, file), 'utf8')
    } catch { /* 文件不在 = 没有手写内容可收 */ }

    const current = Array.isArray(next.layout?.[key]) ? next.layout[key] : null
    if (current === null || current.length === 0) {
      const built = text === null ? null : buildLayout(text)
      next = {
        ...next,
        layout: {
          ...(next.layout ?? {}),
          [key]: built === null ? defaultLayout.map(section => ({ ...section })) : built.sections,
          [preambleKey]: built === null
            ? String(next.layout?.[preambleKey] ?? '')
            : built.preamble,
        },
      }
      changed = true
      continue
    }
    if (text === null) continue

    const merged = mergeLiteralFromDisk(next, { [key]: text })
    if (JSON.stringify(merged.layout[key]) !== JSON.stringify(current)) {
      next = merged
      changed = true
    }

    const split = splitSections(text)
    const known = new Set(next.layout[key].map(section => String(section.heading ?? '').trim()))
    const extras = []
    for (const section of split.sections) {
      const heading = section.heading.trim()
      if (known.has(heading)) continue
      if (GENERATED_HEADING.test(heading)) continue
      if (section.body.trim() === '') continue
      extras.push({ level: section.level, heading, kind: 'literal', body: section.body.trim() })
      known.add(heading)
    }
    if (extras.length > 0) {
      next = { ...next, layout: { ...next.layout, [key]: [...next.layout[key], ...extras] } }
      changed = true
    }
  }
  return { state: next, changed }
}

// ─────────────────────────────────────────────────────────────────────
// 投影写盘
// ─────────────────────────────────────────────────────────────────────

/**
 * 把「回收时的问题」拼进工具输出。
 *
 * ⚠️ **只展示、不阻断**：`ok` 仍由「写盘是否成功」决定。这些问题指的是
 * 磁盘上有、却读不进 state 的东西（例如某份 devlog 读不出来被跳过）。
 * 静默吞掉就等于让人以为「全收进来了」—— 下一次投影照样按 state 重画，
 * 那份没读进来的内容就真没了。展示出来，人还能去救。
 *
 * @param {string[]} problems
 * @returns {string} 没有问题时空串（调用方直接拼接，不额外判断）
 */
function recoveryProblemBlock(problems) {
  const list = Array.isArray(problems)
    ? problems.filter(item => typeof item === 'string' && item.trim() !== '')
    : []
  if (list.length === 0) return ''
  return ['', '### ⚠️ 回收时的问题', '', ...list.map(item => `- ${item}`)].join('\n')
}

/**
 * 给**模型**看的错误文本：绝对路径收成项目内相对路径，剩下的绝对路径只留文件名。
 *
 * 为什么模型这一侧也收：这段文本会进对话上下文，`C:\Users\xxx\...` 既没用
 * 又是在往外抖磁盘结构。项目内相对路径（`.dsh/limbs/state.json`）要留着 ——
 * 那才是模型该去处理的东西。完整 message 由 `writeProjection` 的调用方
 * 通过 `console.warn` 留在 Host 日志（见 `writeProjection` 的 catch）。
 *
 * @param {string} projectRoot
 * @param {unknown} error
 * @returns {string}
 */
function modelErrorText(projectRoot, error) {
  const message = error instanceof Error ? error.message : String(error)
  const root = String(projectRoot ?? '').replace(/[\\/]+$/, '')
  let text = message
  if (root !== '') {
    // Windows 上大小写不敏感、分隔符两种都可能出现，三种写法都试一遍。
    const forms = new Set([root, root.replace(/\\/g, '/'), root.replace(/\//g, '\\')])
    for (const form of forms) {
      text = text.split(form + '\\').join('').split(form + '/').join('')
    }
  }
  return text.replace(
    /(?:[A-Za-z]:[\\/]|\\\\[^\\/\s]+[\\/])(?:[^\\/\s'"`<>|,;：，。；、]+[\\/])*[^\\/\s'"`<>|,;：，。；、]*/g,
    (token) => token.replace(/[\\/]+$/, '').split(/[\\/]/).filter(part => part !== '').pop() ?? '',
  )
}

/**
 * 把 state 渲染成 Markdown 并写盘。**这是投影写盘，不是改真源。**
 *
 * 只写「状态模型负责的那几份」：`PROJECT_PROGRESS.md`、`PROJECT_STATUS.md`、
 * 以及 `Docs/devlog/t-*.md`。别的文件一处不碰。
 *
 * ⚠️ **历史档案（带 `rawBody` 的任务）只在字节真的不同时才写**。
 * 否则每次收尾都会把 39 份历史 devlog 重写一遍 —— 内容没变、行尾符却可能变，
 * git 里就会出现 18 个「改了但其实没改」的文件。2026-12-07 实测踩过。
 *
 * @param {string} projectRoot
 * @param {object} state
 * @returns {Promise<{written: string[], skipped: string[], failed: Array<{path: string, error: string}>}>}
 */
export async function writeProjection(projectRoot, state) {
  const files = renderAll(state)
  const written = []
  const skipped = []
  const failed = []
  // 比较时忽略行尾差异：Windows 上历史文件是 CRLF，渲染出来是 LF。
  // 只比「规范化后的正文」——一致就跳过，避免每次收尾都把一批文件改成 LF、
  // 在 git 里留下一堆「改了但其实没改」的脏记录（2026-12-08 实测 6 份）。
  const normalize = (text) => String(text).replace(/\r\n/g, '\n')
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(projectRoot, relPath)
    const display = relPath.split('\\').join('/')
    // 历史档案与普通投影一视同仁：磁盘上已经一致就跳过（连 mtime 都不动）。
    try {
      const existing = await readFile(full, 'utf8')
      if (normalize(existing) === normalize(content)) { skipped.push(display); continue }
    } catch { /* 文件不在 → 下面照常写 */ }
    try {
      await mkdir(dirname(full), { recursive: true })
      // 投影也要原子写：直接 writeFile 写到一半断电，账本会留在半截状态。
      // 投影虽然能从 state 重建，但「重建之前先看到一份坏文件」本身就是事故。
      const temporary = `${full}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`
      await writeFile(temporary, content, 'utf8')
      try {
        await rename(temporary, full)
      } catch (error) {
        try { await unlink(temporary) } catch { /* 清不掉不掩盖原始错误 */ }
        throw error
      }
      written.push(display)
    } catch (error) {
      // 完整 message（含绝对路径）只进 Host 日志；给模型的文本走 modelErrorText。
      try {
        console.warn('[dsh-limbs] 投影写盘失败（完整信息）：', error instanceof Error ? error.message : String(error))
      } catch { /* 日志写不出去不掩盖原始失败 */ }
      failed.push({
        path: display,
        error: modelErrorText(projectRoot, error),
      })
    }
  }
  return { written, skipped, failed }
}

// ─────────────────────────────────────────────────────────────────────
// limbs_state —— 读
// ─────────────────────────────────────────────────────────────────────

function renderLedger(rows) {
  if (rows.length === 0) return '_账表为空。_'
  const lines = ['| id | 标题 | 状态 | 结论 | 存档 | next |', '|---|---|---|---|---|---|']
  for (const row of rows) {
    lines.push(`| \`${cell(row.id)}\` | ${cell(row.title)} | \`${cell(row.status)}\` | ${cell(row.conclusion)} | ${cell(row.archive)} | ${cell(row.next)} |`)
  }
  return lines.join('\n')
}

function renderPending(items) {
  if (items.length === 0) return '_无待拍板条目。_'
  const lines = ['| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 建议 | 阻塞？ |', '|---|---|---|---|---|---|']
  for (const item of items) {
    lines.push(`| ${cell(item.q)} | ${cell(item.topic)} | ${cell(item.why)} | ${cell(item.options)} | ${cell(item.suggestion)} | ${cell(item.blocking)} |`)
  }
  return lines.join('\n')
}

function renderLocked(items) {
  if (items.length === 0) return '_尚无已拍板条目。_'
  const lines = ['| 编号 | 结论 | 拍板时间 |', '|---|---|---|']
  for (const item of items) {
    lines.push(`| ${cell(item.q)} | ${cell(item.conclusion)} | ${cell(item.at)} |`)
  }
  return lines.join('\n')
}

function renderFacts(facts) {
  const head = `_核对日期：${facts.checkedAt ?? '—'}_`
  if (facts.items.length === 0) return head + '\n\n_尚无快照条目。_'
  const lines = [head, '', '| 项 | 实测值 | 怎么核的 |', '|---|---|---|']
  for (const item of facts.items) {
    lines.push(`| ${cell(item.name)} | ${cell(item.value)} | ${cell(item.how)} |`)
  }
  return lines.join('\n')
}

/**
 * 取某一份 devlog 正文（冷存档）。读不到返回 null。
 *
 * @param {string} projectRoot
 * @param {string} id
 * @param {string} file 状态里记的真实文件名
 */
async function readDevlogText(projectRoot, id, file) {
  if (typeof file !== 'string' || file === '') return null
  try {
    return await readFile(join(projectRoot, 'Docs', 'devlog', file), 'utf8')
  } catch {
    return null
  }
}

/**
 * 列出 devlog 目录里的实际文件（用于对账：state 里记的 file 到底在不在）。
 */
async function listDevlogFiles(projectRoot) {
  try {
    return new Set(await readdir(join(projectRoot, 'Docs', 'devlog')))
  } catch {
    return new Set()
  }
}

const STATE_SECTIONS = ['ledger', 'pending', 'locked', 'facts', 'tasks']

/**
 * 执行 `limbs_state`。
 *
 * @param {object} args
 * @param {string} projectRoot
 * @returns {Promise<string>}
 */
export async function runState(args, projectRoot) {
  const read = await readState(projectRoot)
  const warnings = [...read.warnings]
  let state = read.state
  const exists = read.exists
  const section = typeof args?.section === 'string' ? args.section.trim() : ''
  const id = typeof args?.id === 'string' ? args.id.trim() : ''
  const keyword = typeof args?.keyword === 'string' ? args.keyword.trim() : ''
  const limit = Number.isInteger(args?.limit) && args.limit > 0 ? args.limit : LEDGER_RECENT_LIMIT

  const blocks = []
  if (!exists) {
    // 纯面板用户：面板收尾只写 Markdown，不写 state。这时若直接说「没有状态文件」，
    // 他就读不到自己刚收的账 —— 与注入的判据（R14）不一致。先回收一份只读视图。
    const recovered = await recoverFromDisk(projectRoot, createEmptyState({ root: projectRoot }))
    const hasAny = recovered.state.ledger.length > 0
      || recovered.state.pending.length > 0
      || recovered.state.facts.items.length > 0
      || recovered.state.tasks.length > 0
    if (!hasAny) {
      blocks.push('> ⚠️ 这个项目还没有状态文件（`.dsh/limbs/state.json`）。')
      blocks.push('> 第一次收尾时自动建立；也可以调 `limbs_render` 从旧 Markdown 迁移。')
      return blocks.join('\n\n')
    }
    state = recovered.state
    warnings.push('没有 state.json，以下是从磁盘 Markdown 回收的视图（只读，本次不回写）')
  }
  if (warnings.length > 0) {
    blocks.push('> ⚠️ 状态文件有 ' + warnings.length + ' 处问题（已按容错处理）：')
    for (const warning of warnings) blocks.push(`> - ${warning}`)
  }

  // 取单份冷存档
  if (id !== '') {
    const task = state.tasks.find(entry => entry.id === id)
    if (task === undefined) {
      blocks.push(`### 冷存档 \`${id}\`\n\n状态里没有这个任务。`)
    } else {
      const missing = !(await listDevlogFiles(projectRoot)).has(task.file)
      const text = await readDevlogText(projectRoot, id, task.file)
      if (text === null) {
        blocks.push(`### 冷存档 \`${id}\`\n\n状态里记的文件名是 \`${task.file}\`，但磁盘上读不到。`)
      } else {
        blocks.push(`### 冷存档 \`${id}\`${missing ? '（⚠️ 文件名与磁盘不符）' : ''}\n\n来源：\`Docs/devlog/${task.file}\`\n\n${text}`)
      }
    }
    return blocks.join('\n\n')
  }

  // 关键词检索账表
  if (keyword !== '') {
    const needle = keyword.toLowerCase()
    const hit = state.ledger.filter(row =>
      [row.id, row.title, row.conclusion, row.next].some(field => String(field).toLowerCase().includes(needle)))
    blocks.push(`### 账表检索「${keyword}」（${hit.length} 行）`)
    blocks.push(renderLedger(hit))
    return blocks.join('\n\n')
  }

  // 整段读
  const wanted = section === '' || !STATE_SECTIONS.includes(section) ? STATE_SECTIONS : [section]
  if (section !== '' && !STATE_SECTIONS.includes(section)) {
    blocks.push(`> 未知段 \`${section}\`，可用的有：${STATE_SECTIONS.join(' / ')}。以下按全量返回。`)
  }
  if (wanted.includes('ledger')) {
    const rows = state.ledger.slice(-limit)
    blocks.push(`## 任务账（最近 ${rows.length} / 共 ${state.ledger.length} 行）`)
    blocks.push(renderLedger(rows))
  }
  if (wanted.includes('pending')) {
    blocks.push(`## 待拍板（${state.pending.length} 条）`)
    blocks.push(renderPending(state.pending))
  }
  if (wanted.includes('locked')) {
    blocks.push(`## 已拍板（${state.locked.length} 条）`)
    blocks.push(renderLocked(state.locked))
  }
  if (wanted.includes('facts')) {
    blocks.push('## 实测状态快照')
    blocks.push(renderFacts(state.facts))
  }
  if (wanted.includes('tasks')) {
    const rows = state.tasks.slice(-limit).reverse()
    blocks.push(`## 任务冷存档（最近 ${rows.length} / 共 ${state.tasks.length} 份）`)
    blocks.push(rows.length === 0
      ? '_尚无任务。_'
      : rows.map(task => `- \`${task.id}\` ${task.title}（${task.date}，${task.status}）→ \`${task.file}\``).join('\n'))
  }
  return blocks.join('\n\n')
}

// ─────────────────────────────────────────────────────────────────────
// limbs_close —— 收尾
// ─────────────────────────────────────────────────────────────────────

/**
 * 执行 `limbs_close`：一个动作写 task + 账行 + 重建投影。
 *
 * 闸有两道：`.dsh/handoff.yaml` 的 `write: true`（此处）+ 权限档
 * （`applyLimbsTools` 的 execute 层已查 `assertWritablePolicy`）。
 * 没这个文件或写了 false → **拒绝写，但把要写的内容原样回显**（模型能核对）。
 *
 * @param {object} args
 * @param {string} projectRoot
 * @param {Date} [now]
 * @returns {Promise<{ok: boolean, text: string, id?: string, written?: string[]}>}
 */
export async function runClose(args, projectRoot, now = new Date(), ctx) {
  return withWriteLock(projectRoot, () => runCloseLocked(args, projectRoot, now, ctx))
}

/** `runClose` 的锁内主体（Q25：写盘互斥队列，见 `state.js` 的 `withWriteLock`）。 */
async function runCloseLocked(args, projectRoot, now, ctx) {
  const configRead = await readEffectiveHandoffConfig(projectRoot, ctx)
  if (configRead.config.write !== true) {
    const preview = renderClosePreview(args, projectRoot, now)
    return {
      ok: false,
      text: [
        '## ⛔ 真写没开，本次不落盘',
        '',
        `判据：\`${HANDOFF_CONFIG_PATH}\` 的 \`write\` 必须是 \`true\`（现在读到的文件${configRead.exists ? '' : '**不存在**'}）。`,
        '',
        preview,
      ].join('\n'),
    }
  }

  const title = String(args?.title ?? '').trim()
  if (title === '') return { ok: false, text: '⛔ 缺 `title`，收尾必须写清楚这个任务叫什么。' }
  if (Array.from(title).length > 15) {
    return { ok: false, text: `⛔ \`title\` 超过 15 字（现在 ${Array.from(title).length} 字）。账表一行放不下。` }
  }
  const status = String(args?.status ?? 'done').trim()
  if (!LEDGER_STATUSES.includes(status)) {
    return { ok: false, text: `⛔ \`status\` 必须是 ${LEDGER_STATUSES.join(' / ')} 之一。` }
  }
  const conclusion = String(args?.conclusion ?? '').trim()
  if (conclusion === '') return { ok: false, text: '⛔ 缺 `conclusion`，账行的结论列不能空。' }
  // 入参上限（见文件顶部常量注释）：账行结论 / next 是「一句话」，超了拒写。
  if (charCount(conclusion) > MAX_CLOSE_CONCLUSION_CHARS) {
    return {
      ok: false,
      text: `⛔ \`conclusion\` 超过 ${MAX_CLOSE_CONCLUSION_CHARS} 字（现在 ${charCount(conclusion)} 字）。`
        + '账行结论是一句话；长说明写进 devlog 的 goal / todos。',
    }
  }
  const nextText = typeof args?.next === 'string' && args.next.trim() !== '' ? args.next.trim() : '—'
  if (charCount(nextText) > MAX_CLOSE_NEXT_CHARS) {
    return {
      ok: false,
      text: `⛔ \`next\` 超过 ${MAX_CLOSE_NEXT_CHARS} 字（现在 ${charCount(nextText)} 字）。`
        + '「下一步」写一句就够，细节放 devlog。',
    }
  }

  // ⚠️ 收尾前先回收：磁盘上可能已有面板写的账行（state 不知道），
  // 不收进来就会在「写 state → 重建投影」这一步被冲掉。
  // 回收**只增不删**，已有条目一律 state 赢。
  const read = await readState(projectRoot)
  // 真源坏了 / 旧数据还没迁移 → 拒绝写（否则待拍板与快照会被静默抹掉）。
  const blocked = await guardStateForWrite(read, projectRoot, { checkMissing: true })
  if (blocked !== null) return blocked
  const recovery = await recoverFromDisk(projectRoot, read.state)
  // 先把磁盘上人写小节的正文收回来，再写 —— 否则收尾会把「当前阶段」之类的手改盖掉。
  const synced = await syncLiteralFromDisk(projectRoot, recovery.state)
  const state = synced.state
  const explicitId = typeof args?.id === 'string' ? args.id.trim() : ''
  // ⚠️ id 会进账表、devlog 文件名与 state。它必须严格是 `t-YYYYMMDD-NN`：
  // 带 `/`、`\` 或 `..` 的 id 会让渲染出的相对路径跑出项目根，
  // 投影写盘就成了「往项目外写文件」。
  if (explicitId !== '' && !TASK_ID_PATTERN.test(explicitId)) {
    return {
      ok: false,
      text: `⛔ \`id\` 必须形如 \`t-YYYYMMDD-NN\`（现在收到 ${JSON.stringify(explicitId)}）。`
        + recoveryProblemBlock(recovery.problems),
    }
  }
  const id = explicitId !== '' ? explicitId : nextTaskId(state, now)
  const sections = {}
  for (const key of ['goal', 'confirmed_facts', 'excluded_paths', 'todos']) {
    sections[key] = typeof args?.[key] === 'string' && args[key].trim() !== '' ? args[key] : null
    // 四段各自上限：这是 devlog 的摘要段，不是用来贴整篇文档的。
    if (sections[key] !== null && byteCount(sections[key]) > MAX_CLOSE_SECTION_BYTES) {
      return {
        ok: false,
        text: `⛔ \`${key}\` 超过 ${MAX_CLOSE_SECTION_BYTES / 1024}KB（现在 ${byteCount(sections[key])} 字节）。`
          + '四段是摘要：只写该段该有的结论，别把整篇文档贴进来。'
          + recoveryProblemBlock(recovery.problems),
      }
    }
  }

  const task = {
    id,
    title,
    date: isoDate(now),
    status,
    file: '',
    sections,
  }
  const row = {
    id,
    title,
    status,
    conclusion,
    archive: id,
    next: nextText,
  }

  let next = upsertTask(state, task)
  next = upsertLedger(next, row)
  // 渲染器会按标题算出文件名，回填进任务，让「状态里的 file」与磁盘一致。
  const projected = renderAll(next)
  const devlogKey = Object.keys(projected).find(key => key.includes(`${id}_`))
  if (devlogKey !== undefined) {
    const fileName = devlogKey.split(/[\\/]/).pop()
    next = upsertTask(next, { ...task, file: fileName })
  }
  next.project.updatedAt = isoDate(now)

  await writeState(projectRoot, next)
  const { written, failed } = await writeProjection(projectRoot, next)

  const lines = [
    '## ✅ 收尾已落盘',
    '',
    `- 任务：\`${id}\` · ${title}`,
    `- 状态：\`${status}\``,
    `- 真源：\`.dsh/limbs/state.json\``,
    '',
    '### 重建的投影',
    '',
    ...written.map(path => `- ${path}`),
  ]
  if (failed.length > 0) {
    lines.push('', '### ⚠️ 写失败的投影', '', ...failed.map(item => `- ${item.path}：${item.error}`))
  }
  return { ok: failed.length === 0, id, written, text: lines.join('\n') + recoveryProblemBlock(recovery.problems) }
}

function renderClosePreview(args, _projectRoot, _now) {
  const title = String(args?.title ?? '').trim()
  const status = String(args?.status ?? 'done').trim()
  return [
    '### 这次**会**写的内容',
    '',
    `- 账行标题：${title === '' ? '（缺）' : title}`,
    `- 状态：\`${status}\``,
    `- 结论：${String(args?.conclusion ?? '').trim() || '（缺）'}`,
    `- next：${String(args?.next ?? '').trim() || '—'}`,
    '',
    '> 要真写：在项目里建 `.dsh/handoff.yaml`，写一行 `write: true`。',
  ].join('\n')
}

// ─────────────────────────────────────────────────────────────────────
// limbs_facts —— 实测状态快照
// ─────────────────────────────────────────────────────────────────────

export const FACTS_TOOL_NAME = 'limbs_facts'

/** 核对日期只认 `YYYY-MM-DD`（与投影里的日期同一口径）。 */
const CHECKED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/**
 * 执行 `limbs_facts`：**整节替换** `PROJECT_STATUS.md` 的实测状态快照。
 *
 * 为什么单独一个工具、而不是塞进 `limbs_close`：
 *   · 快照是「当时的事实」，核对一次就该整节重写，不是追加一条任务；
 *   · 「只核对、不记任务」是真实场景（阶段中核对一次数字），塞进 close
 *     会逼模型为了更新快照先编一条账行。
 *
 * 闸与 `limbs_close` 同一道：`.dsh/handoff.yaml` 的 `write: true`。
 *
 * @param {object} args
 * @param {string} projectRoot
 * @param {Date} [now]
 * @returns {Promise<{ok: boolean, text: string, written?: string[]}>}
 */
export async function runFacts(args, projectRoot, now = new Date(), ctx) {
  return withWriteLock(projectRoot, () => runFactsLocked(args, projectRoot, now, ctx))
}

/** `runFacts` 的锁内主体（Q25：写盘互斥队列）。 */
async function runFactsLocked(args, projectRoot, now, ctx) {
  const configRead = await readEffectiveHandoffConfig(projectRoot, ctx)
  if (configRead.config.write !== true) {
    return {
      ok: false,
      text: [
        '## ⛔ 真写没开，本次不落盘',
        '',
        `判据：\`${HANDOFF_CONFIG_PATH}\` 的 \`write\` 必须是 \`true\`（现在读到的文件${configRead.exists ? '' : '**不存在**'}）。`,
        '',
        '这次会整节替换 `PROJECT_STATUS.md` 的「实测状态快照」。',
        '> 要真写：在项目里建 `.dsh/handoff.yaml`，写一行 `write: true`。',
      ].join('\n'),
    }
  }

  const checkedAt = String(args?.checkedAt ?? '').trim() || isoDate(now)
  if (!CHECKED_AT_PATTERN.test(checkedAt)) {
    return { ok: false, text: `⛔ \`checkedAt\` 必须是 YYYY-MM-DD（现在收到 ${JSON.stringify(checkedAt)}）。` }
  }
  const raw = Array.isArray(args?.items)
    ? args.items
    : (Array.isArray(args?.facts) ? args.facts : null)
  if (raw === null || raw.length === 0) {
    return { ok: false, text: '⛔ 缺 `items`：实测快照至少要有一条（每条形如 {name, value, how}）。' }
  }
  if (raw.length > MAX_FACTS_ITEMS) {
    return {
      ok: false,
      text: `⛔ \`items\` 最多 ${MAX_FACTS_ITEMS} 条（现在 ${raw.length} 条）。`
        + '快照是「当时的事实」，不是日志：只留现在还需要核对的项。',
    }
  }
  const items = []
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i]
    const name = String(entry?.name ?? '').trim()
    if (name === '') return { ok: false, text: `⛔ 第 ${i + 1} 条缺 \`name\`。` }
    const value = String(entry?.value ?? '').trim()
    const how = String(entry?.how ?? '').trim()
    // 单条上限：一条快照 = 一个标签 + 一句实测 + 一句依据，超了是拿表当文档用。
    for (const [key, text, max] of [
      ['name', name, MAX_FACT_NAME_CHARS],
      ['value', value, MAX_FACT_VALUE_CHARS],
      ['how', how, MAX_FACT_HOW_CHARS],
    ]) {
      if (charCount(text) > max) {
        return {
          ok: false,
          text: `⛔ 第 ${i + 1} 条的 \`${key}\` 超过 ${max} 字（现在 ${charCount(text)} 字）。`
            + '快照每条只写「测到什么、怎么测的」；长说明放文档里。',
        }
      }
    }
    items.push({ name, value, how })
  }

  // 与 close / decide 同一套写前动作：先回收磁盘账行，再收人写小节。
  const read = await readState(projectRoot)
  const blocked = await guardStateForWrite(read, projectRoot, { checkMissing: true })
  if (blocked !== null) return blocked
  const recovery = await recoverFromDisk(projectRoot, read.state)
  const synced = await syncLiteralFromDisk(projectRoot, recovery.state)
  let state = setFacts(synced.state, checkedAt, items)
  state = { ...state, project: { ...state.project, updatedAt: checkedAt } }
  await writeState(projectRoot, state)
  const { written, failed } = await writeProjection(projectRoot, state)

  const lines = [
    '## ✅ 实测快照已更新',
    '',
    `- 核对日期：${checkedAt}`,
    `- 条目：${items.length} 条`,
    '- 真源：`.dsh/limbs/state.json`',
    '',
    '### 写入的快照',
    '',
    ...items.map(item => `- ${item.name}：${item.value}`),
  ]
  if (failed.length > 0) {
    lines.push('', '### ⚠️ 写失败的投影', '', ...failed.map(item => `- ${item.path}：${item.error}`))
  }
  return {
    ok: failed.length === 0,
    written,
    text: lines.join('\n') + recoveryProblemBlock(recovery.problems),
  }
}

// ─────────────────────────────────────────────────────────────────────
// limbs_edit —— 人写小节 / 前言正文
// ─────────────────────────────────────────────────────────────────────

export const EDIT_TOOL_NAME = 'limbs_edit'

/** 能改的两份文档键（对应 `state.layout` 的 `progress` / `status`）。 */
const EDIT_FILES = ['status', 'progress']

/**
 * 执行 `limbs_edit`：**整段替换**某份投影里的人写小节正文或前言。
 *
 * 为什么单独一个工具（而不是让模型手改 Markdown / 手改 state）：
 *   · 投影 Markdown 手改会被下次渲染覆盖；state.json 手改绕过写盘闸；
 *   · 布局里的人写小节（literal）与前言本来就没有写入口 —— 这是 2026-12-08
 *     两轮收尾都记过的「缺前言 / literal 写入口」遗留。这里补上正规入口。
 *
 * 只认两类目标：
 *   · `section` 给了一个标题 → 改那份文档里**同名 literal 小节**的正文；
 *     生成类小节（账表 / 待拍板 / 快照 / 身份）由插件自动重画，拒绝手改。
 *   · `section` 不给 → 改那份文档的**前言**（`…Preamble`）。
 *
 * 闸与 `limbs_close` 同一道：`.dsh/handoff.yaml` 的 `write: true`。
 *
 * @param {object} args
 * @param {string} projectRoot
 * @param {Date} [now]
 * @returns {Promise<{ok: boolean, text: string, written?: string[]}>}
 */
export async function runEdit(args, projectRoot, now = new Date(), ctx) {
  return withWriteLock(projectRoot, () => runEditLocked(args, projectRoot, now, ctx))
}

/** `runEdit` 的锁内主体（Q25：写盘互斥队列）。 */
async function runEditLocked(args, projectRoot, now, ctx) {
  const configRead = await readEffectiveHandoffConfig(projectRoot, ctx)
  if (configRead.config.write !== true) {
    return {
      ok: false,
      text: [
        '## ⛔ 真写没开，本次不落盘',
        '',
        `判据：\`${HANDOFF_CONFIG_PATH}\` 的 \`write\` 必须是 \`true\`（现在读到的文件${configRead.exists ? '' : '**不存在**'}）。`,
        '',
        `这次会改：${String(args?.section ?? '').trim() === '' ? '前言' : '小节「' + String(args?.section).trim() + '」'}（\`${String(args?.file ?? '').trim()}\`）。`,
        '> 要真写：在项目里建 `.dsh/handoff.yaml`，写一行 `write: true`。',
      ].join('\n'),
    }
  }

  const file = String(args?.file ?? '').trim()
  if (!EDIT_FILES.includes(file)) {
    return { ok: false, text: `⛔ \`file\` 必须是 ${EDIT_FILES.join(' / ')} 之一（status = PROJECT_STATUS.md，progress = PROJECT_PROGRESS.md）。` }
  }
  const section = String(args?.section ?? '').trim()
  if (typeof args?.body !== 'string') {
    return { ok: false, text: '⛔ 缺 `body`（要写进去的新正文；给空串 = 清空该段）。' }
  }
  const body = args.body
  // 入参上限（见文件顶部常量注释）：整段替换≠整篇贴入。
  if (byteCount(body) > MAX_EDIT_BODY_BYTES) {
    return {
      ok: false,
      text: `⛔ \`body\` 超过 ${MAX_EDIT_BODY_BYTES / 1024}KB（现在 ${byteCount(body)} 字节）。`
        + '这里只放该小节/前言的正文；整篇文档请用系统编辑器改对应 Markdown。',
    }
  }

  // 与 close / facts / decide 同一套写前动作：先回收磁盘账行，再收人写小节。
  const read = await readState(projectRoot)
  const blocked = await guardStateForWrite(read, projectRoot, { checkMissing: true })
  if (blocked !== null) return blocked
  const recovery = await recoverFromDisk(projectRoot, read.state)
  const synced = await syncLiteralFromDisk(projectRoot, recovery.state)
  let state = synced.state
  const layout = state.layout ?? {}
  // 回收问题不阻断写入，但必须让人看见（同 close / facts / decide）。
  const recoveryNote = recoveryProblemBlock(recovery.problems)

  if (section === '') {
    // 改前言
    const preambleKey = file === 'status' ? 'statusPreamble' : 'progressPreamble'
    state = { ...state, layout: { ...layout, [preambleKey]: body } }
  } else {
    // 改小节
    const list = Array.isArray(layout[file]) ? layout[file] : []
    const idx = list.findIndex(s => String(s?.heading ?? '').replace(/^#+\s*/, '').trim() === section)
    if (idx < 0) {
      const existing = list.map(s => `「${String(s?.heading ?? '').replace(/^#+\s*/, '').trim()}」`).join(' / ')
      return { ok: false, text: `⛔ \`${file}\` 里没有小节「${section}」。现有小节：${existing || '（空）'}。` + recoveryNote }
    }
    if (list[idx].kind !== 'literal') {
      return { ok: false, text: `⛔ 「${section}」是生成类小节（kind=${list[idx].kind}），由插件自动重画，不能手改正文。` + recoveryNote }
    }
    const nextList = list.map((s, i) => (i === idx ? { ...s, body } : s))
    state = { ...state, layout: { ...layout, [file]: nextList } }
  }

  state = { ...state, project: { ...state.project, updatedAt: isoDate(now) } }
  await writeState(projectRoot, state)
  const { written, failed } = await writeProjection(projectRoot, state)

  const doc = file === 'status' ? 'PROJECT_STATUS.md' : 'PROJECT_PROGRESS.md'
  const target = section === '' ? `${doc} 前言` : `${doc} 的「${section}」`
  const lines = [
    '## ✅ 已更新',
    '',
    `- 目标：${target}`,
    '- 真源：`.dsh/limbs/state.json`',
    '',
    '### 重建的投影',
    '',
    ...written.map(path => `- ${path}`),
  ]
  if (failed.length > 0) {
    lines.push('', '### ⚠️ 写失败的投影', '', ...failed.map(item => `- ${item.path}：${item.error}`))
  }
  return {
    ok: failed.length === 0,
    written,
    text: lines.join('\n') + recoveryNote,
  }
}

// ─────────────────────────────────────────────────────────────────────
// limbs_render —— 重建投影
// ─────────────────────────────────────────────────────────────────────

/**
 * 执行 `limbs_render`。**只重建投影，不改真源。**
 *
 * 两种用法：
 *   · 状态文件已存在 → 按现有 state 重渲染（手改过 Markdown 被覆盖即在此发生）
 *   · 状态文件不存在 + `migrate: true` → 先迁移旧 Markdown，再渲染
 *
 * @param {object} args
 * @param {string} projectRoot
 * @param {Date} [now]
 * @returns {Promise<{ok: boolean, text: string, written: string[]}>}
 */
export async function runRender(args, projectRoot, now = new Date(), ctx) {
  return withWriteLock(projectRoot, () => runRenderLocked(args, projectRoot, now, ctx))
}

/** `runRender` 的锁内主体（Q25：写盘互斥队列）。 */
async function runRenderLocked(args, projectRoot, now, ctx) {
  const read = await readState(projectRoot)
  const { exists } = read
  if (!exists) {
    if (args?.migrate !== true) {
      return {
        ok: false,
        written: [],
        text: [
          '## ⛔ 这个项目还没有状态文件',
          '',
          '`.dsh/limbs/state.json` 不存在。两种做法：',
          '',
          '1. 旧项目迁移：再调一次，带 `migrate: true`（会把旧 Markdown 读进状态模型，**不改旧文件**）',
          '2. 新项目：直接 `limbs_close` 收第一笔，状态文件会自动建',
        ].join('\n'),
      }
    }
    // 迁移会在项目里建 state.json（写真源），必须与其它写工具同一道 write 闸 ——
    // 否则 write:false 的项目里模型也能凭 migrate:true 凭空建出真源（规则说 render 不改真源）。
    const configRead = await readEffectiveHandoffConfig(projectRoot, ctx)
    if (configRead.config.write !== true) {
      return {
        ok: false,
        written: [],
        text: [
          '## ⛔ 真写没开，本次不迁移',
          '',
          `迁移要建 \`.dsh/limbs/state.json\`（写真源），需要 \`${HANDOFF_CONFIG_PATH}\` 的 \`write: true\`（现在读到的文件${configRead.exists ? '' : '**不存在**'}）。`,
          '',
          '要真迁移：先把 `.dsh/handoff.yaml` 的 `write` 改成 `true`，再调一次 `limbs_render`（`migrate: true`）。',
        ].join('\n'),
      }
    }
    const { migrateFromLegacy } = await import('./migrate.js')
    const { state, problems } = await migrateFromLegacy(projectRoot, { name: '' })
    if (problems.length > 0) {
      return {
        ok: false,
        written: [],
        text: ['## ⚠️ 迁移有 ' + problems.length + ' 处问题，已中止（没有写任何文件）', '',
          ...problems.map(p => `- ${p}`)].join('\n'),
      }
    }
    state.project.updatedAt = isoDate(now)
    await writeState(projectRoot, state)
    const { written } = await writeProjection(projectRoot, state)
    return {
      ok: true,
      written,
      text: [
        '## ✅ 迁移 + 投影完成',
        '',
        `- 账行 ${state.ledger.length} / 待拍板 ${state.pending.length} / 已拍板 ${state.locked.length} / 事实 ${state.facts.items.length} / 任务 ${state.tasks.length}`,
        '- 真源：`.dsh/limbs/state.json`（旧 Markdown 一个没动）',
        '',
        '### 重建的投影',
        '',
        ...written.map(path => `- ${path}`),
      ].join('\n'),
    }
  }

  // 真源坏了还重画投影 = 把空状态写进 Markdown（账本看起来「没了」）。
  const blocked = await guardStateForWrite(read, projectRoot)
  if (blocked !== null) return { ...blocked, written: [] }

  // ⚠️ 投影**之前**先回收：磁盘上多出来、state 不知道的账行与 devlog 要收进真源。
  // 不回收就会「用 state 覆盖 Markdown，把面板写的账冲掉」—— 2026-12-07 实测踩过。
  const recovery = await recoverFromDisk(projectRoot, read.state)
  const synced = await syncLiteralFromDisk(projectRoot, recovery.state)
  const state = synced.state
  // 只有真的收进了东西才写 state：`limbs_render` 的语义是「只改 Markdown」，
  // 不该因为重画一次投影就把「最后更新」改成今天。
  if (hasRecovered(recovery.recovered) || synced.changed) {
    await writeState(projectRoot, state)
  }
  const { written, failed } = await writeProjection(projectRoot, state)
  const lines = [
    '## ✅ 投影已重建',
    '',
    '> 真源没动，只是把 `.dsh/limbs/state.json` 重新渲染成 Markdown。',
  ]
  if (hasRecovered(recovery.recovered)) {
    lines.push('', '### 回收（磁盘上有、真源不知道的，已收进来）')
    if (recovery.recovered.ledger.length > 0) {
      lines.push(`- 账行 ${recovery.recovered.ledger.length} 条：${recovery.recovered.ledger.join(', ')}`)
    }
    if (recovery.recovered.tasks.length > 0) {
      lines.push(`- 任务 ${recovery.recovered.tasks.length} 份：${recovery.recovered.tasks.join(', ')}`)
    }
  }
  if (recovery.problems.length > 0) {
    // 与其它写工具同一个格式化函数：四处输出的「回收时的问题」长得一样。
    lines.push('', recoveryProblemBlock(recovery.problems).trimStart())
  }
  lines.push('', '### 重建的投影', '', ...written.map(path => `- ${path}`))
  if (failed.length > 0) {
    lines.push('', '### ⚠️ 写失败的投影', '', ...failed.map(item => `- ${item.path}：${item.error}`))
  }
  return { ok: failed.length === 0, written, text: lines.join('\n') }
}

// ─────────────────────────────────────────────────────────────────────
// limbs_decide —— 决策（待拍板 / 已拍板 / 重开）
// ─────────────────────────────────────────────────────────────────────

/** 四个动作。 */
export const DECIDE_ACTIONS = ['ask', 'lock', 'reopen', 'list']

/**
 * 执行 `limbs_decide`。
 *
 * 为什么单独一个工具、而不是塞进 `limbs_close`：**决策不等于任务**。
 * 一次对话可以定五条决策、记不了一个任务；也可以记任务但一条决策都没定。
 * 混在一个工具里，模型就会为了记账顺手编几条决策出来。
 *
 * 四个动作：
 *   ask     新开一条待拍板（不给 q 就自动编号）
 *   lock    把某条待拍板转为已拍板（**只能由项目主说「重开 Qx」才反向动**）
 *   reopen  把某条已拍板退回待拍板（保留原编号，这是 Q 清单的铁律）
 *   list    只列出决策，不写盘（方便模型先看清再动）
 *
 * 闸与 `limbs_close` **同一道**：`.dsh/handoff.yaml` 的 `write: true`。
 *
 * @param {object} args
 * @param {string} projectRoot
 * @param {Date} [now]
 * @returns {Promise<{ok: boolean, text: string, q?: string, written?: string[]}>}
 */
export async function runDecide(args, projectRoot, now = new Date(), ctx) {
  return withWriteLock(projectRoot, () => runDecideLocked(args, projectRoot, now, ctx))
}

/** `runDecide` 的锁内主体（Q25：写盘互斥队列）。 */
async function runDecideLocked(args, projectRoot, now, ctx) {
  const action = String(args?.action ?? 'list').trim()
  if (!DECIDE_ACTIONS.includes(action)) {
    return { ok: false, text: `⛔ \`action\` 必须是 ${DECIDE_ACTIONS.join(' / ')} 之一。` }
  }

  const read = await readState(projectRoot)
  const { state, exists } = read
  if (!exists) {
    return {
      ok: false,
      text: '⛔ 这个项目还没有状态文件（`.dsh/limbs/state.json`）。先 `limbs_close` 记一笔，或 `limbs_render` 带 `migrate:true` 迁移。',
    }
  }

  // 真源坏了就别往下走：连 list 也不能给「无待拍板」这种假话。
  const blocked = await guardStateForWrite(read, projectRoot)
  if (blocked !== null) return blocked

  // ── list：只读
  if (action === 'list') {
    return { ok: true, text: renderDecisions(state) }
  }

  // ── 写盘前过闸（与 limbs_close 同一道）
  const configRead = await readEffectiveHandoffConfig(projectRoot, ctx)
  if (configRead.config.write !== true) {
    return {
      ok: false,
      text: [
        '## ⛔ 真写没开，本次不落盘',
        '',
        `判据：\`${HANDOFF_CONFIG_PATH}\` 的 \`write\` 必须是 \`true\`（现在读到的文件${configRead.exists ? '' : '**不存在**'}）。`,
        '',
        '要写什么：',
        `- action: \`${action}\``,
        `- 目标编号：${String(args?.q ?? '').trim() || '（自动生成）'}`,
        `- 事项：${String(args?.topic ?? '').trim() || '（缺）'}`,
      ].join('\n'),
    }
  }

  const at = isoDate(now)

  // ⚠️ 写盘前先回收：决策改动只碰 pending / locked，但重建投影会**整份重写**
  // Markdown；磁盘上若已有面板写的账行，不收进来就会一起被冲掉。
  const recovery = await recoverFromDisk(projectRoot, state)
  const synced = await syncLiteralFromDisk(projectRoot, recovery.state)
  const work = synced.state
  // 回收问题**不阻断**决策写入，但必须让人看见（同 close / facts / edit）。
  const recoveryNote = recoveryProblemBlock(recovery.problems)

  // ── ask：新开一条待拍板
  if (action === 'ask') {
    const topic = String(args?.topic ?? '').trim()
    if (topic === '') return { ok: false, text: '⛔ `ask` 缺 `topic`（这条待拍板要定什么）。' + recoveryNote }
    const q = String(args?.q ?? '').trim() || nextDecisionId(work, args?.prefix ?? 'Q')
    const existing = work.pending.find(item => item.q === q) ?? work.locked.find(item => item.q === q)
    if (existing !== undefined) {
      return {
        ok: false,
        text: `⛔ 编号 \`${q}\` 已被占用（${existing.conclusion ? '已拍板' : '待拍板'}）。`
          + `\n\n编号公布后不改号，也不能复用。不给 \`q\` 让它自动生成即可。`
          + recoveryNote,
      }
    }
    const item = {
      q,
      topic,
      why: String(args?.why ?? '').trim() || '（未说明）',
      options: String(args?.options ?? '').trim() || '（未列）',
      suggestion: String(args?.suggestion ?? '').trim() || '—',
      blocking: String(args?.blocking ?? '').trim() || '—',
    }
    const next = upsertPending(work, item)
    next.project.updatedAt = at
    await writeState(projectRoot, next)
    const { written, failed } = await writeProjection(projectRoot, next)
    return {
      ok: failed.length === 0,
      q,
      written,
      text: [
        `## ✅ 已上账为待拍板 \`${q}\``,
        '',
        `- 事项：${item.topic}`,
        `- 为什么没定：${item.why}`,
        `- 选项 + 代价：${item.options}`,
        `- 建议：${item.suggestion}`,
        `- 阻塞：${item.blocking}`,
        '',
        '### 重建的投影',
        ...written.map(path => `- ${path}`),
      ].join('\n') + recoveryNote,
    }
  }

  // ── lock / reopen：都要 q
  const q = String(args?.q ?? '').trim()
  if (q === '') return { ok: false, text: `⛔ \`${action}\` 缺 \`q\`（要动哪一条的编号）。` + recoveryNote }

  if (action === 'lock') {
    const conclusion = String(args?.conclusion ?? '').trim()
    if (conclusion === '') return { ok: false, text: '⛔ `lock` 缺 `conclusion`（拍板结论是什么）。' + recoveryNote }
    const before = state.pending.find(item => item.q === q)
    if (before === undefined) {
      const already = state.locked.find(item => item.q === q)
      return {
        ok: false,
        text: (already === undefined
          ? `⛔ 待拍板里没有 \`${q}\`。`
          : `ℹ️ \`${q}\` 已经是已拍板（${already.at}），不用再锁。`) + recoveryNote,
      }
    }
    const next = lockDecision(work, q, conclusion, at)
    next.project.updatedAt = at
    await writeState(projectRoot, next)
    const { written, failed } = await writeProjection(projectRoot, next)
    return {
      ok: failed.length === 0,
      q,
      written,
      text: [
        `## ✅ \`${q}\` 已转为已拍板`,
        '',
        `- 原事项：${before.topic}`,
        `- 结论：${conclusion}`,
        `- 拍板日：${at}`,
        '',
        '> 已拍板条目**只读** —— 要改只能由项目主说「重开 ' + q + '」。',
        '',
        '### 重建的投影',
        ...written.map(path => `- ${path}`),
      ].join('\n') + recoveryNote,
    }
  }

  // ── reopen
  const reopened = reopenDecision(work, q)
  if (!reopened.ok) {
    return { ok: false, text: `⛔ ${reopened.reason}。` + recoveryNote }
  }
  const next = reopened.state
  next.project.updatedAt = at
  await writeState(projectRoot, next)
  const { written, failed } = await writeProjection(projectRoot, next)
  return {
    ok: failed.length === 0,
    q,
    written,
    text: [
      `## 🔄 \`${q}\` 已重开，退回待拍板`,
      '',
      '> 编号不变（Q 清单铁律：公布后不改号）。结论与拍板时间已清空，请重新讨论。',
      '',
      '### 重建的投影',
      ...written.map(path => `- ${path}`),
    ].join('\n') + recoveryNote,
  }
}

/** `limbs_decide` 的 list 输出。 */
function renderDecisions(state) {
  const lines = [
    `## 待拍板（${state.pending.length} 条）`,
    '',
    state.pending.length === 0
      ? '_无待拍板条目。_'
      : [
        '| 编号 | 事项 | 选项 + 代价 | 建议 | 阻塞？ |',
        '|---|---|---|---|---|',
        ...state.pending.map(item => `| ${cell(item.q)} | ${cell(item.topic)} | ${cell(item.options)} | ${cell(item.suggestion)} | ${cell(item.blocking)} |`),
      ].join('\n'),
    '',
    `## 已拍板（${state.locked.length} 条）`,
    '',
    state.locked.length === 0
      ? '_尚无已拍板条目。_'
      : [
        '| 编号 | 结论 | 拍板时间 |',
        '|---|---|---|',
        ...state.locked.map(item => `| ${cell(item.q)} | ${cell(item.conclusion)} | ${cell(item.at)} |`),
      ].join('\n'),
    '',
    `> 下一个编号会是 \`${nextDecisionId(state)}\`。`,
  ]
  return lines.join('\n')
}

// ─────────────────────────────────────────────────────────────────────
// 挂载
// ─────────────────────────────────────────────────────────────────────

/**
 * 挂五个工具。
 *
 * ⚠️ 项目根的取法与旧版 `applyHandoffTools` **同一个来源**：优先会话 cwd，
 * 拿不到才退回插件根。两条路（注入与写盘）必须同源，否则「注入说 A 项目、
 * 写盘却写进 B 项目」这类串话永远查不出来（2026-12-03 在 ackOrbit 真机踩过）。
 *
 * @param {object} ctx
 * @param {object} [options]
 * @returns {{disposers: Function[], names: string[]}}
 */
export function applyLimbsTools(ctx, options = {}) {
  const fallbackRoot = options.projectRoot ?? MODULE_ROOT
  const rootOf = (exec) => {
    const cwd = exec?.agent?.session?.header?.cwd
    if (typeof cwd === 'string' && cwd.trim() !== '') return resolve(cwd)
    return fallbackRoot
  }
  const now = options.now ?? (() => new Date())
  const disposers = []

  // 权限档闸（写盘工具专用）：复用模块七老路的 `assertWritablePolicy` 同一个判据，
  // read-only 会话里 limbs_close / decide / facts / render 都不许写 —— 否则会绕过
  // 用户主动开的只读保护。老路 commitHandoff（闸②）与模块三 saveReviewSafely 都守
  // 这一层，新工具面不能漏（2026-12-08 全量体检发现的不对称）。
  const writableError = (exec) => {
    try {
      assertWritablePolicy(ctx, exec?.agent?.session)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
  const guarded = (exec, body) => {
    const error = writableError(exec)
    return error === null ? body() : `⛔ ${error}`
  }

  disposers.push(ctx.tools.register({
    name: STATE_TOOL_NAME,
    description:
      '读项目状态（只读）：账本 / 待拍板 / 已拍板 / 事实快照 / 任务列表。'
      + '给 id 取某份冷存档正文，给 keyword 检索账表。不写任何文件。',
    parameters: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          enum: STATE_SECTIONS,
          description: '只读这一段；不给就读全部。',
        },
        id: { type: 'string', description: '任务 id（t-YYYYMMDD-NN）；给了就取该冷存档正文。' },
        keyword: { type: 'string', description: '关键词；给了就检索账表。' },
        limit: { type: 'number', description: '账本 / 任务列表最多返回几行，默认 10。' },
      },
    },
    output: TEXT_OUTPUT,
    timeoutMs: 20_000,
    isConcurrencySafe: () => true,
    execute: async (args, exec) => runState(args, rootOf(exec)),
  }))

  disposers.push(ctx.tools.register({
    name: CLOSE_TOOL_NAME,
    description:
      '任务收尾（写盘）：一个动作写下 task + 账行 + 重建投影。'
      + `闸两道 —— 权限档（read-only 会话不写）与项目里 \`.dsh/handoff.yaml\` 的 \`write: true\`，缺一即只回显不落盘。`,
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '账行标题，≤15 字。' },
        status: { type: 'string', enum: LEDGER_STATUSES, description: '状态四值，默认 done。' },
        conclusion: { type: 'string', description: '账行结论，一句话。' },
        next: { type: 'string', description: '账行 next 一句话；没有就写 —。' },
        id: { type: 'string', description: '指定任务 id；不给就自动生成（扫账本与任务表取当天最大 +1）。' },
        goal: { type: 'string', description: 'devlog 段 goal。' },
        confirmed_facts: { type: 'string', description: 'devlog 段 confirmed_facts。' },
        excluded_paths: { type: 'string', description: 'devlog 段 excluded_paths。' },
        todos: { type: 'string', description: 'devlog 段 todos。' },
      },
      required: ['title', 'conclusion'],
    },
    output: TEXT_OUTPUT,
    timeoutMs: 30_000,
    isConcurrencySafe: () => false,
    execute: async (args, exec) => guarded(exec, async () => (await runClose(args, rootOf(exec), now(), ctx)).text),
  }))

  disposers.push(ctx.tools.register({
    name: FACTS_TOOL_NAME,
    description:
      '实测状态快照（写盘）：整节替换 PROJECT_STATUS.md 的「实测状态快照」并重建投影。'
      + ' 只核对事实、不记任务时用它。'
      + ` 闸与 limbs_close 同一道 —— \`.dsh/handoff.yaml\` 必须有 \`write: true\`。`,
    parameters: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: '整节快照：每项 {name, value, how}。给几条就写几条（整节替换，不是追加）。',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: '项名，如「JS 源文件」。' },
              value: { type: 'string', description: '实测值，如「lib/ 平铺 11 个」。' },
              how: { type: 'string', description: '怎么核的，如命令或文件。' },
            },
            required: ['name', 'value', 'how'],
          },
        },
        checkedAt: { type: 'string', description: '核对日期 YYYY-MM-DD；不给就今天。' },
      },
      required: ['items'],
    },
    output: TEXT_OUTPUT,
    timeoutMs: 30_000,
    isConcurrencySafe: () => false,
    execute: async (args, exec) => guarded(exec, async () => (await runFacts(args, rootOf(exec), now(), ctx)).text),
  }))

  disposers.push(ctx.tools.register({
    name: EDIT_TOOL_NAME,
    description:
      '编辑投影里的人写小节 / 前言正文（写盘）：改 PROJECT_STATUS.md / PROJECT_PROGRESS.md 的某段人工说明文字（整段替换）。'
      + ' 只认 literal 人写小节与前言；生成类小节（账表 / 待拍板 / 快照 / 身份）由插件自动重画、不能改。'
      + ` 闸与 limbs_close 同一道 —— \`.dsh/handoff.yaml\` 必须有 \`write: true\`。`,
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string', enum: EDIT_FILES, description: '改哪份：status = PROJECT_STATUS.md，progress = PROJECT_PROGRESS.md。' },
        section: { type: 'string', description: '小节标题（不含 #，如「三、目录职责」）；不给就改这份文档的前言。' },
        body: { type: 'string', description: '新正文（Markdown，整段替换）；给空串 = 清空该段。' },
      },
      required: ['file', 'body'],
    },
    output: TEXT_OUTPUT,
    timeoutMs: 30_000,
    isConcurrencySafe: () => false,
    execute: async (args, exec) => guarded(exec, async () => (await runEdit(args, rootOf(exec), now(), ctx)).text),
  }))

  disposers.push(ctx.tools.register({
    name: RENDER_TOOL_NAME,
    description:
      '重建投影（只改 Markdown，不改真源）：把 .dsh/limbs/state.json 重新渲染成'
      + ' PROJECT_PROGRESS.md / PROJECT_STATUS.md / Docs/devlog/*.md。'
      + ' 项目还没有状态文件时，带 migrate: true 会先从旧 Markdown 迁移（不改旧文件）。',
    parameters: {
      type: 'object',
      properties: {
        migrate: {
          type: 'boolean',
          description: '仅当状态文件不存在时生效：先从旧 Markdown 迁移，再渲染。',
        },
      },
    },
    output: TEXT_OUTPUT,
    timeoutMs: 60_000,
    isConcurrencySafe: () => false,
    execute: async (args, exec) => guarded(exec, async () => (await runRender(args, rootOf(exec), now(), ctx)).text),
  }))

  disposers.push(ctx.tools.register({
    name: DECIDE_TOOL_NAME,
    description:
      '决策记账（写盘）：待拍板 / 已拍板 / 重开。'
      + ' action=ask 新开一条待拍板（不给 q 自动编号）、lock 转已拍板、reopen 退回待拍板、list 只读。'
      + ` 闸与 limbs_close 同一道 —— \`.dsh/handoff.yaml\` 必须有 \`write: true\`。`,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: DECIDE_ACTIONS, description: '默认 list。' },
        q: { type: 'string', description: '编号（Q3 这种）。ask 不给就自动生成；lock / reopen 必填。' },
        prefix: { type: 'string', description: 'ask 自动编号用的前缀，默认 Q。' },
        topic: { type: 'string', description: 'ask：这条待拍板要定什么。' },
        why: { type: 'string', description: 'ask：为什么没定。' },
        options: { type: 'string', description: 'ask：选项 + 代价，如「A 做（代价）／B 不做（代价）」。' },
        suggestion: { type: 'string', description: 'ask：我建议选哪个。' },
        blocking: { type: 'string', description: 'ask：是否阻塞，如「🔴 阻塞」或「—」。' },
        conclusion: { type: 'string', description: 'lock：拍板结论。' },
      },
    },
    output: TEXT_OUTPUT,
    timeoutMs: 30_000,
    isConcurrencySafe: () => false,
    execute: async (args, exec) => {
      // list 是纯只读（与 limbs_state 同级），不该被权限档闸挡死 ——
      // read-only 会话也应能列出待拍板/已拍板；ask/lock/reopen 才过写闸。
      if (String(args?.action ?? 'list').trim() === 'list') {
        return (await runDecide(args, rootOf(exec), now(), ctx)).text
      }
      return guarded(exec, async () => (await runDecide(args, rootOf(exec), now(), ctx)).text)
    },
  }))

  return {
    disposers,
    names: [STATE_TOOL_NAME, CLOSE_TOOL_NAME, FACTS_TOOL_NAME, EDIT_TOOL_NAME, RENDER_TOOL_NAME, DECIDE_TOOL_NAME],
  }
}