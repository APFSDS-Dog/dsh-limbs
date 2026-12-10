/**
 * 离线测试：Q25 进程内写盘互斥（`lib/state.js` 的 `withWriteLock`）。
 *
 * 靶子是一个临时项目目录，全程不碰真仓库。
 *
 * 判据：
 *   ① 同一 tick 并发两笔 `limbs_close` → 两笔都成功，账表两行都在
 *      （没有队列时后写会整段覆盖，只剩最后一笔 —— 这正是要挡的并发丢账）
 *   ② 投影里的两行都在
 *   ③ 前一笔失败不阻断后一笔（锁管顺序、不管成败）
 */

import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runClose } from '../lib/limbs-tools.js'
import { readState } from '../lib/state.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

const now = new Date('2026-12-10T10:00:00')

try {
  const root = await mkdtemp(join(tmpdir(), 'limbs-lock-'))
  await mkdir(join(root, '.dsh'), { recursive: true })
  await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')

  // ── 一、并发两笔收尾
  console.log('=== 一、并发两笔 limbs_close ===')
  const [a, b] = await Promise.all([
    runClose({ title: '并发甲', conclusion: '甲写进去了' }, root, now),
    runClose({ title: '并发乙', conclusion: '乙写进去了' }, root, now),
  ])
  check('两笔都成功', a.ok === true && b.ok === true, `${a.text} / ${b.text}`)

  const { state } = await readState(root)
  check('账表两行都在', state.ledger.length === 2, `实际 ${state.ledger.length} 行`)
  check(
    '两个标题都在',
    state.ledger.some(row => row.title === '并发甲') && state.ledger.some(row => row.title === '并发乙'),
    state.ledger.map(row => row.title).join(' / '),
  )

  const progress = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
  check('投影两行都在', progress.includes('并发甲') && progress.includes('并发乙'))

  // ── 二、前一笔记失败，不阻断后一笔
  console.log('=== 二、失败不阻断队列 ===')
  const bad = await runClose({}, root, now) // 缺 title → 返回 ok:false，不抛
  check('失败笔被拒', bad.ok === false)
  const after = await runClose({ title: '恢复笔', conclusion: '失败后照常写' }, root, now)
  check('失败后下一笔照常写', after.ok === true, after.text)

  const afterState = (await readState(root)).state
  check('账表涨到三行', afterState.ledger.length === 3, `实际 ${afterState.ledger.length} 行`)

  await rm(root, { recursive: true, force: true })
} finally {
  // 清理都走上面的 rm；异常退出时临时目录留在系统 temp，无副作用
}

console.log('')
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
