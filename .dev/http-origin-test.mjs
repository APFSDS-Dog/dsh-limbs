/**
 * `/limbs/*` 的 HTTP 闸门回归：**同源判据 + 令牌判据**（2026-12-05 审计新增）。
 *
 * 为什么单开一份：这两道闸原本在五个文件里各写了一遍 `isSameOrigin`，其中
 * `host.js`（模块二）那一份还和另外四份**行为不一致**（不放行 `dsh-app://app`）。
 * 判据收拢到 `lib/http-origin.js` 之后，这份测试守三件事：
 *   ① 判据本身的每条分支（无 Origin / null / 桌面 origin / 同源 / 跨站 / 畸形）；
 *   ② **五个入口对同一组 origin 必须给同一个结论**（这才是收拢的意义）；
 *   ③ 跨站请求即使令牌正确也拒 —— 两道闸各管各的，互相不能替代。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\http-origin-test.mjs
 */
import { isSameOrigin, TOKEN_HEADER, tokenMatches, TRUSTED_APP_ORIGINS } from '../lib/http-origin.js'
import { serveModelSettings } from '../lib/host.js'
import { serveReviewBridge } from '../lib/review-store.js'
import { serveHandoffBridge } from '../lib/handoff-config.js'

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

const HOST_URL = 'http://127.0.0.1:51705/limbs/probe'
const reqWith = (origin, extra = {}) => {
  const headers = { ...extra }
  if (origin !== null) headers.origin = origin
  return new Request(HOST_URL, { headers })
}

// ═══════════════════════════════════════════════════════════════════════
log('== 1. 判据本身的每条分支')
// ═══════════════════════════════════════════════════════════════════════
{
  const cases = [
    [null, true, '没有 Origin（桌面端转发会删掉它 / 非浏览器客户端）'],
    ['null', true, 'Origin: null（沙箱 iframe）'],
    [TRUSTED_APP_ORIGINS[0], true, '桌面主窗口 origin'],
    ['http://127.0.0.1:51705', true, '浏览器同源'],
    ['http://127.0.0.1:51706', false, '同机不同端口'],
    ['https://evil.example', false, '外部站点'],
    ['not-a-url', false, '畸形 origin'],
    ['file:///', false, 'file 协议'],
  ]
  for (const [origin, want, label] of cases) {
    check(`${label} → ${want ? '放行' : '拒绝'}`, isSameOrigin(reqWith(origin)) === want,
      `origin=${JSON.stringify(origin)}`)
  }
}

// ═══════════════════════════════════════════════════════════════════════
log('== 2. 五个入口对同一组 origin 必须给同一个结论')
// ═══════════════════════════════════════════════════════════════════════
{
  // 统一用「令牌正确」的请求：差异只该来自 origin。
  const entries = [
    ['model-settings', (req) => serveModelSettings(req, { token: 'T', file: 'C:\\tmp\\audit-none.json' })],
    ['review-bridge', (req) => Promise.resolve(serveReviewBridge(req, { token: 'T' }))],
    ['handoff-bridge', (req) => Promise.resolve(serveHandoffBridge(req, { token: 'T', ctx: { get: () => undefined } }))],
  ]
  for (const [origin, wantReject] of [
    ['https://evil.example', true],
    [null, false],
    [TRUSTED_APP_ORIGINS[0], false],
    ['http://127.0.0.1:51705', false],
  ]) {
    const results = []
    for (const [name, run] of entries) {
      const req = new Request(HOST_URL, {
        method: 'GET',
        headers: { [TOKEN_HEADER]: 'T', ...(origin === null ? {} : { origin }) },
      })
      const res = await run(req)
      let body = {}
      try { body = await res.clone().json() } catch { body = {} }
      // 只认「因跨站被拒」这一种 403 —— 别的 403（缺令牌等）不算数。
      results.push({ name, crossOrigin: body.code === 'cross-origin' })
    }
    const consistent = results.every(item => item.crossOrigin === wantReject)
    check(`origin=${JSON.stringify(origin)} 时三个数据入口结论一致（${wantReject ? '全拒' : '全放行'}）`,
      consistent, JSON.stringify(results))
  }
}

// ═══════════════════════════════════════════════════════════════════════
log('== 3. 令牌判据')
// ═══════════════════════════════════════════════════════════════════════
{
  check('令牌正确 → 通过',
    tokenMatches(reqWith(null, { [TOKEN_HEADER]: 'abc' }), { token: 'abc' }))
  check('令牌错误 → 拒',
    !tokenMatches(reqWith(null, { [TOKEN_HEADER]: 'zzz' }), { token: 'abc' }))
  check('没有令牌头 → 拒', !tokenMatches(reqWith(null), { token: 'abc' }))
  check('服务端 token 为空串 → 一律拒（fail-safe）',
    !tokenMatches(reqWith(null, { [TOKEN_HEADER]: '' }), { token: '' }))
}

// ═══════════════════════════════════════════════════════════════════════
log('== 4. 两道闸各管各的，互相不能替代')
// ═══════════════════════════════════════════════════════════════════════
{
  // 跨站 + 令牌正确：挡住它的是同源闸，不是令牌闸。
  const evil = reqWith('https://evil.example', { [TOKEN_HEADER]: 'T' })
  const byOrigin = serveReviewBridge(evil, { token: 'T' })
  check('跨站 + 正确令牌 → 仍 403（同源闸生效）',
    byOrigin.status === 403, String(byOrigin.status))

  // 同源 + 令牌错误：挡住它的是令牌闸。
  // ⚠️ 必须用**数据接口**验，不能用 `*-bridge` —— 那两条的设计就是「不发令牌，
  // 只把令牌发给页面」，它们本来就不校验令牌头（否则页面永远拿不到第一张）。
  const wrongToken = reqWith('http://127.0.0.1:51705', { [TOKEN_HEADER]: 'WRONG' })
  const byToken = await serveModelSettings(wrongToken, {
    token: 'T', file: 'C:\\tmp\\audit-none.json',
  })
  check('同源 + 错令牌 → 数据接口 403（令牌闸生效）',
    byToken.status === 403, String(byToken.status))
}

// ═══════════════════════════════════════════════════════════════════════
log('== 5. 判据不再散落在各路由文件里（单源）')
// ═══════════════════════════════════════════════════════════════════════
{
  const { readFileSync, readdirSync } = await import('node:fs')
  const { dirname, join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const here = dirname(fileURLToPath(import.meta.url))
  const libDir = join(here, '..', 'lib')
  const offenders = []
  for (const name of readdirSync(libDir)) {
    if (!name.endsWith('.js') || name === 'http-origin.js') continue
    const source = readFileSync(join(libDir, name), 'utf8')
    if (/function\s+isSameOrigin\s*\(/.test(source)) offenders.push(name)
    if (/const\s+TRUSTED_APP_ORIGINS\s*=/.test(source)) offenders.push(`${name}(TRUSTED_APP_ORIGINS)`)
  }
  check('除 http-origin.js 外没有第二份 isSameOrigin / TRUSTED_APP_ORIGINS',
    offenders.length === 0, JSON.stringify(offenders))
}

// ═══════════════════════════════════════════════════════════════════════
log('== 6. 插件规则路径只有一处字面量（单一数据源）')
// ═══════════════════════════════════════════════════════════════════════
// 2026-12-05 审计：`handoff-config.js` 曾自带一份 `LIMBS_RULES_REL = '.dsh/limbs-rules.md'`，
// 与 `handoff.js` 的 `LIMBS_RULES_PATH` 是同一路径的第二份字面量，违反
// ARCHITECTURE §二「别处不许再写死这个路径字面量」。已改成 import，这条断言守住它。
//
// 判据必须**先剥注释**再找：这两个文件里有大段注释在讲这个路径（含本例的来龙去脉），
// 直接全文正则匹配会把注释当成违规（本文件第 5 段就踩过同类假红的味道）。
{
  const { readFileSync, readdirSync } = await import('node:fs')
  const { dirname, join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const here = dirname(fileURLToPath(import.meta.url))
  const libDir = join(here, '..', 'lib')

  /** 粗剥注释：块注释 + 行注释。够用——只用来判「代码里还有没有这个字面量」。 */
  const stripComments = (src) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1')

  const offenders = []
  for (const name of readdirSync(libDir)) {
    if (!name.endsWith('.js')) continue
    if (name === 'handoff.js') continue // 唯一真源在这里
    const code = stripComments(readFileSync(join(libDir, name), 'utf8'))
    if (/['"`]\.dsh\/limbs-rules\.md['"`]/.test(code)) offenders.push(name)
  }
  check('除 handoff.js 外没有第二份 ".dsh/limbs-rules.md" 字面量',
    offenders.length === 0, JSON.stringify(offenders))

  // 真源本身必须还在，且被 handoff-config.js 真的 import 了（不是又抄一份）
  const { LIMBS_RULES_PATH } = await import('../lib/handoff.js')
  check('真源 LIMBS_RULES_PATH 的值没被改坏',
    LIMBS_RULES_PATH === '.dsh/limbs-rules.md', String(LIMBS_RULES_PATH))
  const cfgCode = stripComments(readFileSync(join(libDir, 'handoff-config.js'), 'utf8'))
  check('handoff-config.js 从 handoff.js 引入 LIMBS_RULES_PATH（而非自写）',
    /\bLIMBS_RULES_PATH\b/.test(cfgCode), '')
}

// ═══════════════════════════════════════════════════════════════════════
log('== 7. 读请求体超限 → 413（不许冒成 500）')
// ═══════════════════════════════════════════════════════════════════════
// 2026-12-12 加固：三个 nodeHandler 原来各写一份 readRequestBody，超限时
// `request.destroy()` + reject → 兜底 catch 回 500。destroy 还会拆掉 socket，
// 客户端连 413 都收不到（实测只剩 TypeError: fetch failed）。现共用一份实现，
// 超限只 reject 一个可识别错误，连接继续读完再回 413。
{
  const http = await import('node:http')
  const { readNodeRequestBody, isBodyTooLarge } = await import('../lib/http-origin.js')
  const server = http.createServer((req, res) => {
    readNodeRequestBody(req, 32)
      .then((text) => { res.writeHead(200); res.end(text) })
      .catch((error) => {
        res.writeHead(isBodyTooLarge(error) ? 413 : 500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, code: 'body', message: String(error?.message ?? '') }))
      })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = server.address().port
  try {
    const small = await fetch(`http://127.0.0.1:${port}/`, { method: 'PUT', body: 'hello' })
    check('小请求体照常读出', small.status === 200 && (await small.text()) === 'hello', String(small.status))
    const big = await fetch(`http://127.0.0.1:${port}/`, { method: 'PUT', body: 'x'.repeat(5000) })
    const bigBody = await big.json().catch(() => ({}))
    check('超限 → 413（不是 500）', big.status === 413, String(big.status))
    check('413 带可读原因（体过大）', String(bigBody.message ?? '').includes('体过大'), JSON.stringify(bigBody))
  } finally {
    await new Promise((resolve) => { server.close(resolve) })
  }
}

// ═══════════════════════════════════════════════════════════════════════
log('== 8. 对外错误不带绝对路径（Host 日志留全量）')
// ═══════════════════════════════════════════════════════════════════════
{
  const { publicErrorText, pathFreeText } = await import('../lib/http-origin.js')
  const errnoError = Object.assign(
    new Error("EACCES: permission denied, open 'C:\\Users\\someone\\proj\\.dsh\\handoff.yaml'"),
    { code: 'EACCES', path: 'C:\\Users\\someone\\proj\\.dsh\\handoff.yaml' },
  )
  const text = publicErrorText(errnoError)
  check('对外错误 = errno code + 文件名', text === 'EACCES · handoff.yaml', text)
  check('对外错误不含盘符 / 用户名', !/[A-Za-z]:[\\/]/.test(text) && !text.includes('Users'), text)
  const stripped = pathFreeText('写不进 C:\\Users\\someone\\proj\\PROJECT_STATUS.md（EACCES）')
  check('脱敏保留文件名与原因', stripped.includes('PROJECT_STATUS.md') && stripped.includes('EACCES'),
    stripped)
}

// ═══════════════════════════════════════════════════════════════════════
log('')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
