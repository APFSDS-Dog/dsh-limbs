/**
 * dsh-limbs — HTTP 侧的共用判据：**同源校验**与令牌头。
 *
 * ── 为什么单开一个文件 ────────────────────────────────────────────────
 *
 * 2026-12-05 审计发现：`host.js` / `review-store.js` / `handoff-config.js` /
 * `handoff-create.js` **多处各写了一份 `isSameOrigin`**，
 * 而且其中一处（模块二）与前几处的行为**不一致**（它不放行 `dsh-app://app`）。
 * 同一件事多处实现，改一处漏别处是必然的；而且注释里写的「桌面端转发时
 * 保留 `Origin: dsh-app://app`」与实际行为**相反**（见下）。
 *
 * ── 桌面端（DSH Desktop）到底怎么走 ──────────────────────────────────
 *
 * 页面跑在 `dsh-app://app`。非静态请求由 `app.asar/lib/main.js` 的
 * `forwardWebRequest()` 转发给 Host，它做三件事：
 *   ① 先自己拦一道：`origin` 既不是空也不是 `dsh-app://app` → 403；
 *   ② 转发前把 `host` / **`origin`** / `cookie` / `sec-fetch-site` **全部删掉**；
 *   ③ 换上 Host 自己的 cookie 再发。
 *
 * 也就是说：**到 Host 手上的请求没有 Origin 头**。所以：
 *   · `TRUSTED_APP_ORIGINS` 在桌面端**根本用不到**（那条路永远走不到）；
 *   · 真正让桌面端通行的，是下面「没有 Origin 就放行」那一条；
 *   · 反过来，**如果哪天真的收到 `Origin: dsh-app://app`**（例如将来外壳改了
 *     转发方式），也该放行 —— 它是同一个信任域，不是外来来源。
 *
 * 两条都留着，但注释必须写准，别让人以为「桌面端靠 TRUSTED 列表放行」。
 */

/** 桌面主窗口自己的文档 origin（`protocol.handle` 注册的 scheme）。 */
export const TRUSTED_APP_ORIGINS = Object.freeze(['dsh-app://app'])

/**
 * 同源判据。**全插件只此一份**，别的文件不许再写一遍。
 *
 * 放行条件（任一成立）：
 *   ① 没有 Origin 头，或值为 `null`
 *      —— 非浏览器客户端（curl / 插件自己），以及**桌面端转发**（外壳会删掉它）；
 *   ② Origin 在 `TRUSTED_APP_ORIGINS` 里
 *      —— 桌面主窗口；当前外壳不会真的把它转过来，留着是为了外壳将来改行为时
 *         不必再改一遍插件；
 *   ③ Origin 的 host 与请求 URL 的 host 相同
 *      —— 浏览器里的同源页面（`http://127.0.0.1:<port>`）。
 *
 * 其余一律拒。注意本函数**只做同源判断**，不承担 CSRF 防线 ——
 * 真正的写口防线是 `x-limbs-token`（见 `TOKEN_HEADER`），两者缺一不可：
 * 跨站请求可能没有 Origin（非浏览器），同源请求也可能没有令牌。
 *
 * @param {Request} request Fetch Request（各路由的 nodeHandler 已适配成它）
 * @returns {boolean}
 */
export function isSameOrigin(request) {
  const origin = request.headers.get('origin')
  if (origin === null || origin === 'null') return true
  if (TRUSTED_APP_ORIGINS.includes(origin)) return true
  try {
    return new URL(origin).host === new URL(request.url).host
  } catch {
    return false
  }
}

/** 所有 `/limbs/*` 接口共用的令牌头。 */
export const TOKEN_HEADER = 'x-limbs-token'

/**
 * 令牌头是否匹配。`options.token` 为空串一律失败（fail-safe：
 * 没生成令牌就不该有任何请求通过）。
 *
 * @param {Request} request
 * @param {{token?: string}} [options]
 * @returns {boolean}
 */
export function tokenMatches(request, options) {
  const token = options?.token
  return typeof token === 'string' && token !== ''
    && request.headers.get(TOKEN_HEADER) === token
}

/**
 * 统一的 JSON 响应（所有 `/limbs/*` 路由同一套头）。
 *
 * @param {number} status
 * @param {unknown} body
 * @param {Record<string, string>} [extraHeaders]
 * @returns {Response}
 */
export function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  })
}

// ─────────────────────────────────────────────────────────────────────
// Node 适配层的共用件：读请求体（超限 → 413，不许冒成 500）
// ─────────────────────────────────────────────────────────────────────

/**
 * 「请求体过大」的错误码。**判据只认这个码，不认文案** —— 文案会改，
 * 而「该回 413 还是 500」这件事不能跟着文案漂。
 */
export const BODY_TOO_LARGE = 'LIMBS_BODY_TOO_LARGE'

/**
 * 造一个「请求体过大」的错误。
 *
 * @param {number} limit 上限（字节）
 * @returns {Error & {code: string, limit: number}}
 */
export function bodyTooLargeError(limit) {
  const error = new Error(`请求体过大：上限 ${limit} 字节。`)
  error.code = BODY_TOO_LARGE
  error.limit = limit
  return error
}

/**
 * 这个错误是不是「请求体过大」。
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isBodyTooLarge(error) {
  return error !== null && typeof error === 'object' && error.code === BODY_TOO_LARGE
}

/**
 * 读 Node 请求体。**三个 `nodeHandler` 共用这一份**（handoff-config /
 * handoff-create / host 各写一遍的旧实现已删）。
 *
 * 超限时：
 *   · reject 一个 `isBodyTooLarge()` 为真的错误 —— 调用方据此回 **413**，
 *     而不是让 `nodeHandler` 的兜底 catch 变成 500（那会把「客户端发太大」
 *     报成「服务端坏了」，界面只会说「服务端处理失败」）；
 *   · **不 destroy 连接**：`request.destroy()` 会拆掉 socket，客户端连 413
 *     都收不到（2026-12-12 实测只剩 `TypeError: fetch failed`）。这里改成
 *     「不再缓冲、继续把剩余字节读掉」，连接正常收尾，413 才发得出去。
 *
 * @param {import('node:http').IncomingMessage} request
 * @param {number} [limit] 上限（字节），默认 64KB
 * @returns {Promise<string>} 请求体（UTF-8）
 */
export function readNodeRequestBody(request, limit = 64 * 1024) {
  const max = typeof limit === 'number' && limit > 0 ? limit : 64 * 1024
  return new Promise((resolveBody, reject) => {
    let size = 0
    let oversize = false
    const chunks = []
    request.on('data', (chunk) => {
      if (oversize) return
      size += chunk.length
      if (size > max) {
        oversize = true
        reject(bodyTooLargeError(max))
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (!oversize) resolveBody(Buffer.concat(chunks).toString('utf8'))
    })
    request.on('error', (error) => {
      // 已经因超限拒绝过就别再 reject 一次（两次 reject 会被忽略，但会掩盖原因）。
      if (!oversize) reject(error)
    })
  })
}

// ─────────────────────────────────────────────────────────────────────
// 对外错误口径：**绝对路径不出接口**
// ─────────────────────────────────────────────────────────────────────

/**
 * 绝对路径的形态（Windows 盘符 / UNC；POSIX 落在这里只认前导 `/` 会被误伤，
 * 本插件只跑 Windows + 项目根是绝对路径，故只匹配这两种）。
 *
 * 注意不要在字符类里加 `\s` 之外的分隔符 —— 文件名可能带空格。
 */
const ABSOLUTE_PATH = /(?:[A-Za-z]:[\\/]|\\\\[^\\/\s]+[\\/])(?:[^\\/\s'"`<>|,;：，。；、]+[\\/])*[^\\/\s'"`<>|,;：，。；、]*/g

/** 取一个路径的**最后一段**（文件名 / 目录名）；空串返回空串。 */
function fileNameOfPath(value) {
  return String(value ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(part => part !== '').pop() ?? ''
}

/**
 * 把文本里的绝对路径收成「文件名」。
 *
 * 为什么要有：`EACCES: permission denied, open 'C:\Users\xxx\proj\.dsh\handoff.yaml'`
 * 这类 `error.message` 会被原样塞进 HTTP 响应，等于把用户名与磁盘结构告诉页面。
 * 对外只该看到「哪个文件出了什么问题」。
 *
 * @param {unknown} text
 * @returns {string}
 */
export function pathFreeText(text) {
  return String(text ?? '').replace(ABSOLUTE_PATH, (token) => fileNameOfPath(token))
}

/**
 * 对外错误的**唯一口径**：`errno code · 文件名`，不含任何绝对路径。
 *
 * 完整 `error.message`（以及堆栈）只进 Host 日志 —— `console.warn` 那一行。
 * 没有 errno 信息的自定义错误才退回「脱敏后的 message」；脱敏后为空就给一句
 * 兜底文案，别对外吐一个空串。
 *
 * @param {unknown} error
 * @returns {string}
 */
export function publicErrorText(error) {
  if (!(error instanceof Error)) return pathFreeText(String(error ?? ''))
  try {
    // 日志里留全量：排障靠它，接口里不给。
    console.warn('[dsh-limbs] 内部错误（接口已脱敏）：', error.message ?? String(error))
  } catch { /* 日志写不出去也不影响主流程 */ }

  const code = typeof error.code === 'string' ? error.code : ''
  let file = ''
  // 顺序有讲究：`dest` 是「要写到哪儿」（rename / copy 的目标），比 `path`
  // （临时文件或源）更贴近用户关心的事；没有 `dest` 才退回 `path`。
  for (const key of ['dest', 'path', 'filename']) {
    const value = error[key]
    if (typeof value === 'string' && value.trim() !== '') {
      file = fileNameOfPath(value)
      break
    }
  }
  if (file === '') {
    const hit = String(error.message ?? '').match(ABSOLUTE_PATH)
    if (hit !== null) file = fileNameOfPath(hit[0])
  }
  if (code !== '' || file !== '') {
    return [code, file].filter(part => part !== '').join(' · ')
  }

  const sanitized = pathFreeText(error.message ?? '').trim()
  return sanitized !== '' ? sanitized : '内部错误（详情见 Host 日志）'
}
