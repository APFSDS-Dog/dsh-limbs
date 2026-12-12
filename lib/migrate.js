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
import { devlogSummary, splitSections, GENERATED_KINDS, splitTableCells, stripPreambleTitle } from './render.js'

/** 旧账本三份文件的项目内相对路径。 */
export const LEGACY_PATHS = {
  progress: 'PROJECT_PROGRESS.md',
  status: 'PROJECT_STATUS.md',
  devlogDir: join('Docs', 'devlog'),
}

/**
 * 认一份旧文档的哪些小节是「生成类」（由状态模型重画表格）。
 *
 * 判据是**标题语义 + 里面有没有那几张表的特征行**，不是标题的准确文字 ——
 * 标题早晚会被人改写（这正是改造前的老病），所以尽量宽松：
 *   · 含「任务账 / 账本 / 进度账」+ 有 `| id |` 表头  → ledger
 *   · 含「待拍板」+ 有 `| 编号 |`                      → pending-table
 *   · 含「已拍板 / 已定」                              → locked-table
 *   · 含「实测状态快照 / 快照」                        → facts
 *   · 含「工程身份 / 项目身份」                        → identity
 * 其余一律 literal（人写的，原样保留）。
 */
/**
 * 认一份旧文档的哪些小节是「生成类」（由状态模型重画表格）。
 *
 * 判据是**标题语义 + 里面有没有那几张表的特征行**，不是标题的准确文字 ——
 * 标题早晚会被人改写（这正是改造前的老病），所以尽量宽松。
 *
 * ⚠️ **`工程身份` 不在这里**（2026-12-07 修）：那张表里全是手写内容
 * （领域定位 / 技术栈 / 数据源 / 发布物…），状态模型只有 name / root / createdAt
 * 三个字段，重画会把其余七行**全部砍掉**。它必须当 literal 原样保留。
 */
export function classifySection(heading, body) {
  const text = String(body ?? '')
  if (/待拍板/.test(heading)) return 'pending-table'
  if (/已拍板|已定(版)?/.test(heading)) return 'locked-table'
  if (/任务账|账本|进度账/.test(heading) || /\|\s*id\s*\|/.test(text)) {
    if (/\|\s*id\s*\|/.test(text) || text.trim() === '') return 'ledger'
  }
  if (/实测状态快照|状态快照|快照/.test(heading)) return 'facts'
  return 'literal'
}

/**
 * 把一份旧文档拆成布局。
 *
 * `preamble`（第一个标题之前的内容）**去掉开头那行一级标题**后保留到 layout 的
 * `preamble` 字段 —— 投影会自己写 `# ${title}`，留着旧标题会让渲染出的文件标题重复两行
 *
 * @param {string} text
 * @returns {{preamble: string, sections: Array<object>}}
 */
export function buildLayout(text) {
  const split = splitSections(text)
  const sections = split.sections.map(section => {
    const kind = classifySection(section.heading, section.body)
    return {
      level: section.level,
      heading: section.heading,
      kind,
      // 人写小节：正文原样保留。生成类小节：正文只在「不是表」的时候保留（说明文字）。
      body: kind === 'literal' ? section.body : stripTables(section.body),
    }
  })
  // 前言里那行 `# 项目进度 · xxx` 要剥掉：投影会自己写标题，留着就重复两行。
  return { preamble: stripPreambleTitle(split.preamble), sections: mergeLedgerSections(sections) }
}

/**
 * 账表只能有一张，且要挂在**正确的层级**上。
 *
 * 旧进度文档的结构是这样的：
 *
 *   ## 二、任务账            ← 说明文字（人写）
 *   ### v0.1.0 · 已发布      ← 第一段账表
 *   ### v0.2 · 进行中        ← 第二段账表
 *
 * 两处都要处理：
 *   ① **两张表会画两遍** —— 把后续的账表小节合并掉；
 *   ② **表挂在 `### v0.1.0` 底下** —— 一个阶段标题下画全部 40 行是误导。
 *
 * 正确做法：把账表**抬到它上一层的二级小节**（`## 二、任务账`）上，
 * 阶段标题（`### v0.1.0` / `### v0.2`）只是当年手写的分组壳，账行本身不丢，
 * 壳留着做 literal 会让人以为表只管 v0.1.0，所以**丢掉空壳**。
 */
function mergeLedgerSections(sections) {
  const ledgerIndexes = sections
    .map((section, index) => ({ section, index }))
    .filter(({ section }) => section.kind === 'ledger')
  if (ledgerIndexes.length === 0) return sections

  const first = ledgerIndexes[0]
  const out = []
  let hoisted = false

  for (let i = 0; i < sections.length; i += 1) {
    const section = sections[i]
    if (section.kind !== 'ledger') { out.push(section); continue }

    if (i === first.index) {
      // 试着把账表抬到上一层二级小节
      const parent = out.length > 0 ? out[out.length - 1] : null
      const canHoist = parent !== null
        && parent.level === 2
        && parent.kind === 'literal'
        && /任务账|账本|进度账/.test(parent.heading)
      if (canHoist) {
        parent.kind = 'ledger'
        hoisted = true
      } else {
        out.push({ ...section, kind: 'ledger', level: 2 })
      }
      continue
    }

    // 后续账表：只有自带非表格说明文字时才留（降级为 literal），否则丢掉空壳
    const body = stripTables(section.body).trim()
    if (body !== '') out.push({ ...section, kind: 'literal', body })
  }

  // 抬升成功后，接连出现的「阶段空壳」（如 `### v0.2 · 进行中`，正文只剩表格被剥空）
  // 一律丢掉 —— 它们已经没有任何内容，留着只会让人以为表只管某一个阶段。
  if (hoisted) {
    return out.filter(section => !(section.level >= 3 && section.kind === 'literal'
      && String(section.body ?? '').trim() === ''))
  }
  return out
}

/** 去掉正文里的表格块与分隔线，只留说明文字（生成类小节的人写前言要保留）。 */
function stripTables(body) {
  const lines = String(body ?? '').split(/\r?\n/)
  const kept = []
  for (const line of lines) {
    if (/^\s*\|/.test(line)) continue
    // 分隔线不放行：`### v0.2` 这种阶段空壳被剥掉表格后只剩一条 `---`，
    // 不清理的话它看起来「有正文」，就不会被当作空壳丢掉。
    if (/^\s*---+\s*$/.test(line)) continue
    // 生成类小节的渲染会自己补「核对日期」，原文件里那行要剥掉，
    // 否则渲染结果里会连出现三次「**核对日期：…**」。
    if (/核对日期[：:]/.test(line)) continue
    kept.push(line)
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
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
    const cells = splitTableCells(line)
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

/**
 * 去**包裹用**的反引号、压空白。
 *
 * ⚠️ 只能剥「整格就是一对反引号包起来」的情况（`` `t-20261114-01` `` → `t-20261114-01`）。
 * 旧实现是 `replace(/^`|`$/g, '')`，它会无条件砍掉首尾反引号 —— 于是
 * 「`` `lib/` 平铺 11 个 ``」这种**内容本身以反引号开头**的格子被砍成
 * 「lib/` 平铺 11 个」，把 Markdown 的代码标记弄坏了。2026-12-07 在真实
 * `PROJECT_STATUS.md` 的实测快照表上踩到，整张表的反引号全乱。
 */
function clean(cell) {
  const text = String(cell ?? '').trim()
  const wrapped = /^`([^`]+)`$/.exec(text)
  return wrapped === null ? text : wrapped[1].trim()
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
    const cells = splitTableCells(line)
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
  const body = subsectionBody(markdown, /已拍板|已定(版)?/)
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
 * ⚠️ **`value` / `how` 两列必须原样保留**，只做「去包裹反引号 + 压空白」。
 * 旧实现用 `clean()`（会剥首尾反引号）处理所有格，于是「怎么核的」那一列里
 * 形如 ``Get-ChildItem lib -File` `` 的内容被砍成 `Get-ChildItem lib -File`，
 * 整张表的代码标记全丢。2026-12-07 在真实文档上实测踩到。
 *
 * @returns {{checkedAt: string|null, items: Array<object>, problems: string[]}}
 */
export function parseLegacyStatus(markdown) {
  const body = sectionBody(markdown, /实测状态快照|状态快照|快照/)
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
      // 后两列是「实测值 / 怎么核的」：里面的反引号是**内容**，不是包裹
      value: String(cells[1] ?? '').trim() || '—',
      how: String(cells[2] ?? '').trim() || '—',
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
  // 状态行**整行原样保留**：历史上 14 份在 `状态 **done**` 后面还带括号补充
  // （「（已合并）」「（四条全做完）」「（代码完成、离线全过）」）。
  // 只取四值会把这些说明抹掉 —— 2026-12-07 逐字节比对时发现丢的正是这一截。
  const statusLineMatch = /^>\s*`id`.*状态\s*\*\*\w+\*\*.*$/m.exec(body)
  const statusLine = statusLineMatch === null ? '' : statusLineMatch[0].trimEnd()
  // 状态行之后、第一个 `## ` 之前，还可能有一到多行引用笔记。
  // 它们不属于四段，但**是历史记录**（16 份有），必须原样带走。
  const notes = extractNotes(body)
  // 四段之外的额外章节（收尾补记 / 修订记录 / 编号小节）也要带走。
  const { extra, unknownSection } = extractExtraSections(body)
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
    /**
     * **原文全文**，渲染时原样输出。
     *
     * 为什么不是「解析成四段再渲染」：39 份历史 devlog 的格式并不统一 ——
     * 有的状态行带括号补充，有的标题下多一行引用笔记，有的四段之后补了
     * 「## 收尾补记」，还有一份正文用「## 一、…」编号而 `## confirmed_facts`
     * 是空壳。解析再重建是**每个差异都得单独救一次**，2026-12-07 逐字节比对
     * 时 haul 出了五轮才对齐。历史文档是只读的，直接存全文最稳。
     */
    rawBody: String(text ?? ''),
    /** 状态行**原文**（含括号补充说明）。空串 = 按 date/status 重新拼。 */
    statusLine,
    /** 状态行之后、正文之前的引用笔记（原样保留）。 */
    notes,
    /** 四段之外的额外章节（原样保留，渲染时接在四段之后）。 */
    extra,
    /** 正文用的是非标准章节名（如「## 一、几个按钮的语义」）。 */
    unknownSection,
    sections,
  }
}

/**
 * 取「状态行之后、第一个 `## ` 之前」的引用笔记。
 *
 * 判据：以 `>` 开头的行，且**不是状态行本身**（状态行含「状态 **x**」）。
 * 一行都没有时返回空串。
 */
function extractNotes(body) {
  const lines = String(body ?? '').split(/\r?\n/)
  const firstHeading = lines.findIndex(line => /^##\s/.test(line))
  const head = firstHeading < 0 ? lines : lines.slice(0, firstHeading)
  const notes = []
  for (const line of head) {
    if (!/^\s*>/.test(line)) continue
    if (/状态\s*\*\*\w+\*\*/.test(line)) continue
    notes.push(line.trimEnd())
  }
  return notes.join('\n').trim()
}

/**
 * 取「五段标准段之外的额外章节」（`## 收尾补记` / `## 修订记录` / `## 一、…` 这类）。
 *
 * 有 4 份历史 devlog 在四段之后再补了一节，另有 1 份把正文写成编号小节。
 * 它们不是四段中的任何一段，但**是正文**，丢了等于删档。
 *
 * @returns {{extra: string, unknownSection: boolean}}
 */
function extractExtraSections(body) {
  const lines = String(body ?? '').split(/\r?\n/)
  const blocks = []
  let current = null
  for (const line of lines) {
    const match = /^##\s+(.*)$/.exec(line)
    if (match !== null) {
      if (current !== null) blocks.push(current)
      current = { key: match[1].trim(), lines: [line] }
      continue
    }
    if (current !== null) current.lines.push(line)
  }
  if (current !== null) blocks.push(current)

  const extra = []
  let unknownSection = false
  for (const block of blocks) {
    // 标准四段的键是英文原词（goal / confirmed_facts / excluded_paths / todos）
    if (TASK_SECTIONS.includes(block.key)) continue
    unknownSection = true
    extra.push(block.lines.join('\n').replace(/\s+$/, ''))
  }
  return { extra: extra.join('\n\n').trim(), unknownSection }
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

    // 布局：人写小节原样带走，生成类小节只留标题与说明。
    const layout = buildLayout(progressText)
    state.layout = { ...state.layout, progress: layout.sections, progressPreamble: layout.preamble }
  } else {
    problems.push(`未找到 ${LEGACY_PATHS.progress}，账本与决策均为空`)
  }

  if (statusText !== null) {
    sources.status = true
    const status = parseLegacyStatus(statusText)
    state.facts = { checkedAt: status.checkedAt, items: status.items }
    problems.push(...status.problems)
    const layout = buildLayout(statusText)
    state.layout = { ...state.layout, status: layout.sections, statusPreamble: layout.preamble }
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
