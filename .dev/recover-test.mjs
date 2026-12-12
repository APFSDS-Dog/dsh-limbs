/**
 * 回收回归（`lib/recover.js`，此前零直接 import）：
 *   ① 磁盘 PROJECT_PROGRESS.md 有账行、state 没有 → 收进 state，recovered.ledger 列 id
 *   ② state 已有同 id、磁盘那行结论不同 → state 赢（不覆盖）
 *   ③ Docs/devlog 有 `t-YYYYMMDD-NN_xxx.md` 而 state 没有 → 收成 task
 *   ④ 同 id 已有任务但文件名换了 → 不重复收（knownTaskIds 分支）
 *   ⑤ 文件名不符合 `t-\d{8}-\d{2}_.*\.md` → 跳过
 *   ⑥ devlog 读不出来（同名目录）→ 进 problems，不抛
 *   ⑦ 两张表都空 → hasRecovered 为 false
 *   ⑧ 幂等：连跑两次，第二次 recovered 为空
 *
 * 回收防的是「人手工往 Markdown 里补了一行账 / 补一份 devlog」——
 * 投影会按 state 重画，不先收进来就会被抹掉。纯 node 可跑：不带 DSH 依赖。
 */

import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { recoverFromDisk, hasRecovered } from '../lib/recover.js'
import { createEmptyState } from '../lib/state.js'

let passed = 0
let failed = 0
function check(name, cond, detail = '') {
  if (cond) { passed += 1; console.log('  PASS  ' + name) }
  else { failed += 1; console.log('  FAIL  ' + name + (detail ? ' :: ' + String(detail).slice(0, 200) : '')) }
}

/** 账表：01 是磁盘新账行；02 是 state 已知道的（结论故意不同）；05 状态是非法值。 */
const progressText = [
  '# 项目进度 · 靶子',
  '',
  '| id | 标题 | 状态 | 结论 | 存档 | next |',
  '|---|---|---|---|---|---|',
  '| `t-20261212-01` | 新账行 | `done` | 磁盘结论 | `t-20261212-01` | — |',
  '| `t-20261212-02` | 已被 state 知道 | `doing` | 磁盘想改的结论 | — | — |',
  '| `t-20261212-05` | 状态怪值 | `已完成` | 怪值结论 | — | — |',
  '',
].join('\n')

/** 一份最小但合法的历史 devlog（parseLegacyDevlog 认标题 / 元信息行）。 */
function devlogText(id, title) {
  return [
    `# ${id} · ${title}`,
    '',
    `> \`id\` \`${id}\` ｜ 2026-12-12 ｜ 状态 **done**`,
    '',
    '## goal',
    '',
    '目标',
    '',
  ].join('\n')
}

async function makeProject() {
  const root = await mkdtemp(join(tmpdir(), 'recover-'))
  await writeFile(join(root, 'PROJECT_PROGRESS.md'), progressText, 'utf8')
  const devlog = join(root, 'Docs', 'devlog')
  await mkdir(devlog, { recursive: true })
  // ③ 该收的
  await writeFile(join(devlog, 't-20261212-03_磁盘任务.md'), devlogText('t-20261212-03', '磁盘任务'), 'utf8')
  // ④ 同 id 已有任务、文件名换了 → 不该重复收
  await writeFile(join(devlog, 't-20261212-06_改了名.md'), devlogText('t-20261212-06', '改了名'), 'utf8')
  // ⑤ 文法不符：NN 只有一位 / 缺下划线 / 根本不是 devlog
  await writeFile(join(devlog, 't-20260101-1_坏.md'), devlogText('t-20260101-1', '坏'), 'utf8')
  await writeFile(join(devlog, 't-20260101-01.md'), devlogText('t-20260101-01', '缺下划线'), 'utf8')
  await writeFile(join(devlog, 'README.md'), '说明文件\n', 'utf8')
  await writeFile(join(devlog, 'notes.txt'), '不是 markdown\n', 'utf8')
  // ⑥ 名字合法但是个**目录** → readFile 必然失败
  await mkdir(join(devlog, 't-20261212-04_目录.md'), { recursive: true })
  return root
}

let root = null
try {
  // ───────────────────────────────────────────────────────────────────
  console.log('\n=== ①–⑥ 回收：只增不删，state 赢 ===')
  root = await makeProject()
  const state = createEmptyState({ name: '靶子', root })
  state.ledger = [{
    id: 't-20261212-02', title: '旧标题', status: 'done',
    conclusion: 'state 的结论', archive: '—', next: '—',
  }]
  state.tasks = [{ id: 't-20261212-06', title: '已有任务', date: '', status: 'done', file: '', sections: {} }]

  const first = await recoverFromDisk(root, state)

  check('① 新账行收进 state', first.state.ledger.some(row => row.id === 't-20261212-01'),
    first.state.ledger.map(row => row.id).join(','))
  const row01 = first.state.ledger.find(row => row.id === 't-20261212-01')
  check('① 账行字段照抄磁盘（标题 / 结论 / 存档）',
    row01?.title === '新账行' && row01?.conclusion === '磁盘结论' && row01?.archive === 't-20261212-01',
    JSON.stringify(row01))
  check('① recovered.ledger 列出新增 id', first.recovered.ledger.join(',') === 't-20261212-01,t-20261212-05',
    first.recovered.ledger.join(','))

  const row02 = first.state.ledger.find(row => row.id === 't-20261212-02')
  check('② state 已有同 id 的结论未被覆盖', row02?.conclusion === 'state 的结论' && row02?.title === '旧标题',
    JSON.stringify(row02))
  check('② 已有 id 不出现在 recovered.ledger', !first.recovered.ledger.includes('t-20261212-02'),
    first.recovered.ledger.join(','))

  const row05 = first.state.ledger.find(row => row.id === 't-20261212-05')
  check('① 非四值状态按 done 处理（同 migrate 口径）', row05?.status === 'done', JSON.stringify(row05))

  check('③ devlog 收成 task', first.state.tasks.some(task => task.id === 't-20261212-03'),
    first.state.tasks.map(task => task.id).join(','))
  const task03 = first.state.tasks.find(task => task.id === 't-20261212-03')
  check('③ 任务保留磁盘原文件名', task03?.file === 't-20261212-03_磁盘任务.md', task03?.file)
  check('③ recovered.tasks 列出 id', first.recovered.tasks.join(',') === 't-20261212-03',
    first.recovered.tasks.join(','))

  const id06 = first.state.tasks.filter(task => task.id === 't-20261212-06')
  check('④ 同 id 换文件名不重复收（仍 1 条且未被覆盖）', id06.length === 1 && id06[0].file === '',
    JSON.stringify(id06))
  check('⑤ 文法不符的文件名全部跳过', first.state.tasks.length === 2,
    first.state.tasks.map(task => task.file || task.id).join(','))

  check('⑥ devlog 读不出来进 problems（不抛）',
    first.problems.length === 1 && first.problems[0].includes('t-20261212-04_目录.md'),
    first.problems.join('；'))
  check('纯函数：传入的 state 未被修改',
    state.ledger.length === 1 && state.tasks.length === 1,
    `${state.ledger.length}/${state.tasks.length}`)
  check('有东西可回收时 hasRecovered 为 true', hasRecovered(first.recovered) === true)

  // ───────────────────────────────────────────────────────────────────
  console.log('\n=== ⑧ 幂等：同一磁盘再跑一次，什么都没多出来 ===')
  const again = await recoverFromDisk(root, first.state)
  check('⑧ 第二次 recovered 为空',
    again.recovered.ledger.length === 0 && again.recovered.tasks.length === 0,
    JSON.stringify(again.recovered))
  check('⑧ 第二次 state 条目数不变（4 账行 / 2 任务）',
    again.state.ledger.length === first.state.ledger.length
    && again.state.tasks.length === first.state.tasks.length,
    `${again.state.ledger.length}/${again.state.tasks.length}`)

  // ───────────────────────────────────────────────────────────────────
  console.log('\n=== ⑦ 两张表都空：没东西可回收 ===')
  const emptyRoot = await mkdtemp(join(tmpdir(), 'recover-empty-'))
  try {
    const empty = await recoverFromDisk(emptyRoot, createEmptyState({ name: '空', root: emptyRoot }))
    check('⑦ 无 PROJECT_PROGRESS.md / 无 devlog 目录 → recovered 全空',
      empty.recovered.ledger.length === 0 && empty.recovered.tasks.length === 0
      && empty.problems.length === 0,
      JSON.stringify(empty.recovered) + empty.problems.join('；'))
    check('⑦ hasRecovered 为 false（避免无谓重写 state）', hasRecovered(empty.recovered) === false)
  } finally {
    await rm(emptyRoot, { recursive: true, force: true })
  }
} finally {
  if (root !== null) await rm(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
