/**
 * 状态 → Markdown **投影**（R3 / Q32）。
 *
 * ── 投影是什么 ────────────────────────────────────────────────────────
 *
 * `lib/state.js` 的 `state.json` 是唯一真源；本文件把它渲染成人看的 Markdown：
 *
 *   PROJECT_PROGRESS.md     ← ledger + pending + locked
 *   PROJECT_STATUS.md       ← project + facts
 *   Docs/devlog/t-*.md      ← tasks
 *
 * **投影只出不进**：人若手改了这几份 Markdown，下一次渲染就覆盖掉。
 * 这是刻意的 —— 真源只有一个，两处能写必漂移（这正是改造前的病根）。
 *
 * ── 为什么要保留 Markdown ────────────────────────────────────────────
 *
 * ① 能进 git（`state.json` 按 Q38 忽略），是换机器时的备份；
 * ② 在 GitHub 上直接可读，不需要装插件；
 * ③ 面板里显示的仍然是这些文件，界面不用改。
 */

import { join } from 'node:path'
import { TASK_SECTIONS } from './state.js'

/** 账表六列（顺序即渲染顺序）。 */
export const LEDGER_COLUMNS = ['id', '标题', '状态', '结论', '存档', 'next']

/** devlog 文件名里的摘要上限（字）。与旧实现保持一致，改名会让旧引用悬空。 */
export const DEVLOG_SUMMARY_MAX = 15

/** Windows / POSIX 都不许出现在文件名里的字符。 */
const FILENAME_ILLEGAL = /[\\/:*?"<>|]/g
/** 除空白以外的控制字符。 */
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

/**
 * 账行标题 → devlog 文件名里的内容摘要。
 *
 * 规则：空白压成 `-` → 洗掉非法字符 → 收毛刺 → 按字数截断。
 * 拿不到标题**抛错**，不编默认词：编出来的摘要会让 `ls Docs/devlog/` 一整列同名。
 *
 * @param {unknown} title
 * @returns {string}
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
 * ⚠️ 任务上带了 `file`（迁移来的旧任务）时**原样用它**，不按标题重算。
 * 旧文件名是当年按当时标题写的，标题后来改过字就对不上了；重算等于给 39 份
 * 历史文件集体改名，而「归档保持原文件名，改名会让旧引用悬空」是硬规矩。
 */
export function devlogFileName(id, title, file = '') {
  if (typeof file === 'string' && file.trim() !== '') return file
  return `${id}_${devlogSummary(title)}.md`
}

// ─────────────────────────────────────────────────────────────────────
// PROJECT_PROGRESS.md
// ─────────────────────────────────────────────────────────────────────

/** 单元格里的 `|` 会撕裂表格，统一转义。 */
function cell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function renderLedgerTable(rows) {
  const lines = [
    '| id | 标题 | 状态 | 结论 | 存档 | next |',
    '|---|---|---|---|---|---|',
  ]
  for (const row of rows) {
    lines.push(
      `| \`${cell(row.id)}\` | ${cell(row.title)} | \`${cell(row.status)}\` |`
      + ` ${cell(row.conclusion)} | ${cell(row.archive)} | ${cell(row.next)} |`,
    )
  }
  return lines.join('\n')
}

/**
 * 账本按「阶段」分组渲染。
 *
 * 改造前的账本用手写的 `### v0.1.0 · ✅ 已发布` / `### v0.2 · 🔄 进行中` 分节。
 * 状态模型里**不存阶段**（阶段是会过期的展示概念，不是数据）；这里按账行出现顺序
 * 切成一段连续表，阶段标题由 `state.project.stage` 决定要不要出 —— 没设就整张平表。
 *
 * @param {object} state
 * @returns {string}
 */
function renderLedgerSection(state) {
  if (state.ledger.length === 0) return '_账表为空。_'
  return renderLedgerTable(state.ledger)
}

function renderPendingTable(items) {
  if (items.length === 0) return '_§3.3 无待拍板条目。_'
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

/**
 * 渲染 `PROJECT_PROGRESS.md`。
 *
 * @param {object} state
 * @returns {string}
 */
export function renderProgress(state) {
  const updated = state.project?.updatedAt ?? state.project?.createdAt ?? ''
  return [
    `# 项目进度 · ${state.project?.name || '（未命名项目）'}`,
    '',
    '> **本文件由 dsh-limbs 生成，请勿手改** —— 真源是 `.dsh/limbs/state.json`（不入库），',
    '> 手改会在下一次渲染时被覆盖。要改内容，让模型调 `limbs_state` 工具。',
    '>',
    `> 最后更新：${updated.slice(0, 10) || '—'}`,
    '',
    '---',
    '',
    '## 一、任务账',
    '',
    '> 一行一任务，只增行、不删行、不重排。证据（日志 / 命令输出）**不进这里** → 进 `Docs/devlog/`。',
    '',
    '**状态四值**：`done` 完成 · `doing` 进行中 · `blocked` 卡住 · `dropped` 已放弃',
    '',
    renderLedgerSection(state),
    '',
    '---',
    '',
    '## 二、待拍板清单（**全项目「还没定的事」的唯一源**）',
    '',
    '> ⚠️ **没上账的决定等于没决定。** 拍板当场写进「已拍板」，不攒到最后。',
    '',
    '### 待拍板（按编号，不重排）',
    '',
    renderPendingTable(state.pending),
    '',
    '### 已拍板（**只读 —— 只能由项目主说「重开 Qx」才动**）',
    '',
    renderLockedTable(state.locked),
    '',
  ].join('\n')
}

// ─────────────────────────────────────────────────────────────────────
// PROJECT_STATUS.md
// ─────────────────────────────────────────────────────────────────────

/**
 * 渲染 `PROJECT_STATUS.md`。
 *
 * **只渲染「事实快照」一节**，外加项目身份。目录职责、外部依赖这类章节属于人写的
 * 稳定说明，不由状态模型生成 —— 它们不是「会变的数据」。
 *
 * @param {object} state
 * @returns {string}
 */
export function renderStatus(state) {
  const facts = state.facts ?? { checkedAt: null, items: [] }
  const lines = [
    `# 项目状态总账 · ${state.project?.name || '（未命名项目）'}`,
    '',
    '> **本文件由 dsh-limbs 生成，请勿手改** —— 真源是 `.dsh/limbs/state.json`（不入库）。',
    '>',
    `> 最后核对：${facts.checkedAt ?? '—'}`,
    '',
    '---',
    '',
    '## 一、工程身份',
    '',
    '| 项 | 内容 |',
    '|---|---|',
    `| 项目名 | ${cell(state.project?.name) || '—'} |`,
    `| 工程根 | ${cell(state.project?.root) || '—'} |`,
    `| 建立时间 | ${cell(state.project?.createdAt) || '—'} |`,
    '',
    '---',
    '',
    '## 二、实测状态快照',
    '',
    '> ⚠️ 本节是「**当时的事实**」，不是永久断言。每次核对**整节重写**，不要追加。',
    '',
    `**核对日期：${facts.checkedAt ?? '—'}**`,
    '',
  ]
  if (facts.items.length === 0) {
    lines.push('_尚无快照条目。_')
  } else {
    lines.push('| 项 | 实测值 | 怎么核的 |', '|---|---|---|')
    for (const item of facts.items) {
      lines.push(`| ${cell(item.name)} | ${cell(item.value)} | ${cell(item.how)} |`)
    }
  }
  lines.push('')
  return lines.join('\n')
}

// ─────────────────────────────────────────────────────────────────────
// Docs/devlog/t-*.md
// ─────────────────────────────────────────────────────────────────────

/**
 * 渲染一份 devlog 正文（四段格式，与旧样本逐字一致）。
 *
 * @param {object} task
 * @returns {string}
 */
export function renderDevlog(task) {
  const lines = [
    `# ${task.id} · ${String(task.title ?? '').trim()}`,
    '',
    `> \`id\` \`${task.id}\` ｜ ${task.date} ｜ 状态 **${task.status}**`,
    '',
  ]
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
