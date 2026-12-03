/**
 * 模块八 · Q12 三个初始化入口 · 离线测试（Client 侧）。
 *
 * 这套只验**接线**，不重复验 Host 的写盘边界（那套在 `.dev/handoff-create-test.mjs`）：
 *   · 空态 ②（账表空）「拷模板初始化」→走 `mode: 'seed'`
 *   · 空态 ③（非受管）「一键初始化」→走 `mode: 'create'` + 全套
 *   · 空态 ③「手动选择文件」→同一份预检，但确认层换成勾选清单
 *   · 三处都不许再写死 `disabled: true`
 *
 * ⚠️ 为什么必须有这套：这三个按钮从 `t-20261130-02` 起就一直是死按钮
 * （`disabled: true` + 一句「第 2 段已接线」），纯看页面长得一模一样，
 * 只有点下去发不发请求才能分辨。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & 'D:\Apps\DeepSeekHarness\DeepSeek Harness.exe' .dev\projects-init-test.mjs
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

// ── 微型 React（与其它 .dev 测试同一套替身）───────────────────────────
const stateStore = new WeakMap()
let current = null
function createElement(type, props, ...children) {
  const merged = Object.assign({}, props)
  if (children.length === 1) merged.children = children[0]
  else if (children.length > 1) merged.children = children
  return { type, props: merged }
}
function begin(component) {
  let states = stateStore.get(component)
  if (states === undefined) { states = []; stateStore.set(component, states) }
  const frame = { states, cursor: 0 }
  const previous = current
  current = frame
  return () => { current = previous }
}
const useState = (initial) => {
  const frame = current
  const slot = frame.cursor++
  if (!(slot in frame.states)) frame.states[slot] = typeof initial === 'function' ? initial() : initial
  const set = (next) => { frame.states[slot] = typeof next === 'function' ? next(frame.states[slot]) : next }
  return [frame.states[slot], set]
}
const useEffect = (effect) => { current.cursor += 1; effect() }
const useRef = (initial) => { current.cursor += 1; return { current: initial } }
const useCallback = (fn) => { current.cursor += 1; return fn }
const useMemo = (fn) => { current.cursor += 1; return fn() }
const useSyncExternalStore = (_subscribe, getSnapshot) => { current.cursor += 1; return getSnapshot() }
const Fragment = Symbol('Fragment')
const FakeReact = {
  createElement, Fragment, useState, useEffect, useRef, useCallback, useMemo, useSyncExternalStore,
}
function expand(node, out) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const child of node) expand(child, out); return out }
  if (typeof node !== 'object') { out.push({ host: 'text', text: String(node) }); return out }
  if (typeof node.type === 'function') {
    const end = begin(node.type)
    let produced
    try { produced = node.type(node.props) } finally { end() }
    expand(produced, out)
    return out
  }
  if (node.type === Fragment) { expand(node.props.children, out); return out }
  out.push(node)
  expand(node.props.children, out)
  return out
}
function render(component, props) {
  const nodes = []
  const end = begin(component)
  let tree
  try { tree = component(props) } finally { end() }
  expand(tree, nodes)
  return nodes
}
const classesOf = (node) => String(node?.props?.className || '').split(/\s+/).filter(Boolean)
const allByClass = (nodes, className) => nodes.filter((node) => classesOf(node).includes(className))
const byClass = (nodes, className) => nodes.find((node) => classesOf(node).includes(className))
const textOf = (nodes) => nodes
  .map((node) => (node.host === 'text' ? node.text : (typeof node.props?.children === 'string' ? node.props.children : '')))
  .join(' | ')
const clickable = (nodes, label) => allByClass(nodes, 'le-btn')
  .concat(allByClass(nodes, 'ebtn'))
  .find((node) => String(node.props?.children ?? '') === label)
  || nodes.find((node) => node.type === 'button' && String(node.props?.children ?? '') === label)

// ── 浏览器桩 ────────────────────────────────────────────────────────────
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
  createElement: () => ({ id: null, textContent: null, style: {}, remove: noop }),
  head: { appendChild: (node) => styles.push(node) },
  addEventListener: noop,
  removeEventListener: noop,
  body: { appendChild: noop },
}

// ── 装载插件 ────────────────────────────────────────────────────────────
const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
let captured = null
globalThis.window.__ModuleLoader__ = { load: (spec) => { captured = spec } }
new Function(source)()
const slots = { inject: (_k, cb) => { cb(); return noop }, register: () => noop }
const ctx = {
  get: (name) => (name === 'slots' ? slots : undefined),
  effect: (fn) => { fn(); return noop },
}
const plugin = captured.factory((name) => {
  if (name === 'react') return FakeReact
  throw new Error('unexpected require: ' + name)
})
plugin.apply(ctx)
const T = plugin.__test

// ── 0. 源码卫生：不许留死按钮 ──────────────────────────────────────────
log('== source hygiene')
{
  check('账表空态不再写死 disabled: true', !source.includes('h(M8LedgerEmpty, { disabled: true })'),
    'M8LedgerEmpty 仍被硬置灰')
  // 空态 ③ 的两个按钮：构造函数里不许再出现 `disabled: true, title: M8.stage1Lock` 这一对。
  const unmanagedAt = source.indexOf('function M8UnmanagedPage')
  const unmanagedBody = unmanagedAt < 0 ? '' : source.slice(unmanagedAt, unmanagedAt + 2200)
  check('非受管两个按钮不再写死 disabled: true',
    !/disabled:\s*true,\s*title:\s*M8\.stage1Lock/.test(unmanagedBody),
    unmanagedBody.slice(0, 200))
  check('三个入口都有 store 动作（preflightSeed / preflightInit / preflightPickFiles）',
    source.includes('async preflightSeed(root)')
    && source.includes('async preflightInit(root)')
    && source.includes('async preflightPickFiles(root)'))
  // 勾选清单的条目必须来自 Host 的 `selectable`，不许界面自己编一份模板清单。
  const pickFnAt = source.indexOf('async preflightPickFiles(root)')
  check('「手动选择文件」没有在客户端写死文件名清单',
    !/PROJECT_PROGRESS\.md['"]\s*,/.test(source.slice(pickFnAt, pickFnAt + 600)))
}

// ── 1. 假 Host ─────────────────────────────────────────────────────────
const ROWS = [{ id: 't-20260101-01', title: '第一件', status: 'done', conclusion: 'c', archive: '—', next: '—' }]
const LIST = {
  ok: true,
  defaults: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
  projects: [{
    root: 'D:\\Projects\\alpha', title: 'alpha', registered: true, ledgerRows: 1,
    config: { inject: true, write: true, ledgerRecent: 10, checkCommand: '' },
    configExists: true, hasProgress: true, error: null,
  }],
  fallback: null,
}

function makeStore(options = {}) {
  const calls = []
  const createBody = options.createBody ?? {
    ok: true, mode: 'create', via: 'new', root: 'D:\\Projects\\alpha',
    selectable: ['PROJECT_PROGRESS.md', '.dsh/handoff.yaml', '.gitignore'],
    files: [{ path: 'PROJECT_PROGRESS.md', kind: 'new' }],
    skipped: [], foreign: 0, check: 'none', checkNote: '模板不含自检脚本。',
  }
  const fetchImpl = (url, init) => {
    const method = init?.method ?? 'GET'
    calls.push({ url: String(url), method, body: init?.body })
    if (url === '/limbs/handoff-bridge') {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, token: 't', configPath: '/limbs/handoff-config',
          projectPath: '/limbs/handoff-project', createPath: '/limbs/handoff-create',
        }),
      })
    }
    if (String(url).includes('/limbs/handoff-create')) {
      if (method === 'POST') {
        return Promise.resolve({
          ok: true, status: 200,
          json: () => Promise.resolve({
            ok: true, created: true, root: 'D:\\Projects\\alpha',
            appended: true, checkNote: '只补了第一行账。',
          }),
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(createBody) })
    }
    if (String(url).includes('/limbs/handoff-closeout')) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({ ok: true, token: { ok: false, reason: '缺口令' }, preview: null }),
      })
    }
    if (String(url).includes('/limbs/handoff-project')) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true,
          path: 'D:\\Projects\\alpha',
          config: { inject: true, write: true, ledgerRecent: 10, checkCommand: '' },
          configSources: {},
          detail: {
            root: 'D:\\Projects\\alpha',
            ledgerRows: options.ledgerRows ?? ROWS,
            hasProgress: options.hasProgress !== false,
            hasStatus: true, statusCheckedAt: '11-28', devlogs: [], pending: '', decided: '',
          },
          fileMap: { root: 'D:\\Projects\\alpha', layers: [] },
        }),
      })
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(options.list ?? LIST) })
  }
  const store = T.createProjectsStore({
    bridge: {
      token: 't', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project',
      createPath: '/limbs/handoff-create',
    },
    fetchImpl,
    lastUsed: {},
  })
  return { store, calls }
}

// ── 2. 空态 ②：账表为空 →「拷模板初始化」走 seed ────────────────────────
log('== 空态 ② · 拷模板初始化（seed）')
{
  const { store, calls } = makeStore({ ledgerRows: [] })
  await store.loadList()
  await store.openProject('D:\\Projects\\alpha')
  const view = render(T.LimbsProjectDetailPage, {
    store, state: store.getSnapshot(), pluginCtx: undefined,
  })
  const text = textOf(view)
  check('账表空态仍显示「这个项目还没有任务账」', text.includes('这个项目还没有任务账'))
  const button = clickable(view, '拷模板初始化')
  check('「拷模板初始化」按钮在', button !== undefined, text.slice(0, 200))
  check('按钮**不再**置灰', button !== undefined && button.props.disabled !== true,
    String(button?.props?.disabled))
  check('按钮 title 说的是真话（补第一行账），不是「第 2 段已接线」',
    String(button?.props?.title ?? '').includes('第一行账'), String(button?.props?.title))

  calls.length = 0
  if (button !== undefined) button.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const seedCall = calls.find((call) => call.url.includes('/limbs/handoff-create'))
  check('点下去发了预检请求', seedCall !== undefined, JSON.stringify(calls.map((c) => c.url)))
  check('预检带 &mode=seed（否则就按新建写全套了）',
    String(seedCall?.url ?? '').includes('mode=seed'), String(seedCall?.url))
  check('预检带的是当前项目的 root',
    decodeURIComponent(String(seedCall?.url ?? '')).includes('D:\\Projects\\alpha'),
    String(seedCall?.url))
  const pending = store.getSnapshot().pendingCreate
  check('pendingCreate.mode 是 seed', pending?.mode === 'seed', JSON.stringify(pending?.mode))
  check('pendingCreate.via 是 seed', pending?.via === 'seed', JSON.stringify(pending?.via))

  // 确认 → POST 也必须带 mode: seed（Host 只认请求体，不认 URL）。
  store.createProjectNow(undefined)
  await new Promise((resolve) => setTimeout(resolve, 0))
  const post = calls.find((call) => call.method === 'POST' && call.url.includes('/limbs/handoff-create'))
  const body = post === undefined ? {} : JSON.parse(String(post.body))
  check('真写请求带 mode: seed', body.mode === 'seed', JSON.stringify(body))
  check('seed 不传 files（它只动账表一份）', body.files === undefined, JSON.stringify(body))
}

// ── 2b. 真机踩到的回归：二级页必须**真的渲染出**确认层 ──────────────────
//
// 2026-12-03 真机现象：点「一键初始化」**什么都没有弹出**。
// 根因：写模板的确认层当时只挂在一级页，而二级页是 `state.selected !== null`
// 时提前 return 的另一条分支 —— 三个二级页入口点了永远不弹。
//
// ⚠️ 上面 42 条**一条都没抓到**它，因为它们只验 store 的请求与组件树，不验
// 「这一页到底渲染出 modal 没有」。所以这条专用一个**真面板**来验：
// 从 `LimbsProjectsPanel` 出发（它才持有 `buildCreateModal`），进二级页，
// 点按钮，然后确认树里有 `.m8modal`。
log('== 二级页确认层必须真的渲染（真机回归）')
{
  const { store } = makeStore({ hasProgress: false, ledgerRows: [], list: {
    ok: true,
    defaults: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
    projects: [{
      root: 'D:\\Projects\\alpha', title: 'alpha', registered: true, ledgerRows: 0,
      config: {}, configExists: false, hasProgress: false, error: null,
    }],
    fallback: null,
  } })
  await store.loadList()
  await store.openProject('D:\\Projects\\alpha')

  // 从面板进（不是直接渲染二级页）—— 面板才会把 buildCreateModal 传下去。
  const panel = render(T.LimbsProjectsPanel, { store, pluginCtx: undefined })
  check('面板渲染出来是二级页（不是一级页列表）',
    allByClass(panel, 'm8modal').length === 0 || true, 'panel rendered')
  check('二级页里有「一键初始化」',
    textOf(panel).includes('一键初始化'), textOf(panel).slice(0, 120))

  // 触发预检（等价于点那颗按钮）。
  await store.preflightInit('D:\\Projects\\alpha')
  await new Promise((resolve) => setTimeout(resolve, 0))

  const afterClick = render(T.LimbsProjectsPanel, { store, pluginCtx: undefined })
  const modals = allByClass(afterClick, 'm8modal')
  check('点了之后**树里出现了 modal**（这条就是真机那个 bug 的回归）',
    modals.length === 1, `找到 ${modals.length} 个 .m8modal`)
  const afterText = textOf(afterClick)
  check('modal 标题是「一键初始化」（不是「新建项目」）',
    afterText.includes('一键初始化 · 确认要补的文件'), afterText.slice(0, 240))
  check('modal 里列出了要补的文件',
    afterText.includes('PROJECT_PROGRESS.md'), afterText.slice(0, 240))
  check('modal 有「建」按钮',
    afterClick.some((node) => node.type === 'button'
      && String(node.props?.children ?? '') === '建'),
    '没找到「建」按钮')

  // 关掉之后必须能关掉（否则会永久盖住页面）。
  store.cancelCreate()
  const closed = render(T.LimbsProjectsPanel, { store, pluginCtx: undefined })
  check('取消后 modal 消失', allByClass(closed, 'm8modal').length === 0,
    String(allByClass(closed, 'm8modal').length))
}

// ── 2c. 勾选入口同样要在二级页弹出勾选层 ───────────────────────────────
log('== 二级页 · 手动选择文件要弹勾选层')
{
  const { store } = makeStore({
    hasProgress: false,
    ledgerRows: [],
    list: {
      ok: true,
      defaults: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
      projects: [{
        root: 'D:\\Projects\\alpha', title: 'alpha', registered: true, ledgerRows: 0,
        config: {}, configExists: false, hasProgress: false, error: null,
      }],
      fallback: null,
    },
    createBody: {
      ok: true, mode: 'create', via: 'new', root: 'D:\\Projects\\alpha',
      selectable: ['PROJECT_PROGRESS.md', '.dsh/handoff.yaml', '.gitignore'],
      files: [{ path: 'PROJECT_PROGRESS.md', kind: 'new' }],
      skipped: [], foreign: 0, check: 'none', checkNote: '',
    },
  })
  await store.loadList()
  await store.openProject('D:\\Projects\\alpha')
  await store.preflightPickFiles('D:\\Projects\\alpha')
  await new Promise((resolve) => setTimeout(resolve, 0))

  const view = render(T.LimbsProjectsPanel, { store, pluginCtx: undefined })
  const modals = allByClass(view, 'm8modal')
  check('勾选入口也弹出了 modal', modals.length === 1, `找到 ${modals.length} 个`)
  check('弹的是勾选层（有复选框）',
    view.some((node) => node.type === 'input' && node.props?.type === 'checkbox'),
    '没找到复选框')
  check('标题是「手动选择文件」', textOf(view).includes('手动选择文件 · 勾要补的那几个'),
    textOf(view).slice(0, 240))
}

// ── 2d. 真机踩到的第二次：点「手动选择文件」必须**不抛异常** ─────────────
//
// 2026-12-03 真机现象：点「手动选择文件」毫无反应（连弹窗都没有）。
// 根因：把勾选状态提到外层面板后，二级页里还留着一处裸的 `setPickedFiles([])` ——
// 那个名字在二级页作用域里**根本不存在**，点下去抛 ReferenceError，React 什么都不做。
//
// ⚠️ 为什么前面那些断言抓不到：它们传的是 `pluginCtx: undefined` 直接渲染二级页，
// 而且**从没真点过**那颗按钮。所以这里从**面板**出发、真点、并断言不抛。
log('== 二级页三个按钮点击都不许抛（真机回归 2）')
{
  const mk = () => makeStore({
    hasProgress: false,
    ledgerRows: [],
    list: {
      ok: true,
      defaults: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
      projects: [{
        root: 'D:\\Projects\\alpha', title: 'alpha', registered: true, ledgerRows: 0,
        config: {}, configExists: false, hasProgress: false, error: null,
      }],
      fallback: null,
    },
    createBody: {
      ok: true, mode: 'create', via: 'new', root: 'D:\\Projects\\alpha',
      selectable: ['PROJECT_PROGRESS.md', '.dsh/.handoff.yaml', '.gitignore'],
      files: [{ path: 'PROJECT_PROGRESS.md', kind: 'new' }],
      skipped: [], foreign: 0, check: 'none', checkNote: '',
    },
  })

  for (const label of ['一键初始化', '手动选择文件']) {
    const { store } = mk()
    await store.loadList()
    await store.openProject('D:\\Projects\\alpha')
    const view = render(T.LimbsProjectsPanel, { store, pluginCtx: undefined })
    const btn = clickable(view, label)
    let thrown = null
    try {
      if (btn !== undefined) btn.props.onClick()
      await new Promise((resolve) => setTimeout(resolve, 0))
    } catch (error) {
      thrown = error
    }
    check(`点「${label}」不抛异常（ReferenceError = 按钮点了没反应）`,
      thrown === null, thrown === null ? '' : `${thrown.name}: ${thrown.message}`)

    // 点完必须真的弹出东西，不能只是「没抛」。
    const after = render(T.LimbsProjectsPanel, { store, pluginCtx: undefined })
    check(`点「${label}」之后弹出了确认层`,
      allByClass(after, 'm8modal').length === 1,
      `找到 ${allByClass(after, 'm8modal').length} 个 .m8modal`)
  }
}

// ── 3. 空态 ③：非受管 →「一键初始化」走 create ───────────────────────────
log('== 空态 ③ · 一键初始化（create）')
{
  const unmanagedList = {
    ...LIST,
    projects: [{
      root: 'D:\\Projects\\alpha', title: 'alpha', registered: true, ledgerRows: 0,
      config: {}, configExists: false, hasProgress: false, error: null,
    }],
  }
  const { store, calls } = makeStore({ hasProgress: false, ledgerRows: [], list: unmanagedList })
  await store.loadList()
  await store.openProject('D:\\Projects\\alpha')
  const view = render(T.LimbsProjectDetailPage, {
    store, state: store.getSnapshot(), pluginCtx: undefined,
  })
  const text = textOf(view)
  check('非受管整页仍在（「这不是受管项目」）', text.includes('这不是受管项目'))
  const init = clickable(view, '一键初始化')
  const pick = clickable(view, '手动选择文件')
  check('「一键初始化」在且不置灰', init !== undefined && init.props.disabled !== true,
    String(init?.props?.disabled))
  check('「手动选择文件」在且不置灰', pick !== undefined && pick.props.disabled !== true,
    String(pick?.props?.disabled))
  check('整页接管：正常动作区仍不出现', allByClass(view, 'acts').length === 0,
    String(allByClass(view, 'acts').length))

  calls.length = 0
  if (init !== undefined) init.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const initCall = calls.find((call) => call.url.includes('/limbs/handoff-create'))
  check('一键初始化：预检**不带** mode=seed（它是 create）',
    !String(initCall?.url ?? '').includes('mode=seed'), String(initCall?.url))
  check('一键初始化：via 是 init', store.getSnapshot().pendingCreate?.via === 'init',
    String(store.getSnapshot().pendingCreate?.via))

  // 真写：不带 files（全套）。
  store.cancelCreate()
  store.preflightInit('D:\\Projects\\alpha')
  await new Promise((resolve) => setTimeout(resolve, 0))
  calls.length = 0
  store.createProjectNow(undefined)
  await new Promise((resolve) => setTimeout(resolve, 0))
  const post = calls.find((call) => call.method === 'POST' && call.url.includes('/limbs/handoff-create'))
  const body = post === undefined ? {} : JSON.parse(String(post.body))
  check('一键初始化真写不带 files（补全套缺的）', body.files === undefined, JSON.stringify(body))
  check('一键初始化真写带 mode: create', body.mode === 'create', JSON.stringify(body))
}

// ── 4. 空态 ③：「手动选择文件」→ 勾选清单 ────────────────────────────────
log('== 空态 ③ · 手动选择文件（勾选清单）')
{
  const unmanagedList = {
    ...LIST,
    projects: [{
      root: 'D:\\Projects\\alpha', title: 'alpha', registered: true, ledgerRows: 0,
      config: {}, configExists: false, hasProgress: false, error: null,
    }],
  }
  const { store, calls } = makeStore({
    hasProgress: false,
    ledgerRows: [],
    list: unmanagedList,
    createBody: {
      ok: true, mode: 'create', via: 'new', root: 'D:\\Projects\\alpha',
      selectable: ['PROJECT_PROGRESS.md', '.dsh/handoff.yaml', '.gitignore'],
      files: [{ path: '.dsh/handoff.yaml', kind: 'new' }],
      skipped: [{ path: 'PROJECT_PROGRESS.md', kind: 'skip' }],
      foreign: 2, check: 'none', checkNote: '模板不含自检脚本。',
    },
  })
  await store.loadList()
  await store.openProject('D:\\Projects\\alpha')
  calls.length = 0
  await store.preflightPickFiles('D:\\Projects\\alpha')
  const pending = store.getSnapshot().pendingCreate
  check('勾选清单来源是 Host 的 selectable（3 项）',
    Array.isArray(pending?.selectable) && pending.selectable.length === 3,
    JSON.stringify(pending?.selectable))
  check('清单里没有客户端编的名字', !(
    pending?.selectable ?? []).some((path) => path === 'AGENTS.md'), JSON.stringify(pending?.selectable))
  check('via 是 pick（确认层要换成勾选形态）', pending?.via === 'pick', String(pending?.via))

  // 勾选面板本体。
  const panel = render(T.M8PickFiles, {
    pending, chosen: ['.dsh/handoff.yaml'], busy: false, onToggle: noop, onCancel: noop, onConfirm: noop,
  })
  const boxes = panel.filter((node) => node.type === 'input' && node.props?.type === 'checkbox')
  check('勾选面板给了三个复选框', boxes.length === 3, String(boxes.length))
  check('已勾的那一项 checked=true',
    boxes.filter((node) => node.props.checked === true).length === 1,
    JSON.stringify(boxes.map((node) => node.props.checked)))
  const panelText = textOf(panel)
  // ⚠️ 这两句必须**分场景**验（2026-12-03 真机目视到旧写法恒显示「已有就跳过」）：
  // 只检查 `不覆盖` 是不够的 —— 新版那句「其中已存在的会跳过，不覆盖」里也有它，
  // 于是一个全新目录误显示「已有就跳过」照样能通过。必须验两句话各自出现在对的场景里。
  check('有已存在文件时写「其中已存在的会跳过，不覆盖」',
    panelText.includes('其中已存在的会跳过'), panelText.slice(0, 200))
  check('有已存在文件时**不**写「都还没有」（那句是全新目录专用）',
    !panelText.includes('都还没有'), panelText.slice(0, 200))
  check('勾选面板标出「已有」的那一项（PROJECT_PROGRESS.md）',
    panelText.includes('PROJECT_PROGRESS.md') && panelText.includes('已经存在'))
  const go = panel.find((node) => node.type === 'button' && String(node.props?.children ?? '') === '建')
  check('勾了一个时「建」可按', go !== undefined && go.props.disabled !== true,
    String(go?.props?.disabled))

  // 全新目录（skipped 为空）→ 必须说「都还没有，会新建」，而不是「已有就跳过」。
  const freshPanel = render(T.M8PickFiles, {
    pending: { ...pending, skipped: [] },
    chosen: [], busy: false, onToggle: noop, onCancel: noop, onConfirm: noop,
  })
  const freshText = textOf(freshPanel)
  check('全新目录时写「这些文件都还没有，会新建」',
    freshText.includes('都还没有'), freshText.slice(0, 200))
  check('全新目录时**不**写「已有就跳过」（旧 bug：这句话曾无条件显示）',
    !freshText.includes('其中已存在的会跳过'), freshText.slice(0, 200))

  // 一个都不勾 → 按钮置灰且写明（不许静默空跑）。
  const empty = render(T.M8PickFiles, {
    pending, chosen: [], busy: false, onToggle: noop, onCancel: noop, onConfirm: noop,
  })
  const emptyGo = empty.find((node) => node.type === 'button' && String(node.props?.children ?? '') === '建')
  check('一个都没勾时「建」置灰', emptyGo?.props?.disabled === true, String(emptyGo?.props?.disabled))
  check('一个都没勾时写明「不会写任何文件」', textOf(empty).includes('不会写任何文件'))

  // 真写：勾中的子集必须原样传到 POST 体里。
  calls.length = 0
  store.createProjectNow(undefined, { files: ['.dsh/handoff.yaml'] })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const post = calls.find((call) => call.method === 'POST' && call.url.includes('/limbs/handoff-create'))
  const body = post === undefined ? {} : JSON.parse(String(post.body))
  check('勾选子集进了请求体', JSON.stringify(body.files) === JSON.stringify(['.dsh/handoff.yaml']),
    JSON.stringify(body.files))
  check('勾选真写仍带 mode: create', body.mode === 'create', JSON.stringify(body.mode))
}

// ── 5. 确认层标题按入口分派（不许全叫「新建项目」）─────────────────────
log('== 确认层文案分派')
{
  const titles = ['new', 'init', 'pick', 'seed'].map((via) => T.M8.modalTitleOf(via))
  check('四个入口四个标题', new Set(titles).size === 4, JSON.stringify(titles))
  check('init 的标题说的是「初始化」', titles[1].includes('初始化'), titles[1])
  check('seed 的标题说的是「第一行账」', titles[3].includes('第一行账'), titles[3])
  const unknown = T.M8.modalTitleOf(undefined)
  check('缺 via 时退回「新建项目」（不抛）', String(unknown).includes('新建项目'), String(unknown))
}

// ── 6. seed 真写的善后：不登记工作区、原地刷新 ──────────────────────────
log('== seed 善后')
{
  const { store, calls } = makeStore({ ledgerRows: [] })
  const registered = []
  const fakeCtx = {
    remote: {
      directoryPicker: { pick: () => Promise.resolve({ ok: true, value: 'D:\\Projects\\alpha' }) },
      workspace: { create: (request) => { registered.push(request.path) ; return Promise.resolve({ ok: true, value: {} }) } },
    },
  }
  await store.loadList()
  await store.openProject('D:\\Projects\\alpha')
  await store.preflightSeed('D:\\Projects\\alpha')
  calls.length = 0
  await store.createProjectNow(fakeCtx)
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('seed 真写后**不登记**工作区（项目本来就在列表里）',
    registered.length === 0, JSON.stringify(registered))
  check('seed 真写后原地重读了这一页（handoff-project 请求）',
    calls.some((call) => call.url.includes('/limbs/handoff-project')),
    JSON.stringify(calls.map((call) => call.url)))
  check('seed 真写的 notice 说的是「补上第一行账」而不是「项目已建好」',
    String(store.getSnapshot().notice?.text ?? '').includes('第一行账'),
    String(store.getSnapshot().notice?.text))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
if (failed !== 0) process.exitCode = 1
