/**
 * 模块七 · 收尾**失败路径**的回归（2026-12-05 审计新增）。
 *
 * 这一份只守一件事：`commitHandoff` 在「已经写盘之后」出错时，**必须**走回滚 +
 * 可读拒绝，绝不许抛出去让 HTTP 层变 500。单开一个文件而不是塞进
 * `.dev/handoff-test.mjs`，是因为那份要先建一个 git 副本（会起 git 子进程），
 * 在禁 spawn 的沙箱里跑不到这一段 —— 而这几条断言恰恰最需要在任何环境下都能跑。
 *
 * 四条判据（都是 2026-12-05 审计实测抓到的真缺陷）：
 *   ① 自检命令**起不来**（spawn 同步抛）→ 按自检未通过撤回，不是抛异常；
 *   ② 账表缺失（只有 .dsh/handoff.yaml）→ refusedAt=ledger-missing，不是 ENOENT 抛错；
 *   ③ 空账表（有文件、零账行，Q12 seed 要救的场景）→ refusedAt=ledger-empty；
 *   ④ 上面三种情况**都不许**留下 devlog 或改动账表。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\closeout-failure-test.mjs
 */
import { rmSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { commitHandoff, issueHandoffToken, peekHandoffToken } from '../lib/handoff.js'

let passed = 0
let failed = 0
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1
    process.stdout.write(`  PASS  ${name}\n`)
  } else {
    failed += 1
    process.stdout.write(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}\n`)
  }
}
const log = (line) => process.stdout.write(`${line}\n`)

// ── 隔离：令牌与状态都落临时 DSH_HOME，绝不碰真机的 ──────────────────────
// ⚠️ `cleanup` 必须**先建**、home 也要登记进去：漏登记一次就是每跑一次在
// %TEMP% 留一个 `dsh-limbs-fail-home-*`（2026-12-05 实测就是这么积的）。
const cleanup = []
const home = await mkdtemp(join(tmpdir(), 'dsh-limbs-fail-home-'))
cleanup.push(home)
process.env.DSH_HOME = home

async function makeProject(name) {
  const base = await mkdtemp(join(tmpdir(), `dsh-limbs-fail-${name}-`))
  cleanup.push(base)
  await mkdir(join(base, 'Docs', 'devlog'), { recursive: true })
  return base
}
process.on('exit', () => {
  // ⚠️ `exit` 里只能用**同步**删除：异步 `rm()` 排上的任务不会再被事件循环跑到，
  // 表现就是每跑一次在 %TEMP% 漏一串 `dsh-limbs-fail-*`（2026-12-05 实测漏了 5 个）。
  for (const dir of cleanup) {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* 尽力而为 */ }
  }
})

/** 假 ctx：只要权限档可写、DSH_HOME 在临时目录，其余服务一律缺席（走降级）。 */
const ctx = {
  get: (name) => {
    if (name === 'sandboxPolicy') return { resolve: () => ({ mode: 'workspace-write', workspaceRoot: '/' }) }
    if (name === 'dshHomePath') return (...parts) => join(home, ...parts)
    return undefined
  },
}

const ENTRY = { title: '失败路径测试', status: 'done', conclusion: 'c', next: '—' }
const LEDGER_OK = '# 项目进度\n\n## 一、任务账\n\n'
  + '| id | 标题 | 状态 | 结论 | 存档 | next |\n|---|---|---|---|---|---|\n'
  + '| `t-20260101-01` | 旧任务 | `done` | c | `t-20260101-01` | — |\n'

async function devlogNames(base) {
  try { return (await readdir(join(base, 'Docs', 'devlog'))).filter(n => n.endsWith('.md')).sort() } catch { return [] }
}

// ═══════════════════════════════════════════════════════════════════════
log('== ① 自检命令起不来 → 撤回，不是抛异常')
// ═══════════════════════════════════════════════════════════════════════
//
// ⚠️ 「起不来」有**两条**路径，两条都要守（2026-12-05 审计两个都撞到过）：
//   · ①a 同步抛：沙箱禁 spawn / 权限被拒 → `execFile` 当场 throw，回调不跑；
//   · ①d 异步回调：命令不存在 → Windows 上回的是 `error.code = 'ENOENT'`，
//        而且 **stdout / stderr 都是空串**。
// 后者的坑更隐蔽：闸门确实拦住了（wrote=false），但「自检输出」那一栏是空白，
// 用户只看到「工程自检未通过」却不知道为什么。所以断言必须验**输出非空**。
{
  const base = await makeProject('bad-check')
  await mkdir(join(base, '.dsh'), { recursive: true })
  // 一个绝不可能存在的命令：任何机器上都起不来。
  await writeFile(join(base, '.dsh', 'handoff.yaml'),
    'write: true\ncheckCommand: dsh-limbs-audit-no-such-command-xyz\n', 'utf8')
  await writeFile(join(base, 'PROJECT_PROGRESS.md'), LEDGER_OK, 'utf8')

  const issued = await issueHandoffToken(ctx, { sessionId: 'bad-check' })
  let result = null
  let threw = null
  try {
    result = await commitHandoff({
      ctx, projectRoot: base, sessionId: 'bad-check', token: issued.token, entry: ENTRY,
    })
  } catch (error) {
    threw = error
  }

  check('① commitHandoff 不抛（降级成拒绝，不是 500）', threw === null,
    threw === null ? '' : `${threw.code ?? ''} ${threw.message}`)
  check('① 按自检未通过拒绝（refusedAt=self-check）',
    result !== null && result.wrote === false && result.refusedAt === 'self-check',
    JSON.stringify({ wrote: result?.wrote, at: result?.refusedAt }))
  check('① devlog 一个都没留（没半截）', (await devlogNames(base)).length === 0,
    JSON.stringify(await devlogNames(base)))
  check('① 账表恢复成原文', (await readFile(join(base, 'PROJECT_PROGRESS.md'), 'utf8')) === LEDGER_OK)
  // ①d 的核心断言：异步 ENOENT 时 stdout/stderr 全空，必须把 error 拼进 output。
  check('①d 自检输出非空且写明「无法执行」（ENOENT 那条路径的坑）',
    String(result?.check?.output ?? '').trim() !== ''
    && String(result?.check?.output ?? '').includes('无法执行'),
    JSON.stringify(String(result?.check?.output ?? '').slice(0, 160)))
  check('①d 输出里带上了命令名（能照着改配置）',
    String(result?.check?.output ?? '').includes('dsh-limbs-audit-no-such-command-xyz'),
    JSON.stringify(String(result?.check?.output ?? '').slice(0, 160)))
  // 令牌被消费是既定语义（一次性），这里只守「它真的被消费了」，不是被悄悄跳过。
  check('① 令牌已被消费（一次性语义不变）',
    (await peekHandoffToken(ctx, { sessionId: 'bad-check' })).ok === false)
}

// ═══════════════════════════════════════════════════════════════════════
log('== ② 账表缺失（只放了 .dsh/handoff.yaml）→ ledger-missing')
// ═══════════════════════════════════════════════════════════════════════
{
  const base = await makeProject('missing-ledger')
  await mkdir(join(base, '.dsh'), { recursive: true })
  await writeFile(join(base, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')

  const issued = await issueHandoffToken(ctx, { sessionId: 'missing-ledger' })
  let result = null
  let threw = null
  try {
    result = await commitHandoff({
      ctx, projectRoot: base, sessionId: 'missing-ledger', token: issued.token, entry: ENTRY,
    })
  } catch (error) {
    threw = error
  }
  check('不抛异常', threw === null, threw === null ? '' : String(threw.message))
  check('拒绝码是 ledger-missing（不是 io / 500）',
    result?.refusedAt === 'ledger-missing', JSON.stringify(result?.refusedAt))
  check('理由指向「先建 PROJECT_PROGRESS.md」',
    String(result?.reason ?? '').includes('PROJECT_PROGRESS.md'),
    String(result?.reason ?? '').slice(0, 150))
  check('devlog 一个都没写', (await devlogNames(base)).length === 0)
}

// ═══════════════════════════════════════════════════════════════════════
log('== ③ 空账表（有文件、零账行）→ ledger-empty')
// ═══════════════════════════════════════════════════════════════════════
{
  const base = await makeProject('empty-ledger')
  await mkdir(join(base, '.dsh'), { recursive: true })
  await writeFile(join(base, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')
  const EMPTY = '# 项目进度\n\n## 一、任务账\n\n还没写。\n'
  await writeFile(join(base, 'PROJECT_PROGRESS.md'), EMPTY, 'utf8')

  const issued = await issueHandoffToken(ctx, { sessionId: 'empty-ledger' })
  let result = null
  let threw = null
  try {
    result = await commitHandoff({
      ctx, projectRoot: base, sessionId: 'empty-ledger', token: issued.token, entry: ENTRY,
    })
  } catch (error) {
    threw = error
  }
  check('不抛异常（原来在 upsertLedgerRow 处直抛）',
    threw === null, threw === null ? '' : String(threw.message))
  check('拒绝码是 ledger-empty', result?.refusedAt === 'ledger-empty', JSON.stringify(result?.refusedAt))
  check('理由指向「先补第一行账」（可执行，不是一句报错）',
    String(result?.reason ?? '').includes('补上第一行账'),
    String(result?.reason ?? '').slice(0, 160))
  check('账表一字未改', (await readFile(join(base, 'PROJECT_PROGRESS.md'), 'utf8')) === EMPTY)
  check('devlog 一个都没写', (await devlogNames(base)).length === 0)
}

// ═══════════════════════════════════════════════════════════════════════
log('== ④ 对照：上述三种情况都不得把令牌悄悄退回（一次性语义）')
// ═══════════════════════════════════════════════════════════════════════
{
  // 令牌被扣但写盘被撤回，是既有语义（代价 = 再喊一次口令）。这条只是把它钉住，
  // 免得将来有人为了「省一张令牌」把「先消费后校验」的顺序改掉。
  const base = await makeProject('token-once')
  await mkdir(join(base, '.dsh'), { recursive: true })
  await writeFile(join(base, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')

  const issued = await issueHandoffToken(ctx, { sessionId: 'token-once' })
  await commitHandoff({
    ctx, projectRoot: base, sessionId: 'token-once', token: issued.token, entry: ENTRY,
  })
  const reused = await commitHandoff({
    ctx, projectRoot: base, sessionId: 'token-once', token: issued.token, entry: ENTRY,
  })
  check('同一张令牌第二次被拒（token）',
    reused.wrote === false && reused.refusedAt === 'token', JSON.stringify(reused.refusedAt))
}

// ═══════════════════════════════════════════════════════════════════════
log('')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
