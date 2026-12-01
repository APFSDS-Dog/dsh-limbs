/**
 * 模块八 · 「登记新工作区」· 离线测试。
 *
 * 验的是**一条零写盘**的路：弹系统目录选择器 → 把选中的目录登记成 DSH 工作区
 * → 刷新一级页列表。全部走官方 Remote（`remote.directoryPicker.pick` /
 * `remote.workspace.create`），插件侧不写任何文件、不发收尾令牌。
 *
 * 为什么单独一套：`projects-ui-test` 只验一级页长什么样，这套验**动作与降级**，
 * 尤其是「取消不该报错」「宿主没能力要写明缺哪条」这两条很容易写错。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\projects-open-test.mjs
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
const textOf = (nodes) => nodes
  .map((node) => (node.host === 'text' ? node.text : (typeof node.props?.children === 'string' ? node.props.children : '')))
  .join(' | ')

// ── 浏览器桩 ────────────────────────────────────────────────────────────
const storage = new Map()
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => { storage.set(key, String(value)) },
  removeItem: (key) => { storage.delete(key) },
}
globalThis.window = { setTimeout, clearTimeout }
Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true })
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ id: null, textContent: null, remove: () => {}, style: {} }),
  head: { appendChild: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {},
  body: {},
}

// ── 装载插件 ────────────────────────────────────────────────────────────
const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
let captured = null
globalThis.window.__ModuleLoader__ = { load: (spec) => { captured = spec } }
new Function(source)()
const plugin = captured.factory((name) => {
  if (name === 'react') return FakeReact
  throw new Error('unexpected require: ' + name)
})
const T = plugin.__test

// ── 0. 源码卫生：这条路**不许写盘** ────────────────────────────────────
log('== source hygiene（零写盘）')
{
  const openSection = source.slice(
    source.indexOf('async function m8PickDirectory'),
    source.indexOf('async function limbsOpenInSystem'),
  )
  check('取命名空间/选中目录这段里没有 fs 写调用',
    !/writeFile|mkdir|copyFile|rm\(|unlink/.test(openSection), openSection.slice(0, 120))
  // 「登记新工作区」这条路径复用官方 Remote，**不新开 /limbs/* 写盘路由**
  // （新建项目那条 `handoff-create` 是另一个动作，见 `.dev/handoff-create-test.mjs`）。
  const registerSection = source.slice(
    source.indexOf('async openExisting(ctx)'),
    source.indexOf('async preflightCreate'),
  )
  check('「登记新工作区」不碰任何 /limbs/* 写盘路由',
    !/handoff-create|handoff-closeout/.test(registerSection),
    String(registerSection.length))
  // 「登记新工作区」这条路径不许借令牌：它是登记，不是写账本。
  const openExistingFn = source.slice(
    source.indexOf('async openExisting(ctx)'),
    source.indexOf('async loadAllDevlogs(root)'),
  )
  check('openExisting 全程不碰令牌 / 收尾接口',
    openExistingFn.length > 0
    && !/x-limbs-token|closeoutPath|handoff-closeout/.test(openExistingFn),
    String(openExistingFn.length))
}

// ── 1. 能力探测：缺哪条说哪条 ─────────────────────────────────────────
log('== ability')
{
  check('ctx 缺席 → 缺目录选择器',
    T.m8OpenExistingAbility(undefined).code === 'no-picker',
    JSON.stringify(T.m8OpenExistingAbility(undefined)))
  check('缺原因写的是「没有目录选择器」而不是空串',
    String(T.m8OpenExistingAbility(undefined).reason ?? '').includes('目录选择器'),
    String(T.m8OpenExistingAbility(undefined).reason))

  const pickOnly = { remote: { directoryPicker: { pick: () => Promise.resolve({ ok: true, value: null }) } } }
  const pickOnlyAbility = T.m8OpenExistingAbility(pickOnly)
  check('只有选择器、没有工作区接口 → no-workspace-api',
    pickOnlyAbility.ok === false && pickOnlyAbility.code === 'no-workspace-api',
    JSON.stringify(pickOnlyAbility))

  const both = {
    remote: {
      directoryPicker: { pick: () => Promise.resolve({ ok: true, value: null }) },
      workspace: { create: () => Promise.resolve({ ok: true, value: { created: true } }) },
    },
  }
  check('两条都在 → ok', T.m8OpenExistingAbility(both).ok === true,
    JSON.stringify(T.m8OpenExistingAbility(both)))

  // 命名空间也可以只从 ctx.get('remote.<name>') 拿到（生成器属性还没挂上时）。
  const viaGet = {
    get: (name) => (name === 'remote.directoryPicker'
      ? { pick: () => Promise.resolve({ ok: true, value: null }) }
      : name === 'remote.workspace'
        ? { create: () => Promise.resolve({ ok: true, value: {} }) }
        : undefined),
  }
  check('ctx.get(remote.<ns>) 也能认出来（属性没挂上时）',
    T.m8OpenExistingAbility(viaGet).ok === true,
    JSON.stringify(T.m8OpenExistingAbility(viaGet)))
}

// ── 2. 选目录：取消不是错误 ───────────────────────────────────────────
log('== pick')
{
  const withPick = (impl) => ({ remote: { directoryPicker: { pick: impl } } })

  const picked = await T.m8PickDirectory(withPick(() => Promise.resolve({ ok: true, value: 'D:\\Projects\\some' })))
  check('选到目录 → { ok: true, path }',
    picked.ok === true && picked.path === 'D:\\Projects\\some', JSON.stringify(picked))

  const cancelled = await T.m8PickDirectory(withPick(
    () => Promise.resolve({ ok: false, error: { code: 'gateway/cancelled', message: 'aborted' } })))
  check('用户取消（gateway/cancelled）→ ok:true, path:null（不是失败）',
    cancelled.ok === true && cancelled.path === null, JSON.stringify(cancelled))

  const nullValue = await T.m8PickDirectory(withPick(() => Promise.resolve({ ok: true, value: null })))
  check('Host 回 null 也当取消', nullValue.ok === true && nullValue.path === null, JSON.stringify(nullValue))

  const broken = await T.m8PickDirectory(withPick(
    () => Promise.resolve({ ok: false, error: { code: 'directory-picker/unavailable', message: 'needs native' } })))
  check('选择器真报错 → ok:false 且带原因',
    broken.ok === false && String(broken.reason).includes('needs native'), JSON.stringify(broken))

  const thrown = await T.m8PickDirectory(withPick(() => Promise.reject(new Error('boom'))))
  check('pick 抛错不冒泡（变成可读原因）',
    thrown.ok === false && String(thrown.reason).includes('boom'), JSON.stringify(thrown))

  check('宿主没有目录选择器 → ok:false，不抛',
    (await T.m8PickDirectory(undefined)).ok === false)
}

// ── 3. 登记工作区：幂等 ───────────────────────────────────────────────
log('== register')
{
  const withCreate = (impl) => ({ remote: { workspace: { create: impl } } })

  const createdCalls = []
  const created = await T.m8RegisterWorkspace(withCreate((request) => {
    createdCalls.push(request.path)
    return Promise.resolve({ ok: true, value: { created: true, workspace: { path: request.path } } })
  }), 'D:\\New\\A')
  check('新目录 → created:true', created.ok === true && created.created === true, JSON.stringify(created))
  check('传下去的是选中那个绝对路径（没有加工）', createdCalls[0] === 'D:\\New\\A', JSON.stringify(createdCalls))

  const existing = await T.m8RegisterWorkspace(withCreate(
    () => Promise.resolve({ ok: true, value: { created: false, workspace: { path: 'D:\\Old\\B' } } })), 'D:\\Old\\B')
  check('已登记的目录 → created:false（不谎报新建）',
    existing.ok === true && existing.created === false, JSON.stringify(existing))

  const refused = await T.m8RegisterWorkspace(withCreate(
    () => Promise.resolve({ ok: false, error: { code: 'workspace/invalid-path', message: 'not a directory' } })), 'X')
  check('Host 拒绝 → ok:false 且原样带原因',
    refused.ok === false && String(refused.reason).includes('not a directory'), JSON.stringify(refused))

  const thrown = await T.m8RegisterWorkspace(withCreate(() => Promise.reject(new Error('offline'))), 'X')
  check('create 抛错不冒泡', thrown.ok === false && String(thrown.reason).includes('offline'), JSON.stringify(thrown))

  check('没有工作区接口 → ok:false', (await T.m8RegisterWorkspace(undefined, 'X')).ok === false)
}

// ── 4. store.openExisting：三种结局 + 列表刷新 ─────────────────────────
log('== store.openExisting')
const LIST_BODY = {
  ok: true,
  defaults: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
  projects: [{ root: 'D:\\Projects\\example-repo', title: 'dsh-limbs', registered: true, ledgerRows: 3 }],
  fallback: null,
}
function makeStore() {
  const calls = []
  let body = LIST_BODY
  const fetchImpl = (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET' })
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) })
  }
  return {
    store: T.createProjectsStore({
      bridge: { token: 't', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
      fetchImpl,
      lastUsed: {},
    }),
    calls,
    // 测试用：换掉下一次 GET 返回的列表（模拟 Host 那边工作区删了 / 加了）。
    setListBody(next) { body = next },
  }
}
function fakeCtx({ pick = () => Promise.resolve({ ok: true, value: 'D:\\New\\P' }), create } = {}) {
  const picks = []
  const creates = []
  const ctx = {
    remote: {
      directoryPicker: {
        pick: () => { picks.push(1); return pick() },
      },
      workspace: {
        create: (request) => {
          creates.push(request.path)
          if (create !== undefined) return create(request)
          return Promise.resolve({ ok: true, value: { created: true, workspace: { path: request.path } } })
        },
      },
    },
  }
  return { ctx, picks, creates }
}

{
  const { store, calls } = makeStore()
  const { ctx, picks, creates } = fakeCtx()
  await store.loadList()
  const before = store.getSnapshot()
  check('（前置）列表一开始只有一个项目', before.list.length === 1, String(before.list.length))

  calls.length = 0
  await store.openExisting(ctx)
  const pending = store.getSnapshot()
  // ★ 关键：选完目录**不许**自动登记 —— 项目主真机撞到的就是这个。
  check('选完目录：只进确认态，不登记',
    creates.length === 0, JSON.stringify(creates))
  check('选完目录：pendingWorkspace 带着选中的路径',
    pending.pendingWorkspace?.path === 'D:\\New\\P', JSON.stringify(pending.pendingWorkspace))
  check('选完目录：opening 回到 false（选择器关了）',
    pending.opening === false, String(pending.opening))
  check('选完目录：此时还没有 notice（没登记就不报「已登记」）',
    pending.notice === null, JSON.stringify(pending.notice))

  await store.confirmPendingWorkspace(ctx)
  const state = store.getSnapshot()
  check('确认后：notice 是 ok 类型且写「已登记工作区」',
    state.notice?.kind === 'ok' && String(state.notice.text).includes('已登记工作区'),
    JSON.stringify(state.notice))
  check('确认后：notice 里带的是选中的那个路径',
    String(state.notice?.text).includes('D:\\New\\P'), String(state.notice?.text))
  check('确认后：弹过一次目录选择器', picks.length === 1, String(picks.length))
  check('确认后：登记了一次，路径就是选中的那个',
    creates.length === 1 && creates[0] === 'D:\\New\\P', JSON.stringify(creates))
  check('确认后：刷新了列表（重新 GET 一次 handoff-config）',
    calls.some((call) => call.url.endsWith('/limbs/handoff-config')),
    JSON.stringify(calls.map((call) => call.url)))
  check('确认后：pendingWorkspace 清空（确认层关掉）',
    state.pendingWorkspace === null, JSON.stringify(state.pendingWorkspace))
  check('确认后：opening 回到 false（按钮不会被卡死）', state.opening === false, String(state.opening))

  // 取消 = 根本不登记。
  await store.openExisting(ctx)
  check('（前置）又进了一次确认态',
    store.getSnapshot().pendingWorkspace?.path === 'D:\\New\\P',
    JSON.stringify(store.getSnapshot().pendingWorkspace))
  store.cancelPendingWorkspace()
  check('取消：确认层关掉、登记次数没变',
    store.getSnapshot().pendingWorkspace === null && creates.length === 1,
    `${JSON.stringify(store.getSnapshot().pendingWorkspace)} / ${creates.length}`)
}

{
  const { store } = makeStore()
  const { ctx, picks, creates } = fakeCtx({
    pick: () => Promise.resolve({ ok: false, error: { code: 'gateway/cancelled', message: 'aborted' } }),
  })
  await store.openExisting(ctx)
  const state = store.getSnapshot()
  check('取消：不报错（notice 保持 null）', state.notice === null, JSON.stringify(state.notice))
  check('取消：没去登记', creates.length === 0, JSON.stringify(creates))
  check('取消：选择器确实被弹过', picks.length === 1, String(picks.length))
  check('取消：opening 回到 false', state.opening === false, String(state.opening))
}

{
  const { store } = makeStore()
  await store.openExisting(undefined)
  const state = store.getSnapshot()
  check('宿主没能力：notice 是 error 且写明原因',
    state.notice?.kind === 'error' && String(state.notice.text).includes('目录选择器'),
    JSON.stringify(state.notice))
  check('宿主没能力：opening 回到 false', state.opening === false, String(state.opening))
}

{
  const { store } = makeStore()
  const { ctx } = fakeCtx({
    create: () => Promise.resolve({ ok: false, error: { code: 'workspace/invalid-path', message: 'nope' } }),
  })
  await store.openExisting(ctx)
  await store.confirmPendingWorkspace(ctx)
  const state = store.getSnapshot()
  check('登记被拒：notice 是 error 且带 Host 原话',
    state.notice?.kind === 'error' && String(state.notice.text).includes('nope'),
    JSON.stringify(state.notice))
  check('登记被拒：确认层留着（不假装成功关掉，人可以重试或取消）',
    state.pendingWorkspace?.path === 'D:\\New\\P', JSON.stringify(state.pendingWorkspace))
}

// ── 4b. 工作区增减 → 自动重读列表（删除后不必手动刷新）────────────────
log('== workspace sync')
{
  // 假的状态源：`subscribe` 记下回调，测试手动触发通知模拟「侧栏删了工作区」。
  function makeSource(paths) {
    const listeners = new Set()
    let current = paths
    return {
      source: {
        getSnapshot: () => ({ items: current.map((path) => ({ path })), state: 'idle', phase: 'ready' }),
        subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      },
      setPaths(next) {
        current = next
        for (const listener of Array.from(listeners)) listener()
      },
      listenerCount: () => listeners.size,
    }
  }

  const { store, calls } = makeStore()
  await store.loadList()
  calls.length = 0
  const fake = makeSource(['D:\\Projects\\example-repo'])
  const stop = store.watchWorkspaces(fake.source)
  check('挂上订阅：还没变化时不读列表', calls.length === 0, JSON.stringify(calls.map((c) => c.url)))
  check('订阅已建立', fake.listenerCount() === 1, String(fake.listenerCount()))

  // 工作区集合变了（删了一个）→ 自动重读一次列表
  fake.setPaths([])
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('工作区变了：自动重读一次列表',
    calls.filter((call) => call.url.endsWith('/limbs/handoff-config')).length === 1,
    JSON.stringify(calls.map((call) => call.url)))

  // 同一个集合再通知一次（例如只是顺序/其它字段变化）→ 不该再打接口
  calls.length = 0
  fake.setPaths([])
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('集合没变：不重复打接口', calls.length === 0, JSON.stringify(calls.map((call) => call.url)))

  // 变了路径（换一个工作区）也算变化
  calls.length = 0
  fake.setPaths(['D:\\workspace'])
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('换了一个工作区：也重读', calls.length === 1, JSON.stringify(calls.map((call) => call.url)))

  stop()
  check('取消订阅后监听器被摘掉', fake.listenerCount() === 0, String(fake.listenerCount()))

  // 拿不到订阅源时不许抛（老宿主 / 纯 TUI）。
  const noSource = store.watchWorkspaces(null)
  check('没有订阅源：返回一个可调用的 disposer，不抛', typeof noSource === 'function')
  noSource()

  // 当前停在某个项目的二级页，而它被删了 → 自动退回一级页（不停在僵尸项目上）
  const gone = makeStore()
  await gone.store.loadList()
  await gone.store.openProject('D:\\Projects\\example-repo')
  check('（前置）已进二级页', gone.store.getSnapshot().selected === 'D:\\Projects\\example-repo')
  const live = makeSource(['D:\\Projects\\example-repo'])
  gone.store.watchWorkspaces(live.source)
  // Host 那边已经没这个项目了，然后工作区集合变化触发重读
  gone.setListBody({ ok: true, defaults: {}, projects: [], fallback: null })
  live.setPaths([])
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('项目被删：自动退回一级页（不停在已不存在的项目上）',
    gone.store.getSnapshot().selected === null,
    String(gone.store.getSnapshot().selected))

  // 服务取法：上层 ctx.get('workspaces') / ctx.get('workspaces', false) 都要能认
  const serviceCtx = {
    get: (name, strict) => {
      if (name !== 'workspaces') return undefined
      if (strict === false) return { list: { getSnapshot: () => ({ items: [] }), subscribe: () => () => {} } }
      return { list: { getSnapshot: () => ({ items: [] }), subscribe: () => () => {} } }
    },
  }
  check('ctx.get(workspaces).list 认得出来', T.m8WorkspaceSource(serviceCtx) !== null)
  check('ctx 缺席 → null（退回老行为）', T.m8WorkspaceSource(undefined) === null)
  check('没有 workspaces 服务 → null',
    T.m8WorkspaceSource({ get: () => undefined }) === null)
}


log('== page wiring')
{
  const { store } = makeStore()
  await store.loadList()
  const state = store.getSnapshot()

  const enabled = render(T.M8ProjectsPage, {
    list: [], phase: 'ready', error: null,
    onCreate: undefined, createHint: '下一轮接',
    onOpenExisting: () => {},
    openExistingHint: '选一个本机目录…',
  })
  const enabledLink = allByClass(enabled, 'elink')[0]
  check('有动作时「登记新工作区」可点', enabledLink?.props?.disabled !== true,
    String(enabledLink?.props?.disabled))
  check('有动作时悬停写的是「会做什么」',
    String(enabledLink?.props?.title).includes('选一个本机目录'), String(enabledLink?.props?.title))
  check('（对照）「新建项目」仍置灰', allByClass(enabled, 'ebtn')[0]?.props?.disabled === true,
    String(allByClass(enabled, 'ebtn')[0]?.props?.disabled))

  const disabled = render(T.M8ProjectsPage, {
    list: [], phase: 'ready', error: null,
    onCreate: undefined, createHint: '下一轮接',
    onOpenExisting: undefined,
    openExistingHint: '这个宿主没有目录选择器',
  })
  const disabledLink = allByClass(disabled, 'elink')[0]
  check('没动作时「登记新工作区」置灰（不再「看着能点」）',
    disabledLink?.props?.disabled === true, String(disabledLink?.props?.disabled))
  check('置灰时悬停写明缺什么',
    String(disabledLink?.props?.title).includes('没有目录选择器'), String(disabledLink?.props?.title))

  // 真面板：能力缺席时按钮必须灰，能力齐时按钮必须亮 —— 不能只靠 props 手摆。
  // ⚠️ 「登记新工作区」按设计稿只出现在空态 ①（一个工作区都没有），所以这里
  // 用**空列表**的 store；列表非空时一级页只有「+ 新建项目」，那是设计稿 §8.1 定的。
  const emptyStore = makeStore()
  const original = LIST_BODY.projects
  LIST_BODY.projects = []
  await emptyStore.store.loadList()
  LIST_BODY.projects = original

  const withoutCtx = render(T.LimbsProjectsPanel, { store: emptyStore.store, pluginCtx: undefined })
  check('真面板 + ctx 缺席 → 「登记新工作区」置灰',
    allByClass(withoutCtx, 'elink')[0]?.props?.disabled === true,
    String(allByClass(withoutCtx, 'elink')[0]?.props?.disabled))

  const { ctx } = fakeCtx()
  const withCtx = render(T.LimbsProjectsPanel, { store: emptyStore.store, pluginCtx: ctx })
  check('真面板 + 能力齐 → 「登记新工作区」可点',
    allByClass(withCtx, 'elink')[0]?.props?.disabled !== true,
    String(allByClass(withCtx, 'elink')[0]?.props?.disabled))
  check('真面板：两个入口都还在（不是删掉一个）',
    textOf(withCtx).includes('新建项目') && textOf(withCtx).includes('登记新工作区'))

  // 列表非空（真实场景：本机已经有 3 个工作区）：入口在**头部**并排，
  // 否则这个功能只能在「一个工作区都没有」时看到 —— 等于找不到。
  const fullStore = makeStore()
  await fullStore.store.loadList()
  const fullState = fullStore.store.getSnapshot()
  check('（前置）列表非空', fullState.list.length > 0, String(fullState.list.length))

  const headerPage = render(T.M8ProjectsPage, {
    list: fullState.list, phase: 'ready', error: null,
    onCreate: undefined, createHint: '下一轮接',
    onOpenExisting: () => {},
    openExistingHint: '选一个本机目录…',
  })
  const headerButtons = allByClass(headerPage, 'newbtn')
  const headerOpen = headerButtons.find((node) => classesOf(node).includes('newbtn--ghost'))
  const headerCreate = headerButtons.find((node) => classesOf(node).includes('btn--primary'))
  const headerOpenText = (node) => (Array.isArray(node?.props?.children)
    ? node.props.children.filter((child) => typeof child === 'string').join('')
    : String(node?.props?.children ?? ''))
  check('列表非空：头部有「登记新工作区」（ghost 样式）',
    headerOpen !== undefined && headerOpenText(headerOpen).includes('登记新工作区'),
    `${headerButtons.length} / ${headerOpenText(headerOpen)}`)
  check('列表非空：头部同时还有「新建项目」', headerCreate !== undefined, String(headerButtons.length))
  check('列表非空：两个入口都在一个 projacts 容器里（并排，不换行乱堆）',
    allByClass(headerPage, 'projacts').length === 1, String(allByClass(headerPage, 'projacts').length))
  check('列表非空：头部「登记新工作区」可点（有动作）',
    headerOpen?.props?.disabled !== true, String(headerOpen?.props?.disabled))

  const headerNoCtx = render(T.LimbsProjectsPanel, { store: fullStore.store, pluginCtx: undefined })
  const headerNoCtxOpen = allByClass(headerNoCtx, 'newbtn')
    .find((node) => classesOf(node).includes('newbtn--ghost'))
  check('列表非空 + ctx 缺席：头部入口置灰并写原因',
    headerNoCtxOpen?.props?.disabled === true
    && String(headerNoCtxOpen?.props?.title ?? '').includes('目录选择器'),
    `${headerNoCtxOpen?.props?.disabled} / ${headerNoCtxOpen?.props?.title}`)
  // 空态与头部**不同时**出现「登记新工作区」：一个动作不铺两处（§8.1 一屏一个主操作）。
  check('列表非空时空态的 elink 不出现（同一动作不铺两处）',
    allByClass(headerPage, 'elink').length === 0, String(allByClass(headerPage, 'elink').length))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
