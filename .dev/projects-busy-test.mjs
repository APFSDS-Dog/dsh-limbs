/**
 * 模块八 · 收尾按钮「忙闲判断」接真实会话状态 —— 离线断言。
 *
 * 只验三件事，不重复验界面文案（那套在 `.dev/projects-design-test.mjs`）：
 *   ① 会话 running 时，两个收尾按钮都不可用，状态条说清楚为什么；
 *   ② 会话 idle 时，按钮按原有规则可点（有令牌 / 缺口令各自的 3-a 行为不变）；
 *   ③ 读不到状态（hook 缺失 / 返回 null / 抛错）→ 降级为 idle，**不许把按钮全灰**；
 *   ④ running → idle 时同一页面重渲染就自动变亮（不需要重挂载）；
 *   ⑤ 非受管仍是 unmanaged，理由文案不变；
 *   ⑥ 缺口令时「收尾」仍能点开表单（3-a 没被破坏）。
 *
 * 为什么需要这层：`state` 之前是硬编码 `'idle'`，`running` 分支写好了却永远进不去。
 * 真机后果不是「该灰没灰」，而是 agent 正在写账行时 UI 也能写 PROJECT_PROGRESS.md ——
 * 两个写者互相覆盖，正是账本卡点「同一时间只允许一个 Agent 改本仓库」要防的。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\projects-busy-test.mjs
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

// ── 微型 React（与 projects-design-test 同一套替身）──────────────────────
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
const textOf = (nodes) => nodes
  .map((node) => (node.host === 'text' ? node.text : (typeof node.props?.children === 'string' ? node.props.children : '')))
  .join(' | ')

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
  createElement: () => {
    const node = {
      id: null,
      textContent: null,
      remove: () => { const index = styles.indexOf(node); if (index >= 0) styles.splice(index, 1) },
    }
    return node
  },
  head: { appendChild: (node) => styles.push(node) },
  addEventListener: noop,
  removeEventListener: noop,
  body: {},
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

// ── 0. 源码卫生：别再写死 ──────────────────────────────────────────────
log('== source hygiene')
check('动作区的 state 不再硬编码为 idle',
  !source.includes("state: managed ? 'idle' : 'unmanaged'"))
check('有真实忙闲读取函数（m8SessionRunning）', typeof T.m8SessionRunning === 'function')

// ── 1. 读状态：三级降级 ────────────────────────────────────────────────
log('== 读会话忙闲（纯函数面）')
{
  // 槽位真实形态：`useSession(selector)` 收到的是会话快照（对象），
  // `useSessionStatus(selector)` 收到的是 `Map<SessionId, SessionStatus>`。
  // 所以两个替身各自包成对的形状，别把布尔直接塞进去。
  const copySession = (value) => (selector) => selector(
    typeof value === 'function' ? value() : value === null ? null : { running: value })
  const copyStatus = (value) => (selector) => selector(
    typeof value === 'function' ? value() : value)
  const run = (own, fleet, sessionId = 'session-abc') => {
    const props = { sessionId }
    if (own !== undefined) props.useSession = copySession(own)
    if (fleet !== undefined) props.useSessionStatus = copyStatus(fleet)
    return T.m8SessionRunning(props)
  }
  const fleetMap = (running) => new Map([['session-abc', { running }]])

  check('① useSession 说在跑 → 忙', run(true, undefined) === true, String(run(true, undefined)))
  check('① useSession 说空闲 → 不忙', run(false, undefined) === false, String(run(false, undefined)))
  check('① useSessionStatus 兜底也在跑 → 忙',
    run(undefined, fleetMap(true)) === true, String(run(undefined, fleetMap(true))))
  check('① 两路都空闲 → 不忙',
    run(false, fleetMap(false)) === false, String(run(false, fleetMap(false))))
  check('② 任一路说在跑就按忙算（宁可多锁一次，不做并发写）',
    run(true, fleetMap(false)) === true, String(run(true, fleetMap(false))))
  check('③ 两个 hook 都不给 → null（拿不到，不是「忙」）',
    run(undefined, undefined) === null, String(run(undefined, undefined)))
  check('③ 一条说空闲、另一条没有 → 用知道的那条',
    run(false, undefined) === false, String(run(false, undefined)))
  check('③ 会话 id 为空 → useSessionStatus 那条给 null，不瞎猜',
    run(undefined, fleetMap(true), '') === null, String(run(undefined, fleetMap(true), '')))
  check('③ useSession 抛错 → 该路按读不到，另一路仍生效',
    run(() => { throw new Error('boom') }, fleetMap(false)) === false)
  // 抛错要**记一笔**（别静默吞掉），但绝不能抛到渲染里。下面临时接管 console.error。
  const realError = console.error
  const logged = []
  console.error = (...args) => { logged.push(args.join(' ')) }
  try {
    const both = run(() => { throw new Error('boom') }, () => { throw new Error('boom2') })
    check('③ 两路都抛错 → null（不抛到渲染里）', both === null, String(both))
    check('③ 两路都抛错 → 各记一条 console.error（不静默吞）',
      logged.length === 2, JSON.stringify(logged))
  } finally {
    console.error = realError
  }
  check('③ useSessionStatus 返回非 Map → null',
    run(undefined, () => null) === null)
  check('③ useSession 的 selector 收到快照，running 为 undefined 时不算忙',
    run(() => ({ running: undefined }), undefined) === null)
}

// ── 2. 动作区三态 ──────────────────────────────────────────────────────
log('== M8Acts 三态')
const actsProps = (patch = {}) => ({
  state: 'idle',
  write: true,
  openable: true,
  tokenReady: true,
  busy: false,
  lastCloseout: '11-30 21:04',
  onCloseout: noop,
  onCloseoutCommit: noop,
  onRunCheck: noop,
  onOpenDir: noop,
  ...patch,
})
const actsButtons = (view) => allByClass(view, 'btn')

{
  const view = render(T.M8Acts, actsProps({ state: 'running' }))
  const buttons = actsButtons(view)
  const text = textOf(view)
  check('① running：两个收尾按钮都不可用',
    buttons.length === 2 && buttons.every((node) => node.props.disabled === true),
    JSON.stringify(buttons.map((node) => node.props.disabled)))
  check('① running：状态条说明「Agent 正在跑任务 · 收尾已锁定」',
    text.includes('正在跑任务') && text.includes('锁定'), text.slice(0, 120))
  check('① running：状态条带脉冲点（不是普通提示样式）',
    allByClass(view, 'pulse').length === 1, String(allByClass(view, 'pulse').length))
  check('① running：两个按钮的 title 都写明原因（不静默置灰）',
    buttons.every((node) => String(node.props.title ?? '').includes('这一轮结束会自动解锁')),
    JSON.stringify(buttons.map((node) => node.props.title)))
  check('① running：跑自检 / 打开项目目录仍可用（设计稿 §4 状态 B）',
    allByClass(view, 'tbtn').length === 2
    && allByClass(view, 'tbtn').every((node) => node.props.disabled !== true),
    JSON.stringify(allByClass(view, 'tbtn').map((node) => node.props.disabled)))
  check('① running：动作区没有加 acts--locked（那是非受管的样式）',
    allByClass(view, 'acts--locked').length === 0)
}
{
  const view = render(T.M8Acts, actsProps())
  const buttons = actsButtons(view)
  check('② idle：两个收尾按钮都可用',
    buttons.length === 2 && buttons.every((node) => node.props.disabled !== true),
    JSON.stringify(buttons.map((node) => node.props.disabled)))
  check('② idle：没有锁图标、没有「正在跑任务」',
    !textOf(view).includes('正在跑任务'), textOf(view).slice(0, 120))
}
{
  const view = render(T.M8Acts, actsProps({ tokenReady: false }))
  const buttons = actsButtons(view)
  check('⑥ 缺口令 + idle：「收尾」仍可点（3-a 的「可以看」）',
    buttons[0]?.props?.disabled !== true, String(buttons[0]?.props?.disabled))
  check('⑥ 缺口令 + idle：「收尾并提交」仍置灰，理由写口令',
    buttons[1]?.props?.disabled === true && String(buttons[1]?.props?.title ?? '').includes('口令'),
    JSON.stringify({ off: buttons[1]?.props?.disabled, title: buttons[1]?.props?.title }))
}
{
  const view = render(T.M8Acts, actsProps({ state: 'running', tokenReady: false }))
  const buttons = actsButtons(view)
  check('①⑥ 忙 + 缺口令：两个都灰（忙优先于口令，原因是冲突不是口令）',
    buttons.every((node) => node.props.disabled === true)
    && String(buttons[1]?.props?.title ?? '').includes('自动解锁'),
    JSON.stringify(buttons.map((node) => [node.props.disabled, node.props.title])))
}
{
  const view = render(T.M8Acts, actsProps({ state: 'unmanaged' }))
  const buttons = actsButtons(view)
  const text = textOf(view)
  check('⑤ 非受管：两个都不可用', buttons.every((node) => node.props.disabled === true))
  check('⑤ 非受管：状态条仍是「非受管 · 收尾没有落点」',
    text.includes('非受管') && text.includes('收尾没有落点'), text.slice(0, 120))
  check('⑤ 非受管：动作区仍带 acts--locked 样式',
    allByClass(view, 'acts--locked').length === 1)
  check('⑤ 非受管：自检 / 打开目录也灰（设计稿 §4 状态 C 是整块灰）',
    allByClass(view, 'tbtn').every((node) => node.props.disabled === true))
}

// ── 3. 页面接线：props 走通 + running → idle 自动变亮 ──────────────────
log('== 二级页接线')
const DETAIL_BODY = {
  ok: true,
  path: 'D:\\Projects\\example-repo',
  title: 'dsh-limbs',
  registered: true,
  defaults: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
  config: { inject: false, write: true, ledgerRecent: 10, checkCommand: '' },
  configSources: { inject: 'project', write: 'project', ledgerRecent: 'default', checkCommand: 'default' },
  detail: {
    root: 'D:\\Projects\\example-repo',
    ledgerRows: [{ id: 't-20261127-07', title: 'x', status: 'done', conclusion: 'c', archive: 't-20261127-07', next: '—' }],
    pending: '', decided: '', statusSnapshot: '', statusCheckedAt: '11-28',
    devlogs: [], hasProgress: true, hasStatus: true,
  },
  fileMap: { root: 'D:\\Projects\\example-repo', layers: [] },
}

function makeStore(options = {}) {
  const fetchImpl = (url, init) => {
    if (url === '/limbs/handoff-bridge') {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, token: 't', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project',
        }),
      })
    }
    if (String(url).endsWith('/limbs/handoff-config')) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, defaults: DETAIL_BODY.defaults, projects: [], fallback: null,
        }),
      })
    }
    if (String(url).includes('/limbs/handoff-closeout')) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, root: DETAIL_BODY.path, registered: true,
          token: options.tokenOk === true
            ? { ok: true, token: 'tok', sessionId: 's', expiresAt: Date.now() + 600000 }
            : { ok: false, reason: '缺口令：本会话还没有口令' },
          preview: { ok: true, id: 't-20261130-03', write: true, files: [] },
        }),
      })
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ...DETAIL_BODY, ...(options.body ?? {}) }) })
  }
  const store = T.createProjectsStore({
    bridge: { token: 't', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl,
    lastUsed: {},
  })
  return store
}

{
  stateStore.delete(T.LimbsProjectDetailPage)
  const store = makeStore({ tokenOk: true })
  await store.openProject('D:\\Projects\\example-repo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  const props = { store, state: store.getSnapshot(), pluginCtx: undefined, sessionRunning: true }
  const busy = render(T.LimbsProjectDetailPage, props)
  const busyButtons = allByClass(busy, 'btn')
  check('① 页面：会话在跑 → 动作区两个收尾按钮不可用',
    busyButtons.length === 2 && busyButtons.every((node) => node.props.disabled === true),
    JSON.stringify(busyButtons.map((node) => node.props.disabled)))
  check('① 页面：动作区状态条写「正在跑任务」',
    textOf(busy).includes('正在跑任务'), textOf(busy).slice(0, 120))

  // ④ 同一份页面状态原地重渲染（不刷新、不重挂载）→ 按钮变亮。
  const idle = render(T.LimbsProjectDetailPage, { ...props, sessionRunning: false })
  const idleButtons = allByClass(idle, 'btn')
  check('④ running → idle：同一页面重渲染后两个按钮都可点',
    idleButtons.length === 2 && idleButtons.every((node) => node.props.disabled !== true),
    JSON.stringify(idleButtons.map((node) => node.props.disabled)))
  check('④ 变亮后状态条不再写「正在跑任务」',
    !textOf(idle).includes('正在跑任务'))
}
{
  stateStore.delete(T.LimbsProjectDetailPage)
  const store = makeStore({ tokenOk: true })
  await store.openProject('D:\\Projects\\example-repo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  const props = { store, state: store.getSnapshot(), pluginCtx: undefined, sessionRunning: true }
  const busy = render(T.LimbsProjectDetailPage, props)
  const primary = allByClass(busy, 'btn')[0]
  primary.props.onClick()
  const after = render(T.LimbsProjectDetailPage, props)
  check('① 页面：忙时点「收尾」不会打开表单（按钮之外还兜了一层）',
    allByClass(after, 'cfgform').length === 0, String(allByClass(after, 'cfgform').length))
}
{
  // 降级：拿不到状态（不传 sessionRunning = 老调用方 / 读不到）→ 按空闲处理。
  stateStore.delete(T.LimbsProjectDetailPage)
  const store = makeStore({ tokenOk: true })
  await store.openProject('D:\\Projects\\example-repo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  const view = render(T.LimbsProjectDetailPage, { store, state: store.getSnapshot(), pluginCtx: undefined })
  const buttons = allByClass(view, 'btn')
  check('③ 页面：读不到状态 → 降级为 idle，按钮可点（不能因为接不上就全灰）',
    buttons.length === 2 && buttons.every((node) => node.props.disabled !== true),
    JSON.stringify(buttons.map((node) => node.props.disabled)))
}
{
  // ⑤ 非受管：running 也不该改口（受管优先）。
  stateStore.delete(T.LimbsProjectDetailPage)
  const store = makeStore({ tokenOk: true })
  await store.openProject('D:\\Projects\\example-repo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  // 用渲染时的 state 覆盖成「非受管」（Host 的 hasProgress=false 是真路径，
  // 但让它同时「有详情」才走整页接管，这里直接改快照副本更稳）。
  const offline = store.getSnapshot()
  const detached = {
    ...offline,
    detail: { ...offline.detail, hasProgress: false },
  }
  const view = render(T.LimbsProjectDetailPage, {
    store, state: detached, pluginCtx: undefined, sessionRunning: true,
  })
  const text = textOf(view)
  check('⑤ 页面：非受管即使会话在跑，仍是「非受管」',
    text.includes('非受管'), text.slice(0, 200))
  check('⑤ 页面：非受管整页接管，动作区不出现（不会说「正在跑任务」）',
    allByClass(view, 'acts').length === 0 && !text.includes('正在跑任务'),
    String(allByClass(view, 'acts').length))
}

// ── 4. 一级页 → 二级页：hook 在分支之前，值传得下去 ────────────────────
log('== 一级页 / 二级页同一个组件')
{
  stateStore.delete(T.LimbsProjectsPanel)
  stateStore.delete(T.LimbsProjectDetailPage)
  const store = makeStore({ tokenOk: true })
  await store.loadList()
  await store.openProject('D:\\Projects\\example-repo')
  await new Promise((resolve) => setTimeout(resolve, 0))

  let running = true
  const hooks = {
    useSession: (selector) => selector({ running }),
    useSessionStatus: (selector) => selector(new Map()),
  }
  const view = render(T.LimbsProjectsPanel, {
    store, pluginCtx: undefined, sessionId: 'session-abc', ...hooks,
  })
  const buttons = allByClass(view, 'btn')
  check('④ 面板：useSession 说在跑 → 收尾按钮灰',
    buttons.length === 2 && buttons.every((node) => node.props.disabled === true),
    JSON.stringify(buttons.map((node) => node.props.disabled)))

  running = false
  const after = render(T.LimbsProjectsPanel, { store, pluginCtx: undefined, sessionId: 'session-abc', ...hooks })
  const afterButtons = allByClass(after, 'btn')
  check('④ 面板：会话转为空闲后重渲染 → 按钮变亮（不用刷新页面）',
    afterButtons.length === 2 && afterButtons.every((node) => node.props.disabled !== true),
    JSON.stringify(afterButtons.map((node) => node.props.disabled)))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
