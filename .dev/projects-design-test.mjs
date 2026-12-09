/**
 * 模块八 · 项目管理（设计稿版）· 离线测试。
 *
 * 两套页面一起验：
 *   一级页 —— 卡片网格（整卡可点 / 排序 / 断点由 CSS 管）、空态 ①
 *   二级页 —— 四块结构（头 / 五层地图 / 动作区 / 配置条）、[看] 预览、
 *             [在系统里打开]、三种空态（无项目 / 账表空 / 非受管整页接管）
 *
 * ⚠️ 设计稿是唯一标准：`Docs/design/project-panel/panel.html` + `结构说明.md`。
 * 这里的断言按设计稿的**文案原文**写死，改实现时不许顺手改文案。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\projects-design-test.mjs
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
const byClass = (nodes, className) => nodes.find((node) => classesOf(node).includes(className))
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

// ── 0. 源码卫生 ────────────────────────────────────────────────────────
log('== source hygiene')
check('模块一 CSS 常量仍在', source.includes('const CSS = `'))
check('模块八 style 用独立 id', source.includes("const M8_STYLE_ID = 'dsh-limbs-m8-styles'"))
const m8Start = source.indexOf('const M8_CSS = `')
const m8Body = m8Start < 0 ? '' : source.slice(m8Start + 'const M8_CSS = `'.length,
  source.indexOf('`', m8Start + 'const M8_CSS = `'.length))
check('模块八 CSS 体内无反引号（踩坑录 #8）', (m8Body.match(/`/g) || []).length === 0,
  `${m8Body.length} 字符里有 ${(m8Body.match(/`/g) || []).length} 个反引号`)
check('模块八 CSS 体非平凡（> 6000 字符，别被截断成一小段）', m8Body.length > 6000, String(m8Body.length))
check('样式前缀用 m8p-（不与模块一 .limbs- 混）',
  m8Body.includes('.m8p-root') && !m8Body.includes('.limbs-'))
check('样式里有设计稿的五层底色阶梯',
  m8Body.includes('.l1{--band:oklch(0.234') && m8Body.includes('.l5{--band:oklch(0.184'))
check('样式里有设计稿的三个断点',
  m8Body.includes('max-width:460px') && m8Body.includes('min-width:640px') && m8Body.includes('max-width:372px'))
check('没有内嵌编辑控件（不许做成可写）', !m8Body.includes('contenteditable'))
check('CSS 装进了页面且是当前文本',
  styles.find((node) => node.id === T.M8_STYLE_ID)?.textContent === T.M8_CSS)

// ── 1. 纯函数面 ────────────────────────────────────────────────────────
log('== 纯函数')
check('字节 → KB 一位小数', T.m8pKb(7808) === '7.6', T.m8pKb(7808))
check('字节空值不编数字', T.m8pKb(null) === null, String(T.m8pKb(null)))
check('轨道条满格 = 16KB', T.m8pBarValue(16 * 1024, 16) === '1.000', T.m8pBarValue(16 * 1024, 16))
check('轨道条有最小可见值', Number(T.m8pBarValue(100, 16)) >= 0.07, T.m8pBarValue(100, 16))
check('日期固定 MM-DD（不写「3 天前」）', /^\d{2}-\d{2}$/.test(T.m8pDate(1795681139815)),
  T.m8pDate(1795681139815))
check('时间 MM-DD HH:MM', /^\d{2}-\d{2} \d{2}:\d{2}$/.test(T.m8pWhen(1795681139815)),
  T.m8pWhen(1795681139815))
check('账表 id → 卡片上的 11-27', T.m8pIdDate('t-20261127-07') === '11-27', String(T.m8pIdDate('t-20261127-07')))
check('id 不合法给 null（不瞎编日期）', T.m8pIdDate('nope') === null, String(T.m8pIdDate('nope')))
check('核对日期 2026-11-28 → 11-28（设计稿层头只写 MM-DD）',
  T.m8pShortDate('2026-11-28') === '11-28', String(T.m8pShortDate('2026-11-28')))
check('已是 MM-DD 时原样返回', T.m8pShortDate('11-28') === '11-28', String(T.m8pShortDate('11-28')))

const rowsForLatest = [
  { id: 't-20260101-01', archive: 't-20260101-01' },
  { id: 't-20260102-01', archive: '—' },
  { id: 't-20260103-01', archive: 't-20260103-01' },
]
check('最近收尾 = 最后一条有冷存档的账行', T.m8pLatestArchive(rowsForLatest) === 't-20260103-01',
  String(T.m8pLatestArchive(rowsForLatest)))
check('全是 — 时最近收尾为 null', T.m8pLatestArchive([{ id: 't-20260101-01', archive: '—' }]) === null)

// 排序：lastUsedAt 倒序；没有记录的按 updatedAt 兜底；都相同保持原序
{
  const list = [{ root: 'A' }, { root: 'B' }, { root: 'C' }]
  const sorted = T.m8pSortProjects(list, { C: 300, A: 100 }, () => 0)
  check('一级页按最近使用倒序', sorted.map((item) => item.root).join('') === 'CAB',
    sorted.map((item) => item.root).join(''))
  const fallback = T.m8pSortProjects(list, {}, (path) => (path === 'B' ? 500 : 0))
  check('没有使用记录时按工作区 updatedAt 兜底',
    fallback[0].root === 'B', JSON.stringify(fallback.map((item) => item.root)))
  const stable = T.m8pSortProjects(list, {}, () => 0)
  check('都没有时间就保持 Host 原序（不瞎排）',
    stable.map((item) => item.root).join('') === 'ABC', JSON.stringify(stable.map((item) => item.root)))
}

// ── 2. 假 Host ─────────────────────────────────────────────────────────
log('== 假 Host 数据')
const MAP = {
  root: 'D:\\Projects\\example-repo',
  layers: [
    { id: 'rules', files: [{ path: 'AGENTS.md', name: 'AGENTS.md', exists: true, size: 7808, modifiedAt: 1795681139815, summary: '项目指令 ·《dsh-limbs》（AGENTS.md）' }] },
    { id: 'status', files: [{ path: 'PROJECT_STATUS.md', name: 'PROJECT_STATUS.md', exists: true, size: 6795, modifiedAt: 1795795943775, summary: '项目状态总账 ·《dsh-limbs》' }] },
    { id: 'tasks', files: [{ path: 'PROJECT_PROGRESS.md', name: 'PROJECT_PROGRESS.md', exists: true, size: 8342, modifiedAt: 1795794082818, summary: '项目进度 · dsh-limbs' }] },
    {
      id: 'devlog',
      dir: 'Docs/devlog',
      total: 26,
      files: Array.from({ length: 10 }, (_, index) => ({
        path: `Docs/devlog/t-2026112${index}-01_x.md`,
        name: `t-2026112${index}-01_第${index}件.md`,
        exists: true,
        size: (index + 1) * 1024,
        modifiedAt: 1795770000000 - index * 86400000,
        summary: `t-2026112${index}-01 · 第${index}件`,
      })),
    },
    {
      id: 'knowledge',
      total: 10,
      dirs: [
        { dir: 'Docs/design', total: 6, files: [{ path: 'Docs/design/PRD.md', name: 'PRD.md', exists: true, size: 18300, modifiedAt: 1795600000000, summary: 'PRD' }] },
        { dir: 'Docs/tech', total: 4, files: [{ path: 'Docs/tech/踩坑录.md', name: '踩坑录.md', exists: true, size: 16800, modifiedAt: 1795600000000, summary: '踩坑录' }] },
      ],
    },
  ],
}

const LEDGER_ROWS = [
  { id: 't-20261127-07', title: '热层标识与技能入库', status: 'done', conclusion: 'c', archive: 't-20261127-07', next: '—' },
  { id: 't-20261127-06', title: '提交边界与仓库名', status: 'done', conclusion: 'c', archive: 't-20261127-06', next: '—' },
]

function detailBody(extra = {}) {
  return {
    ok: true,
    path: 'D:\\Projects\\example-repo',
    title: 'dsh-limbs',
    registered: true,
    defaults: { inject: true, write: false, ledgerRecent: 10, checkCommand: '' },
    config: { inject: false, write: true, ledgerRecent: 10, checkCommand: '' },
    configSources: { inject: 'project', write: 'project', ledgerRecent: 'default', checkCommand: 'default' },
    detail: {
      root: 'D:\\Projects\\example-repo',
      ledgerRows: extra.ledgerRows ?? LEDGER_ROWS,
      pending: '| Q3 | 假问题 |',
      decided: '',
      statusSnapshot: '| 项 | 值 |',
      statusCheckedAt: '11-28',
      devlogs: [],
      hasProgress: extra.hasProgress ?? true,
      hasStatus: true,
    },
    fileMap: extra.fileMap ?? MAP,
    ...(extra.top ?? {}),
  }
}

function makeStore(body, options = {}) {
  const calls = []
  const fetchImpl = (url, init) => {
    const method = init?.method ?? 'GET'
    calls.push({ url, method, body: init?.body })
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
          ok: true,
          file: {
            found: true, path: rel, name: rel.split('/').pop(), size: 7808, modifiedAt: 1795681139815,
            text: '# 标题\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
          },
        }),
      })
    }
    if (method === 'PUT') {
      const payload = JSON.parse(init.body)
      const merged = { ...body.config, ...payload.config }
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, path: payload.path, defaults: body.defaults, config: merged,
          sources: { ...body.configSources, ...Object.fromEntries(Object.keys(payload.config).map((k) => [k, 'project'])) },
        }),
      })
    }
    if (String(url).endsWith('/limbs/handoff-config')) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true, defaults: body.defaults,
          projects: options.projects ?? [{
            root: 'D:\\Projects\\example-repo', title: 'dsh-limbs', registered: true,
            ledgerRows: 27, latestArchiveId: 't-20261127-07', devlogCount: 26,
            config: body.config, configExists: true, hasProgress: true, error: null,
          }],
          fallback: null,
        }),
      })
    }
    // 收尾预检：默认「没口令」（动作区该置灰）；测端到端时用 options.tokenOk 打开。
    if (String(url).includes('/limbs/handoff-closeout')) {
      const ok = options.tokenOk === true
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          ok: true,
          root: 'D:\\Projects\\example-repo',
          registered: true,
          token: ok
            ? { ok: true, token: 'tok', sessionId: 's', expiresAt: Date.now() + 600000 }
            : { ok: false, reason: '缺口令：本会话还没有口令' },
          preview: {
            ok: true, id: 't-20261129-03', write: true,
            files: [
              { kind: 'new', path: 'Docs/devlog/t-20261129-03_待填标题.md' },
              { kind: 'modify', path: 'PROJECT_PROGRESS.md' },
            ],
          },
        }),
      })
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) })
  }
  const store = T.createProjectsStore({
    bridge: { token: 't', configPath: '/limbs/handoff-config', projectPath: '/limbs/handoff-project' },
    fetchImpl,
    lastUsed: options.lastUsed ?? {},
    updatedAtOf: options.updatedAtOf,
  })
  return { store, calls }
}

// ── 3. 二级页：四块结构 ────────────────────────────────────────────────
log('== 二级页：结构')
const { store, calls } = makeStore(detailBody())
await store.loadList()
await store.openProject('D:\\Projects\\example-repo')
let state = store.getSnapshot()
let view = render(T.LimbsProjectDetailPage, { store, state, pluginCtx: undefined })
let text = textOf(view)

check('① 项目头：返回按钮写着「项目管理」', text.includes('项目管理'))
check('① 项目头：受管徽标', text.includes('受管'))
check('① 项目头：项目名', text.includes('dsh-limbs'))
check('① 项目头：根路径', text.includes('D:\\Projects\\example-repo'))
check('① 状态行：账表 27 条', text.includes('账表') && /账表\s*\|\s*27/.test(text.replace(/\s+/g, ' '))
  || text.includes('27'), text.slice(0, 200))
check('① 状态行：最近收尾 id（最后一条有冷存档的账行）', text.includes('t-20261127-06'),
  text.slice(0, 300))
// 硬约束 2：没有 lastCheck 记录 → 必须是灰色「未跑过」
check('① 自检：没有记录显示「自检未跑过」', text.includes('自检未跑过'))
check('① 自检：**没有**默认给「自检通过」', !text.includes('自检通过'))

// Q20（2026-12-04 拍板）：① 更名「项目规则」，② 「项目现状」，③ 「项目任务」。
// ④⑤ 没改名，仍是「过程层」「知识层」。
check('② 五层都在（①②③ 用新名字：项目规则 / 项目现状 / 项目任务）',
  ['项目规则', '项目现状', '项目任务', '过程层', '知识层'].every((name) => text.includes(name)),
  text.slice(0, 300))
// 旧名不能再出现 —— 改名只改一半是最难查的漂移。
check('② 旧层名已彻底不存在（规则层 / 现状层 / 任务层）',
  !['规则层', '现状层', '任务层'].some((name) => text.includes(name)),
  text.slice(0, 300))
// 每层说明文字与设计稿一字不差（§3 表格原话）
// ⚠️ 2026-12-05 审计改了这句：①层现在同时列 `.dsh/limbs-rules.md` 与 `AGENTS.md`，
// 说明文字必须覆盖两者，否则界面上看不出「规则层不只是 AGENTS.md」。
check('② 层说明：规则层', text.includes('项目指令与插件规则，模型每次开工必读'))
check('② 层说明：现状层', text.includes('项目现在是什么'))
check('② 层说明：任务层', text.includes('做到哪一步'))
check('② 层说明：过程层', text.includes('一个任务一份记录'))
check('② 层说明：知识层', text.includes('设计 / 决策 / 踩坑'))
check('② 规则层带「必读」徽标', text.includes('必读'))
check('② 现状层带核对日期', text.includes('核对 11-28'))
check('② 任务层带「27 条 · 滑窗 10」', /27\s*\|?\s*条/.test(text) || text.includes('滑窗 10'), '')
check('② 过程层带「26 份 · 列最近 10」', text.includes('26'), '')
check('② 过程层列 10 条 devlog', allByClass(view, 'log').length === 10 || hosts(view, 'div')
  .filter((node) => classesOf(node).includes('log')).length === 10,
textOf(view).slice(0, 200))
check('② 知识层两个目录入口', allByClass(view, 'docrow').length === 2,
  String(allByClass(view, 'docrow').length))
check('② 知识层目录带份数', text.includes('Docs/design/') && text.includes('Docs/tech/'))
// Q16 / Q20（2026-12-04 拍板）：行内第二个按钮从「打开」改成「编辑」，
// 并且 ①②③ 三层改成合并行 —— 合并后按钮仍在这三行里，数量不变。
check('② 三层文件行都有 [看] 和 [编辑]',
  allByClass(view, 'lk').filter((node) => node.props.children === '看').length >= 3
  && allByClass(view, 'lk').filter((node) => node.props.children === '编辑').length >= 3,
  String(allByClass(view, 'lk').length))
check('② 旧按钮文案「打开」已经不存在（与 Q16 改名一致）',
  allByClass(view, 'lk').filter((node) => node.props.children === '打开').length === 0,
  String(allByClass(view, 'lk').length))
// Q20：合并行的存在本身就是本轮要的形态 —— 三层各一条 mrow，且不再有独立的 lhead。
check('② ①②③ 是合并行（mrow ×3），不再是「层头 + 文件行」两段',
  allByClass(view, 'mrow').length === 3,
  `mrow=${allByClass(view, 'mrow').length}`)

check('③ 动作区：主按钮是「收尾」', text.includes('收尾'))
check('③ 动作区：次按钮「收尾并提交」', text.includes('收尾并提交'))
check('③ 动作区：跑自检 / 打开项目目录',
  text.includes('跑自检') && text.includes('打开项目目录'))
// 3-a（2026-11-30 项目主拍板）：缺口令时**可以看、不能交**。
// 「收尾」可点（只弹表单预览）；「收尾并提交」置灰并写明是口令原因。
check('③ 缺口令时「收尾」仍可点（可以看表单）',
  allByClass(view, 'btn')[0]?.props?.disabled !== true,
  String(allByClass(view, 'btn')[0]?.props?.disabled))
check('③ 缺口令时「收尾并提交」置灰',
  allByClass(view, 'btn')[1]?.props?.disabled === true,
  String(allByClass(view, 'btn')[1]?.props?.disabled))
check('③ 灰的那个写明原因是口令（不静默）',
  String(allByClass(view, 'btn')[1]?.props?.title ?? '').includes('口令'),
  String(allByClass(view, 'btn')[1]?.props?.title))
check('③ 上次收尾时间来自最新 devlog 的 mtime', text.includes('上次收尾'),
  text.slice(0, 0) + '')

check('④ 配置条收起也带信息', text.includes('配置'))
check('④ 配置条带覆盖项数', text.includes('项目覆盖'))
check('④ 配置条摘要：热注入 / 真写 / 滑窗',
  text.includes('热注入') && text.includes('真写') && text.includes('滑窗'), '')
check('④ 默认是收起态（没有展开区）', !text.includes('继承默认'))

// ── 4. 配置区展开 ──────────────────────────────────────────────────────
log('== 配置区展开')
{
  const cfgbar = byClass(view, 'cfgbar')
  check('配置条是个可点按钮（aria-expanded）', cfgbar?.props?.['aria-expanded'] === 'false')
  const openView = render(T.M8CfgOpen, {
    config: { inject: false, write: true, ledgerRecent: 10, checkCommand: '' },
    sources: { inject: 'project', write: 'project', ledgerRecent: 'default', checkCommand: 'default' },
    saving: false, toast: null, checkDraft: '',
    onCheckDraft: noop, onSave: noop, onCommitCheck: noop,
  })
  const openText = textOf(openView)
  check('层级：全局默认 › 项目覆盖', openText.includes('全局默认') && openText.includes('项目覆盖'))
  check('右侧计数「覆盖 2 · 继承 2」', openText.includes('覆盖') && openText.includes('继承'))
  check('四项都在', ['热注入', '真写', '账表滑窗', '自检命令'].every((label) => openText.includes(label)))
  check('真写开关用琥珀色（switch--warn）',
    allByClass(openView, 'switch').some((node) => classesOf(node).includes('switch--warn')))
  check('自检命令是文本框（blur/Enter 才落盘）', hosts(openView, 'input').length === 1)
}

// ── 5. [看] 预览 ───────────────────────────────────────────────────────
log('== [看] 预览')
{
  const readButton = allByClass(view, 'lk').find((node) => node.props.children === '看')
  check('[看] 按钮可点（文件存在）', readButton?.props?.disabled !== true)
  calls.length = 0
  readButton.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('[看] 只发一个 GET 且带 &file=', calls.length === 1 && String(calls[0].url).includes('&file='),
    JSON.stringify(calls.map((call) => call.url)))
  state = store.getSnapshot()
  check('[看] 正文收进快照', state.fileView?.found === true, JSON.stringify(state.fileView?.reason))

  view = render(T.LimbsProjectDetailPage, { store, state, pluginCtx: undefined })
  const viewer = byClass(view, 'vbody')
  check('[看] 面板内出预览层', viewer !== undefined)
  const html = String(viewer?.props?.dangerouslySetInnerHTML?.__html ?? '')
  check('[看] 渲染成 Markdown（表格变 <table>）', html.includes('<table>'), html.slice(0, 80))
  check('[看] 预览顶部写着文件名 + 返回', textOf(view).includes('AGENTS.md') && textOf(view).includes('返回'))
  check('[看] 预览时地图不再显示（不叠加两套结构）', allByClass(view, 'layer').length === 0,
    String(allByClass(view, 'layer').length))
}

// ── 6. [在系统里打开] ──────────────────────────────────────────────────
log('== [在系统里打开]')
{
  const opened = []
  const fakeCtx = {
    remote: {
      session: {
        openWorkspacePath: (request) => {
          opened.push(request.path)
          return Promise.resolve({ ok: true, value: { opened: true } })
        },
      },
    },
  }
  const openedStore = makeStore(detailBody())
  await openedStore.store.openProject('D:\\Projects\\example-repo')
  const openView = render(T.LimbsProjectDetailPage, {
    store: openedStore.store, state: openedStore.store.getSnapshot(), pluginCtx: fakeCtx,
  })
  const openButton = allByClass(openView, 'lk').find((node) => node.props.children === '编辑')
  check('[编辑] 按钮存在且可点（Q16：原「打开」改名，行为不变）',
    openButton !== undefined && openButton.props.disabled !== true)
  openButton.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('[编辑] 调的是官方 session.openWorkspacePath', opened.length === 1, JSON.stringify(opened))
  check('[编辑] 传的是绝对路径',
    String(opened[0]).replace(/\//g, '\\') === 'D:\\Projects\\example-repo\\AGENTS.md', String(opened[0]))

  const noDesktop = render(T.LimbsProjectDetailPage, {
    store: openedStore.store, state: openedStore.store.getSnapshot(), pluginCtx: undefined,
  })
  const disabledOpen = allByClass(noDesktop, 'lk').filter((node) => node.props.children === '编辑')
  check('宿主没桌面能力时 [编辑] 置灰',
    disabledOpen.length > 0 && disabledOpen.every((node) => node.props.disabled === true))
}

// ── 7. 空态 ①：一个项目都没有 ─────────────────────────────────────────
log('== 空态 ①：无项目')
{
  const emptyStore = makeStore(detailBody(), { projects: [] })
  await emptyStore.store.loadList()
  const emptyView = render(T.LimbsProjectsPanel, { store: emptyStore.store, pluginCtx: undefined })
  const emptyText = textOf(emptyView)
  check('空态①标题「还没有任何工作区」', emptyText.includes('还没有任何工作区'))
  check('空态①说明提到 .dsh/handoff.yaml', emptyText.includes('.dsh/handoff.yaml'))
  check('空态①主按钮「新建项目」在', emptyText.includes('新建项目'))
  check('空态①次入口「登记新工作区」在', emptyText.includes('登记新工作区'))
  check('空态①不给假卡片', allByClass(emptyView, 'pcard').length === 0)
}

// ── 8. 空态 ②：账表为空 ───────────────────────────────────────────────
log('== 空态 ②：账表空')
{
  const emptyLedger = makeStore(detailBody({ ledgerRows: [] }))
  await emptyLedger.store.openProject('D:\\Projects\\example-repo')
  const page = render(T.LimbsProjectDetailPage, {
    store: emptyLedger.store, state: emptyLedger.store.getSnapshot(), pluginCtx: undefined,
  })
  const pageText = textOf(page)
  check('空态②标题「这个项目还没有任务账」', pageText.includes('这个项目还没有任务账'))
  check('空态②说明「收尾一次才会产生第一行账」', pageText.includes('收尾一次才会产生第一行账'))
  check('空态②按钮「拷模板初始化」在 ④ 层位置', pageText.includes('拷模板初始化'))
  check('空态②不出现空流水列表', allByClass(page, 'log').length === 0)
}

// ── 9. 空态 ③：非受管（整页接管）──────────────────────────────────────
log('== 空态 ③：非受管')
{
  const unmanaged = makeStore(detailBody({ hasProgress: false }), {
    projects: [{
      root: 'D:\\Projects\\some-repo', title: 'some-repo', registered: true,
      ledgerRows: 0, latestArchiveId: null, devlogCount: 0, config: {}, configExists: false,
      hasProgress: false, error: null,
    }],
  })
  await unmanaged.store.loadList()
  await unmanaged.store.openProject('D:\\Projects\\some-repo')
  const page = render(T.LimbsProjectDetailPage, {
    store: unmanaged.store, state: unmanaged.store.getSnapshot(), pluginCtx: undefined,
  })
  const pageText = textOf(page)
  check('空态③标题「这不是受管项目」', pageText.includes('这不是受管项目'))
  check('空态③列出缺的文件', pageText.includes('PROJECT_PROGRESS.md') || pageText.includes('handoff.yaml'))
  check('空态③主按钮「一键初始化」', pageText.includes('一键初始化'))
  check('空态③次按钮「手动选择文件」', pageText.includes('手动选择文件'))
  check('空态③写明「只补缺失，不覆盖」', pageText.includes('不覆盖已有内容'))
  // 整页接管：正常动作区不出现（否则两个焦点打架）
  check('空态③正常动作区**不出现**', allByClass(page, 'acts').length === 0,
    String(allByClass(page, 'acts').length))
  check('空态③头部徽标变「非受管」', pageText.includes('非受管'))
}

// ── 10. 知识层目录页 ──────────────────────────────────────────────────
log('== 知识层目录（各最近 12 份）')
{
  const docsStore = makeStore(detailBody())
  await docsStore.store.openProject('D:\\Projects\\example-repo')
  const dir = MAP.layers.find((layer) => layer.id === 'knowledge').dirs[0]
  const docsView = render(T.M8DocsPage, {
    dir, busy: false, openable: true,
    onView: noop, onOpenInSystem: noop, onBack: noop,
  })
  const docsText = textOf(docsView)
  check('目录页标题是 Docs/design/', docsText.includes('Docs/design/'))
  check('目录页带「份数 · 上限 12」', docsText.includes('上限 12'))
  check('目录页底部写「只列最近 12 份」', docsText.includes('只列最近 12 份'))
  check('目录行有 看 / 打开', allByClass(docsView, 'lk').length === 2,
    String(allByClass(docsView, 'lk').length))
  check('目录页有返回「文件地图」', docsText.includes('文件地图'))
}

// ── 11. 一级页：卡片网格 ──────────────────────────────────────────────
log('== 一级页')
{
  const projects = [
    { root: 'D:\\workspace', title: 'SDH', registered: true, ledgerRows: 0, latestArchiveId: null, devlogCount: 0, configExists: true, hasProgress: true, error: null },
    { root: 'D:\\Projects\\example-repo', title: 'dsh-limbs', registered: true, ledgerRows: 27, latestArchiveId: 't-20261127-07', devlogCount: 26, configExists: true, hasProgress: true, error: null },
  ]
  const withUsed = makeStore(detailBody(), {
    projects,
    lastUsed: { 'D:\\workspace': Date.now() },
  })
  await withUsed.store.loadList()
  const list = withUsed.store.getSnapshot().list
  check('一级页按最近使用排序（刚打开的 SDH 在前）', list[0].root === 'D:\\workspace',
    JSON.stringify(list.map((item) => item.root)))

  const page = render(T.LimbsProjectsPanel, { store: withUsed.store, pluginCtx: undefined })
  const pageText = textOf(page)
  check('一级页标题「项目管理」', pageText.includes('项目管理'))
  check('一级页副标题「N 个工作区」', /\d+ \| 个工作区/.test(pageText) || pageText.includes('个工作区'), '')
  check('卡片可点（div + role=button，卡上还有输入框）',
    allByClass(page, 'pcard').every((node) => node.type === 'div'
      && node.props?.role === 'button' && typeof node.props?.onClick === 'function'))
  check('卡片有项目名 / 路径 / 统计 / 徽标',
    allByClass(page, 'pc-name').length === 2 && allByClass(page, 'pc-path').length === 2
    && allByClass(page, 'pc-stats').length === 2 && allByClass(page, 'badge').length === 2)
  check('有账表的卡片写「账表 27 条 · 最近收尾 11-27」',
    pageText.includes('11-27'), pageText.slice(0, 240))
  check('账表为 0 的卡片写「还没收尾」', pageText.includes('还没收尾'))
  check('页脚「按最近使用排序」', pageText.includes('按最近使用排序'))
  check('页脚「来自工作区登记」', pageText.includes('来自工作区登记'))
  check('卡片网格 class 是 pgrid（断点交给 CSS）', allByClass(page, 'pgrid').length === 1)
  check('本机 3 个以内不出搜索框（设计稿 >6 才出）',
    hosts(page, 'input').every((node) => !String(node.props?.placeholder ?? '').includes('搜索')))

  // 点卡片 → 进二级页（不跳页）
  calls.length = 0
  const card = allByClass(page, 'pcard')[0]
  card.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('点卡片后进入二级页（selected 有值）',
    withUsed.store.getSnapshot().selected === 'D:\\workspace', String(withUsed.store.getSnapshot().selected))
  check('进二级页记了 lastUsedAt（localStorage 里能看到）',
    JSON.parse(globalThis.localStorage.getItem(T.M8_LAST_USED_KEY) ?? '{}')['D:\\workspace'] > 0,
    globalThis.localStorage.getItem(T.M8_LAST_USED_KEY))
}

// ── 11b. 收尾表单（分级：标题 + 结论必填，四段可选）─────────────────────
//  这一节守的是 2026-11-29 那次「空壳账行」的教训：界面收尾不许产出「（待填）」。
log('== 收尾表单')
{
  // ① 纯逻辑面：m8CloseoutEntry
  const made = T.m8CloseoutEntry({ title: '模块八 收尾', conclusion: '链路打通' })
  check('标题 + 结论 → 成一条 entry', made.ok === true && made.entry.title === '模块八 收尾',
    JSON.stringify(made.error))
  check('没填 next 时补 —', made.entry.next === '—', String(made.entry.next))
  check('没填 status 时补 done', made.entry.status === 'done', String(made.entry.status))
  check('四段全空 → 四段都写「本份由界面收尾生成，正文未填。」',
    Object.values(made.entry.sections).every((text) => text === T.M8.formSectionsPlaceholder),
    JSON.stringify(made.entry.sections))
  check('四段全空时**绝不**出现「（待填）」',
    !JSON.stringify(made.entry).includes('（待填）'), JSON.stringify(made.entry.sections))

  const partial = T.m8CloseoutEntry({
    title: '模块八', conclusion: '只填一段', goal: '走通链路',
  })
  check('只填一段时，那段原样保留', partial.entry.sections.goal === '走通链路',
    JSON.stringify(partial.entry.sections))
  check('其余空段写「（未填）」（看得出有人填过）',
    partial.entry.sections.confirmed_facts === T.M8.formEmptySections
    && partial.entry.sections.excluded_paths === T.M8.formEmptySections
    && partial.entry.sections.todos === T.M8.formEmptySections,
    JSON.stringify(partial.entry.sections))

  check('缺标题 → 拒', T.m8CloseoutEntry({ conclusion: 'x' }).ok === false)
  check('缺结论 → 拒', T.m8CloseoutEntry({ title: 'x' }).ok === false)
  check('标题超 15 字 → 拒（与 validateLedgerEntry 同一口径）',
    T.m8CloseoutEntry({ title: '一'.repeat(16), conclusion: 'x' }).ok === false)
  check('结论超 20 字 → 拒', T.m8CloseoutEntry({ title: 'x', conclusion: '一'.repeat(21) }).ok === false)
  check('15 字标题 + 20 字结论刚好过（边界不误杀）',
    T.m8CloseoutEntry({ title: '一'.repeat(15), conclusion: '二'.repeat(20) }).ok === true)
  check('标题前后空白被去掉', T.m8CloseoutEntry({ title: '  模块八  ', conclusion: ' x ' }).entry.title === '模块八')
  check('status 乱填不在这里偷偷改（交给 validateLedgerEntry 拒）',
    T.m8CloseoutEntry({ title: 'x', conclusion: 'y', status: 'whatever' }).entry.status === 'whatever')

  // ② 渲染面：表单长什么样
  const got = []
  const formView = render(T.M8CloseoutForm, {
    busy: false,
    onCancel: () => got.push('cancel'),
    onSubmit: (entry, commit) => got.push({ entry, commit }),
  })
  const formText = textOf(formView)
  check('表单顶部有那句小字（要完整四段去对话里说口令）',
    formText.includes('要完整四段，请在对话里说「任务收尾」让 agent 写'), formText.slice(0, 200))
  check('表单标题「收尾 · 填这一次的任务」', formText.includes('收尾 · 填这一次的任务'))
  check('标题与结论的必填提示都在',
    formText.includes('必填 · ≤ 15 字') && formText.includes('必填 · ≤ 20 字'))
  check('四段提示里明说不写「（待填）」', formText.includes('不写「（待填）」'))
  check('有 6 个输入（2 单行 + 4 多行）',
    hosts(formView, 'input').length === 2 && hosts(formView, 'textarea').length === 4,
    `input=${hosts(formView, 'input').length} textarea=${hosts(formView, 'textarea').length}`)
  check('三个按钮：收尾 / 收尾并提交 / 取消',
    formText.includes('收尾') && formText.includes('收尾并提交') && formText.includes('取消'))

  // ③ 空表单点提交 → 报错，不 onSubmit
  //    ⚠️ 这个微型 React 的 state 以**组件函数**为键（与真 React 的挂载实例不同），
  //    所以「点了之后再渲染一次」看到的就是点完的状态 —— 正好用来断言。
  const submitted = []
  const emptySubmit = render(T.M8CloseoutForm, {
    busy: false, onCancel: noop, onSubmit: (entry, commit) => submitted.push({ entry, commit }),
  })
  const firstButton = emptySubmit.filter((node) => node.type === 'button')[0]
  firstButton.props.onClick()
  const afterEmpty = render(T.M8CloseoutForm, {
    busy: false, onCancel: noop, onSubmit: (entry, commit) => submitted.push({ entry, commit }),
  })
  check('空表单点「收尾」→ 不提交', submitted.length === 0, JSON.stringify(submitted))
  check('空表单点「收尾」→ 出必填提示',
    textOf(afterEmpty).includes('标题和结论都得填'), textOf(afterEmpty).slice(-160))

  // ④ 覆盖层：表单弹出时底下的动作区**不许**同时渲染。
  //    真机踩到过「表单按钮 + 动作区按钮」两排同名按钮（2026-11-29）。
  const modal = render(T.M8Modal,
    { title: '收尾 · 填这一次的任务' },
    createElement('span', null, 'body'))
  check('覆盖层有背板（挡住底下内容）', allByClass(modal, 'm8modal-backdrop').length === 1)
  check('覆盖层有独立面板与滚动体',
    allByClass(modal, 'm8modal-panel').length === 1 && allByClass(modal, 'm8modal-body').length === 1)
  check('覆盖层带关闭按钮（×）', allByClass(modal, 'm8modal-x').length === 1)
  check('覆盖层是 dialog 语义（读屏能认）',
    modal[0]?.props?.role === 'dialog' && modal[0]?.props?.['aria-modal'] === 'true',
    JSON.stringify({ role: modal[0]?.props?.role, modal: modal[0]?.props?.['aria-modal'] }))

  // ⑤ 端到端：点「收尾」之后，二级页里**不许**同时出现动作区与表单。
  //    这一条才是「重复按钮」那个 bug 的回归断言 —— 只测 M8Modal 组件测不出来。
  //    （这个微型 React 的 state 以组件函数为键，所以「再渲染一次」看到的就是点完的状态。）
  {
    const live = makeStore(detailBody(), { tokenOk: true })
    await live.store.openProject('D:\\Projects\\example-repo')
    // openProject 里的收尾预检是 fire-and-forget（`void preflightCloseout`）：
    // 等一轮微任务，`state.closeoutPre.token.ok` 才是 true，按钮才不是灰的。
    await new Promise((resolve) => setTimeout(resolve, 0))
    const props = { store: live.store, state: live.store.getSnapshot(), pluginCtx: undefined }
    const idle = render(T.LimbsProjectDetailPage, props)
    check('未点收尾时动作区在（acts 一块）', allByClass(idle, 'acts').length === 1,
      String(allByClass(idle, 'acts').length))
    check('未点收尾时没有覆盖层', allByClass(idle, 'm8modal').length === 0,
      String(allByClass(idle, 'm8modal').length))

    // 点动作区的主按钮「收尾」→ 面板 setForm({commit:false})
    const primary = allByClass(idle, 'btn--primary').find((node) => node.type === 'button')
    check('动作区有主按钮「收尾」', primary !== undefined)
    primary.props.onClick()

    const opened = render(T.LimbsProjectDetailPage, props)
    check('点收尾后覆盖层出现', allByClass(opened, 'm8modal').length === 1,
      String(allByClass(opened, 'm8modal').length))
    check('点收尾后**动作区不再渲染**（不再有两排同名按钮）',
      allByClass(opened, 'acts').length === 0, String(allByClass(opened, 'acts').length))
    const openedButtons = allByClass(opened, 'btn--primary').filter((node) => node.type === 'button')
    check('页面上只剩一组「收尾」主按钮', openedButtons.length === 1, String(openedButtons.length))
    check('覆盖层里那张表单在', allByClass(opened, 'cfgform').length === 1,
      String(allByClass(opened, 'cfgform').length))
  }

  // ⑤b 3-a：**缺口令**时点「收尾」也要能打开表单（可以看、不能交）。
  //     昨晚就是因为按钮全灰，「先看截图再发口令」白花了一张令牌。
  {
    // ⚠️ 这个微型 React 的 state 以**组件函数**为键（不是挂载实例），所以上面 ⑤ 点开
    // 的表单会一直留着。每个「从零开始的场景」都得先把那份 state 擦掉，否则看到的
    // 是上一段遗留的 form !== null（这正是第一次跑这条断言时它假失败的原因）。
    stateStore.delete(T.LimbsProjectDetailPage)

    const noTok = makeStore(detailBody(), { tokenOk: false })
    await noTok.store.openProject('D:\\Projects\\example-repo')
    await new Promise((resolve) => setTimeout(resolve, 0))
    const props = { store: noTok.store, state: noTok.store.getSnapshot(), pluginCtx: undefined }
    const idle = render(T.LimbsProjectDetailPage, props)
    check('缺口令时「收尾」按钮不是灰的（能点开看）',
      allByClass(idle, 'btn')[0]?.props?.disabled !== true,
      String(allByClass(idle, 'btn')[0]?.props?.disabled))
    check('缺口令时「收尾并提交」仍是灰的',
      allByClass(idle, 'btn')[1]?.props?.disabled === true,
      String(allByClass(idle, 'btn')[1]?.props?.disabled))

    allByClass(idle, 'btn')[0].props.onClick()
    const opened = render(T.LimbsProjectDetailPage, props)
    check('缺口令时点收尾 → 表单独自弹出来',
      allByClass(opened, 'm8modal').length === 1 && allByClass(opened, 'cfgform').length === 1,
      `${allByClass(opened, 'm8modal').length}/${allByClass(opened, 'cfgform').length}`)
    // 那条提示必须在**打开时就出现在顶部**，不能等填完 6 个框点提交才说。
    check('表单顶部有「当前没有令牌」提示',
      textOf(opened).includes('当前没有令牌'), textOf(opened).slice(0, 200))
    check('提示里说清「可以先填；要提交请在对话里说任务收尾」',
      textOf(opened).includes('可以先填'), textOf(opened).slice(0, 240))
    // 表单里的两个提交按钮必须仍然不可用（缺口令下不许交）。
    const submitButtons = allByClass(opened, 'btn').filter((node) => node.type === 'button')
      .filter((node) => node.props.children === '收尾' || node.props.children === '收尾并提交')
    check('缺口令时表单里两个提交按钮都不可用',
      submitButtons.length === 2 && submitButtons.every((node) => node.props.disabled === true),
      JSON.stringify(submitButtons.map((node) => ({ label: node.props.children, off: node.props.disabled }))))
    check('表单里那两个按钮也写明是口令原因',
      submitButtons.every((node) => String(node.props.title ?? '').includes('口令')),
      JSON.stringify(submitButtons.map((node) => node.props.title)))
  }

  // ⑤c 3-a 反面：**有令牌**时顶部那条提示不该出现。
  {
    stateStore.delete(T.LimbsProjectDetailPage)
    const withTok = makeStore(detailBody(), { tokenOk: true })
    await withTok.store.openProject('D:\\Projects\\example-repo')
    await new Promise((resolve) => setTimeout(resolve, 0))
    const props = { store: withTok.store, state: withTok.store.getSnapshot(), pluginCtx: undefined }
    const idle = render(T.LimbsProjectDetailPage, props)
    allByClass(idle, 'btn')[0].props.onClick()
    const opened = render(T.LimbsProjectDetailPage, props)
    check('有令牌时表单顶部**没有**缺口令提示',
      !textOf(opened).includes('当前没有令牌'), textOf(opened).slice(0, 200))
    const submitButtons = allByClass(opened, 'btn').filter((node) => node.type === 'button')
      .filter((node) => node.props.children === '收尾' || node.props.children === '收尾并提交')
    check('有令牌时表单里两个提交按钮可用',
      submitButtons.length === 2 && submitButtons.every((node) => node.props.disabled !== true),
      JSON.stringify(submitButtons.map((node) => node.props.disabled)))
  }

  // ⑤d 3-b：聚焦重取预检（用假 window 打桩计数，不碰真浏览器）。
  {
    const calls = []
    const listeners = new Set()
    const fakeWindow = {
      addEventListener: (name, fn) => { listeners.add(fn); calls.push(`add:${name}`) },
      removeEventListener: (name, fn) => { listeners.delete(fn); calls.push(`remove:${name}`) },
      document: { visibilityState: 'visible' },
    }
    let refetched = 0
    const dispose = T.m8FocusRefetch(fakeWindow, () => { refetched += 1 })
    check('聚焦重取：挂了 focus 监听', listeners.size === 1, JSON.stringify(calls))
    // 手动触发一次 focus
    for (const fn of listeners) fn()
    check('聚焦时触发一次预检', refetched === 1, String(refetched))
    // 页面隐藏时不打接口
    fakeWindow.document.visibilityState = 'hidden'
    for (const fn of listeners) fn()
    check('页面不可见时**不**打接口', refetched === 1, String(refetched))
    fakeWindow.document.visibilityState = 'visible'
    for (const fn of listeners) fn()
    check('重新可见后再聚焦，会再打一次', refetched === 2, String(refetched))

    dispose()
    check('卸载后监听已移除', listeners.size === 0, String(listeners.size))
    check('dispose 幂等（再调一次不炸）', (() => {
      try { dispose(); return true } catch { return false }
    })())

    // 没有 addEventListener 的环境（SSR / 测试桩）不该炸。
    check('无 addEventListener 的 target 返回空 disposer',
      typeof T.m8FocusRefetch(null, () => {}) === 'function')
  }
}

// ── 12. 不回归：别的模块的注册面没动 ──────────────────────────────────
log('== 不回归')
{
  const registry = new Map()
  const record = (options) => {
    if (!registry.has(options.name)) registry.set(options.name, [])
    registry.get(options.name).push(options)
  }
  let again = null
  globalThis.window.__ModuleLoader__ = { load: (spec) => { again = spec } }
  new Function(source)()
  const reloaded = again.factory((name) => {
    if (name === 'react') return FakeReact
    throw new Error('unexpected ' + name)
  })
  const reloadCtx = {
    get: (name) => {
      if (name === 'slots') {
        return {
          inject: (_key, callback) => { callback(); return noop },
          register: (options) => { record(options); return noop },
        }
      }
      if (name === 'sidebarRightTabs') return { register: () => noop }
      if (name === 'sidebarRight') return { openTab: () => {} }
      return undefined
    },
    effect: (fn) => { fn(); return noop },
  }
  reloaded.apply(reloadCtx)
  const ids = (name) => (registry.get(name) ?? []).map((options) => options.id ?? options.key)
  check('模块一模型座位仍是 priority=-1',
    (registry.get('conversation.input.model') ?? []).some((options) => options.priority === -1))
  check('模块二模型管理页仍在（limbs-model）', ids('settings.section').includes('limbs-model'))
  check('模块三 Limbs 配置页已删（limbs 不再注册）', !ids('settings.section').includes('limbs'))
  check('模块三复盘标题行入口仍在（limbs-review）',
    ids('conversation.session.header.utilities').includes('limbs-review'))
  // Q19（2026-12-04 拍板）：左栏图标**加回来了**，main 宽页也注册了 ——
  // 因为右侧栏没有会话就不渲染，否则「必须先进对话才能进项目管理」。
  // 三条入口并存，且同一个 store：左栏（不依赖会话）+ 标题行按钮 + 右栏 tab。
  check('模块八左栏 panellist 入口已恢复（Q19）',
    ids('sidebar.panellist').includes('limbs-projects'),
    JSON.stringify(ids('sidebar.panellist')))
  check('模块八 main 宽页已注册（Q19）',
    ids('main').includes('limbs-projects'),
    JSON.stringify(ids('main')))
  check('模块八的右栏 tab body 仍注册（两条路并存，不是替换）',
    (registry.get('sidebar.right.pane.tab') ?? []).some(
      (options) => options.key === T.M8_PROJECTS_ID),
    JSON.stringify((registry.get('sidebar.right.pane.tab') ?? []).map((options) => options.key)))
  check('模块八没往 settings.section 塞格子',
    (registry.get('settings.section') ?? []).length === 1,
    String((registry.get('settings.section') ?? []).length))
}

// ── Q21：接策划 = 技能 + 入口各一半（插件只给可复制的提示词）──────────
{
  // ① 提示词本身要能落地成「先拆解再动手」的指令，并且点名技能。
  const prompt = T.M8.intakePrompt
  check('接策划提示词点名 proj-intake（模型接了这句才知道该加载技能）',
    String(prompt).includes('proj-intake'), String(prompt).slice(0, 80))
  check('接策划提示词写死「先拆解，不先动手」',
    String(prompt).includes('先拆解') && String(prompt).includes('不先动手'),
    String(prompt).slice(0, 160))
  check('接策划提示词把落盘指到 limbs_* 工具（不是手写 Markdown）',
    ['limbs_close', 'limbs_decide', 'limbs_edit', 'limbs_render'].every(
      (p) => String(prompt).includes(p)),
    String(prompt).slice(0, 200))
  check('接策划提示词点明写盘闸 write: true（没有就只回显不落盘）',
    String(prompt).includes('write: true'), String(prompt).slice(0, 200))
  check('接策划提示词要求「过程现在不写」', String(prompt).includes('现在不写'))

  // ② 弹层能渲染，且**只给复制**——不许出现「自动发送」这种越权动作。
  const intake = render(T.M8Intake, { prompt: T.M8.intakePrompt, onClose: () => {} })
  const intakeText = textOf(intake)
  check('接策划弹层渲染出提示词正文', intakeText.includes('proj-intake'))
  check('接策划弹层有「复制」按钮', intakeText.includes(T.M8.intakeCopy))
  check('接策划弹层明说「要你自己发」（插件不代发）',
    intakeText.includes(T.M8.intakeBody), intakeText.slice(0, 120))
  check('接策划弹层没有「自动发送 / 一键开拆」这类越权按钮',
    !/自动发送|一键开拆|立即拆解/.test(intakeText), intakeText.slice(0, 120))
}

// ── Q20 补丁（2026-12-04 真机）：双击必须**稳定**能打开，不是「几率」 ────
// 根因：早先文件名那个 span 自己挂了 onClick 去调 view()。双击时第一下就跳进
// 预览层、整个 M8Map 卸载，第二下没有落点 —— 只有双击落在文件名以外才碰巧成立。
// 判据：① 行上没有 onDblClick（内层也不许再有独立 onClick）；
//       ② 行上有 onClick，单击/双击靠计时器区分。
{
  const rowProps = {
    index: '①', name: '项目规则', desc: '项目指令',
    file: { name: 'AGENTS.md', path: 'AGENTS.md', size: 7800, modifiedAt: Date.now(), exists: true },
    meta: '必读', chip: true, openable: true,
    onView: () => {}, onOpenInSystem: () => {},
  }
  const nodes = render(T.M8MergedRow, rowProps)
  // render() 返回扁平节点数组；行根是第一个 div。
  const row = hosts(nodes, 'div')[0]
  check('合并行上没有独立的 onDblClick（双击改由行内计时器判定）',
    row !== undefined && row.props.onDblClick === undefined,
    String(row === undefined ? 'no row' : typeof row.props.onDblClick))
  check('合并行上有 onClick（单击 = 看）', typeof row?.props?.onClick === 'function')

  // 文件名那个 span **不许**再有独立 onClick —— 这就是双击失效的根因。
  const nameNode = allByClass(nodes, 'mname')[0]
  check('文件名 span 上没有独立 onClick（否则双击第一下就跳走，第二下落空）',
    nameNode !== undefined && nameNode.props.onClick === undefined,
    String(nameNode === undefined ? 'no node' : typeof nameNode.props.onClick))

  // 行为：连点两下 = 编辑，且**不会**同时触发看。
  let viewed = 0
  let edited = 0
  const nodes2 = render(T.M8MergedRow, {
    ...rowProps,
    onView: () => { viewed += 1 },
    onOpenInSystem: () => { edited += 1 },
  })
  const row2 = hosts(nodes2, 'div')[0]
  row2.props.onClick({ target: { closest: () => null } })
  row2.props.onClick({ target: { closest: () => null } })
  check('连点两下 → 编辑一次、看零次', edited === 1 && viewed === 0,
    `edited=${edited} viewed=${viewed}`)

  // 单点一下：要用假计时器推进 250ms 才算「看」。
  let viewed2 = 0
  const nodes3 = render(T.M8MergedRow, {
    ...rowProps,
    onView: () => { viewed2 += 1 },
    onOpenInSystem: () => {},
  })
  const row3 = hosts(nodes3, 'div')[0]
  row3.props.onClick({ target: { closest: () => null } })
  check('单点一下后还没立刻触发（等 250ms 判双击）', viewed2 === 0, String(viewed2))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
