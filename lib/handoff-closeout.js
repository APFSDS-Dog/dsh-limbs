/**
 * dsh-limbs — 模块八 · 收尾动作的 HTTP 接口（**动作**，不是配置）。
 *
 *   GET  /limbs/handoff-closeout?path=…            预检：能不能收、会写哪些文件、有没有口令
 *   POST /limbs/handoff-closeout?path=…            收尾（真写，走模块七四道闸）
 *        body { entry: {title,status,conclusion,next,goal,…}, commit?: boolean, message?: string }
 *
 * 与配置链路（`handoff-config.js`）**分开一个路由**，理由是读写的东西不同：
 * 配置写 `.dsh/handoff.yaml`，动作写 `Docs/devlog/` + `PROJECT_PROGRESS.md`（还要
 * 跑自检、可能 `git commit`）。混在一个路由里会让「这个接口会写几个文件」说不清。
 *
 * 安全边界照抄配置链路：令牌 + 同源 + 路径准入（`resolveProjectPath`）。
 */

import { preflightCloseout, runCloseout, runCloseoutAndCommit } from './handoff-actions.js'
import { HANDOFF_CLOSEOUT_ROUTE, resolveProjectPath } from './handoff-config.js'

export { HANDOFF_CLOSEOUT_ROUTE }

const TOKEN_HEADER = 'x-limbs-token'
const MAX_BODY = 16 * 1024
const TRUSTED_APP_ORIGINS = ['dsh-app://app']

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
 * 路由处理函数（纯函数，离线测试直接造 Fetch Request）。
 *
 * @param {Request} request
 * @param {object} options
 * @param {string} options.token
 * @param {object} options.ctx Host ctx（令牌、sandboxPolicy、dshHomePath 都从这里取）
 * @param {object} [options.registry]
 * @param {string} [options.sessionId] 令牌记账键（缺省 = 本次请求带来的）
 * @returns {Promise<Response>}
 */
export async function serveHandoffCloseout(request, options) {
  const token = options?.token
  if (typeof token !== 'string' || token === ''
    || request.headers.get(TOKEN_HEADER) !== token) {
    return jsonResponse(403, { ok: false, code: 'forbidden', message: '没有权限执行收尾。' })
  }
  if (!isSameOrigin(request)) {
    return jsonResponse(403, { ok: false, code: 'cross-origin', message: '跨站请求已拒绝。' })
  }

  const url = new URL(request.url)
  const wanted = url.searchParams.get('path')
  const sessionId = url.searchParams.get('session') ?? options?.sessionId

  if (request.method === 'GET') {
    const pre = await preflightCloseout({
      ctx: options?.ctx, path: wanted, registry: options?.registry, sessionId,
    })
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

  const targetPath = body.path ?? wanted
  const resolved = await resolveProjectPath(targetPath, options?.registry)
  if (!resolved.ok) {
    return jsonResponse(400, { ok: false, code: resolved.code, message: resolved.message })
  }

  const payload = {
    ctx: options?.ctx,
    path: resolved.root,
    entry: body.entry ?? {},
    sessionId,
    message: body.message,
    registry: options?.registry,
  }
  const result = body.commit === true
    ? await runCloseoutAndCommit(payload)
    : await runCloseout(payload)

  // 闸门拒了 → 200 也要带着拒绝原因（这是业务结果，不是传输错误）。
  return jsonResponse(200, { ok: true, ...result })
}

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
 * 挂到 webServer。webServer 缺席时静默降级（与另三条模块八路由同一个口径）。
 *
 * @param {object} ctx
 * @param {object} options
 * @param {object} options.webServer
 * @param {string} options.token
 * @returns {{routes: string[], dispose: () => void}|undefined}
 */
export function createCloseoutBridge(ctx, options = {}) {
  const webServer = options.webServer ?? (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
  if (webServer === undefined || webServer === null || typeof webServer.register !== 'function') return undefined
  const token = String(options.token ?? '')
  if (token === '') return undefined

  const registry = () => {
    try {
      const service = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : undefined
      return service !== null && service !== undefined && typeof service.list === 'function' ? service : undefined
    } catch {
      return undefined
    }
  }

  const handler = (request) => serveHandoffCloseout(request, { token, ctx, registry: registry() })
  const dispose = webServer.register({
    kind: 'exact',
    path: HANDOFF_CLOSEOUT_ROUTE,
    handler: (req, res) => { void nodeHandler(req, res, handler, HANDOFF_CLOSEOUT_ROUTE) },
  })

  const disposeAll = () => {
    try { dispose() } catch { /* 已随 ctx.effect 清理 */ }
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => disposeAll, 'dsh-limbs: handoff closeout bridge (module 8)')
  }
  return { routes: [HANDOFF_CLOSEOUT_ROUTE], dispose: disposeAll }
}
