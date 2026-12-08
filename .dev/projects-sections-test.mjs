/**
 * 模块八 · 项目管理一级页（2026-12-08 分区改版）· 离线测试。
 *
 * 守四件事：
 *   ① 受管判据与分区（含「取消管理」标记、默认工作区优先）；
 *   ② 卡上动作与起名框（受管才给起名框；非受管给「管理 / 真删除」；
 *      默认工作区卡不给管理/删除）；
 *   ③ store 的四个动作真的打到对应接口（显示名 / 管理标记 / 初始化 / 真删除）；
 *   ④ 两个确认层（取消管理、真删除）的正文与按钮。
 *
 * 全部离线：假 bridge + 假 fetch + 微型 React 替身，不碰真仓库。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\projects-sections-test.mjs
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

log('== 1. 受管判据与分区（纯函数）')
{
  const managedRow = { registered: true, hasProgress: true, configExists: true }
  const bareRow = { registered: true, hasProgress: false, configExists: false }
  check('有 PROGRESS → 受管', T.m8pIsManaged(managedRow) === true)
  check('没有 PROGRESS / 配置 → 非受管', T.m8pIsManaged(bareRow) === false)
  check('「取消管理」标记压过文件判据',
    T.m8pIsManaged({ ...managedRow, ignored: true }) === false)
  check('未注册（registered=false）不算受管', T.m8pIsManaged({ registered: false, hasProgress: true }) === false)

  const rows = [
    { root: 'D:\\a', title: 'A', registered: true, hasProgress: true, configExists: true, isDefault: false, ignored: false },
    { root: 'D:\\b', title: 'B', registered: true, hasProgress: false, configExists: false, isDefault: false, ignored: false },
    { root: 'D:\\sdh', title: 'SDH', registered: true, hasProgress: false, configExists: false, isDefault: true, ignored: false },
    { root: 'D:\\c', title: 'C', registered: true, hasProgress: true, configExists: true, isDefault: false, ignored: true },
  ]
  const groups = T.m8pPartitionProjects(rows)
  check('受管组只收受管项目（A）', groups.managed.length === 1 && groups.managed[0].root === 'D:\\a')
  check('非受管组=未管理 + 被取消管理（B、C）', groups.unmanaged.length === 2
    && groups.unmanaged.some((item) => item.root === 'D:\\b')
    && groups.unmanaged.some((item) => item.root === 'D:\\c'))
  check('默认工作区单列（不进受管/非受管）', groups.defaults.length === 1
    && groups.defaults[0].root === 'D:\\sdh')
  check('默认工作区即使有配置也不进受管组', T.m8pPartitionProjects([
    { root: 'D:\\sdh', title: 'SDH', registered: true, hasProgress: true, configExists: true, isDefault: true },
  ]).defaults.length === 1)
}

log('== 2. 一级页渲染：分区 / 起名框 / 动作')
{
  const PROJECTS = [
    {
      root: 'D:\\Projects\\limbs', title: 'dsh-limbs', registered: true, hasProgress: true,
      configExists: true, ledgerRows: 3, latestArchiveId: null, displayName: '鲸鱼项目',
      ignored: false, isDefault: false, workspaceId: 'ws-1',
    },
    {
      root: 'D:\\Projects\\other', title: 'aices', registered: true, hasProgress: false,
      configExists: false, ledgerRows: 0, displayName: null, ignored: false,
      isDefault: false, workspaceId: 'ws-2',
    },
    {
      root: 'D:\\SDH', title: 'SDH', registered: true, hasProgress: false, configExists: false,
      ledgerRows: 0, displayName: null, ignored: false, isDefault: true, workspaceId: 'ws-3',
    },
  ]
  const page = render(T.M8ProjectsPage, {
    list: PROJECTS,
    phase: 'ready',
    error: null,
    onOpen: noop,
    onRename: noop,
    onManage: noop,
    onUnmanage: noop,
    onDelete: noop,
    globalOpen: false,
    onToggleGlobal: noop,
    globalPath: null,
    globalConfig: null,
  })
  const text = textOf(page)
  check('上=受管、下=非受管两个分区标题',
    text.includes('受管（1）') && text.includes('非受管（2）'), text.slice(0, 160))
  const cards = allByClass(page, 'pcard')
  check('三张卡都在', cards.length === 3, String(cards.length))
  const renameInputs = allByClass(page, 'pc-rename')
  check('只有受管卡有起名框（非受管不给）', renameInputs.length === 1, String(renameInputs.length))
  check('起名框占位写「给项目起个名字」',
    String(renameInputs[0]?.props?.placeholder ?? '') === T.M8.projectNamePlaceholder)
  check('起名框带了显示名', renameInputs[0]?.props?.value === '鲸鱼项目')
  const badges = allByClass(page, 'badge')
  check('受管徽章用蓝色类', badges.filter((node) => classesOf(node).includes('badge--on')).length === 1)
  check('非受管徽章', badges.filter((node) => classesOf(node).includes('badge--off')).length === 1)
  check('默认工作区徽章', badges.filter((node) => classesOf(node).includes('badge--default')).length === 1)
  check('默认工作区卡写「默认工作区」', text.includes('默认工作区'))
  const acts = allByClass(page, 'pact')
  check('受管卡给了「取消管理」', acts.some((node) => typeof node.props?.children === 'string'
    ? node.props.children === T.M8.unmanage
    : Array.isArray(node.props?.children) && node.props.children.includes(T.M8.unmanage)))
  check('非受管卡给了「管理」与「真删除」',
    acts.filter((node) => classesOf(node).includes('pact--primary')).length === 1
    && acts.filter((node) => classesOf(node).includes('pact--danger')).length === 1)
  const defaultCard = cards.find((node) => classesOf(node).includes('pcard--default'))
  check('默认工作区卡没有管理/删除按钮',
    defaultCard !== undefined && allByClass(page, 'pact').length === 3,
    String(allByClass(page, 'pact').length))
}

log('== 3. store 动作打到的接口')
{
  const PROJECTS = [
    {
      root: 'D:\\Projects\\limbs', title: 'dsh-limbs', registered: true, hasProgress: true,
      configExists: true, ledgerRows: 3, displayName: '鲸鱼项目', ignored: false,
      isDefault: false, workspaceId: 'ws-1',
    },
    {
      root: 'D:\\Projects\\other', title: 'aices', registered: true, hasProgress: false,
      configExists: false, ledgerRows: 0, displayName: null, ignored: false,
      isDefault: false, workspaceId: 'ws-2',
    },
    {
      root: 'D:\\Projects\\old', title: 'old', registered: true, hasProgress: true,
      configExists: true, ledgerRows: 1, displayName: '旧项目', ignored: true,
      isDefault: false, workspaceId: 'ws-4',
    },
  ]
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
    if (String(url).includes('project=name')) {
      const body = JSON.parse(init.body)
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({ ok: true, displayName: body.name === '' ? null : body.name }),
      })
    }
    if (String(url).includes('project=manage')) {
      const body = JSON.parse(init.body)
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, managed: body.managed }) })
    }
    if (String(url).includes('/limbs/handoff-create')) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({ ok: true, root: 'D:\\Projects\\other', files: [], skipped: [] }),
      })
    }
    if (String(url).endsWith('/limbs/handoff-config')) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({ ok: true, projects: PROJECTS, defaults: {}, fallback: null }),
      })
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) })
  }
  const store = T.createProjectsStore({
    bridge: { token: 't', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl,
    lastUsed: {},
    updatedAtOf: () => 0,
  })
  await store.loadList()

  await store.saveProjectName('D:\\Projects\\limbs', '新名字')
  const named = calls.find((call) => String(call.url).includes('project=name'))
  check('保存显示名走 PUT ?project=name', named?.method === 'PUT', JSON.stringify(calls))
  check('保存后列表项 displayName 更新',
    store.getSnapshot().list[0].displayName === '新名字',
    JSON.stringify(store.getSnapshot().list[0].displayName))

  await store.setManagedValue('D:\\Projects\\limbs', false)
  const managedCall = calls.find((call) => String(call.url).includes('project=manage'))
  check('取消管理走 PUT ?project=manage', managedCall?.method === 'PUT')
  check('取消管理后列表项 ignored=true', store.getSnapshot().list[0].ignored === true)

  store.requestUnmanage(PROJECTS[0])
  check('受管卡「取消管理」先开确认层',
    store.getSnapshot().pendingManage?.action === 'unmanage')
  await store.confirmManage({})
  check('确认后 pendingManage 关闭', store.getSnapshot().pendingManage === null)
  check('取消管理确认真写了标记', store.getSnapshot().list[0].ignored === true)

  store.requestManage(PROJECTS[2])
  check('有文件的非受管点「管理」→ 恢复确认层',
    store.getSnapshot().pendingManage?.action === 'manage')
  await store.cancelPendingManage()
  check('取消确认层不写盘', store.getSnapshot().pendingManage === null)

  store.requestManage(PROJECTS[1])
  // requestManage 内部 `void store.preflightInit(...)`：等预检的 fetch 回来再断言。
  await new Promise((resolve) => setTimeout(resolve, 20))
  const initCall = calls.find((call) => String(call.url).includes('/limbs/handoff-create')
    && call.method === 'GET')
  check('没有文件的非受管点「管理」→ 走一键初始化预检',
    initCall !== undefined && store.getSnapshot().pendingCreate?.via === 'init',
    JSON.stringify(store.getSnapshot().pendingCreate))
  store.cancelCreate()

  store.requestDelete(PROJECTS[1])
  const pending = store.getSnapshot().pendingDelete
  check('「真删除」先开确认层', pending?.workspaceId === 'ws-2', JSON.stringify(pending))
  let deletedId = null
  const fakeCtx = {
    remote: {
      workspace: {
        delete: async ({ workspaceId }) => {
          deletedId = workspaceId
          return { ok: true, value: { deleted: true } }
        },
      },
    },
  }
  await store.confirmDelete(fakeCtx)
  check('确认后真的调 remote.workspace.delete', deletedId === 'ws-2', String(deletedId))
  check('删除响应后重读列表（列表项还在，isDefault 等由 Host 给）',
    store.getSnapshot().list.length === 3)
}

log('== 4. 两个确认层')
{
  const manage = render(T.M8ManageConfirm, {
    pending: { root: 'D:\\Projects\\limbs', title: 'dsh-limbs', action: 'unmanage' },
    busy: false,
    onConfirm: noop,
    onCancel: noop,
  })
  const manageText = textOf(manage)
  check('取消管理确认层标题', manageText.includes(T.M8.unmanageTitle))
  check('取消管理确认层写清「文件一个不删、可逆」',
    manageText.includes(T.M8.unmanageBody), manageText.slice(0, 120))
  check('取消管理确认按钮在',
    allByClass(manage, 'btn').some((node) => node.props?.children === T.M8.unmanageConfirmGo))

  const remove = render(T.M8DeleteConfirm, {
    pending: { root: 'D:\\Projects\\other', title: 'aices', workspaceId: 'ws-2' },
    busy: false,
    onConfirm: noop,
    onCancel: noop,
  })
  const removeText = textOf(remove)
  check('真删除确认层标题', removeText.includes(T.M8.deleteTitle))
  check('真删除确认层写清「只移除工作区登记、不删目录/文件/会话」',
    removeText.includes(T.M8.deleteBody), removeText.slice(0, 120))
  check('真删除确认按钮在',
    allByClass(remove, 'btn').some((node) => node.props?.children === T.M8.deleteConfirmGo))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
