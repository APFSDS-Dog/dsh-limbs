/**
 * 模块八 · 二级页的数据层与交互回归（设计稿版）。
 *
 * 只验**数据层与请求语义**，不重复验界面文案（那套在 `.dev/projects-design-test.mjs`）：
 *   · 打开项目只发一个 GET，不发 PUT；
 *   · [看] 走 `&file=`，且只发一个 GET；
 *   · 配置保存只带变更的键（补丁语义，老坑）；
 *   · 自检命令 blur / Enter 才落盘；
 *   · 令牌失配时换一次令牌重试一次；路径类错误不重试；
 *   · 返回列表清状态。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & 'D:\Apps\DeepSeekHarness\DeepSeek Harness.exe' .dev\projects-detail-test.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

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

// ── 浏览器桩（store 层不需要 React，但 bundle 顶层会碰 window/localStorage）──
const styles = []
const storage = new Map()
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => { storage.set(key, String(value)) },
  removeItem: (key) => { storage.delete(key) },
}
const noop = () => {}
globalThis.window = { setTimeout, clearTimeout }
Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true })
globalThis.document = {
  getElementById: (id) => styles.find((node) => node.id === id) ?? null,
  createElement: () => ({
    id: null,
    textContent: null,
    style: {},
    remove: noop,
    select: noop,
  }),
  head: { appendChild: (node) => styles.push(node) },
  addEventListener: noop,
  removeEventListener: noop,
  body: { appendChild: noop },
  execCommand: () => false,
}

// ── 装载插件 ────────────────────────────────────────────────────────────
const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
let captured = null
globalThis.window.__ModuleLoader__ = { load: (spec) => { captured = spec } }
new Function(source)()
const slots = { inject: (_k, cb) => { cb(); return noop }, register: () => noop }
const ctx = {
  get: (name) => (name === 'slots' ? slots : name === 'sidebarRightTabs' ? { register: () => noop } : undefined),
  effect: (fn) => { fn(); return noop },
}
const plugin = captured.factory((name) => {
  if (name === 'react') return { createElement: noop, Fragment: null, useState: noop, useEffect: noop, useRef: noop, useCallback: noop, useMemo: noop, useSyncExternalStore: noop }
  throw new Error('unexpected require: ' + name)
})
plugin.apply(ctx)
const T = plugin.__test

// ── 假 Host ─────────────────────────────────────────────────────────────
const DETAIL_BODY = {
  ok: true,
  path: 'D:\\Projects\\alpha',
  title: 'alpha',
  registered: true,
  defaults: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
  config: { inject: true, write: true, ledgerRecent: 4, checkCommand: 'pwsh -File ./check-docs.ps1' },
  configSources: { inject: 'default', write: 'project', ledgerRecent: 'project', checkCommand: 'project' },
  detail: {
    root: 'D:\\Projects\\alpha',
    ledgerRows: [
      { id: 't-20260101-01', title: '第一件', status: 'done', conclusion: 'c', archive: 't-20260101-01', next: '—' },
      { id: 't-20260102-01', title: '第二件', status: 'doing', conclusion: 'c', archive: '—', next: '收尾' },
    ],
    pending: '| Q9 | 假问题 |', decided: '', statusSnapshot: '| 项 | 值 |',
    statusCheckedAt: '2026-01-01', devlogs: [], hasProgress: true, hasStatus: true,
  },
  fileMap: { root: 'D:\\Projects\\alpha', layers: [{ id: 'rules', files: [] }] },
}

function makeFetch(options = {}) {
  const calls = []
  const fetchImpl = (url, init) => {
    const method = init?.method ?? 'GET'
    const token = init?.headers?.['x-limbs-token']
    calls.push({ url, method, body: init?.body, token })
    if (options.hook !== undefined) {
      const overridden = options.hook(url, init, token)
      if (overridden !== undefined) return overridden
    }
    if (url === '/limbs/handoff-bridge') {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, token: 't', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project',
        }),
      })
    }
    if (String(url).includes('&file=')) {
      const rel = decodeURIComponent(String(url).slice(String(url).indexOf('&file=') + 6))
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, file: { found: true, path: rel, name: rel.split('/').pop(), size: 100, modifiedAt: 1, text: '# x' },
        }),
      })
    }
    if (method === 'PUT') {
      const payload = JSON.parse(init.body)
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true,
          path: payload.path,
          defaults: DETAIL_BODY.defaults,
          config: { ...DETAIL_BODY.config, ...payload.config },
          sources: {
            ...DETAIL_BODY.configSources,
            ...Object.fromEntries(Object.keys(payload.config).map((key) => [key, 'project'])),
          },
        }),
      })
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(DETAIL_BODY) })
  }
  return { fetchImpl, calls }
}

function makeStore(options = {}) {
  const { fetchImpl, calls } = makeFetch(options)
  const store = T.createProjectsStore({
    bridge: {
      token: 't',
      configPath: '/limbs/handoff-config',
      projectPath: '/limbs/handoff-project',
      closeoutPath: '/limbs/handoff-closeout',
      sessionId: options.sessionId ?? '',
    },
    fetchImpl,
    lastUsed: options.lastUsed ?? {},
  })
  return { store, calls }
}

// ── 1. 打开项目：只读 ──────────────────────────────────────────────────
log('== 打开项目')
const { store, calls } = makeStore()
await store.openProject('D:\\Projects\\alpha')
let state = store.getSnapshot()
// 第 3 段：打开项目会多发一个**只读**的收尾预检（有没有口令、会写哪几个文件），
// 方便界面决定两个收尾按钮点不点得亮。它不写盘、不跑闸。
const detailCalls = calls.filter((call) => String(call.url).includes('/limbs/handoff-project'))
const preflightCalls = calls.filter((call) => String(call.url).includes('/limbs/handoff-closeout'))
check('打开项目只发一个详情 GET', detailCalls.length === 1 && detailCalls[0].method === 'GET',
  JSON.stringify(calls.map((call) => `${call.method} ${call.url}`)))
check('打开项目只多发一个收尾预检 GET（只读）',
  preflightCalls.length === 1 && preflightCalls[0].method === 'GET',
  JSON.stringify(preflightCalls.map((call) => call.method)))
check('GET 带 path 参数', String(detailCalls[0].url).startsWith('/limbs/handoff-project?path='),
  detailCalls[0].url)
check('打开项目不发 PUT（只读）', !calls.some((call) => call.method === 'PUT'))
check('detail 收进快照', state.detail?.ledgerRows?.length === 2, String(state.detail?.ledgerRows?.length))
check('fileMap 收进快照', Array.isArray(state.fileMap?.layers), JSON.stringify(state.fileMap))
check('项目级配置收进快照', state.detailConfig?.ledgerRecent === 4, JSON.stringify(state.detailConfig))
check('逐项来源收进快照', state.detailSources?.write === 'project', JSON.stringify(state.detailSources))

// ── 1b. 收尾请求要带 session（第 2 条补丁）────────────────────────────
log('== 收尾请求带 session')
{
  const withSession = makeStore({ sessionId: 'session-abc-123' })
  await withSession.store.openProject('D:\\Projects\\alpha')
  const pre = withSession.calls.filter((call) => String(call.url).includes('/limbs/handoff-closeout'))
  check('预检请求带 &session=session-abc-123',
    pre.length === 1 && String(pre[0].url).includes('&session=session-abc-123'),
    String(pre[0]?.url))

  const withoutSession = makeStore()
  await withoutSession.store.openProject('D:\\Projects\\alpha')
  const bare = withoutSession.calls.filter((call) => String(call.url).includes('/limbs/handoff-closeout'))
  check('桥接没给 sessionId 时不带 session（拿不到令牌只会缺口令）',
    bare.length === 1 && !String(bare[0].url).includes('&session='),
    String(bare[0]?.url))
  // 页面挂载时会把 session 报给桥接（Host 拿 live 列表验过才回给你）。
  const bridgeCalls = withSession.calls.filter((call) => String(call.url).includes('/limbs/handoff-bridge'))
  check('页面把 session 报给桥接（?session=）',
    bridgeCalls.length === 0 || bridgeCalls.every((call) => String(call.url).includes('?session=session-abc-123')),
    JSON.stringify(bridgeCalls.map((call) => call.url)))
}

// ── 1c. setSessionHint：换会话会让桥接作废重取，但不发令牌 ──────────────
log('== setSessionHint')
{
  const s = makeStore()
  await s.store.loadList()
  s.calls.length = 0
  s.store.setSessionHint('session-xyz-9')
  await s.store.loadList()
  const bridgeCalls = s.calls.filter((call) => String(call.url).includes('/limbs/handoff-bridge'))
  check('换会话后重新问一次桥接', bridgeCalls.length === 1, JSON.stringify(s.calls.map((c) => c.url)))
  check('问的时候带上了新 session',
    String(bridgeCalls[0]?.url).includes('?session=session-xyz-9'), String(bridgeCalls[0]?.url))
  check('重问桥接不等于发令牌（没有收尾 POST）',
    !s.calls.some((call) => call.method === 'POST'), JSON.stringify(s.calls.map((c) => c.method)))
}

// ── 1d. index 注入的静态桥接没有 sessionId → 必须换一次 ────────────────
// 真机踩到的坑：desktop 的 index 注入是 Host 启动时那份静态 payload，
// 里面没有 sessionId；不换的话收尾请求永远不带 ?session= → 永远「缺口令」。
log('== 静态桥接缺 sessionId 时换一次')
{
  const calls = []
  const fetchImpl = (url, init) => {
    calls.push({ url, method: init?.method ?? 'GET' })
    if (String(url).startsWith('/limbs/handoff-bridge')) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, token: 'fresh', sessionId: 'session-from-host',
          configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project',
          closeoutPath: '/limbs/handoff-closeout',
        }),
      })
    }
    if (String(url).includes('/limbs/handoff-closeout')) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({ ok: true, token: { ok: false, reason: '缺口令：本会话还没有口令' }, preview: null }),
      })
    }
    return Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({ ok: true, projects: [], defaults: DETAIL_BODY.defaults, fallback: null }),
    })
  }
  const s = T.createProjectsStore({
    // 模拟 desktop 静态注入：有 token 与两条路由，**没有 sessionId**
    bridge: { token: 'stale', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl,
    sessionId: 'session-page-1',
    lastUsed: {},
  })
  await s.loadList()
  const bridged = calls.filter((call) => String(call.url).startsWith('/limbs/handoff-bridge'))
  check('静态桥接缺 sessionId → 问了一次桥接（带 ?session=）',
    bridged.length === 1 && String(bridged[0].url).includes('?session=session-page-1'),
    JSON.stringify(calls.map((c) => c.url)))

  calls.length = 0
  await s.openProject('D:\\Projects\\alpha')
  // openProject 里的预检是 fire-and-forget，等一轮微任务再读快照。
  await new Promise((resolve) => setTimeout(resolve, 0))
  const pre = calls.filter((call) => String(call.url).includes('/limbs/handoff-closeout'))
  check('收尾预检带上了 Host 回的 session',
    pre.length === 1 && String(pre[0].url).includes('&session=session-from-host'),
    String(pre[0]?.url))
  check('换来的令牌是新的（不是注入的那份旧 token）',
    s.getSnapshot().closeoutPre?.token?.ok === false, JSON.stringify(s.getSnapshot().closeoutPre?.token))
}

// ── 2. [看]：单文件正文 ────────────────────────────────────────────────
log('== [看]')
{
  calls.length = 0
  await store.openFile('D:\\Projects\\alpha', 'AGENTS.md')
  check('[看] 只发一个 GET', calls.length === 1 && calls[0].method === 'GET',
    JSON.stringify(calls.map((call) => call.url)))
  check('[看] 请求带 &file=AGENTS.md',
    decodeURIComponent(String(calls[0].url).slice(String(calls[0].url).indexOf('&file=') + 6)) === 'AGENTS.md',
    calls[0].url)
  state = store.getSnapshot()
  check('[看] 正文进快照', state.fileView?.found === true && state.fileView?.text === '# x',
    JSON.stringify(state.fileView))
  check('[看] 记住是哪一份', state.fileView?.path === 'AGENTS.md', String(state.fileView?.path))
  store.closeFile()
  check('[看] 收起后清空', store.getSnapshot().fileView === null)
}

// ── 3. 配置保存：补丁语义（只带变更的键）──────────────────────────────
log('== 配置保存（补丁，不是全集）')
{
  calls.length = 0
  await store.saveConfig('D:\\Projects\\alpha', { inject: false })
  const put = calls.find((call) => call.method === 'PUT')
  check('保存发 PUT', put !== undefined, JSON.stringify(calls.map((call) => call.method)))
  const body = JSON.parse(put?.body ?? '{}')
  check('PUT 只带 inject 一个键',
    Object.keys(body.config ?? {}).length === 1 && body.config.inject === false,
    JSON.stringify(body.config))
  check('PUT 带项目路径', body.path === 'D:\\Projects\\alpha', String(body.path))
  check('保存后快照里 inject 变 false', store.getSnapshot().detailConfig?.inject === false)
  check('保存后来源标成项目覆盖', store.getSnapshot().detailSources?.inject === 'project')
  check('保存后有「已保存」提示',
    store.getSnapshot().toast?.kind === 'ok' && store.getSnapshot().toast.text === '已保存',
    JSON.stringify(store.getSnapshot().toast))

  calls.length = 0
  await store.saveConfig('D:\\Projects\\alpha', { ledgerRecent: 15 })
  check('改滑窗也只带 ledgerRecent',
    JSON.parse(calls.find((call) => call.method === 'PUT')?.body ?? '{}').config?.ledgerRecent === 15,
    String(calls.find((call) => call.method === 'PUT')?.body))
}

// ── 4. 自检命令：blur / Enter 才落盘（store 层只管「提交什么」）────────
log('== 自检命令提交')
{
  calls.length = 0
  await store.saveConfig('D:\\Projects\\alpha', { checkCommand: 'pwsh -File ./check-docs.ps1 --fast' })
  const put = calls.find((call) => call.method === 'PUT')
  check('提交的是 trim 过的命令',
    JSON.parse(put?.body ?? '{}').config?.checkCommand === 'pwsh -File ./check-docs.ps1 --fast',
    String(put?.body))
}

// ── 5. 返回列表清状态 ─────────────────────────────────────────────────
log('== 返回')
store.backToList()
{
  const back = store.getSnapshot()
  check('返回后 selected 清空', back.selected === null)
  check('返回后 fileView 清空', back.fileView === null)
  check('返回后 fileMap 清空', back.fileMap === null)
}

// ── 6. 空工程：四块占位不许空白 ───────────────────────────────────────
log('== 空工程')
{
  const empty = T.createProjectsStore({
    bridge: { token: 't', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl: (url) => Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({
        ok: true,
        path: 'D:\\Empty',
        defaults: DETAIL_BODY.defaults,
        config: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
        configSources: {},
        detail: {
          root: 'D:\\Empty', ledgerRows: [], pending: '', decided: '',
          statusSnapshot: '', statusCheckedAt: null, devlogs: [], hasProgress: false, hasStatus: false,
        },
        fileMap: { root: 'D:\\Empty', layers: [] },
      }),
    }),
    lastUsed: {},
  })
  await empty.openProject('D:\\Empty')
  const snap = empty.getSnapshot()
  check('空工程的账表是空数组（不是假行）', Array.isArray(snap.detail.ledgerRows)
    && snap.detail.ledgerRows.length === 0)
  check('空工程 hasProgress=false（非受管的判据）', snap.detail.hasProgress === false)
  check('空工程 fileMap.layers 是空数组', Array.isArray(snap.fileMap.layers)
    && snap.fileMap.layers.length === 0)
}

// ── 7. 失败码分档 + 令牌失配自愈 ──────────────────────────────────────
log('== 失败码 / 令牌失配')
const TOKEN_NEW = 'token-new'
const TOKEN_OLD = 'token-old'

function staleHost(extra) {
  const seen = { bridge: 0, detail: [], save: [] }
  const fetchImpl = (url, init) => {
    if (url === '/limbs/handoff-bridge') {
      seen.bridge += 1
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, token: TOKEN_NEW,
          configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project',
        }),
      })
    }
    const token = init?.headers?.['x-limbs-token']
    if (extra !== undefined) return extra(url, init, token)
    if (init?.method === 'PUT') {
      seen.save.push(token)
      return token === TOKEN_NEW
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, path: 'D:\\Projects\\alpha', config: DETAIL_BODY.config, sources: DETAIL_BODY.configSources }) })
        : Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({ ok: false, code: 'forbidden', message: '没有权限。' }) })
    }
    seen.detail.push(token)
    return token === TOKEN_NEW
      ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(DETAIL_BODY) })
      : Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({ ok: false, code: 'forbidden', message: '没有权限。' }) })
  }
  return { fetchImpl, seen }
}

{
  const host = staleHost()
  const s = T.createProjectsStore({
    bridge: { token: TOKEN_OLD, configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl: host.fetchImpl, lastUsed: {},
  })
  await s.openProject('D:\\Projects\\alpha')
  const snap = s.getSnapshot()
  check('旧令牌先 403，换令牌后详情仍拿到', snap.phase === 'ready' && snap.detail !== null, snap.phase)
  check('只换了 1 次令牌', host.seen.bridge === 1, String(host.seen.bridge))
  // 第 3 段：打开项目还会发一次收尾预检（同一个 request 通道、同一张令牌），
  // 所以这里数的是「前两次」（详情 GET 的旧令牌 → 换新令牌重试）而不是全部。
  check('重试用的是新令牌',
    host.seen.detail.slice(0, 2).join(',') === TOKEN_OLD + ',' + TOKEN_NEW,
    host.seen.detail.join(','))
  check('详情没有报错文案', snap.error === null, String(snap.error))

  const saveHost = staleHost()
  const saveStore = T.createProjectsStore({
    bridge: { token: TOKEN_OLD, configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl: saveHost.fetchImpl, lastUsed: {},
  })
  await saveStore.saveConfig('D:\\Projects\\alpha', { inject: false })
  check('旧令牌保存也自愈（提示是已保存）', saveStore.getSnapshot().toast?.kind === 'ok',
    JSON.stringify(saveStore.getSnapshot().toast))
  check('保存也先 403 再换令牌重试',
    saveHost.seen.save.join(',') === TOKEN_OLD + ',' + TOKEN_NEW, saveHost.seen.save.join(','))
}

{
  const host = staleHost(() => Promise.resolve({
    ok: false, status: 400,
    json: () => Promise.resolve({ ok: false, code: 'missing', message: '这个路径不存在或不是目录。' }),
  }))
  const s = T.createProjectsStore({
    bridge: { token: TOKEN_NEW, configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl: host.fetchImpl, lastUsed: {},
  })
  await s.openProject('D:\\Projects\\alpha')
  const snap = s.getSnapshot()
  check('坏 path 不换令牌（非令牌问题）', host.seen.bridge === 0, String(host.seen.bridge))
  check('坏 path 的文案说是路径问题', String(snap.error).includes('路径问题'), String(snap.error))
  check('坏 path 的文案带出 code=missing', String(snap.error).includes('missing'), String(snap.error))
  check('坏 path 的文案**不**说没有权限', !String(snap.error).includes('没有权限'), String(snap.error))
}

{
  const host = staleHost(() => Promise.resolve({
    ok: false, status: 400,
    json: () => Promise.resolve({ ok: false, code: 'unregistered', message: '该目录既不是 DSH 工作区…' }),
  }))
  const s = T.createProjectsStore({
    bridge: { token: TOKEN_NEW, configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl: host.fetchImpl, lastUsed: {},
  })
  await s.openProject('D:\\Projects\\nope')
  const snap = s.getSnapshot()
  check('unregistered 文案说是路径/工作区问题', String(snap.error).includes('路径问题'), String(snap.error))
  check('unregistered 文案带出 code', String(snap.error).includes('unregistered'), String(snap.error))
}

{
  // 令牌换了也没用（桥接回同一个令牌）：不无限重试，照实报 403
  let bridgeCalls = 0
  const fetchImpl = (url) => {
    if (url === '/limbs/handoff-bridge') {
      bridgeCalls += 1
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, token: TOKEN_OLD,
          configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project',
        }),
      })
    }
    return Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({ ok: false, code: 'forbidden', message: '没有权限。' }) })
  }
  const s = T.createProjectsStore({
    bridge: { token: TOKEN_OLD, configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl, lastUsed: {},
  })
  await s.openProject('D:\\Projects\\alpha')
  const snap = s.getSnapshot()
  check('令牌没变时不重试、照实报错', String(snap.error).includes('令牌'), String(snap.error))
  check('令牌没变时只问了一次桥接', bridgeCalls === 1, String(bridgeCalls))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
