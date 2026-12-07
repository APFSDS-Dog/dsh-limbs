/**
 * 一次性迁移：旧 Markdown → 状态模型（R3 / Q37 选 A）。
 *
 * ── 迁移什么 ──────────────────────────────────────────────────────────
 *
 *   PROJECT_PROGRESS.md  → ledger（账行）+ pending（待拍板）+ locked（已拍板）
 *   PROJECT_STATUS.md    → facts（核对日 + 快照条目）
 *   Docs/devlog/t-*.md   → tasks（四段正文）
 *
 * ── 迁移完旧文件怎么办 ────────────────────────────────────────────────
 *
 * **不删、不搬**。迁移器只读，归档动作由第三步单独做（Q39），且必须 `git mv`。
 * 这样第一步跑完可以随时对照、随时回退。
 *
 * ── 解析为什么要容错 ──────────────────────────────────────────────────
 *
 * 旧文件是人手写的，格式略有出入（表头列数不一、有的待拍板表只有五列）。
 * 迁移**只求不丢数据**：认不出的行记进 `problems` 并带上行号，绝不静默跳过。
 */

import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createEmptyState, TASK_SECTIONS } from './state.js'
import { devlogSummary } from './render.js'

/** 旧账本三份文件的项目内相对路径。 */
export const LEGACY_PATHS = {
  progress: 'PROJECT_PROGRESS.md',
  status: 'PROJECT_STATUS.md',
  devlogDir: join('Docs', 'devlog'),
}

/** 账行 id 的文法（与 state.js 一致，这里独立写一份避免迁移依赖运行时常量）。 */
const TASK_ID = /^t-(\d{8})-(\d{2})$/

async function readTextIfExists(path) {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

/** 把所有 `| a | b | c |` 行切成二维单元格数组，跳过表头与分隔行。 */
function tableRows(markdown) {
  const rows = []
  for (const line of String(markdown ?? '').split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
    // 分隔行：全是 `-` `:` 和空格
    if (cells.every(cell => /^:?-{2,}:?$/.test(cell) || cell === '')) continue
    // 表头行：第一格是「编号」「id」这类纯文字（不含反引号、不以 `t-` / `Q` 开头）
    rows.push(cells)
  }
  return rows
}

/** 取某个标题下的正文（`## xxx` 到下一个 `##`）。 */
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
 * 取某个标题下的正文，**遇到任何标题就停**。
 *
 * ⚠️ 这是从旧实现学来的坑（`handoff.js` 的 `subsectionBody` 注释里记着）：
 * `### 已拍板` 物理上**嵌在** `## 3.3 待拍板清单` 里面。若按「收到下一个二级标题」
 * 来切，已拍板整段会被吞进待拍板 —— 结果是 23 条「待拍板」里混着 17 条已定的结论。
 * 正确切法：遇到任何级别的标题都停。
 *
 * 判据顺序：三级优先（老仓库补过 `### 待拍板（按编号）`），二级兜底（模板与多数仓库）。
 */
function subsectionBody(markdown, headingPattern) {
  const lines = String(markdown ?? '').split(/\r?\n/)
  const levelAt = (line) => {
    const match = /^(#{2,6})\s/.exec(line)
    return match === null ? 0 : match[1].length
  }
  let start = lines.findIndex(line => levelAt(line) === 3 && headingPattern.test(line))
  if (start < 0) start = lines.findIndex(line => levelAt(line) === 2 && headingPattern.test(line))
  if (start < 0) return ''
  const out = []
  for (let i = start + 1; i < lines.length; i += 1) {
    if (levelAt(lines[i]) > 0) break
    out.push(lines[i])
  }
  return out.join('\n')
}

/** 去反引号、压空白。 */
function clean(cell) {
  return String(cell ?? '').replace(/^`|`$/g, '').trim()
}

/**
 * 解析账行。
 *
 * 旧格式六列：`| \`t-...\` | 标题 | \`done\` | 结论 | 存档 | next |`
 * 判据是**第一格像任务 id**（历史上表头第一格写的是 `id`，不是 id 形状）。
 *
 * @returns {{rows: Array<object>, problems: string[]}}
 */
export function parseLegacyLedger(markdown) {
  const rows = []
  const problems = []
  const lines = String(markdown ?? '').split(/\r?\n/)
  let lineNo = 0
  for (const line of lines) {
    lineNo += 1
    if (!line.trim().startsWith('|')) continue
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
    const id = clean(cells[0])
    if (!TASK_ID.test(id)) continue
    if (cells.length < 5) {
      problems.push(`第 ${lineNo} 行账行只有 ${cells.length} 格（至少 5 格），已跳过：${line.trim().slice(0, 60)}`)
      continue
    }
    const status = clean(cells[2])
    rows.push({
      id,
      title: clean(cells[1]),
      status,
      conclusion: clean(cells[3]),
      archive: clean(cells[4]) || '—',
      next: cells.slice(5).map(clean).join(' | ') || '—',
    })
  }
  return { rows, problems }
}

/**
 * 解析待拍板表。
 *
 * 旧格式**五列**（`编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？`），没有「建议」列。
 * 新模型六列，迁移时 `suggestion` 留空（渲染成 `—`）—— 不编造旧文件里没有的内容。
 *
 * @returns {{items: Array<object>, problems: string[]}}
 */
export function parseLegacyPending(markdown) {
  const items = []
  const problems = []
  const body = subsectionBody(markdown, /待拍板/)
  const rows = tableRows(body)
  for (const cells of rows) {
    const q = clean(cells[0])
    if (!/^Q\d+$/.test(q)) continue
    if (cells.length < 5) {
      problems.push(`待拍板 ${q} 只有 ${cells.length} 格（旧格式应为 5 格），已按缺项处理`)
    }
    items.push({
      q,
      topic: clean(cells[1]) || '（旧文件缺此项）',
      why: clean(cells[2]) || '（旧文件缺此项）',
      options: clean(cells[3]) || '（旧文件缺此项）',
      suggestion: '—',
      blocking: clean(cells[4]) || '—',
    })
  }
  return { items, problems }
}

/**
 * 解析已拍板表。
 *
 * 旧格式三列：`编号 | 结论 | 拍板时间`。**这里不做「必须有 3 格」的硬判据** ——
 * 有的历史结论很长，正文里带了 `|` 以外的东西都能过；缺时间就留空。
 *
 * @returns {{items: Array<object>, problems: string[]}}
 */
export function parseLegacyLocked(markdown) {
  const items = []
  const body = subsectionBody(markdown, /已拍板/)
  for (const cells of tableRows(body)) {
    const q = clean(cells[0])
    if (!/^Q\d+$/.test(q)) continue
    items.push({
      q,
      conclusion: clean(cells[1]) || '（旧文件缺结论）',
      at: clean(cells[2]) || '',
    })
  }
  return { items, problems: [] }
}

/**
 * 解析 `PROJECT_STATUS.md` 的快照节。
 *
 * @returns {{checkedAt: string|null, items: Array<object>, problems: string[]}}
 */
export function parseLegacyStatus(markdown) {
  const body = sectionBody(markdown, /实测状态快照/)
  const problems = []
  const dateMatch = /核对日期[：:]\s*(\d{4}-\d{2}-\d{2})/.exec(body)
  const checkedAt = dateMatch === null ? null : dateMatch[1]
  const items = []
  for (const cells of tableRows(body)) {
    const name = clean(cells[0])
    if (name === '' || name === '项') continue
    if (cells.length < 3) {
      problems.push(`快照条目「${name}」只有 ${cells.length} 格，已按缺项处理`)
    }
    items.push({
      name,
      value: clean(cells[1]) || '—',
      how: clean(cells[2]) || '—',
    })
  }
  return { checkedAt, items, problems }
}

/**
 * 解析一份 devlog。
 *
 * ⚠️ `file` 必须**原样保留磁盘上的文件名**，不能按标题重新生成 —— 旧 devlog 的
 * 文件名是当年按当时的标题写的，后来账行标题改过字，两者早就不一致了
 * （例：`t-20261114-01` 的账行标题是「发布 GitHub v0.1.0」，文件名却是
 * `t-20261114-01_发布v0.1.0.md`）。重新生成会把 39 份文件全部改名，
 * 而 `AGENTS.md` 明写「归档保持原文件名，改名会让旧引用悬空」。
 *
 * @param {string} id
 * @param {string} text
 * @param {string} [file] 磁盘上的真实文件名
 * @returns {object}
 */
export function parseLegacyDevlog(id, text, file = '') {
  const body = String(text ?? '')
  // 标题行：`# t-... · 标题`
  const titleMatch = /^#\s+(?:t-\d{8}-\d{2})\s*[·:：]\s*(.+)$/m.exec(body)
  const title = titleMatch === null ? '' : titleMatch[1].trim()
  // 元信息行：`> \`id\` \`t-...\` ｜ 2026-12-05 ｜ 状态 **done**`
  const dateMatch = /｜\s*(\d{4}-\d{2}-\d{2})\s*｜/.exec(body)
  const statusMatch = /状态\s*\*\*(\w+)\*\*/.exec(body)
  const sections = {}
  for (const key of TASK_SECTIONS) {
    const pattern = new RegExp('^##\\s+' + key + '\\s*$')
    const found = sectionBody(body, pattern)
    sections[key] = found.trim() === '' ? null : found.trim()
  }
  return {
    id,
    title: title === '' ? id : title,
    date: dateMatch === null ? '' : dateMatch[1],
    status: statusMatch === null ? 'done' : statusMatch[1],
    /** 磁盘上的真实文件名。空串 = 由渲染器按标题生成（仅新任务）。 */
    file,
    sections,
  }
}

/** 列出 `Docs/devlog/` 里的 devlog 文件名（`t-*.md`）。 */
async function listDevlogs(dir) {
  let names
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  return names.filter(name => /^t-\d{8}-\d{2}_.*\.md$/.test(name)).sort()
}

/**
 * 跑迁移：读三处旧文件，返回状态模型与问题清单。**纯读，不写盘。**
 *
 * @param {string} projectRoot
 * @param {object} [options]
 * @param {Date} [options.now]
 * @param {string} [options.name] 项目名（默认取目录名）
 * @returns {Promise<{state: object, problems: string[], sources: object}>}
 */
export async function migrateFromLegacy(projectRoot, options = {}) {
  const now = options.now ?? new Date()
  const problems = []
  const sources = { progress: false, status: false, devlogs: 0 }

  const progressText = await readTextIfExists(join(projectRoot, LEGACY_PATHS.progress))
  const statusText = await readTextIfExists(join(projectRoot, LEGACY_PATHS.status))

  const state = createEmptyState({
    name: options.name ?? '',
    root: projectRoot,
    now,
  })

  if (progressText !== null) {
    sources.progress = true
    const ledger = parseLegacyLedger(progressText)
    state.ledger = ledger.rows
    problems.push(...ledger.problems)

    const pending = parseLegacyPending(progressText)
    state.pending = pending.items
    problems.push(...pending.problems)

    const locked = parseLegacyLocked(progressText)
    state.locked = locked.items
    problems.push(...locked.problems)
  } else {
    problems.push(`未找到 ${LEGACY_PATHS.progress}，账本与决策均为空`)
  }

  if (statusText !== null) {
    sources.status = true
    const status = parseLegacyStatus(statusText)
    state.facts = { checkedAt: status.checkedAt, items: status.items }
    problems.push(...status.problems)
  } else {
    problems.push(`未找到 ${LEGACY_PATHS.status}，事实快照为空`)
  }

  const devlogDir = join(projectRoot, LEGACY_PATHS.devlogDir)
  const names = await listDevlogs(devlogDir)
  sources.devlogs = names.length
  for (const name of names) {
    const id = name.slice(0, 13) // t-YYYYMMDD-NN
    if (!TASK_ID.test(id)) {
      problems.push(`devlog 文件名认不出 id，已跳过：${name}`)
      continue
    }
    const text = await readTextIfExists(join(devlogDir, name))
    if (text === null) {
      problems.push(`devlog 读不出来，已跳过：${name}`)
      continue
    }
    state.tasks.push(parseLegacyDevlog(id, text, name))
  }

  // 账本里有、但没冷存档的 id（`存档` 列写 `—`）不补空任务 —— 那不是数据丢失。
  const taskIds = new Set(state.tasks.map(task => task.id))
  const missing = state.ledger.filter(row => row.archive !== '—' && !taskIds.has(row.id))
  for (const row of missing) {
    problems.push(`账行 ${row.id} 标了冷存档「${row.archive}」，但 Docs/devlog/ 里没有对应文件`)
  }

  state.project.updatedAt = iso()
  return { state, problems, sources }
}

function iso() {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
