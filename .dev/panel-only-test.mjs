/**
 * 场景验证：**只用面板的人**，永远不调 limbs_* 工具。
 *
 * 这是「别人装这个插件」的真实情形 —— 他打开面板点按钮，模型可能从没被
 * 要求调过 limbs_close。那他的账本会不会一直是空的？
 *
 * 答案应当是**不会**：热注入那一步也会回收。
 *
 * 但热注入走 `createStateAssembler`，它读的是 state —— 如果只读不回收，
 * 纯面板用户的注入里就永远看不到自己刚收的那笔。
 *
 * 本文件验证这条链：
 *   面板收尾 ×2  →  createStateAssembler 注入  →  注入里有没有那两条
 */

import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { issueHandoffToken, commitHandoff } from '../lib/handoff.js'
import { createStateAssembler } from '../lib/inject.js'
import { readState } from '../lib/state.js'
import { recoverFromDisk } from '../lib/recover.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

const now = new Date('2026-12-07T10:00:00')

function fakeCtx(root) {
  return {
    get(name) {
      if (name === 'dshHomePath') return (...parts) => join(root, '.dsh-home', ...parts)
      if (name === 'sandboxPolicy') return { resolve: () => ({ mode: 'workspace-write', workspaceRoot: root }) }
      return undefined
    },
  }
}

async function makeProject() {
  const root = await mkdtemp(join(tmpdir(), 'limbs-panelonly-'))
  await mkdir(join(root, 'Docs', 'devlog'), { recursive: true })
  await mkdir(join(root, '.dsh'), { recursive: true })
  await writeFile(join(root, 'PROJECT_PROGRESS.md'), [
    '# 项目进度 · 靶子', '', '> 最后更新：2026-01-01', '',
    '## 二、任务账', '',
    '| id | 标题 | 状态 | 结论 | 存档 | next |',
    '|---|---|---|---|---|---|',
    // ⚠️ 账表**必须有一行**才能收尾：`upsertLedgerRow` 要靠「最后一条账行」定位追加点，
    //    空表它会 refuse（refusedAt=ledger-empty）。这是面板那条路的既有设计，
    //    新项目里由「拷模板初始化」那三个入口补第一行。这里直接给一行，模拟已初始化。
    '| `t-20260101-01` | 初始账 | `done` | 模板第一行 | `t-20260101-01` | — |', '',
    '## 3.3 待拍板清单', '',
    '### 待拍板（按编号，不重排）', '',
    '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
    '|---|---|---|---|---|', '',
    '### 已拍板', '',
    '| 编号 | 结论 | 拍板时间 |',
    '|---|---|---|', '',
  ].join('\n'), 'utf8')
  await writeFile(join(root, 'Docs', 'devlog', 't-20260101-01_初始账.md'), [
    '# t-20260101-01 · 初始账', '',
    '> `id` `t-20260101-01` ｜ 2026-01-01 ｜ 状态 **done**', '',
    '## goal', '', '初始', '',
    '## confirmed_facts', '', '—', '',
    '## excluded_paths', '', '—', '',
    '## todos', '', '—', '',
  ].join('\n'), 'utf8')
  await writeFile(join(root, 'check-docs.ps1'), 'exit 0\n', 'utf8')
  await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: true\ncheckCommand: cmd /c exit 0\n', 'utf8')
  await writeFile(join(root, '.dsh', 'limbs-rules.md'), '# 规则\n\n- 一条\n', 'utf8')
  return root
}

/** 模拟「人在面板上点收尾」一次。 */
async function panelClose(ctx, root, title, sessionId) {
  const issued = await issueHandoffToken(ctx, {
    sessionId,
    phrase: '任务收尾',
    authorization: { kind: 'user', text: '任务收尾' },
  })
  return commitHandoff({
    ctx,
    sessionId,
    token: issued.token,
    projectRoot: root,
    entry: {
      title,
      status: 'done',
      conclusion: `${title}的结论`,
      next: '—',
      goal: `${title}的目标`,
      confirmed_facts: '面板收尾验过',
      excluded_paths: '—',
      todos: '—',
    },
    now,
  })
}

try {
  const root = await makeProject()
  try {
    const ctx = fakeCtx(root)
    console.log('=== 一、纯面板用户：连收两笔 ===')
    const first = await panelClose(ctx, root, '面板第一笔', 'ses-a')
    check('第一笔写成功', first.wrote === true, JSON.stringify(first).slice(0, 200))
    const second = await panelClose(ctx, root, '面板第二笔', 'ses-b')
    check('第二笔写成功', second.wrote === true, JSON.stringify(second).slice(0, 200))
    check('两笔 id 不同', first.id !== second.id, `${first.id} vs ${second.id}`)

    console.log('=== 二、他从没调过 limbs_*，state 存在吗 ===')
    const before = await readState(root)
    check('★ 面板写完，state 还不存在（面板那条路不写 state）', before.exists === false)

    console.log('=== 三、★ 打开对话，热注入该看到这两笔吗 ===')
    // 注入装配器是只读的，它不会自己回收 —— 这是当前的真实状态
    const assembler = createStateAssembler({ projectRoot: root })
    const agent = { session: { header: { cwd: root } }, inbox: { prepend: () => {} } }
    const decision = await assembler.listener(
      { agent, step: 2, messages: ['h'] },
      async () => ({ kind: 'ok', messages: ['h'] }),
    )
    const injected = decision.messages.find(m => m.source?.kind === 'limbs-hot-layer')
    const text = injected?.content?.[0]?.text ?? ''
    check('注入里能看到「面板第一笔」', text.includes('面板第一笔'),
      text === '' ? '（根本没注入）' : text.slice(0, 200))
    check('注入里能看到「面板第二笔」', text.includes('面板第二笔'))

    console.log('=== 四、回收能认出多少（含模板第一行）===')
    const st = (await readState(root)).state
    const rec = await recoverFromDisk(root, st)
    // 靶子里有：模板那行 t-20260101-01 + 面板两笔。三条都该被认出来。
    check('★ 回收认出三条账（模板 1 + 面板 2）', rec.recovered.ledger.length === 3,
      JSON.stringify(rec.recovered.ledger))
    check('★ 面板两笔都在里面',
      rec.recovered.ledger.filter(id => id.startsWith('t-2026')).length >= 2,
      JSON.stringify(rec.recovered.ledger))
    // 写回 state 后再注入
    const { writeState } = await import('../lib/state.js')
    await writeState(root, rec.state)
    const assembler2 = createStateAssembler({ projectRoot: root })
    const agent2 = { session: { header: { cwd: root } }, inbox: { prepend: () => {} } }
    const d2 = await assembler2.listener(
      { agent: agent2, step: 2, messages: ['h'] },
      async () => ({ kind: 'ok', messages: ['h'] }),
    )
    const inj2 = d2.messages.find(m => m.source?.kind === 'limbs-hot-layer')
    const text2 = inj2?.content?.[0]?.text ?? ''
    check('★ 回收 + 写回后，注入里两笔都在',
      text2.includes('面板第一笔') && text2.includes('面板第二笔'), text2.slice(0, 200))
  } finally { await rm(root, { recursive: true, force: true }) }
} finally {
  // 已清理
}

console.log('')
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
