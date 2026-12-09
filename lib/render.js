/**
 * 状态 → Markdown **投影**（R3 / Q32）。
 *
 * ── 投影是什么 ────────────────────────────────────────────────────────
 *
 * `lib/state.js` 的 `state.json` 是唯一真源；本文件把它渲染成人看的 Markdown。
 *
 * **投影只出不进**：人若手改了「自动生成」的小节，下一次渲染就覆盖掉。
 *
 * ── 为什么要有 layout（2026-12-07 修）────────────────────────────────
 *
 * 第一版投影是**整份重写**，结果把六个人写的小节一起抹了：
 * 「一、为什么要有这份文件」「三、跨任务的卡点」「〇、权威性地图」
 * 「三、目录职责」「四、外部依赖与工具」「五、当前阶段与指针」。
 *
 * 那些内容不属于状态模型（是解释、是约定、是目录说明），但**不能丢**。
 * 所以改成布局驱动：
 *
 *   每份文档 = 有序的小节列表，每个小节带一个 `kind`
 *     kind = 'literal'        人写的，原文照抄，插件一个字不碰
 *     kind = 'ledger'         生成：任务账三表
 *     kind = 'pending-table'  生成：待拍板表
 *     kind = 'locked-table'   生成：已拍板表
 *     kind = 'facts'          生成：核对日 + 快照表
 *     kind = 'identity'       生成：工程身份表
 *
 * 小节的**顺序、标题、人写正文**全在 layout 里（存进 state.json），
 * 渲染时只是把「生成类」小节的表重画一遍。人写小节字节级不动。
 */

import { join } from 'node:path'
import { TASK_SECTIONS, isSafeDevlogFileName } from './state.js'

/** devlog 文件名里的摘要上限（字）。 */
export const DEVLOG_SUMMARY_MAX = 15

/** Windows / POSIX 都不许出现在文件名里的字符。 */
const FILENAME_ILLEGAL = /[\\/:*?"<>|]/g
/** 除空白以外的控制字符。 */
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

/** 生成类小节的四种 kind（其余一律按 literal 处理）。 */
export const GENERATED_KINDS = ['ledger', 'pending-table', 'locked-table', 'facts', 'identity']

/**
 * 新项目（没有旧文档可迁移）用的默认布局。
 *
 * 只有生成类小节 —— 人写的小节由人自己加，插件不替人编解释。
 */
export const DEFAULT_PROGRESS_LAYOUT = [
  { level: 2, heading: '## 一、任务账', kind: 'ledger', body: '' },
  { level: 2, heading: '## 二、待拍板清单', kind: 'literal', body: '> **没上账的决定等于没决定。** 拍板当场写进「已拍板」，不攒到最后。' },
  { level: 3, heading: '### 待拍板（按编号，不重排）', kind: 'pending-table', body: '' },
  { level: 3, heading: '### 已拍板（只能由项目主说「重开 Qx」才动）', kind: 'locked-table', body: '' },
]

export const DEFAULT_STATUS_LAYOUT = [
  { level: 2, heading: '## 一、工程身份', kind: 'identity', body: '' },
  { level: 2, heading: '## 二、实测状态快照', kind: 'facts', body: '> ⚠️ 本节是「当时的事实」，不是永久断言。每次核对整节重写，不要追加。' },
]

/** 投影头部那句「是什么 / 谁维护」的说明。**两份文档都放**，位置在 preamble 之后。 */
const MAINTENANCE_NOTE = '> ⚠️ 本文件由 dsh-limbs 维护的部分请勿手改（手改会被下一次投影覆盖）；'
  + '\n> 没有标记的小节是人写的，插件不碰。'

// ─────────────────────────────────────────────────────────────────────
// 拆小节（迁移与测试用；渲染不走这里）
// ─────────────────────────────────────────────────────────────────────

/**
 * 按标题把 Markdown 拆成 `{preamble, sections}`。**标题级别不丢**。
 *
 * @param {string} text
 * @returns {{preamble: string, sections: Array<{level: number, heading: string, body: string}>}}
 */
export function splitSections(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const preamble = []
  const sections = []
  let current = null
  for (const line of lines) {
    const match = /^(#{2,6})\s+(.*)$/.exec(line)
    if (match !== null) {
      if (current !== null) sections.push(current)
      current = { level: match[1].length, heading: line.trimEnd(), body: [] }
      continue
    }
    if (current === null) preamble.push(line)
    else current.body.push(line)
  }
  if (current !== null) sections.push(current)
  return {
    preamble: preamble.join('\n').replace(/\s+$/, ''),
    sections: sections.map(section => ({
      level: section.level,
      heading: section.heading,
      body: section.body.join('\n').replace(/^\s*\n+/, '').replace(/\s+$/, ''),
    })),
  }
}

/**
 * 从磁盘上的 Markdown 里回收**人写小节**（`kind: 'literal'`）的正文。
 *
 * ── 为什么需要它 ──────────────────────────────────────────────────────
 *
 * 投影是整份重写的：`state.layout` 里存着每个小节（含人写的）的正文。
 * 如果人按技能文档说的「直接编辑 PROJECT_STATUS.md 的『当前阶段』小节」，
 * 下一次收尾 / `limbs_render` 就会用 state 里的旧正文把它盖回去 —— 手改白做，
 * 而且没有任何提示。这是「文档承诺」与「实现」之间的一条真裂缝（2026-12-08 查）。
 *
 * 现在把口径定成：
 *   · **生成类小节**（账表 / 待拍板 / 快照 / 身份）以 state 为准，投影会重画；
 *   · **人写小节**（literal）以**磁盘**为准，渲染前先收回来。
 *
 * 只按标题精确匹配：标题刻意改掉的（那是布局变更，不是改正文）不会被收，
 * 渲染仍按 state 的布局走 —— 手改布局本来就不是支持的用法。
 *
 * @param {object} state
 * @param {{progress?: string, status?: string}} texts 磁盘原文；缺省 = 不收
 * @returns {object} 新 state（没变化时内容等价，调用方可用 JSON 比较）
 */
export function mergeLiteralFromDisk(state, texts = {}) {
  const out = { ...state, layout: { ...(state.layout ?? {}) } }
  for (const key of ['progress', 'status']) {
    const text = texts[key]
    const list = state.layout?.[key]
    if (typeof text !== 'string' || !Array.isArray(list)) continue
    const disk = new Map(
      splitSections(text).sections.map(section => [section.heading.trim(), section.body]),
    )
    out.layout[key] = list.map(section => {
      if (section?.kind !== 'literal') return section
      const diskBody = disk.get(String(section.heading ?? '').trim())
      if (diskBody === undefined) return section
      // 投影会在二级小节之间插 `---`，而按标题切分时这一行会落到**上一节**的
      // 正文尾部。回收前剥掉它，否则 literal body 每次多带一条分隔线。
      const body = String(diskBody).replace(/\n\s*---\s*$/, '').trim()
      return body === String(section.body ?? '').trim() ? section : { ...section, body }
    })
  }
  return out
}

/** 正则元字符转义（`dateLabel` 目前是中文，仍别靠「它不会变」）。 */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// ─────────────────────────────────────────────────────────────────────
// devlog 文件名
// ─────────────────────────────────────────────────────────────────────

/**
 * 账行标题 → devlog 文件名里的内容摘要。
 * 拿不到标题**抛错**，不编默认词（编出来的会让一整列同名）。
 */
export function devlogSummary(title) {
  const raw = typeof title === 'string' ? title : ''
  const summary = raw
    .trim()
    .replace(/\s+/g, '-')
    .replace(FILENAME_ILLEGAL, '')
    .replace(CONTROL_CHARS, '')
    .replace(/[-_]{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
  if (summary === '') throw new Error('账行标题为空，无法生成 devlog 文件名')
  return Array.from(summary).slice(0, DEVLOG_SUMMARY_MAX).join('')
}

/**
 * devlog 文件名：`t-YYYYMMDD-NN_<摘要>.md`。
 *
 * ⚠️ 任务上带了 `file` 时**原样用它**，不按标题重算 —— 旧文件名是当年按当时标题
 * 写的，标题后来改过字就对不上了；重算等于给历史文件集体改名。
 */
export function devlogFileName(id, title, file = '') {
  // 历史文件名原样用（见上条注释），但**只认安全形状**：`file` 会参与
  // `join(projectRoot, 'Docs', 'devlog', …)`，带 `..` / 盘符的名字能把写盘
  // 引到项目外。不合法的按空处理，退回「id + 标题摘要」重算。
  if (typeof file === 'string' && file.trim() !== '' && isSafeDevlogFileName(file.trim())) {
    return file.trim()
  }
  const safeId = String(id ?? '')
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  return `${safeId || 't-unknown'}_${devlogSummary(title)}.md`
}

// ─────────────────────────────────────────────────────────────────────
// 表格渲染
// ─────────────────────────────────────────────────────────────────────

/** 表格单元格转义：竖线会被 Markdown 当列分隔符，换行会断行。 */
export function cell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

/**
 * 按**未转义的**竖线拆表格行（与 `cell()` 的 `\|` 转义配对）。
 *
 * 为什么不能 `line.split('|')`：账行里的标题 / 结论 / next 可能含 `|`
 * （人写的结论尤其容易），渲染时会被转义成 `\|`。再用裸 `split('|')` 读回，
 * 一行会被拆成七八格，回收时 id / 标题全错位 —— 投影与真源从此互相污染。
 *
 * @param {string} line 一行 Markdown 表格
 * @returns {string[]} 已 trim 的单元格
 */
export function splitTableCells(line) {
  let body = String(line ?? '').trim()
  if (body.startsWith('|')) body = body.slice(1)
  if (body.endsWith('|')) body = body.slice(0, -1)
  const cells = []
  let current = ''
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]
    if (ch === '\\' && body[i + 1] === '|') {
      current += '|'
      i += 1
      continue
    }
    if (ch === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current.trim())
  return cells
}

function renderLedgerTable(rows) {
  if (rows.length === 0) return '_账表为空。_'
  const lines = ['| id | 标题 | 状态 | 结论 | 存档 | next |', '|---|---|---|---|---|---|']
  for (const row of rows) {
    lines.push(
      `| \`${cell(row.id)}\` | ${cell(row.title)} | \`${cell(row.status)}\` |`
      + ` ${cell(row.conclusion)} | ${cell(row.archive)} | ${cell(row.next)} |`,
    )
  }
  return lines.join('\n')
}

function renderPendingTable(items) {
  if (items.length === 0) return '_无待拍板条目。_'
  const lines = [
    '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 建议 | 阻塞？ |',
    '|---|---|---|---|---|---|',
  ]
  for (const item of items) {
    lines.push(
      `| ${cell(item.q)} | ${cell(item.topic)} | ${cell(item.why)} |`
      + ` ${cell(item.options)} | ${cell(item.suggestion)} | ${cell(item.blocking)} |`,
    )
  }
  return lines.join('\n')
}

function renderLockedTable(items) {
  if (items.length === 0) return '_尚无已拍板条目。_'
  const lines = ['| 编号 | 结论 | 拍板时间 |', '|---|---|---|']
  for (const item of items) {
    lines.push(`| ${cell(item.q)} | ${cell(item.conclusion)} | ${cell(item.at)} |`)
  }
  return lines.join('\n')
}

function renderFactsTable(facts) {
  const head = `**核对日期：${facts.checkedAt ?? '—'}**`
  if (facts.items.length === 0) return head + '\n\n_尚无快照条目。_'
  const lines = [head, '', '| 项 | 实测值 | 怎么核的 |', '|---|---|---|']
  for (const item of facts.items) {
    lines.push(`| ${cell(item.name)} | ${cell(item.value)} | ${cell(item.how)} |`)
  }
  return lines.join('\n')
}

function renderIdentityTable(state) {
  return [
    '| 项 | 内容 |',
    '|---|---|',
    `| 项目名 | ${cell(state.project?.name) || '—'} |`,
    `| 工程根 | ${cell(state.project?.root) || '—'} |`,
    `| 建立时间 | ${cell(state.project?.createdAt) || '—'} |`,
    '',
  ].join('\n').replace(/\n+$/, '')
}

/** 按 kind 生成该小节的状态内容（不含标题与人写正文）。 */
function renderGenerated(kind, state) {
  switch (kind) {
    case 'ledger': return renderLedgerTable(state.ledger)
    case 'pending-table': return renderPendingTable(state.pending)
    case 'locked-table': return renderLockedTable(state.locked)
    case 'facts': return renderFactsTable(state.facts ?? { checkedAt: null, items: [] })
    case 'identity': return renderIdentityTable(state)
    default: return ''
  }
}

// ─────────────────────────────────────────────────────────────────────
// 文档渲染
// ─────────────────────────────────────────────────────────────────────

/**
 * 剥掉前言开头的一级标题。
 *
 * 投影自己会写 `# ${title}`；从旧文档迁来 / 人手写的前言通常自带一行同名 `# ...`，
 * 原样保留就会让渲染出的文件**标题重复两行**（2026-12-09 在 PROJECT_PROGRESS.md
 * 实测到：迁移把旧前言连标题一起搬进了 `progressPreamble`）。
 * 只剥开头那个一级标题（允许前面有空行）；前言中间的一级标题不动 —— 那是人写内容。
 *
 * @param {string} text
 * @returns {string}
 */
export function stripPreambleTitle(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  let index = 0
  while (index < lines.length && lines[index].trim() === '') index += 1
  if (index >= lines.length || !/^#\s+/.test(lines[index].trim())) return text
  const rest = lines.slice(index + 1)
  while (rest.length > 0 && rest[0].trim() === '') rest.shift()
  return rest.join('\n')
}

/**
 * 按布局渲染一份文档。
 *
 * @param {object} state
 * @param {Array<object>} layout
 * @param {string} updatedKey 记录日期的键名（`updatedAt` / `facts.checkedAt`）
 * @returns {string}
 */
function renderByLayout(state, layout, options = {}) {
  const { title, defaultLayout, dateLabel, dateValue, preamble } = options
  const sections = Array.isArray(layout) && layout.length > 0 ? layout : defaultLayout
  const out = [`# ${title}`]
  out.push('')
  // 人写的前言（第一个标题之前的说明块）**原样保留**，只在它没有说明
  // 「本文件由谁维护」时补一句维护提示。
  const body = stripPreambleTitle(typeof preamble === 'string' ? preamble.trim() : '')
  // ⚠️ 前言里若已经带了「最后更新 / 最后核对：YYYY-MM-DD」，必须**替换**那一行，
  // 不能只判断「有没有」——否则日期永远停在前言里那个旧值。2026-12-08 实测：
  // facts 已刷新到 12-08，PROJECT_STATUS 的文件头仍显示 12-07。
  const datePattern = new RegExp(
    '(' + escapeRegExp(dateLabel) + '：\\s*)(\\d{4}-\\d{2}-\\d{2})',
  )
  if (body !== '') {
    out.push(datePattern.test(body) ? body.replace(datePattern, '$1' + (dateValue || '—')) : body)
    if (!/dsh-limbs|不要手改|勿手改|请勿手改/.test(body)) {
      out.push('')
      out.push(MAINTENANCE_NOTE)
    }
  } else {
    out.push(MAINTENANCE_NOTE)
  }
  if (body === '' || !datePattern.test(body)) {
    out.push('')
    out.push(`> ${dateLabel}：${dateValue || '—'}`)
  }

  for (const section of sections) {
    // 二级小节前插一条分隔线；三级小节紧跟上级，不插（否则会出现连续两条 ---）
    out.push('')
    if (section.level === 2) out.push('---')
    out.push('')
    out.push(section.heading)
    out.push('')
    if (typeof section.body === 'string' && section.body.trim() !== '') {
      out.push(section.body.trimEnd())
      out.push('')
    }
    const generated = renderGenerated(section.kind, state)
    if (generated !== '') {
      out.push(generated)
      out.push('')
    }
  }
  return out.join('\n')
    // 连续的分隔线压成一条（布局里相邻的二级小节各插一条会叠出来）
    .replace(/\n---\s*\n\s*\n?---\s*\n/g, '\n---\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+$/, '') + '\n'
}

/** 渲染 `PROJECT_PROGRESS.md`。 */
export function renderProgress(state) {
  return renderByLayout(state, state.layout?.progress, {
    title: `项目进度 · ${state.project?.name || '（未命名项目）'}`,
    defaultLayout: DEFAULT_PROGRESS_LAYOUT,
    dateLabel: '最后更新',
    dateValue: (state.project?.updatedAt ?? state.project?.createdAt ?? '').slice(0, 10),
    preamble: state.layout?.progressPreamble,
  })
}

/** 渲染 `PROJECT_STATUS.md`。 */
export function renderStatus(state) {
  return renderByLayout(state, state.layout?.status, {
    title: `项目状态总账 · ${state.project?.name || '（未命名项目）'}`,
    defaultLayout: DEFAULT_STATUS_LAYOUT,
    dateLabel: '最后核对',
    dateValue: state.facts?.checkedAt ?? '',
    preamble: state.layout?.statusPreamble,
  })
}

/**
 * 渲染一份 devlog 正文（四段格式，与旧样本逐字一致）。
 *
 * ⚠️ **状态行之后的引用块要原样保留**（`task.notes`）。
 * 2026-12-07 这里踩过一次真丢数据：16 份历史 devlog 在状态行下面还有一两行引用笔记
 * （「从老 §3 迁入」「本份修订过」「这条也是踩坑录收录它的原因」…），
 * 第一版渲染只输出标题 + 状态行 + 四段，**一次性删掉了这些笔记**。
 * 它们不属于四段中的任何一段，但都是有价值的记录，所以单独存 `notes` 并回渲染。
 */
export function renderDevlog(task) {
  // 迁移来的历史 devlog 存了原文全文（`rawBody`）：**原样输出**，一个字节不改
  // —— 连行尾符都不改。`writeProjection` 见到 `raw: true` 时按此标记原样写盘。
  if (typeof task.rawBody === 'string' && task.rawBody.trim() !== '') {
    return task.rawBody
  }
  const statusLine = typeof task.statusLine === 'string' && task.statusLine.trim() !== ''
    ? task.statusLine.trim()
    : `> \`id\` \`${task.id}\` ｜ ${task.date} ｜ 状态 **${task.status}**`
  const lines = [
    `# ${task.id} · ${String(task.title ?? '').trim()}`,
    '',
    statusLine,
  ]
  const notes = typeof task.notes === 'string' ? task.notes.trim() : ''
  if (notes !== '') lines.push(notes)
  lines.push('')
  for (const key of TASK_SECTIONS) {
    lines.push(`## ${key}`, '')
    lines.push(String(task.sections?.[key] ?? '（待填）').trim(), '')
  }
  return lines.join('\n')
}

/**
 * 渲染全部投影，返回 `{ 相对路径 → 内容 }`。**纯函数，不碰磁盘。**
 *
 * @param {object} state
 * @returns {Record<string, string>}
 */
export function renderAll(state) {
  const out = {
    'PROJECT_PROGRESS.md': renderProgress(state),
    'PROJECT_STATUS.md': renderStatus(state),
  }
  for (const task of state.tasks) {
    out[join('Docs', 'devlog', devlogFileName(task.id, task.title, task.file))] = renderDevlog(task)
  }
  return out
}

/**
 * 哪些投影是「历史档案」——写盘时**必须原样、只在不一致时才写**。 （与 `renderAll` 配套）
 *
 * 判据：任务带 `rawBody`。这类文件的正文一个字都不该变；
 * 若磁盘上已与原文一致，就**根本不写**（连 mtime 都不动，git 也不会看到变更）。
 *
 * @param {object} state
 * @returns {Set<string>} 相对路径集合
 */
export function rawProjectionPaths(state) {
  const out = new Set()
  for (const task of state.tasks) {
    if (typeof task.rawBody === 'string' && task.rawBody.trim() !== '') {
      out.add(join('Docs', 'devlog', devlogFileName(task.id, task.title, task.file)))
    }
  }
  return out
}
