/**
 * 插件侧的**项目状态模型**（R3 / Q36）。
 *
 * ── 为什么要它 ────────────────────────────────────────────────────────
 *
 * 改造前，插件只认识「三份特定格式的 Markdown」，靠中文标题正则去猜（`/待拍板/`、
 * `/实测状态快照/`）。标题一改就返回空串，而空串的语义恰好是「真的没有」——于是
 * **静默失效**：模型看不到待拍板，就把问过的再问一遍。
 *
 * 改造后方向反过来：**本文件是唯一真源**，Markdown 是它的投影（`lib/render.js`）。
 * 改标题不再影响任何逻辑。
 *
 * ── 放哪 ──────────────────────────────────────────────────────────────
 *
 * `<项目根>/.dsh/limbs/state.json`（Q31：插件自动生成项目内文件，人不再手工维护）。
 * **不进 git**（Q38）：投影出来的 Markdown 已经是可入库的备份，state 是工作产物。
 *
 * ── 单一数据源 ────────────────────────────────────────────────────────
 *
 * 同一事实只存在这里。Markdown 投影**只读不写回**：人若手改了 Markdown，
 * 下一次投影就会覆盖掉，这是刻意的——真源只有一个。
 */

import { readFile, writeFile, rename, mkdir, unlink } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'

/** 状态文件格式版本。结构变了就 +1，并在 `MIGRATIONS` 里补一条升级。 */
export const STATE_VERSION = 1

/** 状态文件的相对位置（相对项目根）。 */
export const STATE_REL_PATH = join('.dsh', 'limbs', 'state.json')

/** 账行状态四值（与旧账本一致，换了名字就不兼容）。 */
export const LEDGER_STATUSES = ['done', 'doing', 'blocked', 'dropped']

/** 账行 id 文法：`t-YYYYMMDD-NN`。 */
export const TASK_ID_PATTERN = /^t-(\d{8})-(\d{2})$/

/**
 * 安全的 devlog 文件名：**单段文件名**，不允许任何路径分隔符或 Windows 非法字符。
 *
 * 为什么必须校验：`state.json` 是插件自己的文件，但它会被手改、也会被回收
 * （`recover.js` 从磁盘目录名读）。一旦 `file` 里混进 `..` 或 `\`，`renderAll`
 * 用 `join` 拼出来的键就会被规范化到项目外，投影写盘会写到别的目录去。
 *
 * 判据故意写成「安全形状」而不是「t- 前缀」：迁移来的历史文件名可能是别的
 * 摘要形态，只要它是**单段 .md**、拼不出目录跳转，就照原样用。
 */
export const SAFE_DEVLOG_FILE = /^[^\\/:*?"<>|\u0000-\u001f]+\.md$/

/** 这个字符串能不能当 devlog 文件名用（不做路径拼接）。 */
export function isSafeDevlogFileName(name) {
  return typeof name === 'string'
    && SAFE_DEVLOG_FILE.test(name)
    && !name.startsWith('.')
}

/** devlog 四段（顺序即渲染顺序）。 */
export const TASK_SECTIONS = ['goal', 'confirmed_facts', 'excluded_paths', 'todos']

/**
 * 建一份空状态。
 *
 * @param {object} [options]
 * @param {string} [options.root] 项目根（写进 `project.root` 供诊断，不参与逻辑）
 * @param {Date} [options.now]
 * @returns {object}
 */
export function createEmptyState(options = {}) {
  const now = options.now ?? new Date()
  return {
    version: STATE_VERSION,
    project: {
      name: options.name ?? '',
      root: options.root ?? '',
      createdAt: isoDateTime(now),
      // 投影里的「最后更新」取自它。**必须在这里就声明**：`resolveState` 只认
      // 它认识的字段，漏一个就会在「写盘 → 再读」之间把这个值悄悄丢掉
      // （2026-12-08 实测：state 里是 12-08，投影却一直显示 12-07）。
      updatedAt: isoDate(now),
    },
    /**
     * 文档布局：每份文档的小节顺序、标题级别、标题文字、人写正文。
     *
     * **为什么存进 state**：生成类小节（账表 / 待拍板 / 快照）的表由状态重画，
     * 但人写的小节（「为什么要有这份文件」「跨任务的卡点」「目录职责」…）必须
     * 一个字不动地留着。布局存这里 = 投影整份重写也不会丢东西。
     */
    layout: { progress: null, progressPreamble: '', status: null, statusPreamble: '' },
    ledger: [],
    pending: [],
    locked: [],
    facts: { checkedAt: null, items: [] },
    tasks: [],
  }
}

/** `YYYY-MM-DDTHH:mm:ss`，本地时间、无时区后缀（给人看，不做跨机比较）。 */
export function isoDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** `YYYY-MM-DD`。 */
export function isoDate(date) {
  return isoDateTime(date).slice(0, 10)
}

/** 状态文件的绝对路径。 */
export function statePath(projectRoot) {
  return join(projectRoot, STATE_REL_PATH)
}

// ─────────────────────────────────────────────────────────────────────
// 校验
// ─────────────────────────────────────────────────────────────────────

/**
 * 把任意输入收敛成可信状态。**坏字段逐条回退空值并留 warning**，不抛错。
 *
 * 为什么回退而不是抛：这份文件是插件自己写的，但也会被人手改（或者写一半断电）。
 * 抛错会让整个面板打不开；回退 + 警告至少还能用，且问题说得清。
 *
 * @param {unknown} raw
 * @returns {{state: object, warnings: string[]}}
 */
export function resolveState(raw) {
  const warnings = []
  const base = createEmptyState()
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { state: base, warnings: ['状态文件不是对象，已重置为空'] }
  }

  const version = Number(raw.version)
  if (!Number.isInteger(version) || version < 1) {
    warnings.push(`version=${JSON.stringify(raw.version)} 不合法，按 ${STATE_VERSION} 处理`)
  } else if (version > STATE_VERSION) {
    warnings.push(`状态版本 ${version} 高于本插件支持的 ${STATE_VERSION}，可能有字段读不懂`)
  }

  const state = base

  if (raw.project !== null && typeof raw.project === 'object') {
    for (const key of ['name', 'root', 'createdAt']) {
      if (typeof raw.project[key] === 'string') state.project[key] = raw.project[key]
    }
    // updatedAt 只可能是 `YYYY-MM-DD`。不合法就保留 createEmptyState 里的今天，
    // 别把坏值原样带进投影（日期那一行会变成 `[object Object]` 之类）。
    if (typeof raw.project.updatedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.project.updatedAt)) {
      state.project.updatedAt = raw.project.updatedAt
    }
  }

  if (Array.isArray(raw.ledger)) {
    for (const entry of raw.ledger) {
      const row = resolveLedgerRow(entry, warnings)
      if (row !== null) state.ledger.push(row)
    }
  } else if (raw.ledger !== undefined) {
    warnings.push('ledger 不是数组，已清空')
  }

  if (Array.isArray(raw.pending)) {
    for (const entry of raw.pending) {
      const item = resolvePendingItem(entry, warnings)
      if (item !== null) state.pending.push(item)
    }
  } else if (raw.pending !== undefined) {
    warnings.push('pending 不是数组，已清空')
  }

  if (Array.isArray(raw.locked)) {
    for (const entry of raw.locked) {
      const item = resolveLockedItem(entry, warnings)
      if (item !== null) state.locked.push(item)
    }
  } else if (raw.locked !== undefined) {
    warnings.push('locked 不是数组，已清空')
  }

  if (raw.facts !== null && typeof raw.facts === 'object' && !Array.isArray(raw.facts)) {
    if (typeof raw.facts.checkedAt === 'string') state.facts.checkedAt = raw.facts.checkedAt
    if (Array.isArray(raw.facts.items)) {
      for (const entry of raw.facts.items) {
        const item = resolveFactItem(entry, warnings)
        if (item !== null) state.facts.items.push(item)
      }
    }
  } else if (raw.facts !== undefined) {
    warnings.push('facts 不是对象，已清空')
  }

  if (Array.isArray(raw.tasks)) {
    for (const entry of raw.tasks) {
      const task = resolveTask(entry, warnings)
      if (task !== null) state.tasks.push(task)
    }
  } else if (raw.tasks !== undefined) {
    warnings.push('tasks 不是数组，已清空')
  }

  if (raw.layout !== null && typeof raw.layout === 'object' && !Array.isArray(raw.layout)) {
    const layout = resolveLayout(raw.layout, warnings)
    if (layout !== null) state.layout = layout
  } else if (raw.layout !== undefined) {
    warnings.push('layout 不是对象，已用默认布局')
  }

  return { state, warnings }
}

/**
 * 收敛布局。**坏掉的单个小节丢掉并警告，不整份作废** ——
 * 丢一个小节比整份文档退回默认布局强（后者会把手写内容全抹了）。
 */
function resolveLayout(raw, warnings) {
  const out = { progress: null, progressPreamble: '', status: null, statusPreamble: '' }
  for (const key of ['progress', 'status']) {
    const list = raw[key]
    if (!Array.isArray(list)) continue
    const sections = []
    for (const entry of list) {
      if (entry === null || typeof entry !== 'object') {
        warnings.push(`layout.${key} 里有一个小节不是对象，已跳过`)
        continue
      }
      const heading = typeof entry.heading === 'string' ? entry.heading : ''
      if (heading === '') {
        warnings.push(`layout.${key} 里有一个小节缺 heading，已跳过`)
        continue
      }
      const level = Number(entry.level)
      sections.push({
        level: Number.isInteger(level) && level >= 2 && level <= 6 ? level : 2,
        heading,
        kind: typeof entry.kind === 'string' ? entry.kind : 'literal',
        body: typeof entry.body === 'string' ? entry.body : '',
      })
    }
    out[key] = sections.length > 0 ? sections : null
  }
  if (typeof raw.progressPreamble === 'string') out.progressPreamble = raw.progressPreamble
  if (typeof raw.statusPreamble === 'string') out.statusPreamble = raw.statusPreamble
  return out
}

function text(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

function resolveLedgerRow(entry, warnings) {
  if (entry === null || typeof entry !== 'object') {
    warnings.push('账行不是对象，已跳过')
    return null
  }
  const id = text(entry.id).trim()
  if (id === '') {
    warnings.push('账行缺 id，已跳过')
    return null
  }
  const status = text(entry.status).trim()
  if (!LEDGER_STATUSES.includes(status)) {
    warnings.push(`账行 ${id} 的 status=${JSON.stringify(entry.status)} 不是四值之一，已按 done 处理`)
  }
  return {
    id,
    title: text(entry.title),
    status: LEDGER_STATUSES.includes(status) ? status : 'done',
    conclusion: text(entry.conclusion),
    archive: text(entry.archive, '—'),
    next: text(entry.next, '—'),
  }
}

function resolvePendingItem(entry, warnings) {
  if (entry === null || typeof entry !== 'object') {
    warnings.push('待拍板条目不是对象，已跳过')
    return null
  }
  const q = text(entry.q).trim()
  if (q === '') {
    warnings.push('待拍板条目缺 q，已跳过')
    return null
  }
  return {
    q,
    topic: text(entry.topic),
    why: text(entry.why),
    options: text(entry.options),
    suggestion: text(entry.suggestion),
    blocking: text(entry.blocking, '—'),
  }
}

function resolveLockedItem(entry, warnings) {
  if (entry === null || typeof entry !== 'object') {
    warnings.push('已拍板条目不是对象，已跳过')
    return null
  }
  const q = text(entry.q).trim()
  if (q === '') {
    warnings.push('已拍板条目缺 q，已跳过')
    return null
  }
  return { q, conclusion: text(entry.conclusion), at: text(entry.at) }
}

function resolveFactItem(entry, warnings) {
  if (entry === null || typeof entry !== 'object') {
    warnings.push('事实条目不是对象，已跳过')
    return null
  }
  const name = text(entry.name).trim()
  if (name === '') {
    warnings.push('事实条目缺 name，已跳过')
    return null
  }
  return { name, value: text(entry.value), how: text(entry.how) }
}

function resolveTask(entry, warnings) {
  if (entry === null || typeof entry !== 'object') {
    warnings.push('任务不是对象，已跳过')
    return null
  }
  const id = text(entry.id).trim()
  if (id === '') {
    warnings.push('任务缺 id，已跳过')
    return null
  }
  // ⚠️ `file` 会参与 `join(projectRoot, 'Docs', 'devlog', file)`。手改 state 或
  // 坏迁移数据里若带 `..` / 盘符，就会拼出项目外的路径。只认安全形状，
  // 其余按空处理 —— 渲染器会按 id + 标题重算文件名，不丢账行。
  const file = text(entry.file).trim()
  if (file !== '' && !isSafeDevlogFileName(file)) {
    warnings.push(`任务 ${id} 的 file=${JSON.stringify(entry.file)} 不是安全的 devlog 文件名，已改按标题重算`)
  }
  const sections = {}
  const source = entry.sections !== null && typeof entry.sections === 'object' ? entry.sections : {}
  for (const key of TASK_SECTIONS) {
    const value = source[key]
    sections[key] = typeof value === 'string' && value.trim() !== '' ? value : null
  }
  return {
    id,
    title: text(entry.title),
    date: text(entry.date),
    status: text(entry.status, 'done'),
    /** 磁盘上的真实文件名（迁移来的任务带它，新任务留空由渲染器按标题生成）。 */
    file: isSafeDevlogFileName(file) ? file : '',
    /** 状态行**原文**（含括号补充说明）；空串 = 按 date/status 重新拼。 */
    statusLine: text(entry.statusLine),
    /** 历史 devlog 的原文全文（有它就原样输出，不解析重建）。 */
    rawBody: text(entry.rawBody),
    /** 状态行之后的引用笔记（迁移来的历史 devlog 有，原样保留）。 */
    notes: text(entry.notes),
    /** 四段之外的额外章节（收尾补记 / 修订记录…），原样保留。 */
    extra: text(entry.extra),
    /** 正文用的是非标准章节名（不输出四段「（待填）」占位）。 */
    unknownSection: entry.unknownSection === true,
    sections,
  }
}

// ─────────────────────────────────────────────────────────────────────
// 读写
// ─────────────────────────────────────────────────────────────────────

/**
 * 读状态。文件缺失**不是错误**：返回一份空状态 + `exists: false`。
 *
 * ⚠️ 但「读不到」与「读坏了」必须能和「没有」区分开（2026-12-12 修 P0）：
 * 旧实现把 EACCES / EBUSY / JSON 解析失败一律折叠成空状态，而写工具拿到空状态
 * 就照着重画投影 —— 账表还能由 `recover.js` 从 Markdown 补回，**待拍板 / 已拍板 /
 * 实测快照补不回**，等于 44 条已拍板与快照静默消失，工具还回 ok:true。
 * 所以额外给出两个判据：
 *   · `corrupt`：文件在，但不是合法 JSON。
 *   · `readError`：文件在，但读不出来（占用 / 权限），带 errno 说明。
 *
 * @param {string} projectRoot
 * @returns {Promise<{state: object, warnings: string[], path: string, exists: boolean,
 *   corrupt: boolean, readError: string|null}>}
 */
export async function readState(projectRoot) {
  const path = statePath(projectRoot)
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    const code = error !== null && typeof error === 'object' ? error.code : undefined
    if (code === 'ENOENT') {
      return {
        state: createEmptyState({ root: projectRoot }),
        warnings: [], path, exists: false, corrupt: false, readError: null,
      }
    }
    return {
      state: createEmptyState({ root: projectRoot }),
      warnings: [`state.json 读不出来（${code ?? String(error)}），已按空状态处理`],
      path,
      exists: true,
      corrupt: false,
      readError: `${String(code ?? 'UNKNOWN')}: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return {
      state: createEmptyState({ root: projectRoot }),
      warnings: [`state.json 不是合法 JSON（${error instanceof Error ? error.message : String(error)}），已按空状态处理`],
      path,
      exists: true,
      corrupt: true,
      readError: null,
    }
  }
  const { state, warnings } = resolveState(raw)
  return { state, warnings, path, exists: true, corrupt: false, readError: null }
}

/**
 * 原子写：先写 `state.json.tmp`，再 `rename` 覆盖。
 *
 * 为什么必须原子：写一半断电会留下半个 JSON，下一次读就是「解析失败 → 空状态」，
 * 等于**账本凭空消失**。`rename` 在同一分区上是原子的，要么旧的、要么新的。
 *
 * @param {string} projectRoot
 * @param {object} state
 * @returns {Promise<{path: string, bytes: number}>}
 */
export async function writeState(projectRoot, state) {
  const path = statePath(projectRoot)
  await mkdir(dirname(path), { recursive: true })
  const body = JSON.stringify({ ...state, version: STATE_VERSION }, null, 2) + '\n'
  // ⚠️ 临时文件名必须**唯一**：两个写入方（例如两个会话各调一次 limbs_close）
  // 若共用 `state.json.tmp`，后写的会把先写的半截文件踩掉，rename 之后留下
  // 谁的 JSON 就说不准了。加 pid + 随机段，各写各的，rename 仍然原子。
  const tmp = `${path}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`
  await writeFile(tmp, body, 'utf8')
  try {
    await rename(tmp, path)
  } catch (error) {
    // rename 失败时别把临时文件留在盘上（Windows 上杀软占用是常见原因）。
    try { await unlink(tmp) } catch { /* 清理失败不影响上抛 */ }
    throw error
  }
  return { path, bytes: Buffer.byteLength(body, 'utf8') }
}

// ─────────────────────────────────────────────────────────────────────
// 变更（全部是纯函数：收 state，返回新 state）
// ─────────────────────────────────────────────────────────────────────

/** 追加账行。同 id 已存在时**覆盖**（收尾重跑不该出现两行）。 */
export function upsertLedger(state, row) {
  const next = { ...state, ledger: [...state.ledger] }
  const index = next.ledger.findIndex(entry => entry.id === row.id)
  if (index < 0) next.ledger.push(row)
  else next.ledger[index] = { ...next.ledger[index], ...row }
  return next
}

/** 加/改一条待拍板。 */
export function upsertPending(state, item) {
  const next = { ...state, pending: [...state.pending] }
  const index = next.pending.findIndex(entry => entry.q === item.q)
  if (index < 0) next.pending.push(item)
  else next.pending[index] = { ...next.pending[index], ...item }
  return next
}

/** 关闭一条待拍板（从 `pending` 移到 `locked`）。**不存在的编号原样返回。** */
export function lockDecision(state, q, conclusion, at) {
  const item = state.pending.find(entry => entry.q === q)
  if (item === undefined) return state
  return {
    ...state,
    pending: state.pending.filter(entry => entry.q !== q),
    locked: [...state.locked, { q, conclusion, at }],
  }
}

/**
 * 重开一条已拍板：从 `locked` 退回 `pending`。
 *
 * 退回的条目**保留原编号**（`Q` 清单的铁律：编号公布后不改号），
 * 结论与拍板时间清空，其余字段沿用 —— 重开的语义是「回到讨论」，不是「删掉」。
 *
 * @param {object} state
 * @param {string} q 编号，如 `Q23`
 * @returns {{state: object, ok: boolean, reason?: string}}
 */
export function reopenDecision(state, q) {
  const item = state.locked.find(entry => entry.q === q)
  if (item === undefined) return { state, ok: false, reason: `已拍板里没有 ${q}` }
  return {
    ok: true,
    state: {
      ...state,
      locked: state.locked.filter(entry => entry.q !== q),
      pending: [...state.pending, {
        q,
        topic: `（重开 ${q}）${item.conclusion}`,
        why: '项目主要求重开',
        options: '（待补）',
        suggestion: '—',
        blocking: '—',
      }],
    },
  }
}

/**
 * 生成下一个决策编号：扫描 `pending` 与 `locked` **两处**取最大 `Q` 号 +1。
 *
 * ⚠️ 必须扫两处：已拍板的条目已经不在 `pending` 里了，只看 `pending` 会撞号。
 * 编号一旦公布就**不改号**（`proj-discussion` §3.7），所以这里永远只增不复用。
 *
 * 允许前缀（`Q` / `R` 这类）只影响显示，判据仍是「字母 + 数字」；
 * 同一份状态里出现多套前缀时，按**数字**取全局最大值，避免两套各排各的撞到一起。
 *
 * @param {object} state
 * @param {string} [prefix] 新编号的前缀，默认 `Q`
 * @returns {string} 如 `Q24`
 */
export function nextDecisionId(state, prefix = 'Q') {
  let max = 0
  const scan = (q) => {
    const match = /^[A-Za-z]+(\d+)$/.exec(String(q ?? '').trim())
    if (match === null) return
    max = Math.max(max, Number(match[1]))
  }
  for (const item of state.pending) scan(item.q)
  for (const item of state.locked) scan(item.q)
  return `${prefix}${max + 1}`
}

/** 整体替换事实快照（核对日 + 条目）。 */
export function setFacts(state, checkedAt, items) {
  return { ...state, facts: { checkedAt, items: [...items] } }
}

/** 加/改一份任务。 */
export function upsertTask(state, task) {
  const next = { ...state, tasks: [...state.tasks] }
  const index = next.tasks.findIndex(entry => entry.id === task.id)
  if (index < 0) next.tasks.push(task)
  else next.tasks[index] = { ...next.tasks[index], ...task }
  return next
}

/**
 * 生成下一个任务 id：扫描**账本与任务表两处**取当天最大 NN 再 +1。
 *
 * ⚠️ 必须扫两处：账本允许有「未开工任务」（没有冷存档），这类 id 只存在于账本里。
 * 只看任务表会撞号。
 *
 * @param {object} state
 * @param {Date} [now]
 * @returns {string} `t-YYYYMMDD-NN`
 */
export function nextTaskId(state, now = new Date()) {
  const stamp = isoDate(now).replace(/-/g, '')
  let max = 0
  const scan = (id) => {
    const match = TASK_ID_PATTERN.exec(String(id ?? ''))
    if (match === null || match[1] !== stamp) return
    max = Math.max(max, Number(match[2]))
  }
  for (const row of state.ledger) scan(row.id)
  for (const task of state.tasks) scan(task.id)
  return `t-${stamp}-${String(max + 1).padStart(2, '0')}`
}

// ─────────────────────────────────────────────────────────────────────
// 进程内写盘互斥（Q25）
// ─────────────────────────────────────────────────────────────────────

/** 按项目根排队：key = 规范化后的项目根。 */
const writeChains = new Map()

/**
 * 同一进程内的写盘互斥队列：把整段「读 state → 改 → 写 state + 重建投影」串行化。
 *
 * 为什么需要：两个会话 / 主 agent 与子代理同时调 `limbs_*` 时，各自的读改写事务
 * 若交错，后写的会把先写的账行、决策冲掉。`writeState` 的原子写只防「半截文件」，
 * 不防「整段覆盖」—— 补齐后一半靠这个队列。
 *
 * 为什么不做跨进程：Q25 拍板 —— 两个 DSH 实例写同一目录由项目主人工避免；
 * 进程内这一把挡住多会话窗口与子代理这两个真实并发源。锁只排本进程，
 * 两个实例仍是各写各的。
 *
 * 统一按 `resolve + toLowerCase` 取 key：面板路（`resolveProjectPath`）与模型路
 * （会话 cwd）拿到的字符串可能有斜杠/大小写差异，规范化后就排进同一条队。
 *
 * @param {string} projectRoot 项目根
 * @param {Function} task 返回 Promise 的任务
 * @returns {Promise}
 */
export function withWriteLock(projectRoot, task) {
  const key = resolve(String(projectRoot ?? '')).replace(/\\/g, '/').toLowerCase()
  const previous = writeChains.get(key) ?? Promise.resolve()
  // 前一个任务失败也要放行下一个：锁管的是顺序，不是成败。
  const run = previous.then(task, task)
  const chain = run.catch(() => {}).finally(() => {
    if (writeChains.get(key) === chain) writeChains.delete(key)
  })
  writeChains.set(key, chain)
  return run
}
