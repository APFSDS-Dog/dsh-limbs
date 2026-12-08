/**
 * 模块八 · 项目管理 UI（一级页 + 设计稿卫生）· 离线测试。
 *
 * 设计稿是唯一标准：`Docs/design/project-panel/panel.html` + `结构说明.md`。
 * 本套只验**一级页与样式卫生**；二级页在 `.dev/projects-detail-test.mjs`。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\projects-ui-test.mjs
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
const hosts = (nodes, type) => nodes.filter((node) => node.type === type)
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

// ── 0. 源码卫生（先查，免得后面全是假绿）──────────────────────────────
log('== source hygiene')
const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')

const cssStart = source.indexOf('const CSS = `')
check('模块一的 CSS 常量仍在', cssStart !== -1, String(cssStart))
const cssBody = cssStart === -1 ? '' : source.slice(cssStart + 'const CSS = `'.length,
  source.indexOf('`', cssStart + 'const CSS = `'.length))
check('模块一 CSS 体仍非平凡（> 2000 字符）', cssBody.length > 2000, String(cssBody.length))
check('模块一 CSS 体内无残留反引号', (cssBody.match(/`/g) || []).length === 0)
check('模块一的开关样式没被改走', cssBody.includes('.limbs-switchKnob'))

const m8Start = source.indexOf('const M8_CSS = `')
check('模块八 CSS 是独立常量', m8Start !== -1, String(m8Start))
const m8Body = m8Start === -1 ? '' : source.slice(m8Start + 'const M8_CSS = `'.length,
  source.indexOf('`', m8Start + 'const M8_CSS = `'.length))
check('模块八 CSS 体非平凡（> 6000 字符）', m8Body.length > 6000, String(m8Body.length))
check('模块八 CSS 体内无反引号（踩坑录 #8）', (m8Body.match(/`/g) || []).length === 0,
  String((m8Body.match(/`/g) || []).length))
check('模块八 style 用新 id', source.includes("const M8_STYLE_ID = 'dsh-limbs-m8-styles'"))
check('样式前缀用 m8p-（不与模块一 .limbs- 混）',
  m8Body.includes('.m8p-root') && !m8Body.includes('.limbs-'))
check('样式里有设计稿的五层底色阶梯',
  m8Body.includes('.l1{--band:oklch(0.234') && m8Body.includes('.l5{--band:oklch(0.184'))
check('样式里有设计稿的三个断点',
  m8Body.includes('max-width:460px') && m8Body.includes('min-width:640px') && m8Body.includes('max-width:372px'))
check('一级页网格默认 2 列', m8Body.includes('grid-template-columns:repeat(2,minmax(0,1fr))'))
check('没有内嵌编辑控件（只读 + 系统打开）',
  !m8Body.includes('contenteditable') && !m8Body.includes('textarea{'))
// 第 2 段：右栏 tab 的宽度由宿主 pane 给（默认 560，可拖 400–800），
// 所以样式里**不封顶**也不铺满 —— 封顶 800 是主区时代的权宜，已经去掉。
check('面板宽度跟着右栏 pane 走（不写死 max-width）', !m8Body.includes('max-width:800px'))

// ── 装载插件 ────────────────────────────────────────────────────────────
let captured = null
globalThis.window.__ModuleLoader__ = { load: (spec) => { captured = spec } }
new Function(source)()
const registry = new Map()
const record = (options) => {
  if (!registry.has(options.name)) registry.set(options.name, [])
  registry.get(options.name).push(options)
}
const slots = {
  inject: (_key, callback) => { callback(); return noop },
  register: (options) => { record(options); return noop },
}
const tabTypes = []
const ctx = {
  get: (name) => {
    if (name === 'slots') return slots
    if (name === 'sidebarRightTabs') {
      return {
        register: (definition) => { tabTypes.push(definition); return noop },
        get: () => undefined,
      }
    }
    if (name === 'sidebarRight') return { openTab: () => {} }
    return undefined
  },
  effect: (fn) => { fn(); return noop },
}
const plugin = captured.factory((name) => {
  if (name === 'react') return FakeReact
  throw new Error('unexpected require: ' + name)
})
plugin.apply(ctx)
const T = plugin.__test

// ── 1. 注册面（第 2 段：搬到右侧栏）────────────────────────────────────
log('== registration')
// 右栏 tab 类型在 ctx.sidebarRightTabs 注册（这里由桩收集）
const projectType = tabTypes.find((definition) => definition.id === T.M8_PROJECTS_ID)
check('右栏 tab 类型已注册（id = dsh-limbs-projects）', projectType !== undefined,
  JSON.stringify(tabTypes.map((definition) => definition.id)))
check('tab 类型 kind 是 limbs-projects', projectType?.kind === T.M8_PROJECTS_KIND,
  String(projectType?.kind))
check('tab 类型有引导页入口（右栏新建 tab 时能看到）',
  Array.isArray(projectType?.guide) && projectType.guide.length === 1)
// 两个 tab 并存：模块三的复盘 tab + 模块八的项目 tab 各注册一次，互不顶替
check('复盘 tab 与项目 tab 同时存在（kind 不同、id 不同）',
  tabTypes.length === 2
  && tabTypes.some((definition) => definition.kind === 'limbs-review')
  && tabTypes.some((definition) => definition.kind === 'limbs-projects'),
  JSON.stringify(tabTypes.map((definition) => definition.kind)))
const tabBodies = (registry.get('sidebar.right.pane.tab') || []).map((options) => options.key)
check('两个右栏 tab body 都注册了（dsh-limbs + dsh-limbs-projects）',
  tabBodies.includes('dsh-limbs') && tabBodies.includes('dsh-limbs-projects'),
  JSON.stringify(tabBodies))
// ⚠️ keyed 槽位的 `inject(sessionId)` 才是**面板拿到会话 id** 的唯一来源。
// 缺它 → props.sessionId 永远 undefined → 收尾请求不带 ?session= → 永远缺口令。
// （2026-11-29 真机踩到：改了 store 的 ensureBridge 还是灰的，就是因为这里没给 inject。）
{
  const body = (registry.get('sidebar.right.pane.tab') || [])
    .find((options) => options.key === 'dsh-limbs-projects')
  check('项目 tab body 声明了 inject（拿 sessionId 的唯一入口）',
    typeof body?.inject === 'function', typeof body?.inject)
  const faced = typeof body?.inject === 'function' ? body.inject('session-abc-1') : null
  check('inject(sessionId) 把 sessionId 交给面板',
    faced?.sessionId === 'session-abc-1', JSON.stringify(faced))
  check('没有 sessionId 时给空串（不是 undefined）',
    body?.inject(undefined)?.sessionId === '', JSON.stringify(body?.inject(undefined)))
}
const tabTitles = (registry.get('sidebar.right.pane.tab.title') || []).map((options) => options.key)
check('两个右栏 tab 标题都注册了',
  tabTitles.includes('dsh-limbs') && tabTitles.includes('dsh-limbs-projects'),
  JSON.stringify(tabTitles))
// Q19（2026-12-04 拍板）：左栏图标与 main 宽页都加回来了。
// 理由是右侧栏没有会话就不渲染 —— 只留右栏 tab 等于「必须先进对话才能进项目管理」。
check('模块八左栏 sidebar.panellist 入口已恢复（Q19）',
  (registry.get('sidebar.panellist') || []).some((options) => options.id === 'limbs-projects'),
  JSON.stringify((registry.get('sidebar.panellist') || []).map((options) => options.id)))
check('模块八 main 宽页已注册（Q19）',
  (registry.get('main') || []).some((options) => options.key === 'limbs-projects'),
  JSON.stringify((registry.get('main') || []).map((options) => options.key)))
check('会话标题行有「项目」入口（与「复盘」同排）',
  (registry.get('conversation.session.header.utilities') || []).some(
    (options) => options.id === 'limbs-projects-open'))
check('模块一模型座位仍以 priority=-1 遮蔽官方',
  (registry.get('conversation.input.model') || []).some((options) => options.priority === -1))
check('模块二模型管理页仍在（id limbs-model）',
  (registry.get('settings.section') || []).some((options) => options.id === 'limbs-model'))
check('模块三 Limbs 配置页仍在（id limbs）',
  (registry.get('settings.section') || []).some((options) => options.id === 'limbs'))
check('模块三复盘标题行入口仍在（id limbs-review）',
  (registry.get('conversation.session.header.utilities') || []).some(
    (options) => options.id === 'limbs-review'))
check('模块八没有往 settings.section 里塞第三个格子',
  (registry.get('settings.section') || []).length === 2,
  String((registry.get('settings.section') || []).length))

// ── 2. 独立 style 块：装入 + 热重载先清旧 ──────────────────────────────
log('== style block')
check('style 已装进页面', styles.some((node) => node.id === T.M8_STYLE_ID),
  JSON.stringify(styles.map((node) => node.id)))
check('style 装的是模块八自己的 CSS',
  styles.find((node) => node.id === T.M8_STYLE_ID)?.textContent === T.M8_CSS)
check('模块一的 style 也在、且文本没被换成 m8p',
  styles.find((node) => node.id === 'dsh-limbs-styles')?.textContent?.includes('.limbs-switchKnob')
  && !styles.find((node) => node.id === 'dsh-limbs-styles')?.textContent?.includes('.m8p-root'))

// ── 3. 假 Host + 一级页 ────────────────────────────────────────────────
log('== first-level page')
const DETAIL_BODY = {
  ok: true,
  path: 'D:\\Projects\\example-repo',
  title: 'dsh-limbs',
  registered: true,
  defaults: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
  config: { inject: false, write: true, ledgerRecent: 10, checkCommand: '' },
  configSources: { inject: 'project', write: 'project', ledgerRecent: 'default', checkCommand: 'default' },
  detail: {
    root: 'D:\\Projects\\example-repo', ledgerRows: [{ id: 't-20261127-07', archive: 't-20261127-07' }],
    pending: '', decided: '', statusSnapshot: '', statusCheckedAt: '2026-11-28',
    devlogs: [], hasProgress: true, hasStatus: true,
  },
  fileMap: { root: 'D:\\Projects\\example-repo', layers: [] },
}

const PROJECTS = [
  { root: 'D:\\Projects\\example-repo', title: 'dsh-limbs', registered: true, ledgerRows: 27, latestArchiveId: 't-20261127-07', devlogCount: 26, config: DETAIL_BODY.config, configExists: true, hasProgress: true, error: null },
  { root: 'D:\\workspace', title: 'SDH', registered: true, ledgerRows: 0, latestArchiveId: null, devlogCount: 0, config: {}, configExists: true, hasProgress: true, error: null },
  { root: 'D:\\Projects\\example-other', title: 'dsh-api-free-image', registered: true, ledgerRows: 0, latestArchiveId: null, devlogCount: 0, config: {}, configExists: true, hasProgress: true, error: null },
]

function makeStore(options = {}) {
  const calls = []
  const fetchImpl = (url, init) => {
    const method = init?.method ?? 'GET'
    calls.push({ url, method })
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
          ok: true, defaults: DETAIL_BODY.defaults,
          projects: options.projects ?? PROJECTS,
          fallback: null,
        }),
      })
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(DETAIL_BODY) })
  }
  return {
    store: T.createProjectsStore({
      bridge: { token: 't', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
      fetchImpl,
      lastUsed: options.lastUsed ?? {},
      updatedAtOf: options.updatedAtOf,
    }),
    calls,
  }
}

{
  const { store, calls } = makeStore({
    lastUsed: { 'D:\\workspace': Date.now() - 1000, 'D:\\Projects\\example-repo': Date.now() },
  })
  await store.loadList()
  const state = store.getSnapshot()
  check('一级页只发了一次 GET（读列表）',
    calls.filter((call) => String(call.url).endsWith('/limbs/handoff-config')).length === 1,
    JSON.stringify(calls.map((call) => call.url)))
  check('列表读到了三个项目', state.list.length === 3, String(state.list.length))
  check('按最近使用倒序（dsh-limbs 刚打开过）', state.list[0].root === 'D:\\Projects\\example-repo',
    JSON.stringify(state.list.map((item) => item.root)))
  check('全局默认被读进来', state.defaults?.inject === true, JSON.stringify(state.defaults))

  const view = render(T.LimbsProjectsPanel, { store, pluginCtx: undefined })
  const text = textOf(view)
  check('标题「项目管理」', text.includes('项目管理'))
  check('副标题「3 个工作区」', text.includes('3') && text.includes('个工作区'), text.slice(0, 120))
  check('三张卡都渲染出来', allByClass(view, 'pcard').length === 3,
    String(allByClass(view, 'pcard').length))
  check('整卡可点（不是只在名字上做链接）',
    allByClass(view, 'pcard').every((node) => node.type === 'div'
      && node.props?.role === 'button' && typeof node.props?.onClick === 'function'))
  check('整卡有可读名（屏读器 / UIA 认得出项目）',
    allByClass(view, 'pcard').every((node) => String(node.props?.['aria-label'] || '').startsWith('打开项目')))
  check('卡片有项目名 / 路径 / 统计 / 徽标',
    allByClass(view, 'pc-name').length === 3 && allByClass(view, 'pc-path').length === 3
    && allByClass(view, 'pc-stats').length === 3 && allByClass(view, 'badge').length === 3)
  check('有账表的卡片写「账表 27 条 · 最近收尾 11-27」',
    text.includes('27') && text.includes('11-27'), text.slice(0, 200))
  check('账表为 0 的卡片写「还没收尾」', text.includes('还没收尾'))
  check('页脚「按最近使用排序」', text.includes('按最近使用排序'))
  check('页脚「来自工作区登记」', text.includes('来自工作区登记'))
  check('卡片网格用 pgrid（断点交给 CSS）', allByClass(view, 'pgrid').length === 1)
  // 2026-12-08：受管卡上新增「项目名」输入框，所以不能再按「有没有 input」判搜索框；
  // 这里只看有没有「搜索项目…」那个输入。
  check('本机 3 个项目不出搜索框（设计稿 >6 才出）',
    hosts(view, 'input').every((node) => !String(node.props?.placeholder ?? '').includes('搜索')))
  // 头部现在并排两个入口：次「登记新工作区」（ghost）+ 主「+ 新建项目」。
  // 断言按类分开取，不能再用「第一个 newbtn」——那是次按钮。
  const createBtn = allByClass(view, 'newbtn')
    .find((node) => classesOf(node).includes('btn--primary'))
  const openBtn = allByClass(view, 'newbtn')
    .find((node) => classesOf(node).includes('newbtn--ghost'))
  check('「新建项目」入口在', text.includes('新建项目') && createBtn !== undefined,
    String(createBtn?.props?.disabled))
  check('「登记新工作区」入口在', text.includes('登记新工作区') && openBtn !== undefined,
    String(openBtn?.props?.title))
  // `pluginCtx: undefined` = 这个宿主没有目录选择器 → 两个入口都该置灰并写明原因，
  // 不许「看着能点、点了没反应」。能点的样子在 `.dev/projects-open-test.mjs` 里验。
  check('宿主没目录选择器时两个入口都置灰',
    createBtn?.props?.disabled === true && openBtn?.props?.disabled === true,
    `${createBtn?.props?.disabled} / ${openBtn?.props?.disabled}`)
  check('置灰原因写的是「没有目录选择器」而不是排期说明',
    String(createBtn?.props?.title ?? '').includes('目录选择器'),
    String(createBtn?.props?.title))

  // 点卡片 → 进二级页（不跳页）+ 记 lastUsedAt
  calls.length = 0
  allByClass(view, 'pcard')[1].props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const afterClick = store.getSnapshot()
  check('点卡片后 selected 指向该项目', afterClick.selected === 'D:\\workspace', String(afterClick.selected))
  check('点卡片发出详情 GET', calls.some((call) => String(call.url).includes('/limbs/handoff-project')),
    JSON.stringify(calls.map((call) => call.url)))
  check('进二级页记了 lastUsedAt',
    JSON.parse(globalThis.localStorage.getItem(T.M8_LAST_USED_KEY) ?? '{}')['D:\\workspace'] > 0,
    globalThis.localStorage.getItem(T.M8_LAST_USED_KEY))
  store.backToList()
  check('返回后回到列表', store.getSnapshot().selected === null)
}

// ── 4. 排序的三条判据（§7.2：lastUsedAt 优先，updatedAt 兜底）────────
log('== sorting')
{
  const list = [{ root: 'A' }, { root: 'B' }, { root: 'C' }]
  check('lastUsedAt 倒序', T.m8pSortProjects(list, { C: 300, A: 100 }, () => 0)
    .map((item) => item.root).join('') === 'CAB')
  check('没有记录时按工作区 updatedAt 兜底',
    T.m8pSortProjects(list, {}, (path) => (path === 'B' ? 500 : 0))[0].root === 'B')
  check('都没有时间就保持原序',
    T.m8pSortProjects(list, {}, () => 0).map((item) => item.root).join('') === 'ABC')
}

// ── 5. 空态 ①：一个项目都没有 ─────────────────────────────────────────
log('== 空态 ①：无项目')
{
  const { store } = makeStore({ projects: [] })
  await store.loadList()
  const view = render(T.LimbsProjectsPanel, { store, pluginCtx: undefined })
  const text = textOf(view)
  check('标题「还没有任何工作区」', text.includes('还没有任何工作区'))
  check('说明提到新建会生成 .dsh/handoff.yaml', text.includes('.dsh/handoff.yaml'))
  check('主按钮「新建项目」在', text.includes('新建项目'))
  check('次入口「登记新工作区」在', text.includes('登记新工作区'))
  check('空态不给假卡片（宁可空不撑满）', allByClass(view, 'pcard').length === 0)
  check('空态时顶部让位：不重复出现第二个「新建项目」',
    allByClass(view, 'newbtn').length === 0, String(allByClass(view, 'newbtn').length))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
