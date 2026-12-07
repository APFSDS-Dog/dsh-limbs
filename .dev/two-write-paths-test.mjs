/**
 * 回归测试：**两条写盘路径不能互相覆盖**。
 *
 * ── 这个文件在守什么 ──────────────────────────────────────────────────
 *
 * 2026-12-07 改造后出现两条收尾路径：
 *
 *   ① 模型侧 `limbs_close`        → 写 `.dsh/limbs/state.json`，再投影出 Markdown
 *   ② 面板侧 `/limbs/handoff-closeout` → 直接追加 Markdown 账行（老路，四道闸）
 *
 * 两条都在写**同一批文件**，但只有 ① 认识 state。于是：
 *
 *   面板收尾写一条账 → 下次 `limbs_render` 用 state 重画 → **那条账消失**。
 *
 * 这是真丢数据，不是理论问题。本文件把它钉成断言，修好后应当全绿。
 *
 * ── 怎么测 ────────────────────────────────────────────────────────────
 *
 * 直接用真实函数跑，不 mock：
 *   1. 靶子项目开 write 闸
 *   2. `limbs_close` 记第一条（建立 state）
 *   3. 用**面板那条路**再记一条（`runCloseoutAndCommit` 或等价路径）
 *   4. `limbs_render` 重建投影
 *   5. 断言：两条账都在
 */

import { mkdtemp, rm, writeFile, mkdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runClose, runRender, writeProjection } from '../lib/limbs-tools.js'
import { readState } from '../lib/state.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

const exists = async (path) => {
  try { await stat(path); return true } catch { return false }
}

const now = new Date('2026-12-07T10:00:00')

/** 造靶子项目（带 write 闸 + 自检桩）。 */
async function makeProject() {
  const root = await mkdtemp(join(tmpdir(), 'limbs-twopath-'))
  await mkdir(join(root, '.dsh'), { recursive: true })
  await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: true\ncheckCommand: cmd /c exit 0\n', 'utf8')
  return root
}

try {
  // ── 一、纯新路径（对照组，应当正常）
  console.log('=== 一、只用 limbs_close（对照组）===')
  {
    const root = await makeProject()
    try {
      await runClose({ title: '甲任务', conclusion: '走新路' }, root, now)
      await writeProjection(root, (await readState(root)).state)
      const progress = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('新路径写的账行在', progress.includes('甲任务'))
      check('state 里也有', (await readState(root)).state.ledger.length === 1)
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 二、关键：模拟「面板写了 Markdown，state 不知道」的情形
  console.log('=== 二、★ 面板写 Markdown 后，limbs_render 不能把它冲掉 ===')
  {
    const root = await makeProject()
    try {
      // ① 新路径记第一条，建立 state
      await runClose({ title: '甲任务', conclusion: '走新路' }, root, now)
      const afterFirst = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('第一条在', afterFirst.includes('甲任务'))

      // ② 模拟面板那条路：直接往 Markdown 账表追加一行（state 完全不知道）
      //    这正是 handoff.js 的 upsertLedgerRow 干的事。
      const withPanel = afterFirst.replace(
        /(\|\s*`t-\d{8}-\d{2}`\s*\|[^\n]*\n)(\n|$)/,
        (m) => m + '| `t-20261207-99` | 面板写的任务 | `done` | 走老路 | `t-20261207-99` | — |\n',
      )
      await writeFile(join(root, 'PROJECT_PROGRESS.md'), withPanel, 'utf8')
      const manual = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('面板那行确实写进去了', manual.includes('面板写的任务'))

      // ③ 再跑一次 render —— 这里就是丢数据发生的地方
      const r = await runRender({}, root, now)
      check('render 成功', r.ok === true, r.text.slice(0, 120))

      const afterRender = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('新路径那条还在', afterRender.includes('甲任务'))
      check('★ 面板写的那条**没被冲掉**', afterRender.includes('面板写的任务'),
        '丢了 —— render 用 state 覆盖了 Markdown，面板写的账行消失')
      check('state 也认了这条（回收进真源）',
        (await readState(root)).state.ledger.some(row => row.title.includes('面板写的任务')),
        'state 里没有 —— 说明没有回收机制')

      // ④ 再跑一次，确认幂等（不会因为回收而重复）
      await runRender({}, root, now)
      const twice = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      const count = (twice.match(/面板写的任务/g) || []).length
      check('重复 render 不产生重复账行', count === 1, `出现 ${count} 次`)
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 三、面板追加的 devlog 也不能被冲掉
  console.log('=== 三、★ 面板写的 devlog 文件不能被冲掉 ===')
  {
    const root = await makeProject()
    try {
      await runClose({ title: '甲任务', conclusion: '走新路' }, root, now)
      // 模拟面板写了一份额外的 devlog（state 不知道）
      await writeFile(join(root, 'Docs', 'devlog', 't-20261207-88_面板写的.md'), [
        '# t-20261207-88 · 面板写的',
        '',
        '> `id` `t-20261207-88` ｜ 2026-12-07 ｜ 状态 **done**',
        '',
        '## goal', '', '面板写的目标', '',
        '## confirmed_facts', '', '证据', '',
        '## excluded_paths', '', '—', '',
        '## todos', '', '—', '',
      ].join('\n'), 'utf8')

      await runRender({}, root, now)
      check('★ 面板写的 devlog 还在', await exists(join(root, 'Docs', 'devlog', 't-20261207-88_面板写的.md')),
        '被删了或被改名了')
      check('state 认了这份（回收进真源）',
        (await readState(root)).state.tasks.some(t => t.id === 't-20261207-88'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }
} finally {
  // 各块自己清理
}

console.log('')
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
