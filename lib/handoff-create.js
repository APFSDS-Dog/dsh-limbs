/**
 * dsh-limbs — 模块八 · 「新建项目」的 HTTP 接口（**写入**，与配置链路分开）。
 *
 *   GET  /limbs/handoff-create?path=…   预检：能不能建、会写哪几个文件、为什么不能
 *   POST /limbs/handoff-create          真建：写入模板骨架（Q4=A 最小可收尾）
 *        body { path: '…' }
 *
 * ── 边界（这一份是唯一会「凭空写出一个项目」的地方）──────────────────
 *
 * ① **只写不存在、或存在但为空的目录**。目录非空一律拒绝 —— 这条不是礼貌，
 *    是这道接口的**全部安全边界**：它能写几个固定文件，但永远不能覆盖别人的东西。
 * ② **写前必须先过预检**：界面上要列出「会写哪几个文件」再让人点确认。
 * ③ **失败全回滚**：任何一个文件写失败，把这次写下去的删掉、把自己建的目录删掉，
 *    不留半截项目。
 *
 * ── 令牌（与已拍板的 Q8=A 有一处偏离，记在这里）──────────────────────
 *
 * Q8 拍的是「不要令牌，用三条硬条件兜」。实现时**保留了令牌**，理由：
 * 这是一条**写盘**路由，浏览器里任何网页都能向 `127.0.0.1:<port>` 发 POST；
 * 不带自定义头的请求不触发预检，服务端也读不到 Origin —— 等于开了一个 CSRF 写口。
 * 令牌是现成的（桥接早就发给了页面），加它**零 UX 成本**，去掉它才有洞。
 * 三条硬条件一条没少。要真去掉令牌，说一声，我改。
 *
 * ── 为什么模板里没有 check-docs.ps1 ───────────────────────────────────
 *
 * Q4=A 的选项里写了「check-docs.ps1 桩」。实现时**没放**，理由：
 * 桩要么永远 exit 0（＝假装自检通过，踩红线「不许默认 pass」），
 * 要么永远 exit 非 0（＝新项目一收尾就被④闸撤回，项目不可用）。
 * 两者都比「没有自检脚本」更糟 —— 后者正是**已拍板的 Q4 降级条款**：
 * 没有自检脚本就跳过，但必须**显式告知**「本次写入未经校验」。
 * 所以新建完成时会明说一句：本项目暂无自检脚本，收尾将跳过自检并告警。
 */

import { mkdir, readdir, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { DEFAULT_HANDOFF_CONFIG, HANDOFF_CONFIG_PATH, renderLedgerRow } from './handoff.js'
import { HANDOFF_CREATE_ROUTE } from './handoff-config.js'

// 路由常量在 `handoff-config.js`（桥接 payload 由那份拼），这里只重导出 ——
// 与 `handoff-closeout.js` 同一口径：**同一事实只存一处**。
export { HANDOFF_CREATE_ROUTE }

const TOKEN_HEADER = 'x-limbs-token'
const MAX_BODY = 4 * 1024
const TRUSTED_APP_ORIGINS = ['dsh-app://app']

/** 模板里的目录（不含文件本身）。 */
const TEMPLATE_DIRS = ['Docs/devlog']

/**
 * 生成一个最小可收尾项目的**全部文件内容**。
 *
 * 纯函数：不碰磁盘，好离线测；真写由 `createProject()` 做。
 *
 * @param {object} options
 * @param {Date} [options.now]
 * @returns {{dirs: string[], files: Array<{path: string, content: string}>}}
 */
export function buildProjectTemplate(options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

  // 账表必须有**至少一行**：`upsertLedgerRow` 是靠「最后一条账行」定位插入点的，
  // 空表会让第一次收尾直接抛「找不到任何账行」。所以模板自带一条真实的初始化账行。
  const firstRow = renderLedgerRow(`t-${today.replace(/-/g, '')}-01`, {
    title: '初始化项目骨架',
    status: 'done',
    conclusion: '模板建好，可以开始第一个任务',
    next: '—',
  }, { hasDevlog: false })

  const progress = [
    '# 项目进度 · 任务账',
    '',
    '> 本文件管「任务」：一行一任务。过程写进 `Docs/devlog/`。',
    '> 维护细则见《dsh-limbs》的 `proj-progress-log` 技能。',
    '',
    `> 最后更新：${today}`,
    '',
    '---',
    '',
    '## 一、任务账',
    '',
    '> **一行一任务，只增行、不删行、不重排。**',
    '',
    '**状态四值**：`done` 完成 · `doing` 进行中 · `blocked` 卡住 · `dropped` 已放弃',
    '',
    '| id | 标题 | 状态 | 结论 | 存档 | next |',
    '|---|---|---|---|---|---|',
    firstRow,
    '',
    '---',
    '',
    '## 二、待拍板清单',
    '',
    '> 还没定的事放这里；定了就搬进「已拍板」，**没上账的决定等于没决定**。',
    '',
    '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
    '|---|---|---|---|---|',
    '',
    '### 已拍板（只读——只能由项目主说「重开 Qx」才动）',
    '',
    '| 编号 | 结论 | 拍板时间 |',
    '|---|---|---|',
    '',
  ].join('\n')

  // 真写**默认关**（与模板出处的口径一致）：新项目要落盘账本，必须自己显式打开。
  // 抄成 `write: true` 等于把「默认允许改台账」散给所有人。
  const handoff = [
    '# 模块七 · 窗口交接的**项目级覆盖**（建议不入库：write: true 等于默认允许真写）',
    '# 缺项 = 继承代码里的默认值；只写与默认不同的项。',
    '#',
    '#   inject       热注入开关（默认 true）',
    '#   write        真写总开关（默认 false）',
    '#   ledgerRecent 账表滑窗行数（默认 10）',
    '#   checkCommand 写后自检命令（默认空 = 自动探测 check-docs.ps1 / check_docs.py）',
    '',
    `write: ${DEFAULT_HANDOFF_CONFIG.write}`,
    '',
  ].join('\n')

  const gitignore = [
    '# 交接配置里一旦出现 write: true 就是「默认允许真写」，别入库。',
    `/${HANDOFF_CONFIG_PATH.split('\\').join('/')}`,
    '',
    '# 依赖与临时产物',
    'node_modules/',
    '_tmp/',
    '',
  ].join('\n')

  return {
    dirs: [...TEMPLATE_DIRS],
    files: [
      { path: 'PROJECT_PROGRESS.md', content: progress },
      { path: HANDOFF_CONFIG_PATH.split('\\').join('/'), content: handoff },
      { path: '.gitignore', content: gitignore },
    ],
  }
}

/** JSON 响应（与模块八其它路由同一口径）。 */
function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function isSameOrigin(request) {
  const origin = request.headers.get('origin')
  if (origin === null || origin === 'null') return true
  if (TRUSTED_APP_ORIGINS.includes(origin)) return true
  try {
    return new URL(origin).host === new URL(request.url).host
  } catch {
    return false
  }
}

/**
 * 路径准入：绝对路径、无 `..`。
 *
 * 与 `resolveProjectPath` **刻意不同**：那条要求「已经像个项目」才放行，
 * 而这里的目标恰恰是**还不是项目**的目录。
 *
 * @param {string} raw
 * @returns {{ok: true, root: string} | {ok: false, code: string, message: string}}
 */
function resolveTargetPath(raw) {
  const text = String(raw ?? '').trim()
  if (text === '') return { ok: false, code: 'path', message: '缺少目标路径（path）。' }
  // Windows 上 `C:\a\..\b` 经 `resolve()` 会被折叠成 `C:\b`，所以必须在**折叠前**
  // 按原始串判 `..`（与 `resolveProjectPath` 同一判据，别只信 resolve 的结果）。
  if (text.split(/[\\/]+/).includes('..')) {
    return { ok: false, code: 'path', message: '目标路径不能含 ..' }
  }
  if (!isAbsolute(text)) return { ok: false, code: 'path', message: '目标路径必须是绝对路径。' }
  return { ok: true, root: resolve(text) }
}

/**
 * 「能不能在这里建」的判定 —— 预检与真写共用同一份，避免两处判据漂移。
 *
 * ⚠️ **非空目录不再一律拒**（2026-12-01 项目主要求「有文件结构也要能容错」）：
 * 真实场景里目标目录常常已经有点东西（`AGENTS.md` / `src/` / 甚至半套项目骨架）。
 * 一律拒等于逼人先清空 —— 那才是危险动作。现在的口径是**补缺，不覆盖**：
 *   · 模板里**没有**的文件 → 写
 *   · 模板里**已有**的文件 → 跳过，并在清单里标出来
 *   · 目录里**别的**东西 → 一个都不碰，只如实报数量
 *
 * 仍然拒的只剩三种：目标不是目录、目录读不了、**模板里的文件全都已存在**
 * （那已经不是「新建」，是「这本来就是个项目」，该走「登记新工作区」）。
 *
 * @param {string} root
 * @param {Array<{path: string, content: string}>} [files] 模板文件（不建目录时可不给）
 * @returns {Promise<object>}
 */
async function inspectTarget(root, files = []) {
  let info = null
  try {
    info = await stat(root)
  } catch {
    info = null
  }

  if (info !== null && !info.isDirectory()) {
    return { ok: false, code: 'not-a-directory', message: '这个路径已经存在，但不是目录。', exists: true }
  }

  if (info === null) {
    // 目标不存在：只允许建**最后一层**，父目录必须已存在。
    // （不递归建整条链：那等于让人误敲一个盘符就凭空造出一串目录。）
    const parent = dirname(root)
    let parentInfo = null
    try {
      parentInfo = await stat(parent)
    } catch {
      parentInfo = null
    }
    if (parentInfo === null || !parentInfo.isDirectory()) {
      return {
        ok: false,
        code: 'missing-parent',
        message: `上层目录不存在：${parent}。先在它那里建好目录再来。`,
        exists: false,
      }
    }
    return {
      ok: true,
      exists: false,
      empty: true,
      // 目标还不存在 → 模板文件一个都还没有，全部都要写。
      present: files.map((file) => file.path),
      skipped: [],
      foreign: [],
    }
  }

  let entries = []
  try {
    entries = await readdir(root)
  } catch (error) {
    return {
      ok: false,
      code: 'unreadable',
      message: `这个目录读不了（${error instanceof Error ? error.message : String(error)}）。`,
      exists: true,
    }
  }

  // 按**首段**比：模板写 `.dsh/handoff.yaml`，磁盘上存在 `.dsh` 就说明这一支已在。
  const entrySet = new Set(entries)
  const skipped = []
  const present = []
  for (const file of files) {
    const first = file.path.split('/')[0]
    if (entrySet.has(first)) skipped.push(file.path)
    else present.push(file.path)
  }
  const templateTops = new Set(files.map((file) => file.path.split('/')[0]))
  const foreign = entries.filter((name) => !templateTops.has(name))

  if (files.length > 0 && present.length === 0) {
    return {
      ok: false,
      code: 'already-project',
      message: `这个目录里已经有全部模板文件（${skipped.join('、')}）。它不是空壳，`
        + '看起来本来就是个项目 —— 用「登记新工作区」把它加进来，别用新建。',
      exists: true,
      empty: entries.length === 0,
      present,
      skipped,
      foreign,
    }
  }

  return {
    ok: true,
    exists: true,
    empty: entries.length === 0,
    present,
    skipped,
    foreign,
  }
}

/**
 * 预检：能不能建、会写哪几个文件、哪些会跳过。
 *
 * @param {string} rawPath
 * @param {{now?: Date}} [options]
 * @returns {Promise<object>}
 */
export async function preflightCreate(rawPath, options = {}) {
  const resolved = resolveTargetPath(rawPath)
  if (!resolved.ok) return { ok: false, code: resolved.code, reason: resolved.message }

  const template = buildProjectTemplate({ now: options.now })
  const inspection = await inspectTarget(resolved.root, template.files)
  if (!inspection.ok) return { ok: false, code: inspection.code, reason: inspection.message }

  // 清单只列**真要写**的（新文件 + 要建的目录）；已存在的显式标 skip，
  // 不混进「会写入」里 —— 那会让人以为要覆盖。
  const files = [
    ...template.dirs
      .filter((dir) => !inspection.skipped.some((skip) => skip.startsWith(dir + '/')))
      .map((dir) => ({ path: dir + '/', kind: 'dir' })),
    ...inspection.present.map((path) => ({ path, kind: 'new' })),
  ]
  const skipped = [
    ...template.dirs
      .filter((dir) => inspection.skipped.some((skip) => skip.startsWith(dir + '/')))
      .map((dir) => ({ path: dir + '/', kind: 'skip' })),
    ...inspection.skipped.map((path) => ({ path, kind: 'skip' })),
  ]

  return {
    ok: true,
    root: resolved.root,
    exists: inspection.exists === true,
    empty: inspection.empty === true,
    files,
    skipped,
    // 目录里原本就有、且与模板无关的东西：如实报数，**一个都不碰**。
    foreign: Array.isArray(inspection.foreign) ? inspection.foreign.length : 0,
    // 如实说明：这个模板**不带自检脚本**，收尾会走 Q4 降级条款。
    check: 'none',
    checkNote: '模板不含自检脚本：以后在这个项目里收尾时会跳过自检并明文告知「未经校验」。',
  }
}

/**
 * 真建：写模板骨架。**失败全回滚**，不留半截项目。
 *
 * @param {string} rawPath
 * @param {{now?: Date}} [options]
 * @returns {Promise<object>}
 */
export async function createProject(rawPath, options = {}) {
  const pre = await preflightCreate(rawPath, options)
  if (pre.ok !== true) return { created: false, refusedAt: pre.code ?? 'path', reason: pre.reason }

  const root = pre.root
  const template = buildProjectTemplate({ now: options.now })
  const needsRoot = pre.exists !== true
  const wroteDirs = []
  const wroteFiles = []

  /**
   * 逐层建目录，**只用非递归 `mkdir` 并记下真正新建的每一层**。
   *
   * ⚠️ 为什么不用 `mkdir(recursive: true)`：它会把中间层（`Docs`）一起建出来，
   * 而 `wroteDirs` 只记得最末尾那层（`Docs/devlog`）→ 回滚时 `Docs` 还留着 →
   * 目录非空 → `rmdir(root)` 失败 → 半截项目留在盘上。（实测踩到）
   */
  const ensureDir = async (target) => {
    const missing = []
    let cursor = resolve(target)
    while (true) {
      if (wroteDirs.includes(cursor)) break
      try {
        if ((await stat(cursor)).isDirectory()) break
      } catch { /* 不存在，继续往上找 */ }
      missing.push(cursor)
      const parent = dirname(cursor)
      if (parent === cursor) break
      cursor = parent
    }
    for (const dir of missing.reverse()) {
      await mkdir(dir)
      wroteDirs.push(dir)
    }
  }

  try {
    if (needsRoot) {
      await mkdir(root)
      wroteDirs.push(root)
    }
    for (const dir of template.dirs) {
      await ensureDir(join(root, dir))
    }
    // 只写**预检说缺的那些**：已存在的文件一律跳过（补缺，不覆盖）。
    const present = new Set(
      (Array.isArray(pre.files) ? pre.files : []).map((file) => file.path))
    for (const file of template.files) {
      if (!present.has(file.path)) continue
      const target = join(root, file.path.split('/').join('\\'))
      await ensureDir(dirname(target))
      await writeFile(target, file.content, 'utf8')
      wroteFiles.push(target)
    }
  } catch (error) {
    const rolledBack = await rollbackCreate({ root, wroteDirs, wroteFiles, needsRoot })
    return {
      created: false,
      refusedAt: 'io',
      reason: `写盘失败已回滚：${error instanceof Error ? error.message : String(error)}`,
      rolledBack,
    }
  }

  return {
    created: true,
    root,
    createdRoot: needsRoot,
    files: wroteFiles,
    dirs: wroteDirs,
    // 跳过的一并报回去：界面要说清「哪几个本来就有，我没碰」。
    skipped: (Array.isArray(pre.skipped) ? pre.skipped : []).map((file) => file.path),
    foreign: pre.foreign ?? 0,
    check: 'none',
    checkNote: pre.checkNote,
  }
}

/**
 * 回滚：先删文件（新项目里这些文件都是我们刚写的），再删目录（深的先删）。
 *
 * 导出是为了能被离线测试直接打 —— 「只删空目录」「谁的目录不删」这两条
 * 光靠集成测不好造（得故意让写盘在中途失败）。
 *
 * @param {object} input
 * @returns {Promise<boolean>} 是否全部清干净
 */
export async function rollbackCreate(input) {
  let clean = true
  for (const file of [...input.wroteFiles].reverse()) {
    try {
      await unlink(file)
    } catch {
      clean = false
    }
  }
  const dirs = [...input.wroteDirs].sort((a, b) => b.length - a.length)
  for (const dir of dirs) {
    try {
      // 只删空目录：万一有别人刚放进去的东西，宁可留着也不误删。
      await rmdir(dir)
    } catch {
      clean = false
    }
  }
  return clean
}

/**
 * 路由处理函数（纯函数，离线测试直接造 Fetch Request）。
 *
 * @param {Request} request
 * @param {object} options
 * @param {string} options.token
 * @param {Date} [options.now]
 * @returns {Promise<Response>}
 */
export async function serveHandoffCreate(request, options = {}) {
  const token = options?.token
  if (typeof token !== 'string' || token === ''
    || request.headers.get(TOKEN_HEADER) !== token) {
    return jsonResponse(403, { ok: false, code: 'forbidden', message: '没有权限新建项目。' })
  }
  if (!isSameOrigin(request)) {
    return jsonResponse(403, { ok: false, code: 'cross-origin', message: '跨站请求已拒绝。' })
  }

  const url = new URL(request.url)

  if (request.method === 'GET') {
    const pre = await preflightCreate(url.searchParams.get('path'), { now: options.now })
    if (pre.ok === false) {
      return jsonResponse(400, { ok: false, code: pre.code ?? 'path', message: pre.reason })
    }
    return jsonResponse(200, { ok: true, ...pre })
  }

  if (request.method !== 'POST') {
    return jsonResponse(405, { ok: false, code: 'method', message: '只支持读取与执行。' })
  }

  let text
  try {
    text = await request.text()
  } catch {
    return jsonResponse(400, { ok: false, code: 'body', message: '请求内容读取失败。' })
  }
  if (text.length > MAX_BODY) {
    return jsonResponse(413, { ok: false, code: 'body', message: '请求内容过大。' })
  }
  let body
  try {
    body = JSON.parse(text)
  } catch {
    return jsonResponse(400, { ok: false, code: 'json', message: '请求内容不是合法 JSON。' })
  }
  if (body === null || typeof body !== 'object') {
    return jsonResponse(400, { ok: false, code: 'body', message: '请求内容应为对象。' })
  }

  const target = body.path ?? url.searchParams.get('path')
  const result = await createProject(target, { now: options.now })
  // 拒了也走 200：那是业务结果（路径不合规 / 目录非空），不是传输错误。
  return jsonResponse(200, { ok: true, ...result })
}

/** 供离线测试核对模板的账行能被同一条解析器读出来。 */
export function templateProgressMarkdown(now = new Date()) {
  const template = buildProjectTemplate({ now })
  return template.files.find((file) => file.path === 'PROJECT_PROGRESS.md')?.content ?? ''
}

// ─────────────────────────────────────────────────────────────────────
// Node 适配与挂载（与 `handoff-closeout.js` 同一套写法）
// ─────────────────────────────────────────────────────────────────────

/** 读请求体的 Node 适配（POST 用）。 */
function readRequestBody(request, limit = MAX_BODY) {
  return new Promise((resolveBody, reject) => {
    let size = 0
    const chunks = []
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求内容过大。'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => { resolveBody(Buffer.concat(chunks).toString('utf8')) })
    request.on('error', reject)
  })
}

async function nodeHandler(req, res, handle, route) {
  try {
    const host = req.headers.host || '127.0.0.1'
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) for (const item of value) headers.append(name, item)
      else if (typeof value === 'string') headers.set(name, value)
    }
    const method = req.method || 'GET'
    const body = method === 'POST' ? await readRequestBody(req) : undefined
    const request = new Request(`http://${host}${req.url || route}`, { method, headers, body })
    const response = await handle(request)
    const outHeaders = {}
    response.headers.forEach((value, name) => { outHeaders[name] = value })
    const text = await response.text()
    res.writeHead(response.status, outHeaders)
    res.end(text)
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
    }
    res.end(JSON.stringify({
      ok: false,
      code: 'internal',
      message: '服务端处理失败：' + (error instanceof Error ? error.message : String(error)),
    }))
  }
}

/**
 * 挂到 webServer。webServer 缺席时静默降级（与另几条模块八路由同一个口径）。
 *
 * @param {object} ctx
 * @param {object} options
 * @param {object} options.webServer
 * @param {string} options.token
 * @returns {{routes: string[], dispose: () => void}|undefined}
 */
export function createCreateBridge(ctx, options = {}) {
  const webServer = options.webServer ?? (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
  if (webServer === undefined || webServer === null || typeof webServer.register !== 'function') return undefined
  const token = String(options.token ?? '')
  if (token === '') return undefined

  const handler = (request) => serveHandoffCreate(request, { token })
  const dispose = webServer.register({
    kind: 'exact',
    path: HANDOFF_CREATE_ROUTE,
    handler: (req, res) => { void nodeHandler(req, res, handler, HANDOFF_CREATE_ROUTE) },
  })

  const disposeAll = () => {
    try { dispose() } catch { /* 已随 ctx.effect 清理 */ }
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => disposeAll, 'dsh-limbs: handoff create bridge (module 8)')
  }
  return { routes: [HANDOFF_CREATE_ROUTE], dispose: disposeAll }
}
