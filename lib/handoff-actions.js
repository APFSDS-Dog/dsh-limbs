/**
 * dsh-limbs — 模块八 · 收尾动作（Host 侧）。
 *
 * 这一份只做一件事：把「界面上点了收尾 / 收尾并提交」变成模块七那条**现成**的
 * `commitHandoff()`（四道闸一步不少），再（可选）多一步 `git add + commit`。
 *
 * ── 为什么单独一个文件而不是塞进 `handoff-config.js` ──────────────────
 * `handoff-config.js` 的名字就是它的边界：模块八的**配置链路**（读写
 * `.dsh/handoff.yaml` 与全局 defaults.yaml）。收尾是**动作**，写的是
 * `Docs/devlog/` 与 `PROJECT_PROGRESS.md`，闸门全是模块七的。混进配置文件会把
 * 「一个文件只干一件事」破掉，也会让那道「模块八只碰一个文件」的红线失真。
 *
 * ── 三条硬约束（需求原话）─────────────────────────────────────────────
 *   ① **不另写一套闸**：真写一律走 `commitHandoff`；
 *   ② **只在受管项目可用**：准入用现成的 `resolveProjectPath`；
 *   ③ **提交不加 push**，且先出文件清单让用户确认。
 */

import { execFile } from 'node:child_process'
import { resolve } from 'node:path'

import { commitHandoff, peekHandoffToken } from './handoff.js'
import { withWriteLock } from './state.js'
import { previewCloseoutFiles, resolveProjectPath } from './handoff-config.js'

/**
 * `git` 一次性执行（不 push，不交互）。
 *
 * @param {string} cwd
 * @param {string[]} args
 * @returns {Promise<{ok: boolean, code: number|null, text: string}>}
 */
function runGit(cwd, args) {
  return new Promise((done) => {
    const finish = (error, stdout, stderr) => {
      const text = `${stdout ?? ''}${stderr ?? ''}`.trim()
      done({
        ok: error === null,
        code: error === null ? 0 : (typeof error.code === 'number' ? error.code : 1),
        text,
      })
    }
    // ⚠️ spawn 失败时 `execFile` **同步抛**，回调不会跑 —— 不包这一层，
    // 「收尾并提交」会在写盘成功之后抛出，界面只看到 500，且不留任何说明。
    try {
      execFile('git', args, { cwd, windowsHide: true, timeout: 60_000 }, finish)
    } catch (error) {
      finish(error, '', '')
    }
  })
}

/**
 * 收尾前的一次只读预检：能不能收、会写哪几个文件、有没有可用口令。
 *
 * 界面拿它画画：按钮能不能点、点了会不会弹清单、清单里写什么。
 *
 * ⚠️ `title` 必须透传到预览里（2026-12-05 审计修）：devlog 文件名是
 * `t-YYYYMMDD-NN_<标题摘要>.md`，不传标题就只能写死成「待填标题」——
 * 而用户是在表单里**填完标题**才点「收尾并提交」的，那时清单上却显示
 * 「待填标题.md」，等于让他看着一个假文件名点确认。
 *
 * @param {object} options
 * @param {object} options.ctx Host ctx
 * @param {string} options.path 项目路径
 * @param {object} [options.registry] 工作区注册表
 * @param {string} [options.sessionId] 令牌记账键
 * @param {string} [options.title] 用户在表单里填的标题（决定 devlog 文件名）
 * @returns {Promise<object>}
 */
export async function preflightCloseout(options = {}) {
  const resolved = await resolveProjectPath(options.path, options.registry)
  if (!resolved.ok) {
    return { ok: false, code: resolved.code, reason: resolved.message }
  }
  const token = await peekHandoffToken(options.ctx, { sessionId: options.sessionId })
  const preview = await previewCloseoutFiles(resolved.root, {
    title: typeof options.title === 'string' ? options.title : '',
  })
  return {
    ok: true,
    root: resolved.root,
    registered: resolved.registered,
    token,
    preview,
  }
}

/**
 * 「收尾」：**真写**，走模块七的四道闸。
 *
 * @param {object} options
 * @param {object} options.ctx
 * @param {string} options.path
 * @param {object} options.entry 账行 + devlog 四段
 * @param {string} [options.sessionId]
 * @param {object} [options.registry]
 * @returns {Promise<object>}
 */
export async function runCloseout(options = {}) {
  const resolved = await resolveProjectPath(options.path, options.registry)
  if (!resolved.ok) {
    return { wrote: false, refusedAt: 'path', reason: resolved.message, code: resolved.code }
  }
  // 令牌必须已经存在（项目主说过「任务收尾」或自己敲过命令）。这里**不发放**。
  const token = await peekHandoffToken(options.ctx, { sessionId: options.sessionId })
  if (!token.ok) {
    return { wrote: false, refusedAt: 'token', reason: token.reason }
  }
  // Q25：面板收尾与模型侧 limbs_* 共用同一把**进程内**写盘锁（按项目根排队）。
  // 只包这一层串行化，不改 commitHandoff 的四道闸与业务逻辑（R13/R15 保留不动）。
  const result = await withWriteLock(resolved.root, () => commitHandoff({
    ctx: options.ctx,
    sessionId: options.sessionId,
    token: token.token,
    projectRoot: resolved.root,
    entry: options.entry ?? {},
    now: options.now instanceof Date ? options.now : new Date(),
  }))
  return { ...result, root: resolved.root }
}

/**
 * 「收尾并提交」：先真写（同上），成功了再 `git add <明确文件>` + `commit`。
 *
 * ⚠️ 三条边界：
 *   · **只 add 明确文件**（本次写的 devlog + 账表），不用 `git add -A`；
 *   · **不 push**，一次提交就结束；
 *   · 收尾没写成（任何一道闸拒了）就**不提交**，也不留半截暂存。
 *
 * @param {object} options 同 `runCloseout`，外加 `message`
 * @returns {Promise<object>}
 */
export async function runCloseoutAndCommit(options = {}) {
  const closed = await runCloseout(options)
  if (closed.wrote !== true) return { ...closed, committed: false }

  const root = resolve(closed.root)
  const files = [closed.devlogPath, closed.progressPath].filter(
    (file) => typeof file === 'string' && file !== '')
  if (files.length === 0) {
    return { ...closed, committed: false, commitReason: '没有可提交的文件清单（收尾没报告路径）' }
  }

  const added = await runGit(root, ['add', '--', ...files])
  if (!added.ok) {
    return {
      ...closed,
      committed: false,
      commitReason: `git add 失败：${added.text || `exit ${added.code}`}`,
      commitFiles: files,
    }
  }

  const message = String(options.message ?? '').trim()
    || `chore(closeout): ${closed.id ?? 'task'}\n\n模块八 · 收尾并提交（不 push）。`
  const committed = await runGit(root, ['commit', '-m', message, '--', ...files])
  if (!committed.ok) {
    return {
      ...closed,
      committed: false,
      commitReason: `git commit 失败：${committed.text || `exit ${committed.code}`}`,
      commitFiles: files,
    }
  }
  const head = await runGit(root, ['rev-parse', '--short', 'HEAD'])
  return {
    ...closed,
    committed: true,
    commitFiles: files,
    commitHash: head.ok ? head.text : null,
    commitOutput: committed.text,
  }
}
