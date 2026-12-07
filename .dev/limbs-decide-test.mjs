/**
 * 离线测试：`limbs_decide`（决策记账）。
 *
 * 靶子是临时项目目录，全程不碰真仓库。
 *
 * 判据（每条都对应一个真会踩的坑）：
 *   ① list 只读：不写盘、能报出下一个编号
 *   ② 闸没开：ask / lock / reopen 全部拒绝，且**真的没写**
 *   ③ ask：自动编号跳过已占用的号（扫 pending + locked 两处）
 *   ④ ask：手动给号撞了已拍板的号 → 拒绝（编号公布后不改号、不复用）
 *   ⑤ lock：从 pending 移到 locked，**编号不变**
 *   ⑥ lock：对已锁定的再 lock → 提示不用再锁，不报错也不重复写
 *   ⑦ reopen：从 locked 退回 pending，**编号不变**
 *   ⑧ reopen：不存在的号 → 拒绝
 *   ⑨ 多套前缀（Q / R）在同一份状态里不撞号
 *   ⑩ 每次写盘都重建投影，「待拍板 / 已拍板」两张表都真的出现在 Markdown 里
 */

import { mkdtemp, rm, writeFile, mkdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runDecide, runClose } from '../lib/limbs-tools.js'
import { readState, nextDecisionId, upsertPending, createEmptyState } from '../lib/state.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

const now = new Date('2026-12-07T10:00:00')

/** 文件在不在。`existsSync` 不在 `node:fs/promises` 里，用 stat 探。 */
const exists = async (path) => {
  try { await stat(path); return true } catch { return false }
}

/** 造一个靶子项目；`write` 决定真写闸开不开。 */
async function makeProject({ write = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'limbs-decide-'))
  await mkdir(join(root, '.dsh'), { recursive: true })
  await writeFile(join(root, '.dsh', 'handoff.yaml'), `write: ${write ? 'true' : 'false'}\n`, 'utf8')
  return root
}

try {
  // ── ① list 只读
  console.log('=== 一、list 只读 ===')
  {
    const root = await makeProject()
    try {
      // 先建一份状态文件（用 limbs_close 写第一笔）
      await runClose({ title: '打底', conclusion: '建状态' }, root, now)
      const before = await readFile(join(root, '.dsh', 'limbs', 'state.json'), 'utf8')
      const r = await runDecide({ action: 'list' }, root, now)
      const after = await readFile(join(root, '.dsh', 'limbs', 'state.json'), 'utf8')
      check('list 成功', r.ok === true)
      check('list 不写 state', before === after)
      check('list 报出下一个编号', /下一个编号会是 `Q\d+`/.test(r.text), r.text.split('\n').pop())
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── ② 闸没开
  console.log('=== 二、闸没开一律拒绝 ===')
  {
    const root = await makeProject({ write: false })
    try {
      // 手工塞一份状态（闸没开时 limbs_close 也写不了，直接写盘造靶子）
      const state = createEmptyState({ name: 'X', root })
      await mkdir(join(root, '.dsh', 'limbs'), { recursive: true })
      await writeFile(join(root, '.dsh', 'limbs', 'state.json'), JSON.stringify(state), 'utf8')

      const ask = await runDecide({ action: 'ask', topic: '某事' }, root, now)
      check('ask 被拒', ask.ok === false && ask.text.includes('真写没开'))
      const lock = await runDecide({ action: 'lock', q: 'Q1', conclusion: 'x' }, root, now)
      check('lock 被拒', lock.ok === false && lock.text.includes('真写没开'))
      const reopen = await runDecide({ action: 'reopen', q: 'Q1' }, root, now)
      check('reopen 被拒', reopen.ok === false && reopen.text.includes('真写没开'))
      const back = await readState(root)
      check('状态真的没被改（pending 仍 0）', back.state.pending.length === 0)
      check('状态真的没被改（locked 仍 0）', back.state.locked.length === 0)
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── ③④ ask 编号
  console.log('=== 三、ask 自动编号 / 撞号 ===')
  {
    const root = await makeProject()
    try {
      await runClose({ title: '打底', conclusion: '建状态' }, root, now)
      const a1 = await runDecide({ action: 'ask', topic: '甲', options: 'A / B', suggestion: 'A' }, root, now)
      check('第一条自动编号 Q1', a1.q === 'Q1', a1.q)
      const a2 = await runDecide({ action: 'ask', topic: '乙' }, root, now)
      check('第二条自动编号 Q2', a2.q === 'Q2', a2.q)

      // 锁掉 Q1，再 ask —— 必须跳过 Q1 取 Q3
      await runDecide({ action: 'lock', q: 'Q1', conclusion: '定了甲' }, root, now)
      const a3 = await runDecide({ action: 'ask', topic: '丙' }, root, now)
      check('★ 锁掉 Q1 后新号是 Q3（扫两处不撞号）', a3.q === 'Q3', a3.q)

      // 手动给一个已拍板的号 → 必须拒绝
      const clash = await runDecide({ action: 'ask', q: 'Q1', topic: '撞号' }, root, now)
      check('★ 手动用已拍板的号被拒', clash.ok === false && clash.text.includes('已被占用'))

      const back = await readState(root)
      check('待拍板 2 条（Q2/Q3）', back.state.pending.map(i => i.q).join(',') === 'Q2,Q3',
        back.state.pending.map(i => i.q).join(','))
      check('已拍板 1 条（Q1）', back.state.locked.map(i => i.q).join(',') === 'Q1')
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── ⑤⑥ lock
  console.log('=== 四、lock ===')
  {
    const root = await makeProject()
    try {
      await runClose({ title: '打底', conclusion: '建状态' }, root, now)
      await runDecide({ action: 'ask', topic: '甲', why: '没想好', options: 'A / B', suggestion: 'A' }, root, now)
      const locked = await runDecide({ action: 'lock', q: 'Q1', conclusion: '选 A' }, root, now)
      check('lock 成功', locked.ok === true)
      const st = (await readState(root)).state
      check('★ 从 pending 移走了', !st.pending.some(i => i.q === 'Q1'))
      check('★ 进了 locked 且编号不变', st.locked.length === 1 && st.locked[0].q === 'Q1')
      check('结论记的是拍板那句', st.locked[0].conclusion === '选 A')
      check('拍板日写的是当天', st.locked[0].at === '2026-12-07', st.locked[0].at)

      // 再锁一次
      const again = await runDecide({ action: 'lock', q: 'Q1', conclusion: '再来一次' }, root, now)
      check('重复 lock 给提示不算错', again.ok === false && again.text.includes('已经是已拍板'))
      check('重复 lock 没产生第二条', (await readState(root)).state.locked.length === 1)

      const missing = await runDecide({ action: 'lock', q: 'Q99', conclusion: 'x' }, root, now)
      check('lock 不存在的号被拒', missing.ok === false && missing.text.includes('待拍板里没有'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── ⑦⑧ reopen
  console.log('=== 五、reopen ===')
  {
    const root = await makeProject()
    try {
      await runClose({ title: '打底', conclusion: '建状态' }, root, now)
      await runDecide({ action: 'ask', topic: '甲', suggestion: 'A' }, root, now)
      await runDecide({ action: 'lock', q: 'Q1', conclusion: '选 A' }, root, now)
      const re = await runDecide({ action: 'reopen', q: 'Q1' }, root, now)
      check('reopen 成功', re.ok === true)
      const st = (await readState(root)).state
      check('★ 回到 pending', st.pending.length === 1 && st.pending[0].q === 'Q1')
      check('★ 编号不变（还是 Q1，不改成新号）', st.pending[0]?.q === 'Q1')
      check('★ 从 locked 移走了', st.locked.length === 0)
      check('重开的条目带说明', /重开/.test(st.pending[0]?.topic ?? ''))

      const bad = await runDecide({ action: 'reopen', q: 'Q99' }, root, now)
      check('reopen 不存在的号被拒', bad.ok === false && bad.text.includes('已拍板里没有'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── ⑨ 多前缀
  console.log('=== 六、多套前缀不撞号 ===')
  {
    const state = createEmptyState({ name: 'X' })
    state.pending = [{ q: 'Q3', topic: '', why: '', options: '', suggestion: '', blocking: '' }]
    state.locked = [{ q: 'Q7', conclusion: '', at: '' }, { q: 'R12', conclusion: '', at: '' }]
    check('默认前缀 Q，取全局最大 +1 = Q13', nextDecisionId(state) === 'Q13', nextDecisionId(state))
    check('指定前缀 R，号仍取全局最大 +1', nextDecisionId(state, 'R') === 'R13', nextDecisionId(state, 'R'))

    // ask 带 prefix
    const root = await mkdtemp(join(tmpdir(), 'limbs-decide-p-'))
    try {
      await mkdir(join(root, '.dsh'), { recursive: true })
      await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')
      await runClose({ title: '打底', conclusion: '建状态' }, root, now)
      const r = await runDecide({ action: 'ask', topic: '甲', prefix: 'R' }, root, now)
      check('ask 带 prefix 生成 R1', r.q === 'R1', r.q)
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── ⑩ 投影真的带上两张表
  console.log('=== 七、每次写盘都重建投影 ===')
  {
    const root = await makeProject()
    try {
      await runClose({ title: '打底', conclusion: '建状态' }, root, now)
      await runDecide({ action: 'ask', topic: '待定的事甲', suggestion: '选 A' }, root, now)
      let progress = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('★ 待拍板真的进了 Markdown', progress.includes('待定的事甲'))
      check('待拍板表头含「建议」列', progress.includes('| 建议 |'))

      await runDecide({ action: 'lock', q: 'Q1', conclusion: '定了选 A' }, root, now)
      progress = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('★ 已拍板真的进了 Markdown', progress.includes('定了选 A'))
      check('★ 锁定后不再出现在待拍板区', !/待拍板[\s\S]*待定的事甲/.test(progress.split('已拍板')[0]))
      check('status 文件也重建了', await exists(join(root, 'PROJECT_STATUS.md')))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── ⑪ 参数校验
  console.log('=== 八、参数校验 ===')
  {
    const root = await makeProject()
    try {
      await runClose({ title: '打底', conclusion: '建状态' }, root, now)
      const noTopic = await runDecide({ action: 'ask' }, root, now)
      check('ask 缺 topic 被拒', noTopic.ok === false && noTopic.text.includes('topic'))
      const noQ = await runDecide({ action: 'lock', conclusion: 'x' }, root, now)
      check('lock 缺 q 被拒', noQ.ok === false && noQ.text.includes('q'))
      const noConclusion = await runDecide({ action: 'lock', q: 'Q1' }, root, now)
      check('lock 缺 conclusion 被拒', noConclusion.ok === false && noConclusion.text.includes('conclusion'))
      const badAction = await runDecide({ action: 'delete' }, root, now)
      check('非法 action 被拒', badAction.ok === false && badAction.text.includes('action'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── ⑫ 没有状态文件
  console.log('=== 九、没有状态文件 ===')
  {
    const root = await makeProject()
    try {
      const r = await runDecide({ action: 'ask', topic: '甲' }, root, now)
      check('明说没有状态文件', r.ok === false && r.text.includes('还没有状态文件'))
      check('给了两条做法', r.text.includes('limbs_close') && r.text.includes('limbs_render'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }
} finally {
  // 兜底清理（各块自己已清，这里只防中途抛错留下目录）
}

console.log('')
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
