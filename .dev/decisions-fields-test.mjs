/**
 * 二级页「决策摘要」的结构化数据回归（2026-12-12 体检新增）。
 *
 * 守两件事：
 *   ① `readProjectDetail` 给出**数组**（`pendingItems` / `decidedItems`），
 *      不是 Markdown 小节字符串 —— 旧版只有字符串，客户端画不了列表，
 *      于是「还有哪几条没定」在面板上永远看不见。
 *   ② 优先读真源（`state.json` 的 `pending` / `locked`）；没有真源才回退到
 *      从投影文本解析（纯面板项目 / 还没迁移的旧项目）。
 *   ③ 旧的字符串字段（`pending` / `decided`）保持不动 —— 不改既有契约。
 *
 * 纯 node 可跑，不依赖 Electron / DSH。
 */

import { readProjectDetail } from '../lib/handoff-config.js'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

let passed = 0
let failed = 0
function check(name, condition, detail = '') {
  if (condition) { passed += 1; console.log(`  PASS  ${name}`) }
  else { failed += 1; console.log(`  FAIL  ${name}${detail ? ` — ${String(detail).slice(0, 240)}` : ''}`) }
}
const log = (line) => console.log(line)

const progressWithDecisions = [
  '# 项目进度',
  '',
  '### 待拍板（按编号，不重排）',
  '',
  '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
  '|---|---|---|---|---|',
  '| `Q1` | 选哪个方案 | 还没看 | A / B | 收尾 |',
  '',
  '### 已拍板（**只读**）',
  '',
  '| 编号 | 结论 | 拍板时间 |',
  '|---|---|---|',
  '| `Q2` | 选 A | 2026-01-01 |',
  '',
].join('\n')

log('== ① 没有真源：从投影文本解析')
{
  const root = await mkdtemp(join(tmpdir(), 'dec-markdown-'))
  try {
    await writeFile(join(root, 'PROJECT_PROGRESS.md'), progressWithDecisions, 'utf8')
    const detail = await readProjectDetail(root)
    check('来源标 markdown', detail.decisionsSource === 'markdown', detail.decisionsSource)
    check('pendingItems 是数组且有 1 条',
      Array.isArray(detail.pendingItems) && detail.pendingItems.length === 1,
      JSON.stringify(detail.pendingItems))
    check('条目带 q / topic',
      detail.pendingItems[0]?.q === 'Q1' && detail.pendingItems[0]?.topic === '选哪个方案',
      JSON.stringify(detail.pendingItems[0]))
    check('decidedItems 有 1 条',
      Array.isArray(detail.decidedItems) && detail.decidedItems.length === 1,
      JSON.stringify(detail.decidedItems))
    check('旧的字符串字段还在（不改既有契约）',
      typeof detail.pending === 'string' && typeof detail.decided === 'string')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

log('== ② 有真源：优先读 state，而不是投影文本')
{
  const root = await mkdtemp(join(tmpdir(), 'dec-state-'))
  try {
    await mkdir(join(root, '.dsh', 'limbs'), { recursive: true })
    const state = {
      version: 1,
      project: { name: 't', root, createdAt: '2026-01-01T00:00:00', updatedAt: '2026-01-01' },
      layout: { progress: null, progressPreamble: '', status: null, statusPreamble: '' },
      ledger: [],
      pending: [{ q: 'Q7', topic: '真源里的问题', why: '待定', options: 'A/B', suggestion: 'A', blocking: '—' }],
      locked: [{ q: 'Q8', conclusion: '真源结论', at: '2026-01-01' }],
      facts: { checkedAt: null, items: [] },
      tasks: [],
    }
    await writeFile(join(root, '.dsh', 'limbs', 'state.json'), JSON.stringify(state), 'utf8')
    await writeFile(join(root, 'PROJECT_PROGRESS.md'), progressWithDecisions, 'utf8')
    const detail = await readProjectDetail(root)
    check('来源标 state', detail.decisionsSource === 'state', detail.decisionsSource)
    check('读到 state 里的 Q7', detail.pendingItems?.[0]?.q === 'Q7', JSON.stringify(detail.pendingItems))
    check('不读投影里的 Q1', detail.pendingItems?.[0]?.q !== 'Q1')
    check('已拍板读 state', detail.decidedItems?.[0]?.q === 'Q8', JSON.stringify(detail.decidedItems))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

log('== ③ 空项目 / 坏真源：不抛，给空数组')
{
  const emptyRoot = await mkdtemp(join(tmpdir(), 'dec-empty-'))
  try {
    const detail = await readProjectDetail(emptyRoot)
    check('空项目数组为空',
      Array.isArray(detail.pendingItems) && detail.pendingItems.length === 0
      && Array.isArray(detail.decidedItems) && detail.decidedItems.length === 0)
  } finally {
    await rm(emptyRoot, { recursive: true, force: true })
  }
  const brokenRoot = await mkdtemp(join(tmpdir(), 'dec-broken-'))
  try {
    await mkdir(join(brokenRoot, '.dsh', 'limbs'), { recursive: true })
    await writeFile(join(brokenRoot, '.dsh', 'limbs', 'state.json'), '{ 坏 JSON', 'utf8')
    await writeFile(join(brokenRoot, 'PROJECT_PROGRESS.md'), progressWithDecisions, 'utf8')
    const detail = await readProjectDetail(brokenRoot)
    check('坏真源不抛、回退投影文本',
      detail.decisionsSource === 'markdown' && detail.pendingItems?.[0]?.q === 'Q1',
      JSON.stringify({ source: detail.decisionsSource, first: detail.pendingItems?.[0] }))
  } finally {
    await rm(brokenRoot, { recursive: true, force: true })
  }
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
