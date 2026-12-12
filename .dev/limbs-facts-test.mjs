/**
 * 离线测试：`limbs_facts`（实测状态快照写入口）。
 *
 * 靶子是临时项目目录，不碰真仓库。
 *
 * 判据：
 *   ① 闸没开 → 拒绝写，明说判据
 *   ② 正常写 → state.facts + PROJECT_STATUS.md 都更新
 *   ③ 整节替换（不是追加）：第二次只给一条，第一次的条目消失
 *   ④ 缺 name / 非法 checkedAt → 拒绝且不写盘
 *   ⑤ 纯面板项目（没有 state.json）也能建立快照
 */

import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runClose, runFacts, runState } from '../lib/limbs-tools.js'
import { readState } from '../lib/state.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

async function makeProject(write = true) {
  const root = await mkdtemp(join(tmpdir(), 'limbs-facts-'))
  await mkdir(join(root, '.dsh'), { recursive: true })
  if (write) await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')
  return root
}

const now = new Date('2026-12-08T10:00:00')
const roots = []

try {
  // ── ① 闸没开
  console.log('=== ① 闸没开 ===')
  {
    const root = await makeProject(false)
    roots.push(root)
    const result = await runFacts({
      items: [{ name: '源码', value: '10 个', how: '数了一遍' }],
    }, root, now)
    check('拒绝写', result.ok === false)
    check('说明判据', result.text.includes('write'))
    check('没建 state', !(await readFile(join(root, '.dsh', 'limbs', 'state.json'), 'utf8').then(() => true).catch(() => false)))
  }

  // ── ② 正常写
  console.log('=== ② 正常写 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await runClose({ title: '打底', conclusion: '建 state' }, root, now)
    const result = await runFacts({
      checkedAt: '2026-12-08',
      items: [
        { name: 'JS 源文件', value: '18 个', how: 'Get-ChildItem -Recurse' },
        { name: '测试', value: '29 套', how: '逐个跑' },
      ],
    }, root, now)
    check('写成功', result.ok === true, result.text)

    const state = (await readState(root)).state
    check('核对日期进 state', state.facts.checkedAt === '2026-12-08', state.facts.checkedAt)
    check('两条都进 state', state.facts.items.length === 2, String(state.facts.items.length))
    check('条目内容对', state.facts.items[0].name === 'JS 源文件' && state.facts.items[0].how.includes('Get-ChildItem'))
    check('project.updatedAt 跟着核对日', state.project.updatedAt === '2026-12-08')

    const status = await readFile(join(root, 'PROJECT_STATUS.md'), 'utf8')
    check('投影含核对日期', status.includes('核对日期：2026-12-08'))
    check('投影含条目', status.includes('JS 源文件') && status.includes('29 套'))
    check('投影不含旧账行占位', !status.includes('尚无快照条目'))
  }

  // ── ③ 整节替换
  console.log('=== ③ 整节替换 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await runFacts({
      items: [
        { name: '甲', value: '1', how: 'h1' },
        { name: '乙', value: '2', how: 'h2' },
      ],
    }, root, now)
    await runFacts({ items: [{ name: '丙', value: '3', how: 'h3' }] }, root, now)
    const state = (await readState(root)).state
    check('只剩一条', state.facts.items.length === 1, String(state.facts.items.length))
    check('留下的是丙', state.facts.items[0].name === '丙')
    const status = await readFile(join(root, 'PROJECT_STATUS.md'), 'utf8')
    check('投影里甲/乙已消失', !status.includes('| 甲 |') && !status.includes('| 乙 |'))
    check('投影里丙还在', status.includes('| 丙 |'))
  }

  // ── ④ 参数校验
  console.log('=== ④ 参数校验 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    const noName = await runFacts({ items: [{ value: 'x', how: 'y' }] }, root, now)
    check('缺 name 拒绝', noName.ok === false && noName.text.includes('name'))

    const noItems = await runFacts({ items: [] }, root, now)
    check('空 items 拒绝', noItems.ok === false && noItems.text.includes('items'))

    const badDate = await runFacts({ checkedAt: '2026/12/08', items: [{ name: '甲', value: '1', how: 'h' }] }, root, now)
    check('坏日期拒绝', badDate.ok === false && badDate.text.includes('YYYY-MM-DD'))

    // 2026-12-12 加固：入参上限（防模型一次塞爆 state.json）。
    const tooMany = await runFacts({
      items: Array.from({ length: 201 }, (_, index) => ({ name: `项 ${index + 1}`, value: '1', how: 'h' })),
    }, root, now)
    check('items 超 200 条被拒（说清上限）',
      tooMany.ok === false && tooMany.text.includes('200'), tooMany.text)

    const longName = await runFacts({
      items: [
        { name: '甲', value: '1', how: 'h' },
        { name: '一'.repeat(81), value: '2', how: 'h' },
      ],
    }, root, now)
    check('单条 name 超 80 字被拒且点名是哪一条',
      longName.ok === false && longName.text.includes('第 2 条') && longName.text.includes('80'),
      longName.text)

    const state = (await readState(root)).state
    check('被拒后没写任何快照', state.facts.items.length === 0 && state.facts.checkedAt === null)
  }

  // ── ⑤ 纯面板项目（没有 state.json）
  console.log('=== ⑤ 纯面板项目 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await writeFile(join(root, 'PROJECT_PROGRESS.md'), [
      '# 项目进度',
      '',
      '## 二、任务账',
      '',
      '| id | 标题 | 状态 | 结论 | 存档 | next |',
      '|---|---|---|---|---|---|',
      '| `t-20261201-01` | 面板写的 | `done` | 手工账 | — | — |',
      '',
    ].join('\n'), 'utf8')
    const result = await runFacts({
      items: [{ name: '源码', value: '5 个', how: '数了一遍' }],
    }, root, now)
    check('能写', result.ok === true, result.text)
    const state = (await readState(root)).state
    check('面板账行被回收', state.ledger.length === 1 && state.ledger[0].id === 't-20261201-01')
    check('快照也写了', state.facts.items.length === 1)
    const read = await runState({}, root)
    check('limbs_state 读得到快照', read.includes('5 个'))
  }
} finally {
  for (const root of roots) {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
