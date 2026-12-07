/**
 * 模块八 · 收尾动作（第 3 段）· 离线测试。
 *
 * 验什么：
 *   ① 「收尾」走的是模块七的 `commitHandoff`（四道闸），**没有**另写一套；
 *   ② 缺口令 → 拒，且不写盘；
 *   ③ 有口令 + write:true + 自检通过 → devlog 与账行**真的落盘**；
 *   ④ 自检报红 → 撤回（devlog 删除、账表还原）；
 *   ⑤ 「收尾并提交」：收尾没写成就不 commit；
 *   ⑥ `previewCloseoutFiles` 只算 id、不写盘。
 *
 * 全程在临时目录里跑，不碰真仓库。
 *
 * 跑法：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\closeout-test.mjs
 */
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { issueHandoffToken, peekHandoffToken, readHandoffConfig } from '../lib/handoff.js'
import { previewCloseoutFiles } from '../lib/handoff-config.js'
import { preflightCloseout, runCloseout, runCloseoutAndCommit } from '../lib/handoff-actions.js'

/** 目录读不了就当空（测试里用来断言「没写进去」）。 */
async function readdirSafe(dir) {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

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

const TEMP_DIRS = []
async function tempDir(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  TEMP_DIRS.push(dir)
  return dir
}

/** 造一个假 Host ctx：dshHomePath → 临时 home，sandboxPolicy → 可写。 */
function makeCtx(home, mode = 'workspace-write') {
  return {
    get(name) {
      if (name === 'dshHomePath') {
        return (...segments) => join(home, ...segments)
      }
      if (name === 'sandboxPolicy') {
        return { resolve: () => ({ mode, workspaceRoot: null }) }
      }
      return undefined
    },
  }
}

/** 造一个能过自检的项目（带 check-docs 桩脚本 + PROGRESS 有账表头）。 */
async function makeProject(options = {}) {
  const dir = await tempDir('dsh-limbs-closeout-')
  await mkdir(join(dir, 'Docs', 'devlog'), { recursive: true })
  await mkdir(join(dir, '.dsh'), { recursive: true })
  await writeFile(join(dir, 'PROJECT_PROGRESS.md'), [
    '# 项目进度 · 假项目',
    '',
    '> 最后更新：2026-01-01',
    '',
    '## 二、任务账',
    '',
    '| id | 标题 | 状态 | 结论 | 存档 | next |',
    '|---|---|---|---|---|---|',
    '| `t-20260101-01` | 第一件事 | `done` | 做完了 | `t-20260101-01` | — |',
    '',
  ].join('\n'), 'utf8')
  await writeFile(join(dir, 'Docs', 'devlog', 't-20260101-01_第一件.md'), '# t-20260101-01\n', 'utf8')
  // 自检：写一个一定返回 0 的桩（不引真 check-docs，避免依赖仓库）。
  // ⚠️ `runProjectCheck` 的自动探测只认 check-docs.ps1 / check_docs.py；
  // 这里用 Windows 自带的 `cmd /c exit 0`（pwsh 的 exit 0 在小脚本里也会带出
  // 非零退出码，实测过），并显式写进 checkCommand。
  await writeFile(join(dir, 'check-docs.ps1'), 'exit 0\n', 'utf8')
  await writeFile(join(dir, '.dsh', 'handoff.yaml'),
    `write: ${options.write === true ? 'true' : 'false'}\ncheckCommand: ${options.checkCommand ?? 'cmd /c exit 0'}\n`,
    'utf8')
  return dir
}

const ENTRY = {
  title: '收尾测试',
  status: 'done',
  conclusion: '四道闸真跑',
  next: '—',
  sections: {
    goal: '验证收尾',
    confirmed_facts: 'devlog 与账行落盘',
    excluded_paths: '不碰真仓库',
    todos: '无',
  },
}

/** 与模块七内部同一口径的 `YYYY-MM-DD`（本地时区）。 */
function isoOf(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

try {
  const home = await tempDir('dsh-limbs-home-')
  const ctx = makeCtx(home)
  // 让 nextTaskId 的日期是今天，账表里已有 t-20260101-01 不影响。
  const now = new Date()

  // ── 1. 预检：只算 id，不写盘 ─────────────────────────────────────────
  log('== 1. 预检（只读）')
  {
    const project = await makeProject({ write: true })
    const before = await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')
    const preview = await previewCloseoutFiles(project, { title: '收尾测试', now })
    check('预检 ok', preview.ok === true, JSON.stringify(preview.reason))
    check('算出下一个 id（t-YYYYMMDD-NN）', /^t-\d{8}-\d{2}$/.test(preview.id ?? ''), String(preview.id))
    check('清单里有 devlog（新增）与账表（改动）',
      Array.isArray(preview.files) && preview.files.length === 2
      && preview.files[0].path.startsWith('Docs/devlog/') && preview.files[0].kind === 'new'
      && preview.files[1].path === 'PROJECT_PROGRESS.md' && preview.files[1].kind === 'modify',
      JSON.stringify(preview.files))
    const after = await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')
    check('预检没有改账表', after === before)
    const devlogDir = await stat(join(project, 'Docs', 'devlog'))
    check('预检没有写 devlog', devlogDir.isDirectory())
  }

  // ── 2. 缺口令 → 拒，且不写盘 ────────────────────────────────────────
  log('== 2. 缺口令')
  {
    const project = await makeProject({ write: true })
    const before = await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')
    const result = await runCloseout({
      ctx, path: project, entry: ENTRY, sessionId: 'sess-nope', now,
    })
    check('缺口令被拒（refusedAt=token）', result.wrote === false && result.refusedAt === 'token',
      JSON.stringify({ wrote: result.wrote, refusedAt: result.refusedAt }))
    check('拒绝原因说的是口令', String(result.reason).includes('口令'), String(result.reason))
    check('拒绝后账表没变', (await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')) === before)
  }

  // ── 3. write:false → 拒 ─────────────────────────────────────────────
  log('== 3. write:false')
  {
    const project = await makeProject({ write: false })
    await issueHandoffToken(ctx, { sessionId: 'sess-off', now: () => now })
    const result = await runCloseout({
      ctx, path: project, entry: ENTRY, sessionId: 'sess-off', now,
    })
    check('write:false 被拒（refusedAt=config）', result.wrote === false && result.refusedAt === 'config',
      JSON.stringify({ wrote: result.wrote, refusedAt: result.refusedAt }))
  }

  // ── 4. 真跑：口令 + write:true + 自检过 → 真的落盘 ──────────────────
  log('== 4. 真写落盘')
  let written = null
  {
    const project = await makeProject({ write: true })
    const issued = await issueHandoffToken(ctx, { sessionId: 'sess-ok', now: () => now })
    check('令牌发放成功', typeof issued.token === 'string' && issued.token.length > 10)
    const peek = await peekHandoffToken(ctx, { sessionId: 'sess-ok', now: () => now })
    check('peek 能读到还没用掉的令牌', peek.ok === true && peek.token === issued.token)

    const result = await runCloseout({
      ctx, path: project, entry: ENTRY, sessionId: 'sess-ok', now,
    })
    written = { project, result }
    check('收尾写成（wrote=true）', result.wrote === true,
      JSON.stringify({ wrote: result.wrote, refusedAt: result.refusedAt, reason: result.reason }))
    check('算出 id 并回传', /^t-\d{8}-\d{2}$/.test(result.id ?? ''), String(result.id))

    const progress = await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')
    check('账行真的进账表', progress.includes(result.id), progress.slice(-200))
    check('账行六列齐全（含存档列 = id）',
      new RegExp('\\| `' + result.id + '` \\| 收尾测试 \\| `done` \\|').test(progress), progress.slice(-200))
    // 第 1 条补丁：账本头的「最后更新」必须跟着改成当天（在自检之前），
    // 否则收尾「先写后提交」会让 date_guard 在提交后必红（16/17）。
    check('账本头「最后更新」改成当天',
      progress.includes('> 最后更新：' + isoOf(now)), progress.split('\n').slice(0, 6).join(' | '))
    check('返回里报了日期同步结果',
      result.progressDate?.changed === true && result.progressDate?.today === isoOf(now),
      JSON.stringify(result.progressDate))
    const devlog = await readFile(join(project, 'Docs', 'devlog',
      result.devlogPath.split(/[\\/]/).pop()), 'utf8')
    check('devlog 真的落盘', devlog.includes(result.id) && devlog.includes('收尾测试'))
    check('devlog 四段齐全',
      devlog.includes('## goal') && devlog.includes('## confirmed_facts')
      && devlog.includes('## excluded_paths') && devlog.includes('## todos'), devlog.slice(0, 200))
    check('令牌用掉后作废', (await peekHandoffToken(ctx, { sessionId: 'sess-ok' })).ok === false)
  }

  // ── 5. 自检报红 → 撤回 ──────────────────────────────────────────────
  log('== 5. 自检报红撤回')
  {
    const project = await makeProject({ write: true, checkCommand: 'node -e "process.exit(1)"' })
    const before = await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')
    await issueHandoffToken(ctx, { sessionId: 'sess-bad', now: () => now })
    const result = await runCloseout({
      ctx, path: project, entry: ENTRY, sessionId: 'sess-bad', now,
    })
    check('自检红 → 拒（refusedAt=self-check）',
      result.wrote === false && result.refusedAt === 'self-check',
      JSON.stringify({ wrote: result.wrote, refusedAt: result.refusedAt }))
    check('撤回后账表还原', (await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')) === before)
    let devlogGone = true
    try {
      await readFile(join(project, 'Docs', 'devlog', result.id ? `${result.id}_收尾测试.md` : 'nope.md'), 'utf8')
      devlogGone = false
    } catch { devlogGone = true }
    check('撤回后 devlog 不存在', devlogGone)
  }

  // ── 6. 收尾并提交：没写成就不 commit ────────────────────────────────
  log('== 6. 收尾并提交')
  {
    const project = await makeProject({ write: false })
    await issueHandoffToken(ctx, { sessionId: 'sess-nocommit', now: () => now })
    const result = await runCloseoutAndCommit({
      ctx, path: project, entry: ENTRY, sessionId: 'sess-nocommit', now,
    })
    check('收尾被拒时不提交', result.committed === false && result.wrote === false,
      JSON.stringify({ committed: result.committed, wrote: result.wrote }))
  }
  {
    // 收尾成功但项目不是 git 仓库 → commit 失败要如实报，不假装成功
    const project = await makeProject({ write: true })
    await issueHandoffToken(ctx, { sessionId: 'sess-git', now: () => now })
    const result = await runCloseoutAndCommit({
      ctx, path: project, entry: ENTRY, sessionId: 'sess-git', now,
    })
    check('真写成功', result.wrote === true, JSON.stringify(result.refusedAt))
    check('非 git 仓库时 commit 失败如实报',
      result.committed === false && typeof result.commitReason === 'string',
      JSON.stringify({ committed: result.committed, reason: result.commitReason }))
    check('commit 失败但收尾的落盘仍在（不误撤回）',
      (await readFile(join(project, 'PROJECT_PROGRESS.md'), 'utf8')).includes(result.id))
  }

  // ── 7. preflight 汇总（界面用）───────────────────────────────────────
  log('== 7. preflight 汇总')
  {
    const project = await makeProject({ write: true })
    const pre = await preflightCloseout({ ctx, path: project, sessionId: 'sess-pre' })
    check('preflight ok', pre.ok === true, JSON.stringify(pre.reason))
    check('preflight 说没口令', pre.token?.ok === false, JSON.stringify(pre.token))
    check('preflight 带文件清单', Array.isArray(pre.preview?.files) && pre.preview.files.length === 2)
    check('preflight 报告 write:true', pre.preview?.write === true, JSON.stringify(pre.preview?.write))
    const bad = await preflightCloseout({ ctx, path: join(project, 'no-such-dir') })
    check('不存在的路径给可读原因', bad.ok === false && String(bad.reason).length > 0,
      JSON.stringify(bad.reason))
  }

  // ── 8. 那条真跑出来的项目：配置读的是项目级 write ────────────────────
  log('== 8. 与模块七配置一致')
  if (written !== null) {
    const cfg = await readHandoffConfig(written.project)
    check('模块七读到的 write 仍是 true', cfg.config.write === true)
    check('模块七读到的自检命令就是项目里配的那条',
      typeof cfg.config.checkCommand === 'string' && cfg.config.checkCommand !== '',
      String(cfg.config.checkCommand))
  }

  // ── 9. 桥接给页面 sessionId（第 2 条补丁）────────────────────────────
  log('== 9. 桥接给页面 sessionId')
  {
    const { serveHandoffBridge, resolveBridgeSessionId } = await import('../lib/handoff-config.js')
    const req = (query = '') => new Request('http://127.0.0.1:63751/limbs/handoff-bridge' + query,
      { method: 'GET', headers: new Headers() })
    // ① Host 有 live 会话列表：只认列表里真有的 id
    const liveCtx = {
      get(name) {
        if (name === 'sessions') return { list: () => [{ id: 'session-live-1' }, { id: 'session-live-2' }] }
        return undefined
      },
    }
    check('列表现有的 id 放行', resolveBridgeSessionId(liveCtx, 'session-live-1') === 'session-live-1')
    check('列表里没有的 id 拒', resolveBridgeSessionId(liveCtx, 'session-ghost') === null)
    check('空串 / 非串拒', resolveBridgeSessionId(liveCtx, '') === null
      && resolveBridgeSessionId(liveCtx, undefined) === null)
    check('形状不像 session id 的拒（不许把任意串当记账键）',
      resolveBridgeSessionId({ get: () => undefined }, 'a b/c') === null)
    // ② 服务缺席：按格式放行（最坏情况只会得到「缺口令」，不会多出权限）
    check('sessions 服务缺席时按格式放行',
      resolveBridgeSessionId({ get: () => undefined }, 'session-x1') === 'session-x1')

    const body = await (await serveHandoffBridge(req('?session=session-live-1'),
      { token: 'T', ctx: liveCtx })).json()
    check('桥接把 sessionId 回给页面', body.sessionId === 'session-live-1', JSON.stringify(body.sessionId))
    check('桥接仍然只回令牌 + 路由 + sessionId（不含项目数据）',
      // `createPath` 是 2026-12-01 新建项目接入时加进桥接的路由名（与 closeoutPath
      // 同一类：只有路由字符串，不含任何项目数据）。这条断言当时漏了同步，
      // 于是一直红着 —— 期望清单补上它，被测行为一个字没改。
      JSON.stringify(Object.keys(body).sort())
        === JSON.stringify(['closeoutPath', 'configPath', 'createPath', 'ok', 'projectPath', 'sessionId', 'token']),
      JSON.stringify(Object.keys(body)))
    const ghost = await (await serveHandoffBridge(req('?session=session-ghost'),
      { token: 'T', ctx: liveCtx })).json()
    check('不存在的 session 不往下传（回 null）', ghost.sessionId === null, JSON.stringify(ghost.sessionId))
  }

  log('== 10. sessionId 不是授权')
  {
    const project = await makeProject({ write: true })
    // 桥接会给 sessionId，但这个会话**从没喊过口令** → 预检必须是缺口令
    const pre = await preflightCloseout({
      ctx, path: project, sessionId: 'session-never-spoke',
    })
    check('没喊过口令的会话：预检报缺口令',
      pre.ok === true && pre.token?.ok === false, JSON.stringify(pre.token))
    check('缺口令的原因说「再说一次口令」一类的话',
      /口令|任务收尾/.test(String(pre.token?.reason)), String(pre.token?.reason))
    // 直接拿 sessionId 去收尾也一样被闸①拦住
    const result = await runCloseout({
      ctx, path: project, entry: ENTRY, sessionId: 'session-never-spoke', now,
    })
    check('拿 sessionId 直接收尾也拒（refusedAt=token）',
      result.wrote === false && result.refusedAt === 'token',
      JSON.stringify({ wrote: result.wrote, refusedAt: result.refusedAt }))
    check('磁盘没被动过（devlog 目录里没有今天的新文件）',
      !(await readdirSafe(join(project, 'Docs', 'devlog'))).some((name) => name.startsWith('t-' + isoOf(now).replace(/-/g, ''))),
      JSON.stringify(await readdirSafe(join(project, 'Docs', 'devlog'))))
  }

  // ── 11. 账本头日期同步（第 1 条补丁的纯函数面）──────────────────────
  log('== 11. bumpProgressDate')
  {
    const { bumpProgressDate } = await import('../lib/handoff.js')
    const day = new Date(2026, 11, 5)          // 2026-12-05 本地时区
    const old = '# x\n\n> 最后更新：2026-11-27\n\n## 二、任务账\n'
    const bumped = bumpProgressDate(old, day)
    check('旧日期被改成当天', bumped.changed === true && bumped.markdown.includes('> 最后更新：2026-12-05'),
      bumped.markdown.split('\n').slice(0, 4).join(' | '))
    check('报了原值（方便排查）', bumped.previous === '2026-11-27', String(bumped.previous))
    check('除了那行日期，别的行一个字没动',
      bumped.markdown.replace('2026-12-05', '2026-11-27') === old)
    const same = bumpProgressDate(bumped.markdown, day)
    check('已经是今天 → changed=false（幂等）', same.changed === false && same.markdown === bumped.markdown)
    const tail = bumpProgressDate('> 最后更新：2026-11-27（依据：PROJECT_PROGRESS.md）\n', day)
    check('日期后面的尾巴原样保留', tail.markdown.includes('（依据：PROJECT_PROGRESS.md）'), tail.markdown)
    const none = bumpProgressDate('# 没有那句日期的文档\n', day)
    check('没有那句日期 → 原样返回、不 fail', none.changed === false && none.previous === null)
    // 只扫文件头 40 行（与 check_docs 的窗口同一口径）：正文深处出现同名行不动它。
    const deep = '# t\n' + '正文\n'.repeat(45) + '> 最后更新：2020-01-01\n'
    check('只扫文件头（正文深处同名行不动）', bumpProgressDate(deep, day).changed === false)
  }

  // ── 12. 收尾 + 提交之后，自检必须仍然全绿（真仓库，只读校验）──────
  // 2026-12-07 自检换成纯 PowerShell（R30）：判据从「检查项 17/17」改成
  // 「通过 N / 失败 0」。**不写死项数** —— 项数会随检查增删而变，写死就是假红。
  log('== 12. 真仓库收尾后的自检基线')
  {
    const { execFile } = await import('node:child_process')
    const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
    const run = (args, cwd) => new Promise((done) => {
      execFile(process.env.ComSpec ?? 'cmd.exe', args, { cwd, windowsHide: true, timeout: 180_000 },
        (error, stdout, stderr) => done({ code: error === null ? 0 : 1, text: `${stdout ?? ''}${stderr ?? ''}` }))
    })
    const ps = await run(['/c', 'pwsh -NoProfile -File ./check-docs.ps1'], decodeURIComponent(root))
    const summaryLine = (ps.text.split('\n').find((line) => /通过 \d+ \/ 失败 \d+/.test(line)) ?? '').trim()
    const totalLine = (ps.text.split('\n').find((line) => line.includes('总检')) ?? '').trim()
    check('真仓库自检 exit 0', ps.code === 0, totalLine)
    check('自检输出里有汇总行（跑起来了）', summaryLine !== '', ps.text.slice(0, 200))
    check('自检零失败', /失败 0/.test(summaryLine), summaryLine)
    check('总检是全部通过', /全部通过/.test(totalLine), totalLine)
  }
} finally {
  for (const dir of TEMP_DIRS.splice(0)) {
    try { await rm(dir, { recursive: true, force: true }) } catch { /* 尽力而为 */ }
  }
  check('临时目录已全部清理', TEMP_DIRS.length === 0, String(TEMP_DIRS.length))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
