/**
 * 收尾链路 · **真机验收靶子**脚本。
 *
 * ── 为什么要有这个（2026-11-29 的教训）──────────────────────────────
 * 那天验收模块八的收尾按钮，直接拿真仓库当真靶子跑了一次：令牌花了，账本里多了一条
 * 空壳账行（`t-20261129-02`，标题是项目名、四段全是「（待填）」），事后还得改名、
 * 补内容、写修订记录。
 *
 * 判据：**验收 = 往账本写一条假任务。假任务不许落在真账本里。**
 *
 * ── 这个脚本干什么 ──────────────────────────────────────────────────
 *   ① 造一个临时受管项目（复用 `tools/temp-managed-project.ps1`，同一套判据）；
 *   ② 在**那个临时项目**上跑完整收尾链路（`runCloseoutAndCommit` → 模块七四道闸）；
 *   ③ 把落盘结果摊出来：devlog 正文、账行、账本头日期、自检输出、提交 hash；
 *   ④ 清理临时目录（`--keep` 可留）。
 *
 * ── 令牌从哪来（这条必须说清楚）──────────────────────────────────────
 * 这个脚本用 `issueHandoffToken` **直接发**一张令牌，绕过了「本轮人类口令」那道判据。
 * 这在验收里是**允许的**，也是必须的：
 *   · 它验的是**令牌之后**的三道闸（权限档 / write:true / 自检）与落盘结果；
 *   · 它验的靶子是临时项目，不是真账本；
 *   · 它**不改变**运行时行为 —— 插件的 `/limbs/handoff-closeout` 仍然只 `peek` 不 `issue`。
 * 换句话说：这里发的令牌出不了这个进程，也不会进真账本。
 *
 * 跑法：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & 'D:\Apps\DeepSeekHarness\DeepSeek Harness.exe' tools\accept-closeout.mjs
 *   & '...' tools\accept-closeout.mjs --keep     # 留着临时目录自己看
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { issueHandoffToken } from '../lib/handoff.js'
import { runCloseoutAndCommit } from '../lib/handoff-actions.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const keep = process.argv.includes('--keep')

const say = (line = '') => process.stdout.write(`${line}\n`)
const rule = (title) => { say(''); say('─'.repeat(66)); say(title); say('─'.repeat(66)) }

function run(command, args, cwd) {
  return new Promise((done) => {
    execFile(command, args, { cwd, windowsHide: true, timeout: 120_000 },
      (error, stdout, stderr) => done({
        code: error === null ? 0 : 1,
        text: `${stdout ?? ''}${stderr ?? ''}`.trim(),
      }))
  })
}

/** 假 Host ctx：dshHomePath → 临时 home（令牌库落在那里，不碰真 home）。 */
function makeCtx(home) {
  return {
    get(name) {
      if (name === 'dshHomePath') return (...segments) => join(home, ...segments)
      if (name === 'sandboxPolicy') return { resolve: () => ({ mode: 'workspace-write', workspaceRoot: null }) }
      return undefined
    },
  }
}

const home = await mkdtemp(join(tmpdir(), 'dsh-limbs-accept-home-'))
let project = null
let failures = 0
// 跑之前先给真账本拍个快照 —— 最后那条「一个字没动」要跟**快照**比，
// 不能跟「再读一次同一个文件」比（那是恒等式，等于没验）。
const realBefore = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
const realRowsBefore = realBefore.split('\n').filter((line) => /^\|\s*`/.test(line)).length
const realStatusBefore = await run('git', ['status', '--porcelain'], root)
const check = (name, condition, detail = '') => {
  if (condition) { say(`  PASS  ${name}`) } else {
    failures += 1
    say(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

try {
  rule('① 造临时受管项目（真账本一个字都不碰）')
  const made = await run('pwsh', ['-NoProfile', '-File', join(root, 'tools', 'temp-managed-project.ps1')], root)
  check('临时项目建好了', made.code === 0 && made.text !== '', made.text)
  project = made.text.split(/\r?\n/).filter((line) => line.trim() !== '').pop().trim()
  say(`  靶子: ${project}`)
  const beforeProgress = await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')
  const beforeLedgerRows = beforeProgress.split('\n').filter((line) => /^\|\s*`/.test(line)).length
  say(`  收尾前账行: ${beforeLedgerRows} 条`)
  say(`  真账本行数（对照）: ${(await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8'))
    .split('\n').filter((line) => /^\|\s*`/.test(line)).length} 条`)

  rule('② 发一张验收专用令牌（出不了这个进程）')
  const ctx = makeCtx(home)
  const issued = await issueHandoffToken(ctx, { sessionId: 'accept-closeout', reason: '收尾验收脚本' })
  check('令牌发出来了', typeof issued.token === 'string' && issued.token.length > 10)

  rule('③ 在临时项目上跑「收尾并提交」')
  const result = await runCloseoutAndCommit({
    ctx,
    path: project,
    sessionId: 'accept-closeout',
    entry: {
      title: '验收收尾链路',
      conclusion: '四道闸+落盘+提交',
      status: 'done',
      next: '—',
      sections: {
        goal: '在临时项目上验一遍完整链路，不污染真账本。',
        confirmed_facts: '四道闸全过；devlog 与账行落盘；自检跑完才提交。',
        excluded_paths: '不碰真仓库的账本；这张令牌不出这个进程。',
        todos: '无',
      },
    },
    message: 'chore(accept): 收尾链路验收（临时项目）',
  })
  check('收尾写成（wrote=true）', result.wrote === true,
    JSON.stringify({ wrote: result.wrote, refusedAt: result.refusedAt, reason: result.reason }))
  check('算出 id', /^t-\d{8}-\d{2}$/.test(result.id ?? ''), String(result.id))
  check('自检跑过且通过', result.check?.ok === true, JSON.stringify(result.check?.code))
  check('提交成功', result.committed === true,
    JSON.stringify({ committed: result.committed, reason: result.commitReason }))
  say(`  新 id: ${result.id}   提交: ${result.commitHash ?? '(none)'}`)

  rule('④ 落盘结果（摊出来看）')
  const devlog = await readFile(result.devlogPath, 'utf8')
  say(`devlog: ${result.devlogPath}`)
  say(devlog.split('\n').map((line) => `  │ ${line}`).join('\n'))
  const afterProgress = await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')
  const newRow = afterProgress.split('\n').find((line) => line.includes(`\`${result.id}\``))
  say(`账行: ${newRow ?? '(没找到)'}`)
  const dateLine = afterProgress.split('\n').find((line) => /最后更新|最后核对/.test(line))
  say(`账本头: ${dateLine ?? '(没有那句)'}`)

  check('devlog 四段都有正文（不是「（待填）」）',
    ['goal', 'confirmed_facts', 'excluded_paths', 'todos'].every((name) => devlog.includes(`## ${name}`))
    && !devlog.includes('（待填）'), devlog.slice(0, 120))
  check('账行进了账表', newRow !== undefined)
  check('账行六列（标题 + 结论都在）',
    newRow?.includes('验收收尾链路') === true && (newRow?.includes('四道闸+落盘+提交') ?? false),
    String(newRow))
  check('账本头「最后更新」改成今天',
    dateLine?.includes(new Date().toISOString().slice(0, 10)) === true, String(dateLine))

  const log = await run('git', ['log', '--oneline', '-2'], project)
  say('')
  say('临时项目的 git log:')
  say(log.text.split('\n').map((line) => `  │ ${line}`).join('\n'))
  const status = await run('git', ['status', '--porcelain'], project)
  check('临时项目工作区干净（提交把两个文件都收了）', status.text === '', status.text)

  rule('⑤ 真账本对照：一个字没动')
  const realNow = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
  check('真账本与跑之前的快照完全一致', realNow === realBefore,
    `before ${realBefore.length} chars / after ${realNow.length} chars`)
  const realRows = realNow.split('\n').filter((line) => /^\|\s*`/.test(line)).length
  check('真账本账行数没变', realRows === realRowsBefore, `${realRowsBefore} → ${realRows}`)
  const realStatus = await run('git', ['status', '--porcelain'], root)
  check('真仓库工作区状态与跑之前一致（验收没留下痕迹）',
    realStatus.text === realStatusBefore.text,
    `before:\n${realStatusBefore.text}\nafter:\n${realStatus.text}`)
  say(`  真仓库 git status: ${realStatus.text === '' ? '(干净)' : realStatus.text}`)
} finally {
  if (project !== null && keep !== true) {
    await rm(project, { recursive: true, force: true }).catch(() => {})
    say('')
    say(`临时项目已删除: ${project}`)
  } else if (project !== null) {
    say('')
    say(`临时项目保留（--keep）: ${project}`)
  }
  await rm(home, { recursive: true, force: true }).catch(() => {})
  rule(failures === 0 ? '验收结果：全部通过' : `验收结果：${failures} 项未通过`)
  process.exitCode = failures === 0 ? 0 : 1
}
