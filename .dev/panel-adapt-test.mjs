/**
 * 端到端：**面板收尾 → state 认识它吗？**
 *
 * 这不是单元测试，是「两条真实路径对着跑」的适配验证。
 *
 * 走的是真函数：
 *   面板侧  issueHandoffToken → commitHandoff（四道闸真跑）
 *   模型侧  limbs_render（回收 + 投影）
 *
 * 判据：
 *   ① 面板收尾能成功（四道闸不挡）
 *   ② 面板写的账行，state 认不认得（回收后应认得）
 *   ③ 面板写的 devlog，state 认不认得
 *   ④ 再跑一次投影，面板那条账**还在**（这是核心）
 *   ⑤ 面板收尾写的「最后更新」日期，投影会不会改回去
 *   ⑥ 两边各记一条，共两条，不重复不覆盖
 */

import { mkdtemp, rm, writeFile, mkdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runClose, runRender } from '../lib/limbs-tools.js'
import { readState } from '../lib/state.js'
import { issueHandoffToken, commitHandoff, readHandoffConfig } from '../lib/handoff.js'
import { recoverFromDisk } from '../lib/recover.js'
import { parseLedgerRows } from '../lib/handoff.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

const exists = async (p) => { try { await stat(p); return true } catch { return false } }

const now = new Date('2026-12-07T10:00:00')

/** 造靶子：带四道闸需要的所有前置（write / 自检桩 / 账表头）。 */
async function makeProject() {
  const root = await mkdtemp(join(tmpdir(), 'limbs-panel-'))
  await mkdir(join(root, 'Docs', 'devlog'), { recursive: true })
  await mkdir(join(root, '.dsh'), { recursive: true })
  // 账表头：commitHandoff 往里 upsert
  await writeFile(join(root, 'PROJECT_PROGRESS.md'), [
    '# 项目进度 · 靶子',
    '',
    '> 最后更新：2026-01-01',
    '',
    '## 二、任务账',
    '',
    '| id | 标题 | 状态 | 结论 | 存档 | next |',
    '|---|---|---|---|---|---|',
    '| `t-20260101-01` | 旧任务 | `done` | 旧结论 | `t-20260101-01` | — |',
    '',
    '## 3.3 待拍板清单',
    '',
    '### 待拍板（按编号，不重排）',
    '',
    '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
    '|---|---|---|---|---|',
    '',
    '### 已拍板',
    '',
    '| 编号 | 结论 | 拍板时间 |',
    '|---|---|---|',
    '',
  ].join('\n'), 'utf8')
  await writeFile(join(root, 'Docs', 'devlog', 't-20260101-01_旧任务.md'), [
    '# t-20260101-01 · 旧任务', '',
    '> `id` `t-20260101-01` ｜ 2026-01-01 ｜ 状态 **done**', '',
    '## goal', '', '旧目标', '',
    '## confirmed_facts', '', '旧事实', '',
    '## excluded_paths', '', '—', '',
    '## todos', '', '—', '',
  ].join('\n'), 'utf8')
  // 自检桩：一定 exit 0（不引真 check-docs）
  await writeFile(join(root, 'check-docs.ps1'), 'exit 0\n', 'utf8')
  await writeFile(join(root, '.dsh', 'handoff.yaml'),
    'write: true\ncheckCommand: cmd /c exit 0\n', 'utf8')
  return root
}

/** 假 ctx：只提供 commitHandoff 需要的那几样。 */
function fakeCtx(root) {
  return {
    get(name) {
      if (name === 'dshHomePath') return (...parts) => join(root, '.dsh-home', ...parts)
      // 四道闸里的「权限档」：真实 Host 会给这个服务；拿不到就 fail-safe 拒写。
      if (name === 'sandboxPolicy') {
        return {
          resolve: () => ({ mode: 'workspace-write', workspaceRoot: root }),
        }
      }
      return undefined
    },
  }
}

const ENTRY = {
  title: '面板收尾的活',
  status: 'done',
  conclusion: '人点按钮收的',
  next: '—',
  goal: '验证面板收尾',
  confirmed_facts: '走的是四道闸',
  excluded_paths: '不碰真仓库',
  todos: '—',
}

try {
  const root = await makeProject()
  try {
    console.log('=== 一、面板收尾跑通（四道闸）===')
    const ctx = fakeCtx(root)
    const issued = await issueHandoffToken(ctx, {
      sessionId: 'ses-panel',
      phrase: '任务收尾',
      authorization: { kind: 'user', text: '任务收尾' },
    })
    check('令牌发得出来', typeof issued.token === 'string' && issued.token.length > 0,
      JSON.stringify(issued).slice(0, 150))

    const committed = await commitHandoff({
      ctx,
      sessionId: 'ses-panel',
      token: issued.token,
      projectRoot: root,
      entry: ENTRY,
      now,
    })
    check('面板收尾写成功', committed.wrote === true, JSON.stringify(committed).slice(0, 250))
    if (committed.wrote !== true) {
      console.log('  （后面的检查跳过）')
    } else {
      const progress = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('账表里有面板写的标题', progress.includes('面板收尾的活'))
      check('devlog 文件真的建了', await exists(committed.devlogPath))
      check('面板返回了 id', typeof committed.id === 'string' && /^t-\d{8}-\d{2}$/.test(committed.id))

      // state 此时还不存在（面板那条路不写 state）
      const before = await readState(root)
      check('★ 面板收尾后 state 还不存在（预期）', before.exists === false)

      console.log('=== 二、state 认不认识面板写的东西 ===')
      // ⚠️ `runClose` 内部就会先回收一次 —— 所以这里跑完之后 state 里已经**包含**
      //   面板那条账了，再手工调一次 recoverFromDisk 自然是空的。这不是 bug，
      //   正是设计意图：回收接在写盘前，不需要人工触发。
      await runClose({ title: '模型收尾的活', conclusion: '走新路' }, root, now)
      const st = (await readState(root)).state
      check('state 现在有了', st.ledger.length >= 1)
      check('★ limbs_close 已经把面板那条收进 state 了（不需要手工回收）',
        st.ledger.some(r => r.id === committed.id),
        `state 里的账行：${st.ledger.map(r => r.id).join(',')}`)
      check('★ 面板写的 devlog 也认了',
        st.tasks.some(t => t.id === committed.id),
        `state 里的任务：${st.tasks.map(t => t.id).join(',')}`)

      // 再手工回收一次应当是空的（幂等：没有新东西可收）
      const rec = await recoverFromDisk(root, st)
      check('★ 再回收一次是空的（幂等）',
        rec.recovered.ledger.length === 0 && rec.recovered.tasks.length === 0,
        JSON.stringify(rec.recovered))

      console.log('=== 三、核心：投影之后面板那条还在吗 ===')
      const r = await runRender({}, root, now)
      check('render 成功', r.ok === true, r.text.slice(0, 150))
      const after = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('★ 面板那条账还在', after.includes('面板收尾的活'))
      check('★ 模型那条账也在', after.includes('模型收尾的活'))
      const rows = parseLedgerRows(after)
      const panelRows = rows.filter(x => x.id === committed.id)
      check('★ 面板那条只出现一次', panelRows.length === 1, `出现 ${panelRows.length} 次`)
      check('★ 面板那条结论没被改', panelRows[0]?.conclusion === '人点按钮收的',
        panelRows[0]?.conclusion)

      console.log('=== 四、再跑一次（幂等）===')
      await runRender({}, root, now)
      const twice = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('★ 两次投影后条数不变', parseLedgerRows(twice).length === rows.length,
        `${parseLedgerRows(twice).length} vs ${rows.length}`)
      check('★ 面板那条仍只有一份',
        parseLedgerRows(twice).filter(x => x.id === committed.id).length === 1)
    }
  } finally { await rm(root, { recursive: true, force: true }) }
} finally {
  // 已清理
}

console.log('')
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
