/**
 * 回收：把**磁盘上已有、但状态模型不知道**的账行与 devlog 收进 state。
 *
 * ── 为什么需要它 ──────────────────────────────────────────────────────
 *
 * 真源是 `.dsh/limbs/state.json`，Markdown 是它的投影 —— 投影时按 state 重画。
 * 于是任何**绕过 state 直接改 Markdown** 的写法，都会在下一次投影时被抹掉：
 *   · 面板直接追加账行与 devlog（0.2 及更早的老路，0.3.0 已整体删除）；
 *   · **人手工往账本里补一行账 / 补一份 devlog**（这个永远会有）。
 *
 * 回收防的就是这一类：投影**之前**先把磁盘上多出来的东西读进 state，
 * 只增不删 ——
 *   · state 已有的 → 跳过（state 赢，不覆盖结论与 next）
 *   · 磁盘多出来的 → 追加进 state
 *
 * ── 面板写盘已经删了，为什么回收还留着 ────────────────────────────────
 *
 * 0.3.0 起面板收尾不再直接写盘（改成给 Agent 发「任务收尾」指令，由它调
 * `limbs_close`），老的两条写盘路径只剩一条；面板专用的回收分支已经没有来源。
 * 但回收本身**仍然有用**：它防的是「人手工往 Markdown 里补了一行账」这种
 * 更常见的情况 —— 那部分永远不会消失。
 */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TASK_SECTIONS } from './state.js'
import { parseLegacyDevlog } from './migrate.js'
import { parseLedgerRows } from './handoff.js'
import { upsertLedger, upsertTask } from './state.js'

/**
 * 从磁盘回收账行与 devlog。
 *
 * @param {string} projectRoot
 * @param {object} state 当前状态（纯函数：不会被修改）
 * @returns {Promise<{
 *   state: object,
 *   recovered: { ledger: string[], tasks: string[] },
 *   problems: string[],
 * }>}
 */
export async function recoverFromDisk(projectRoot, state) {
  const recovered = { ledger: [], tasks: [] }
  const problems = []
  let next = state

  // ── ① 账行：解析 PROJECT_PROGRESS.md 的账表
  const progressPath = join(projectRoot, 'PROJECT_PROGRESS.md')
  let progressText = null
  try {
    progressText = await readFile(progressPath, 'utf8')
  } catch { /* 没有这份文件就没什么可回收的 */ }

  if (progressText !== null) {
    const known = new Set(next.ledger.map(row => row.id))
    for (const row of parseLedgerRows(progressText)) {
      if (known.has(row.id)) continue // state 赢：已有就不动（不覆盖结论 / next）
      // 状态值必须是四值之一，否则按 done 处理（与 migrate 同一口径）
      const status = ['done', 'doing', 'blocked', 'dropped'].includes(row.status) ? row.status : 'done'
      next = upsertLedger(next, {
        id: row.id,
        title: row.title,
        status,
        conclusion: row.conclusion,
        archive: row.archive || '—',
        next: row.next || '—',
      })
      recovered.ledger.push(row.id)
    }
  }

  // ── ② 任务：Docs/devlog/ 里有、state 里没有的文件
  const devlogDir = join(projectRoot, 'Docs', 'devlog')
  let names = []
  try {
    names = await readdir(devlogDir)
  } catch { /* 目录不存在就算了 */ }

  const knownTaskIds = new Set(next.tasks.map(task => task.id))
  const knownFiles = new Set(next.tasks.map(task => task.file).filter(Boolean))
  for (const name of names) {
    if (!/^t-\d{8}-\d{2}_.*\.md$/.test(name)) continue
    if (knownFiles.has(name)) continue
    const id = name.slice(0, 13)
    if (knownTaskIds.has(id)) continue // 同 id 已有任务（换了文件名），不重复收
    let text = null
    try {
      text = await readFile(join(devlogDir, name), 'utf8')
    } catch {
      problems.push(`devlog 读不出来，已跳过：${name}`)
      continue
    }
    const task = parseLegacyDevlog(id, text, name)
    // 磁盘原文照收：历史档案走 rawBody 原样输出，绝不重写
    next = upsertTask(next, task)
    recovered.tasks.push(id)
  }

  return { state: next, recovered, problems }
}

/**
 * 有没有东西可回收（避免无谓地重写 state）。
 *
 * @param {{ledger: string[], tasks: string[]}} recovered
 * @returns {boolean}
 */
export function hasRecovered(recovered) {
  return recovered.ledger.length > 0 || recovered.tasks.length > 0
}
