/**
 * dsh-limbs — HTTP 侧的共用判据：**同源校验**与令牌头。
 *
 * ── 为什么单开一个文件 ────────────────────────────────────────────────
 *
 * 2026-12-05 审计发现：`host.js` / `review-store.js` / `handoff-config.js` /
 * `handoff-closeout.js` / `handoff-create.js` **五处各写了一份 `isSameOrigin`**，
 * 而且其中一处（模块二）与前四处的行为**不一致**（它不放行 `dsh-app://app`）。
 * 同一件事五份实现，改一处漏四处是必然的；而且四份注释里写的「桌面端转发时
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
