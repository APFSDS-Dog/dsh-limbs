/**
 * Host half of dsh-limbs — 模块八 · 项目管理（配置链路）。
 *
 * 这一份只做一件事：**给模块八的 UI 开两条窄接口**，读写项目级
 * `.dsh/handoff.yaml`，并把单项目的只读摘要拼出来。
 *
 *   GET  /limbs/handoff-config            项目列表 + 每个项目摘要 + 全局默认（只读）
 *   GET  /limbs/handoff-config?path=…     单个项目的生效配置（项目级覆盖后的结果）
 *   PUT  /limbs/handoff-config            写该项目级覆盖（原子落盘）
 *   GET  /limbs/handoff-project?path=…    单项目只读详情：账表 / §3.3 / STATUS 快照 / devlog 列表
 *   GET  /limbs/handoff-project?path=…&id=t-…  取某份 devlog 正文
 *   GET  /limbs/handoff-bridge            令牌引导（只回令牌 + 两条路由名）
 *
 * ── 为什么照模块二抄、而不是复用 `serveModelSettings` ─────────────────
 *
 * 模块二的接口按「账号桶」存 `<DSH_HOME>/dsh-limbs/model-settings.json`；
 * 本模块的数据**必须落项目里**（U5：插件全局安装，配置必须跟项目走，
 * 否则多项目串话）。两者落点、键空间、冲突语义都不同，混成一个处理函数
 * 只会把模块二的 409 语义带歪。所以**同一套做法，另开一组路由**：
 * 令牌 + 同源校验 + 原子落盘（临时文件 + rename）。
 *
 * ── 谁能写 ────────────────────────────────────────────────────────────
 *
 * 优先只认 DSH 已登记的工作区（`ctx.get('workspaceRegistry').list()`），
 * 这正是「项目管理套官方工作区壳子」的落点。未注册的路径放行条件是：
 * 绝对路径、无 `..`、且目录下已有 `PROJECT_PROGRESS.md` 或 `.dsh/handoff.yaml`
 * —— 即「这目录本来就长得像个项目」。放行的写入范围**只有**
 * `<path>/.dsh/handoff.yaml` 一个文件，不会写到别处。
 */

import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { isSameOrigin, TOKEN_HEADER, jsonResponse } from './http-origin.js'

import {
  DEFAULT_HANDOFF_CONFIG,
  HANDOFF_CONFIG_PATH,
  LEDGER_RECENT_LIMIT,
  LIMBS_RULES_PATH,
  parseHandoffYaml,
  parseLedgerRows,
  parsePendingDecisions,
  parseStatusCheckedAt,
  parseStatusSnapshot,
  parseDevlogSections,
  devlogFileName,
  globalHandoffConfigFile,
  nextTaskId,
  readGlobalHandoffConfig,
  resolveDshHome,
  resolveHandoffConfig,
  TASK_ID_PATTERN,
  writeGlobalHandoffConfig,
} from './handoff.js'

/**
 * 插件规则文件（Q17）：`.dsh/limbs-rules.md`，优先级**高于** `AGENTS.md`。
 *
 * 路径**只在 `handoff.js` 的 `LIMBS_RULES_PATH` 写一次**，这里 import 后改个本地名 ——
 * 曾经的第二份字面量（`LIMBS_RULES_REL = '.dsh/limbs-rules.md'`）违反单一数据源
 * （ARCHITECTURE §二「别处不许再写死这个路径字面量」），2026-12-05 审计后改掉。
 * 依赖方向是单向的 `handoff.js ← handoff-config.js`，不存在环。
 */
const LIMBS_RULES_REL = LIMBS_RULES_PATH

// ─────────────────────────────────────────────────────────────────────
// 0. 常量与路由名
// ─────────────────────────────────────────────────────────────────────

export const HANDOFF_CONFIG_ROUTE = '/limbs/handoff-config'
export const HANDOFF_PROJECT_ROUTE = '/limbs/handoff-project'

/**
 * 收尾动作的路由（第 3 段）。
 *
 * ⚠️ 常量在这里定义、handler 在 `handoff-closeout.js`：因为「桥接要告诉页面哪几条路
 * 由」是**配置链路**的职责（那份 payload 一直在这个文件里拼），而「怎么收尾」是
 * **动作**的职责。把常量放这边、实现放那边，两边都不需要 import 对方。
 */
export const HANDOFF_CLOSEOUT_ROUTE = '/limbs/handoff-closeout'

/**
 * 新建项目的路由（第 4 段）。
 *
 * 与上面那条同理：常量在这里（桥接 payload 由本文件拼），实现在
 * `handoff-create.js`。这是模块八**唯一会写出新文件**的接口，
 * 边界见那份文件头（只写不存在或空目录 / 写前确认 / 失败全回滚）。
 */
export const HANDOFF_CREATE_ROUTE = '/limbs/handoff-create'

/**
 * 令牌引导接口（**只回令牌与两条路由名**，不碰任何项目数据）。
 *
 * 为什么要有它：index 注入（`tapIndex`）只在 Host 渲染 index.html 时生效，
 * 而桌面端可能用自带文档服务给出 index、或浏览器垫一层缓存 —— 那时页面全局
 * 里就没有 `__DSH_LIMBS_HANDOFF__`，UI 会一直显示「Host 接口没挂上」。
 * 实测就是这么出现的（模块八第一次真机目视，段 2）。
 *
 * 它凭什么算安全：① 只允许 **GET**；② 与数据接口同一套**同源校验**
 * （跨站来源一律 403，且响应不带 CORS 头，其他站读不到内容）；
 * ③ 返回的令牌只能用于本插件那两条窄接口，而它们各自还有自己的令牌 + 同源
 * 两道闸。最坏情况 = 「能看到本机 DSH 页面的人」能读到令牌 —— 而他本来就能
 * 通过页面 UI 改这些配置。
 */
export const HANDOFF_BRIDGE_ROUTE = '/limbs/handoff-bridge'

/** 页面侧从 index 注入里读到的桥接全局（与模块二的 `__DSH_LIMBS_BRIDGE__` 分开）。 */
export const HANDOFF_BRIDGE_GLOBAL = '__DSH_LIMBS_HANDOFF__'

const MAX_BODY = 16 * 1024

/** 配置项清单：**只认这四个**（`inject` 是模块八新增的第一诉求）。 */
export const HANDOFF_CONFIG_KEYS = ['inject', 'write', 'ledgerRecent', 'checkCommand']

const DEVLOG_NAME = /^t-(\d{8})-(\d{2})_(.*)\.md$/
const PROGRESS_FILE = 'PROJECT_PROGRESS.md'
const STATUS_FILE = 'PROJECT_STATUS.md'
const DEVLOG_DIR = 'Docs/devlog'
const RULES_FILE = 'AGENTS.md'

/**
 * 文件地图（模块八 · A 段）：五层的**磁盘事实**来源。
 *
 * 这一节只回答「有哪些文件、多大、什么时候改的」，**不给每层写文案** ——
 * 层名与「这层管什么」的句子在 Client 的 `M8` 文案里（与模块八其它文案同一处），
 * 免得同一句话在 Host 与 Client 各存一份、迟早漂移。
 */
const MAP_DEVLOG_LIMIT = 10
/** 知识层每个目录列多少个文件（全量计数另给）。 */
const MAP_KNOWLEDGE_LIMIT = 12
/** 单文件读取上限：超了拒绝并给原因，不静默截断（截断看起来像读全了）。 */
const MAX_PROJECT_FILE_BYTES = 256 * 1024
/** 一句话说明取首个非空行的上限（只读一行，不做整文解析）。 */
const SUMMARY_PROBE_CHARS = 220

// ─────────────────────────────────────────────────────────────────────
// 1. 小工具
// ─────────────────────────────────────────────────────────────────────

/**
 * 桌面端 origin 的事实见 `http-origin.js` 的文件头（那里是唯一一份说明）。
 * 这里只需要知道：同源判据由那份共用，别再自写一份。
 */

/** 同源判据：见 `http-origin.js`（全插件唯一一份）。 */


/** 路径比较：Windows 上大小写与分隔符都不敏感；只比字面规范化形式。 */
export function samePath(a, b) {
  const normalize = value => String(value ?? '')
    .replace(/[\\/]+/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
  return normalize(a) === normalize(b)
}

async function readTextIfExists(file) {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return null
  }
}

async function exists(file) {
  try {
    await stat(file)
    return true
  } catch {
    return false
  }
}

// ─────────────────────────────────────────────────────────────────────
// 2. 项目级配置的读写
// ─────────────────────────────────────────────────────────────────────

/**
 * 把生效配置渲染成 `.dsh/handoff.yaml` 正文。
 *
 * **只写与全局默认不同的项**：项目级文件是「覆盖层」，不是全集快照 ——
 * 缺项即继承 `DEFAULT_HANDOFF_CONFIG`（`readHandoffConfig` 已如此实现）。
 * 这样默认值将来改了，没显式覆盖过的项目自动跟着变。
 *
 * ⚠️ 值里出现 `#` 时**不写**（`parseHandoffYaml` 会把它当注释截断，
 * 写进去读回来就不是同一个值了）。调用方负责先校验并给出可读原因。
 *
 * @param {object} config 已经 `resolveHandoffConfig` 收敛过的配置
 * @returns {string}
 */
export function renderHandoffYaml(config) {
  const lines = [
    '# 模块七/八 · 窗口交接与项目管理的**项目级覆盖**（本文件不入库，见 .gitignore）',
    '# 缺项 = 继承代码里的 DEFAULT_HANDOFF_CONFIG；只写与默认不同的项。',
    '#',
    '#   inject       热注入开关（默认 true）',
    '#   write        真写总开关（默认 false）',
    '#   ledgerRecent 账表滑窗行数（默认 ' + LEDGER_RECENT_LIMIT + '）',
    '#   checkCommand 写后自检命令（默认空 = 自动探测 check-docs.ps1 / check_docs.py）',
    '',
  ]
  const value = config ?? {}
  if (value.inject !== DEFAULT_HANDOFF_CONFIG.inject) {
    lines.push('inject: ' + (value.inject === true ? 'true' : 'false'))
  }
  if (value.write !== DEFAULT_HANDOFF_CONFIG.write) {
    lines.push('write: ' + (value.write === true ? 'true' : 'false'))
  }
  if (value.ledgerRecent !== DEFAULT_HANDOFF_CONFIG.ledgerRecent) {
    lines.push('ledgerRecent: ' + Number(value.ledgerRecent))
  }
  if (typeof value.checkCommand === 'string' && value.checkCommand !== DEFAULT_HANDOFF_CONFIG.checkCommand) {
    lines.push('checkCommand: ' + value.checkCommand.trim())
  }
  return lines.join('\n') + '\n'
}

/**
 * 原子写项目级配置：同目录临时文件 → rename。失败时不留半截文件。
 *
 * @param {string} root 项目根
 * @param {object} config 已收敛的配置
 * @returns {Promise<{path: string, text: string}>}
 */
export async function writeProjectHandoffConfig(root, config) {
  const file = join(resolve(root), HANDOFF_CONFIG_PATH)
  const text = renderHandoffYaml(config)
  await mkdir(dirname(file), { recursive: true })
  const temporary = file + '.' + process.pid + '.' + randomBytes(4).toString('hex') + '.tmp'
  await writeFile(temporary, text, 'utf8')
  await rename(temporary, file)
  return { path: file, text }
}

/**
 * 读项目级配置并给出**每项值的来源**（项目覆盖 / 全局默认）。
 *
 * @param {string} root
 * @returns {Promise<{path: string, exists: boolean, config: object, defaults: object,
 *   warnings: string[], sources: Record<string, 'project'|'default'>, raw: object}>}
 */
export async function readProjectHandoffConfig(root) {
  const path = join(resolve(root), HANDOFF_CONFIG_PATH)
  const text = await readTextIfExists(path)
  const raw = text === null ? {} : parseHandoffYaml(text)
  const resolved = resolveHandoffConfig(raw)
  const sources = {}
  for (const key of HANDOFF_CONFIG_KEYS) {
    sources[key] = Object.prototype.hasOwnProperty.call(raw, key) ? 'project' : 'default'
  }
  return {
    path,
    exists: text !== null,
    config: resolved.config,
    defaults: DEFAULT_HANDOFF_CONFIG,
    warnings: resolved.warnings,
    sources,
    raw,
  }
}

/**
 * 校验 PUT 提交的配置片段。
 *
 * 只接受 `HANDOFF_CONFIG_KEYS` 里的四个键；坏值给**可读中文原因**，
 * 不做「静默回退默认值」—— 静默回退会让用户以为存进去了。
 *
 * ⚠️ **返回的是补丁，不是全集**：只含 input 里真正出现的键。
 * 早期版本从 `{...DEFAULT_HANDOFF_CONFIG}` 起算再覆盖，于是「只改 inject」
 * 的一次 PUT 会把没提交的 `write` 一并写成默认 `false` —— 真机上刚点一下
 * 热注入开关，本项目的 `write: true` 就被抹掉了。补丁必须只含提交的键。
 *
 * @param {unknown} input
 * @returns {{ok: true, patch: object} | {ok: false, code: string, message: string}}
 */
export function validateConfigPatch(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, code: 'config', message: '缺少配置内容。' }
  }
  for (const key of Object.keys(input)) {
    if (!HANDOFF_CONFIG_KEYS.includes(key)) {
      return { ok: false, code: 'config', message: `未知配置项 ${key}（只支持 ${HANDOFF_CONFIG_KEYS.join(' / ')}）。` }
    }
  }
  const patch = {}
  if ('inject' in input) {
    if (typeof input.inject !== 'boolean') {
      return { ok: false, code: 'config', message: 'inject 必须是布尔值（true / false）。' }
    }
    patch.inject = input.inject
  }
  if ('write' in input) {
    if (typeof input.write !== 'boolean') {
      return { ok: false, code: 'config', message: 'write 必须是布尔值（true / false）。' }
    }
    patch.write = input.write
  }
  if ('ledgerRecent' in input) {
    const value = Number(input.ledgerRecent)
    if (!Number.isInteger(value) || value < 1 || value > 100) {
      return { ok: false, code: 'config', message: 'ledgerRecent 必须是 1–100 的整数。' }
    }
    patch.ledgerRecent = value
  }
  if ('checkCommand' in input) {
    if (typeof input.checkCommand !== 'string') {
      return { ok: false, code: 'config', message: 'checkCommand 必须是字符串。' }
    }
    const trimmed = input.checkCommand.trim()
    if (trimmed.length > 200) {
      return { ok: false, code: 'config', message: 'checkCommand 太长（上限 200 字符）。' }
    }
    if (trimmed.includes('#')) {
      // 既有 YAML 解析器把 `#` 当行内注释起点：写进去读回来会截断，
      // 所以宁可在保存时明确拒绝，也不留「保存成功但值变了」的假象。
      return { ok: false, code: 'config', message: 'checkCommand 里不能有 #（会被项目级 YAML 解析器当注释截断）。' }
    }
    patch.checkCommand = trimmed
  }
  return { ok: true, patch }
}

/**
 * 收尾预览（**只读**，第 3 段「收尾并提交」的确认清单用）。
 *
 * 不跑任何闸、不写任何文件：只算出「这一次收尾会新增/改动哪几个文件」，
 * 给 UI 弹确认清单。真正的落盘仍是模块七的 `commitHandoff`（四道闸一步不少），
 * 这里一行业务逻辑都不复制。
 *
 * @param {string} root 项目根
 * @param {{title?: string, now?: Date}} [entry]
 * @returns {Promise<object>}
 */
export async function previewCloseoutFiles(root, entry = {}) {
  const base = resolve(root)
  let next = null
  try {
    next = await nextTaskId({ projectRoot: base, now: entry.now ?? new Date() })
  } catch (error) {
    return {
      ok: false,
      reason: '算不出下一个任务 id：' + (error instanceof Error ? error.message : String(error)),
    }
  }
  const title = String(entry.title ?? '').trim()
  const devlogName = title === '' ? `${next.id}_待填标题.md` : devlogFileName(next.id, title)
  const configRead = await readProjectHandoffConfig(base)
  return {
    ok: true,
    id: next.id,
    files: [
      { path: DEFAULT_DEVLOG_REL + '/' + devlogName, kind: 'new' },
      { path: 'PROJECT_PROGRESS.md', kind: 'modify' },
    ],
    write: configRead.config.write === true,
    configPath: configRead.path,
  }
}

/** devlog 相对目录（预览清单用，与 handoff.js 的 DEFAULT_DEVLOG_DIR 同一个值）。 */
const DEFAULT_DEVLOG_REL = 'Docs/devlog'

/**
 * 三层生效配置（模块八 · C 段）：代码默认 → **全局** defaults.yaml → 项目覆盖。
 *
 * 为什么放在这一层而不是改 `readHandoffConfig`：模块七的四道闸读的是**项目级**
 * 配置（`readHandoffConfig`），那是已经真机跑通的路径，C 段不碰它。这里给的是
 * 「模块八界面要显示什么、项目页按什么值判断」——设计稿 §5.1 那张「配置四值与
 * 来源」表要的东西。
 *
 * ⚠️ 边界（如实写在这里，也写进报告）：全局层的 `write` / `inject` **不会**改变
 * 模块七的四道闸 —— 那仍然是「项目 `.dsh/handoff.yaml` 里的 write:true」。
 * 要让全局层进闸，是改模块七的行为，得单独拍板。
 *
 * @param {object} ctx Host ctx（取 DSH_HOME 用）
 * @param {string} root 项目根
 * @returns {Promise<object>}
 */
export async function readEffectiveConfig(ctx, root) {
  const globalRead = await readGlobalHandoffConfig(ctx)
  const projectRead = await readProjectHandoffConfig(root)
  const effective = { ...DEFAULT_HANDOFF_CONFIG }
  const sources = {}
  for (const key of HANDOFF_CONFIG_KEYS) sources[key] = 'code'
  for (const key of HANDOFF_CONFIG_KEYS) {
    if (Object.prototype.hasOwnProperty.call(globalRead.raw ?? {}, key)) {
      effective[key] = globalRead.config[key]
      sources[key] = 'global'
    }
  }
  for (const key of HANDOFF_CONFIG_KEYS) {
    if (Object.prototype.hasOwnProperty.call(projectRead.raw ?? {}, key)) {
      effective[key] = projectRead.config[key]
      sources[key] = 'project'
    }
  }
  return {
    paths: {
      global: globalRead.path,
      globalExists: globalRead.exists,
      project: projectRead.path,
      projectExists: projectRead.exists,
    },
    code: DEFAULT_HANDOFF_CONFIG,
    global: globalRead.config,
    project: projectRead.config,
    effective,
    sources,
    warnings: [...globalRead.warnings, ...projectRead.warnings],
  }
}

/**
 * 原子写**全局**层（`<DSH_HOME>/dsh-limbs/defaults.yaml`）。
 *
 * 与项目级的差别：这是全机生效，所以 ① 写前必须过同一个 `validateConfigPatch`；
 * ② 只写与**代码默认**不同的项；③ 失败一律上抛（不吞成「看起来保存成功」）。
 *
 * @param {object} ctx
 * @param {object} patch
 * @returns {Promise<object>}
 */
export async function writeGlobalConfig(ctx, patch) {
  const validation = validateConfigPatch(patch)
  if (!validation.ok) return validation
  const current = await readGlobalHandoffConfig(ctx)
  const next = { ...current.config, ...validation.patch }
  const written = await writeGlobalHandoffConfig(ctx, next)
  return { ok: true, patch: validation.patch, path: written.path, text: written.text }
}

// ─────────────────────────────────────────────────────────────────────
// 3. 单项目摘要（一级页要的「每个项目摘要」）
// ─────────────────────────────────────────────────────────────────────

/**
 * 一个项目的摘要：账表条数 / 最近一次收尾 id / 真写是否开着。
 *
 * 「最近一次收尾」= 账表里**最后一条有冷存档的账行**（`存档` 列不是 `—`）。
 * 模块级的父任务行没有 devlog，把它的 id 当「最近收尾」会误导。
 *
 * @param {string} root
 * @returns {Promise<object>}
 */
export async function readProjectSummary(root) {
  const configRead = await readProjectHandoffConfig(root)
  const progress = await readTextIfExists(join(resolve(root), PROGRESS_FILE))
  const rows = parseLedgerRows(progress ?? '')
  let latestArchiveId = null
  for (const row of rows) {
    if (row.archive !== '—' && row.archive !== '' && TASK_ID_PATTERN.test(row.id)) latestArchiveId = row.id
  }
  if (latestArchiveId === null && rows.length > 0) latestArchiveId = rows[rows.length - 1].id

  let devlogCount = 0
  try {
    const names = await readdir(join(resolve(root), DEVLOG_DIR))
    devlogCount = names.filter(name => DEVLOG_NAME.test(name)).length
  } catch { /* 目录缺失按 0 计 */ }

  return {
    root: resolve(root),
    title: null,
    hasProgress: progress !== null,
    ledgerRows: rows.length,
    latestArchiveId,
    devlogCount,
    config: configRead.config,
    configExists: configRead.exists,
    configSources: configRead.sources,
    configWarnings: configRead.warnings,
  }
}

// ─────────────────────────────────────────────────────────────────────
// 3.5 项目登记簿（插件私有：显示名 + 「取消管理」标记）
// ─────────────────────────────────────────────────────────────────────

/**
 * 登记簿落点：`<DSH_HOME>/dsh-limbs/project-registry.json`。
 *
 * 为什么不写进项目：显示名与「本插件是否管理这个项目」是**插件自己的状态**，
 * 不是项目真源（真源仍是项目里的 state.json / .dsh/handoff.yaml）。写进项目
 * 会让「取消管理」变成改项目文件 —— 那正是要避免的误操作。
 *
 * 为什么要有它（2026-12-08 项目主拍板）：
 *   · 工作区标题属于 DSH 侧栏，不该被项目管理面板随便改；
 *   · 受管项目需要一个人能起的中文名，非受管项目不需要；
 *   · 「取消管理」必须可逆 —— 只在本插件降级，不动任何文件。
 */
export const PROJECT_REGISTRY_PATH = join('dsh-limbs', 'project-registry.json')

/** 登记簿文件绝对路径；拿不到 DSH_HOME 时 null（调用方按空簿处理）。 */
export function projectRegistryFile(ctx) {
  const home = resolveDshHome(ctx)
  return home === null ? null : join(home, PROJECT_REGISTRY_PATH)
}

/** 规范路径比较口径：Windows 大小写不敏感，其余按原样。 */
function registryKey(path) {
  const resolved = resolve(String(path ?? ''))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** 空登记簿。`names` 是 root → 显示名；`unmanaged` 是「取消管理」的 root 列表。 */
function emptyProjectRegistry() {
  return { version: 1, names: {}, unmanaged: [] }
}

/**
 * 读登记簿。缺文件 / 坏 JSON 都不抛错 —— 界面最多少一个名字，不该整页打不开。
 *
 * @param {object} [ctx]
 * @returns {Promise<{path: string|null, exists: boolean, data: object, error: string|null}>}
 */
export async function readProjectRegistry(ctx) {
  const file = projectRegistryFile(ctx)
  if (file === null) {
    return { path: null, exists: false, data: emptyProjectRegistry(), error: null }
  }
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return { path: file, exists: false, data: emptyProjectRegistry(), error: null }
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  if (parsed === null || typeof parsed !== 'object') {
    return { path: file, exists: true, data: emptyProjectRegistry(), error: '登记簿不是合法 JSON' }
  }
  const names = {}
  if (parsed.names !== null && typeof parsed.names === 'object') {
    for (const [key, value] of Object.entries(parsed.names)) {
      if (typeof value === 'string' && value.trim() !== '') names[registryKey(key)] = value.trim()
    }
  }
  const unmanaged = []
  if (Array.isArray(parsed.unmanaged)) {
    for (const item of parsed.unmanaged) {
      if (typeof item === 'string' && item.trim() !== '') unmanaged.push(item)
    }
  }
  return {
    path: file,
    exists: true,
    data: { version: 1, names, unmanaged },
    error: null,
  }
}

/**
 * 读、改、写一条链：并发 PUT 不会互相覆盖出「丢一个名字」。
 *
 * 同一份登记簿只有一个写链；失败把链复位成已完成，后续请求还能继续。
 */
let registryChain = Promise.resolve()

/**
 * 改一次登记簿（读当前值 → mutator 返回新值 → 原子写回）。
 *
 * @param {object} ctx
 * @param {(data: {version: number, names: Record<string,string>, unmanaged: string[]}) => object} mutator
 * @returns {Promise<{ok: true} | {ok: false, code: string, message: string}>}
 */
export async function mutateProjectRegistry(ctx, mutator) {
  let failure = null
  const task = registryChain.then(async () => {
    const read = await readProjectRegistry(ctx)
    if (read.path === null) {
      failure = { ok: false, code: 'no-home', message: '拿不到 DSH_HOME，登记簿写不了。' }
      return
    }
    const next = mutator(read.data)
    const text = JSON.stringify(next, null, 2) + '\n'
    await mkdir(dirname(read.path), { recursive: true })
    const temporary = read.path + '.' + process.pid + '-' + randomBytes(6).toString('hex') + '.tmp'
    try {
      await writeFile(temporary, text, 'utf8')
      await rename(temporary, read.path)
    } catch (error) {
      await unlink(temporary).catch(() => {})
      throw error
    }
  })
  registryChain = task.then(() => undefined, () => undefined)
  try {
    await task
  } catch (error) {
    return {
      ok: false,
      code: 'io',
      message: '登记簿写盘失败：' + (error instanceof Error ? error.message : String(error)),
    }
  }
  return failure !== null ? failure : { ok: true }
}

/** 显示名上限。名字是给人看的一行字，不是备注；超过就拒绝，不静默截断。 */
export const PROJECT_DISPLAY_NAME_MAX = 40

/**
 * 校验显示名。空串 = 清除名字（不是错误）。
 *
 * @param {unknown} value
 * @returns {{ok: true, name: string} | {ok: false, code: string, message: string}}
 */
export function validateProjectDisplayName(value) {
  if (value === null || value === undefined) return { ok: true, name: '' }
  if (typeof value !== 'string') {
    return { ok: false, code: 'name', message: '显示名必须是字符串。' }
  }
  const name = value.replace(/\r\n?/g, '\n').split('\n').join(' ').trim()
  if (name.length > PROJECT_DISPLAY_NAME_MAX) {
    return {
      ok: false,
      code: 'name',
      message: `显示名最多 ${PROJECT_DISPLAY_NAME_MAX} 个字符。`,
    }
  }
  return { ok: true, name }
}

/**
 * 默认工作区路径（DSH 自带的那个）。
 *
 * WorkspaceView 里**没有** default 标记（已查
 * `dsh-api-workspace-controller/src/types.ts`）；`workspaceRegistry.initializeDefault()`
 * 在空 profile 上会顺手建一个 —— 只读判断不该有这种副作用。所以这里只读
 * DSH 的 workspace 存储（version 2）：`global.defaultWorkspaceId` →
 * `tables.workspaces[id].path`。
 *
 * ⚠️ 这是 DSH 内部存储格式，升级 DSH 时要复核；读不到就返回 null
 * （界面不标「默认工作区」，其余照常，不会让整页失败）。
 *
 * @param {object} [ctx]
 * @returns {Promise<string|null>}
 */
export async function readDefaultWorkspacePath(ctx) {
  const home = resolveDshHome(ctx)
  if (home === null) return null
  try {
    const raw = await readFile(join(home, 'storages', 'workspace.json'), 'utf8')
    const parsed = JSON.parse(raw)
    const id = parsed?.global?.defaultWorkspaceId
    if (typeof id !== 'string' || id === '') return null
    const path = parsed?.tables?.workspaces?.[id]?.path
    return typeof path === 'string' && path !== '' ? path : null
  } catch {
    return null
  }
}

// ─────────────────────────────────────────────────────────────────────
// 4. 单项目只读详情（二级页要的四块 + devlog 列表）
// ─────────────────────────────────────────────────────────────────────

/**
 * 二级页的只读数据。**全部只读**：不写盘、不跑自检、不动账表。
 *
 * @param {string} root
 * @returns {Promise<object>}
 */
export async function readProjectDetail(root) {
  const base = resolve(root)
  const progress = await readTextIfExists(join(base, PROGRESS_FILE))
  const status = await readTextIfExists(join(base, STATUS_FILE))
  const decisions = parsePendingDecisions(progress ?? '')

  const devlogs = []
  try {
    for (const name of await readdir(join(base, DEVLOG_DIR))) {
      const match = DEVLOG_NAME.exec(name)
      if (match === null) continue
      const info = await stat(join(base, DEVLOG_DIR, name)).catch(() => null)
      devlogs.push({
        id: `t-${match[1]}-${match[2]}`,
        name,
        title: match[3],
        modifiedAt: info === null ? null : Math.round(info.mtimeMs),
      })
    }
  } catch { /* 目录缺失 = 空列表 */ }
  // 按 id 倒序（`t-` 前缀让字典序 = 时间序）
  devlogs.sort((left, right) => (left.id < right.id ? 1 : left.id > right.id ? -1 : 0))

  return {
    root: base,
    ledgerRows: parseLedgerRows(progress ?? ''),
    pending: decisions.pending,
    decided: decisions.decided,
    statusSnapshot: parseStatusSnapshot(status ?? ''),
    statusCheckedAt: parseStatusCheckedAt(status ?? ''),
    devlogs,
    hasProgress: progress !== null,
    hasStatus: status !== null,
  }
}

/**
 * 取一份 devlog 正文（按 id）。找不到给**可读原因**，不是空串。
 *
 * @param {string} root
 * @param {string} id
 * @returns {Promise<object>}
 */
export async function readProjectDevlog(root, id) {
  const base = resolve(root)
  const wanted = String(id ?? '').trim()
  if (!TASK_ID_PATTERN.test(wanted)) {
    return { found: false, id: wanted, reason: `id 格式应为 t-YYYYMMDD-NN（收到 ${JSON.stringify(wanted)}）` }
  }
  let names
  try {
    names = await readdir(join(base, DEVLOG_DIR))
  } catch {
    return { found: false, id: wanted, reason: 'Docs/devlog 目录不存在' }
  }
  const name = names.find(item => item.startsWith(wanted + '_') && item.endsWith('.md'))
  if (name === undefined) {
    const progress = await readTextIfExists(join(base, PROGRESS_FILE))
    const onLedger = parseLedgerRows(progress ?? '').some(row => row.id === wanted)
    return {
      found: false,
      id: wanted,
      reason: onLedger
        ? '账表里有这个 id，但没有对应的冷存档（`存档` 列应为 `—`：未开工任务）'
        : '账表和 Docs/devlog 里都没有这个 id',
    }
  }
  const text = await readTextIfExists(join(base, DEVLOG_DIR, name))
  return {
    found: text !== null,
    id: wanted,
    name,
    text,
    sections: text === null ? null : parseDevlogSections(text),
  }
}

// ─────────────────────────────────────────────────────────────────────
// 4b. 文件地图（模块八 · A 段：五层「这项目由什么组成」）
// ─────────────────────────────────────────────────────────────────────

/**
 * 读文件首行当「一句话说明」。
 *
 * 规则（有意保守）：取第一个非空行；Markdown 标题去掉 `#`；超过
 * `SUMMARY_PROBE_CHARS` 截断并加省略号。**不猜内容** —— 文件首行是什么就显示
 * 什么，界面上标着「取自文件首行」，这样说明与原文对得上。
 *
 * @param {string} text
 * @returns {string}
 */
export function fileSummaryFromText(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (line === '') continue
    if (line.startsWith('```')) continue
    const trimmed = line.replace(/^#+\s*/, '').replace(/^>\s*/, '').trim()
    if (trimmed === '') continue
    return trimmed.length > SUMMARY_PROBE_CHARS
      ? trimmed.slice(0, SUMMARY_PROBE_CHARS) + '…'
      : trimmed
  }
  return ''
}

/**
 * 一个文件的只读元信息：名字 / 大小 / 最后修改 / 首行说明。
 *
 * @param {string} root 项目根
 * @param {string} relPath 相对项目根的路径（`/` 分隔）
 * @returns {Promise<object|null>} 文件不在 = null（不抛，列表里留空位由 UI 说「缺失」）
 */
async function describeFile(root, relPath) {
  const base = resolve(root)
  const full = join(base, relPath)
  let info
  try {
    info = await stat(full)
  } catch {
    return { path: relPath, name: relPath.split('/').pop() ?? relPath, exists: false, size: null, modifiedAt: null, summary: '' }
  }
  if (!info.isFile()) {
    return { path: relPath, name: relPath.split('/').pop() ?? relPath, exists: false, size: null, modifiedAt: null, summary: '' }
  }  // 首行说明只读前 8KB：说明只需要一行，整份读进内存没意义（大文件会很慢）。
  let summary = ''
  if (info.size <= MAX_PROJECT_FILE_BYTES) {
    try {
      summary = fileSummaryFromText(await readFile(full, 'utf8'))
    } catch { summary = '' }
  } else {
    summary = ''
  }
  return {
    path: relPath,
    name: relPath.split('/').pop() ?? relPath,
    exists: true,
    size: info.size,
    modifiedAt: Math.round(info.mtimeMs),
    summary,
  }
}

/**
 * 一个目录下的 Markdown 文件清单（按最后修改倒序，最多 `limit` 个）。
 *
 * @param {string} root
 * @param {string} dir 相对项目根（`/` 分隔）
 * @param {number} limit
 * @returns {Promise<{dir: string, files: object[], total: number}>}
 */
async function listMarkdownDir(root, dir, limit) {
  const base = resolve(root)
  const full = join(base, dir)
  let names
  try {
    names = await readdir(full)
  } catch {
    return { dir, files: [], total: 0 }
  }
  const markdown = names.filter(name => name.toLowerCase().endsWith('.md'))
  const described = []
  for (const name of markdown) {
    const file = await describeFile(root, dir + '/' + name)
    if (file !== null) described.push(file)
  }
  described.sort((left, right) => (right.modifiedAt ?? 0) - (left.modifiedAt ?? 0))
  return { dir, files: described.slice(0, limit), total: described.length }
}

/**
 * 过程层**全量**清单（模块八 · 2 段）：只列文件名 + `stat`，**不读任何正文**。
 *
 * 为什么单开一个函数而不是把 `MAP_DEVLOG_LIMIT` 调大：地图是「一眼看全五层」，
 * 26 份全塞进去会把 ④ 层撑成一屏流水；而「查看全部」是另一个场景（翻找）。
 * 两者各自取自己那份数据，互不拖慢。
 *
 * 三条硬约束（照需求原话）：
 *   · 只 `readdir` + `stat` —— 不 `readFile`，不取首行，不解析；
 *   · 不做分页 —— 一次给全量（26 份的 stat 是本机毫秒级）；
 *   · 不排序玄学 —— 按修改时间倒序，与地图的 ④ 一致。
 *
 * @param {string} root 项目根
 * @returns {Promise<{dir: string, total: number, files: object[]}>}
 */
export async function readAllDevlogs(root) {
  const base = resolve(root)
  const full = join(base, DEVLOG_DIR)
  let names
  try {
    names = await readdir(full)
  } catch {
    return { dir: DEVLOG_DIR, total: 0, files: [] }
  }
  const files = []
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.md')) continue
    let info
    try {
      info = await stat(join(full, name))
    } catch {
      continue
    }
    if (!info.isFile()) continue
    files.push({
      path: DEVLOG_DIR + '/' + name,
      name,
      size: info.size,
      modifiedAt: Math.round(info.mtimeMs),
    })
  }
  files.sort((left, right) => (right.modifiedAt ?? 0) - (left.modifiedAt ?? 0))
  return { dir: DEVLOG_DIR, total: files.length, files }
}

/**
 * 五层文件地图（**只读**）：规则 / 现状 / 任务 / 过程 / 知识。
 *
 * 层名与「这层管什么」的句子**不在这里**（见文件头注释）：Host 只报磁盘事实，
 * Client 负责文案。这样加一层只需改一处。
 *
 * @param {string} root
 * @returns {Promise<object>}
 */
export async function readProjectFileMap(root) {
  const base = resolve(root)
  const rules = await describeFile(base, RULES_FILE)
  // 插件规则（Q17）：优先级链里它排在 `AGENTS.md` **之上**，所以①层必须同时给出
  // 两份，否则界面上看到的「项目规则」只有被它压住的那一份（2026-12-05 审计修）。
  const limbsRules = await describeFile(base, LIMBS_RULES_REL)
  const status = await describeFile(base, STATUS_FILE)
  const tasks = await describeFile(base, PROGRESS_FILE)
  const devlog = await listMarkdownDir(base, DEVLOG_DIR, MAP_DEVLOG_LIMIT)
  const design = await listMarkdownDir(base, 'Docs/design', MAP_KNOWLEDGE_LIMIT)
  const tech = await listMarkdownDir(base, 'Docs/tech', MAP_KNOWLEDGE_LIMIT)
  // 固定顺序：**优先级高的在前**（limbs-rules → AGENTS.md），与注入顺序一致。
  //
  // ⚠️ 两个判据不一样，别统一：
  //   · `limbs-rules.md` 是 Q17 才有的**可选**文件，缺失是常态 → 只在存在时列；
  //   · `AGENTS.md` 是每个项目都该有的**必需**文件，缺失时**要保留占位行**，
  //     让界面画出「AGENTS.md · 缺失」（原有行为，不能丢）。
  // `describeFile` 对不存在的文件返回的是 `{ exists: false, … }` 而不是 null，
  // 所以这里必须显式按 `exists` 判（2026-12-05 审计：空目录会列出两行「缺失」）。
  const ruleFiles = [
    ...(limbsRules !== null && limbsRules.exists === true ? [limbsRules] : []),
    ...(rules !== null ? [rules] : []),
  ]
  return {
    root: base,
    layers: [
      { id: 'rules', files: ruleFiles },
      { id: 'status', files: status === null ? [] : [status] },
      { id: 'tasks', files: tasks === null ? [] : [tasks] },
      { id: 'devlog', files: devlog.files, total: devlog.total, dir: DEVLOG_DIR },
      {
        id: 'knowledge',
        dirs: [design, tech],
        files: [...design.files, ...tech.files].sort(
          (left, right) => (right.modifiedAt ?? 0) - (left.modifiedAt ?? 0)),
        total: design.total + tech.total,
      },
    ],
  }
}

/**
 * 单份项目文件正文（**只读**）。路径必须是文件地图里的那几类，别的一律拒绝。
 *
 * 白名单的判据是**形态**而不是「在不在地图里」：地图只列最近 10 份 devlog，
 * 第 11 份也得能点开看。所以放行的是
 *   · 根下 `AGENTS.md` / `PROJECT_STATUS.md` / `PROJECT_PROGRESS.md`
 *   · `Docs/devlog/t-YYYYMMDD-NN_*.md`
 *   · `Docs/design/**.md` · `Docs/tech/**.md`
 * 且绝对路径规范化之后必须仍在项目根之内（`..` 与符号链接指出去的一律拒）。
 *
 * @param {string} root
 * @param {string} relPath
 * @returns {Promise<{found: boolean, path?: string, name?: string, size?: number,
 *   modifiedAt?: number, text?: string, reason?: string}>}
 */
export async function readProjectFile(root, relPath) {
  const base = resolve(root)
  const raw = String(relPath ?? '').trim().replace(/\\/g, '/')
  if (raw === '') return { found: false, reason: '没给文件路径。' }
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    return { found: false, reason: '只接受相对项目根的路径（例如 AGENTS.md、Docs/devlog/t-…md）。' }
  }
  const segments = raw.split('/')
  if (segments.some(segment => segment === '..' || segment === '.' || segment === '')) {
    return { found: false, reason: '路径不能含 ..、. 或空段。' }
  }
  if (!isMapPath(raw)) {
    return {
      found: false,
      reason: '这个路径不在文件地图的白名单里（只读 AGENTS.md / PROJECT_STATUS.md / PROJECT_PROGRESS.md / Docs/devlog / Docs/design / Docs/tech 下的 .md）。',
    }
  }
  const full = join(base, ...segments)
  const normalized = resolve(full)
  const lowerBase = base.toLowerCase()
  const lowerFull = normalized.toLowerCase()
  const looksInside = lowerFull === lowerBase
    || lowerFull.startsWith(lowerBase + '\\')
    || lowerFull.startsWith(lowerBase + '/')
  if (!looksInside) return { found: false, reason: '路径解析后跑出了项目根，已拒绝。' }

  let info
  try {
    info = await stat(normalized)
  } catch {
    return { found: false, path: raw, name: segments[segments.length - 1], reason: '文件不存在（可能刚被移走或改名）。' }
  }
  if (!info.isFile()) return { found: false, path: raw, reason: '这不是一个普通文件。' }
  if (info.size > MAX_PROJECT_FILE_BYTES) {
    return {
      found: false,
      path: raw,
      name: segments[segments.length - 1],
      size: info.size,
      reason: `文件 ${Math.round(info.size / 1024)} KB，超过 ${Math.round(MAX_PROJECT_FILE_BYTES / 1024)} KB 的只读上限；请用「在系统里打开」。`,
    }
  }
  let text
  try {
    text = await readFile(normalized, 'utf8')
  } catch (error) {
    return { found: false, path: raw, reason: '读不出来：' + (error instanceof Error ? error.message : String(error)) }
  }
  return {
    found: true,
    path: raw,
    name: segments[segments.length - 1],
    size: info.size,
    modifiedAt: Math.round(info.mtimeMs),
    text,
  }
}

/**
 * 只有这三类路径能读正文（见 `readProjectFile` 的注释）。
 *
 * @param {string} relPath 已经去掉反斜杠、不含 `..` 的相对路径
 * @returns {boolean}
 */
export function isMapPath(relPath) {
  const path = String(relPath ?? '')
  if (path === RULES_FILE || path === STATUS_FILE || path === PROGRESS_FILE) return true
  // 插件规则（Q17）：①层现在也列它，所以 [看] 必须放行 —— 否则界面上
  // 看得见那一行却点不开（2026-12-05 审计）。
  if (path === LIMBS_RULES_REL) return true
  if (!path.toLowerCase().endsWith('.md')) return false
  if (path.startsWith(DEVLOG_DIR + '/')) {
    const name = path.slice(DEVLOG_DIR.length + 1)
    return name.includes('/') === false && DEVLOG_NAME.test(name)
  }
  for (const dir of ['Docs/design', 'Docs/tech']) {
    if (!path.startsWith(dir + '/')) continue
    const rest = path.slice(dir.length + 1)
    // 允许子目录（设计稿可能挂在 project-panel/ 下），但不许空段或 `..`（前面已查）。
    return rest.length > 0 && rest.split('/').every(part => part !== '')
  }
  return false
}

// ─────────────────────────────────────────────────────────────────────
// 5. 谁能被读写：工作区白名单 + 项目形态兜底
// ─────────────────────────────────────────────────────────────────────

/**
 * 解析一个路径是否允许模块八读写。
 *
 * 判定顺序（**先注册表，再项目形态**）：
 *   ① 命中 `workspaceRegistry.list()` 的路径 → 放行（`registered: true`）
 *   ② 未注册但「绝对路径 + 无 .. + 目录里已有 PROJECT_PROGRESS.md 或 .dsh/handoff.yaml」
 *      → 放行（`registered: false`，响应里明示「不是已登记工作区」）
 *   ③ 其余一律拒绝，给可读原因
 *
 * 放行后的写入范围**只有** `<path>/.dsh/handoff.yaml`。
 *
 * @param {string} projectPath
 * @param {{list?: () => Array<{id?: string, path: string, title?: string}>}} [registry]
 * @returns {Promise<{ok: true, root: string, title: string|null, workspaceId: string|null,
 *   registered: boolean} | {ok: false, code: string, message: string}>}
 */
export async function resolveProjectPath(projectPath, registry) {
  const raw = String(projectPath ?? '').trim()
  if (raw === '') return { ok: false, code: 'path', message: '缺少项目路径（path）。' }
  if (!isAbsolute(raw)) return { ok: false, code: 'path', message: '项目路径必须是绝对路径。' }
  const segments = raw.split(/[\\/]+/)
  if (segments.includes('..')) return { ok: false, code: 'path', message: '项目路径不能含 ..' }
  const root = resolve(raw)

  let listed = []
  if (registry !== null && registry !== undefined && typeof registry.list === 'function') {
    try {
      listed = registry.list()
    } catch {
      listed = []
    }
  }
  const hit = listed.find(item => samePath(item?.path, root))
  if (hit !== undefined && hit !== null) {
    return {
      ok: true,
      root: resolve(hit.path),
      title: typeof hit.title === 'string' && hit.title !== '' ? hit.title : null,
      workspaceId: typeof hit.id === 'string' ? hit.id : null,
      registered: true,
    }
  }

  // ② 未注册：只认「本来就长得像项目」的目录，避免把任意路径当写入目标。
  let isDirectory = false
  try {
    isDirectory = (await stat(root)).isDirectory()
  } catch {
    isDirectory = false
  }
  if (!isDirectory) {
    return { ok: false, code: 'missing', message: '这个路径不存在或不是目录。' }
  }
  const looksLikeProject = await exists(join(root, PROGRESS_FILE))
    || await exists(join(root, HANDOFF_CONFIG_PATH))
  if (!looksLikeProject) {
    return {
      ok: false,
      code: 'unregistered',
      message: '该目录既不是 DSH 工作区，也没有 PROJECT_PROGRESS.md / .dsh/handoff.yaml，'
        + '看起来不是项目；先在侧栏把它建成工作区再来。',
    }
  }
  return { ok: true, root, title: null, workspaceId: null, registered: false }
}

// ─────────────────────────────────────────────────────────────────────
// 6. 两条路由的处理函数（纯函数，离线测试直接构造 Fetch Request）
// ─────────────────────────────────────────────────────────────────────

/**
 * `GET/PUT /limbs/handoff-config`。
 *
 * 第 2 段（C）扩了三条查询/写入面，**原有三种用法一个字没改**：
 *   `GET  ?`                        项目列表 + 摘要 + 代码默认 + 全局层
 *   `GET  ?path=`                   单项目配置（项目级覆盖后的结果）
 *   `PUT  ?path=`（body.path）       写项目级覆盖         ← 老路径
 *   `PUT  ?global=1`（body.config）  写全局 defaults.yaml ← 新（C 段）
 *
 * @param {Request} request
 * @param {object} options
 * @param {string} options.token 必须匹配的访问令牌
 * @param {object} [options.registry] 工作区注册表（`{list()}`），缺席 = 只能按项目形态放行
 * @param {object} [options.ctx] Host ctx（取 DSH_HOME 写全局层）
 * @returns {Promise<Response>}
 */
export async function serveHandoffConfig(request, options) {
  const token = options?.token
  if (typeof token !== 'string' || token === ''
    || request.headers.get(TOKEN_HEADER) !== token) {
    return jsonResponse(403, { ok: false, code: 'forbidden', message: '没有权限读写项目配置。' })
  }
  if (!isSameOrigin(request)) {
    return jsonResponse(403, { ok: false, code: 'cross-origin', message: '跨站请求已拒绝。' })
  }

  const url = new URL(request.url)
  const wanted = url.searchParams.get('path')
  const wantsGlobal = url.searchParams.get('global') === '1'

  if (request.method === 'GET' && wantsGlobal) {
    const globalRead = await readGlobalHandoffConfig(options?.ctx)
    return jsonResponse(200, {
      ok: true,
      path: globalRead.path,
      exists: globalRead.exists,
      config: globalRead.config,
      defaults: DEFAULT_HANDOFF_CONFIG,
      warnings: globalRead.warnings,
    })
  }

  if (request.method === 'GET') {
    if (wanted === null || wanted.trim() === '') {
      // 一级页：项目列表 + 摘要 + 全局默认（全部只读）。
      const listed = []
      let fallback = null
      const registry = options?.registry
      if (registry !== null && registry !== undefined && typeof registry.list === 'function') {
        try {
          for (const item of registry.list()) listed.push(item)
        } catch { /* 注册表读不了 = 空列表 */ }
      } else {
        fallback = 'workspace-registry-missing'
      }
      const projects = []
      // 2026-12-08：列表多带三项「面板私有」的状态 —— 显示名、是否被取消管理、
      // 是不是 DSH 自带默认工作区。都来自插件登记簿 + DSH 存储的只读快照，
      // 不改任何项目文件；拿不到就按「没有」处理。
      const registryRead = await readProjectRegistry(options?.ctx)
      const defaultPath = await readDefaultWorkspacePath(options?.ctx)
      const defaultKey = defaultPath === null ? null : registryKey(defaultPath)
      const names = registryRead.data.names
      const unmanaged = registryRead.data.unmanaged
      const ignoredOf = (root) => {
        const key = registryKey(root)
        return unmanaged.some((item) => registryKey(item) === key)
      }
      for (const item of listed) {
        const root = String(item?.path ?? '')
        if (root === '') continue
        const key = registryKey(root)
        const panelState = {
          displayName: names[key] ?? null,
          ignored: ignoredOf(root),
          isDefault: defaultKey !== null && key === defaultKey,
        }
        try {
          const summary = await readProjectSummary(root)
          projects.push({
            ...summary,
            ...panelState,
            title: typeof item?.title === 'string' && item.title !== '' ? item.title : (summary.title ?? root),
            workspaceId: typeof item?.id === 'string' ? item.id : null,
            registered: true,
            error: null,
          })
        } catch (error) {
          projects.push({
            root,
            ...panelState,
            title: typeof item?.title === 'string' && item.title !== '' ? item.title : root,
            workspaceId: typeof item?.id === 'string' ? item.id : null,
            registered: true,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
      return jsonResponse(200, {
        ok: true,
        projects,
        defaults: DEFAULT_HANDOFF_CONFIG,
        // C 段：全局层也带上，一级页要知道「全局默认现在是什么、在哪」。
        global: {
          path: globalHandoffConfigFile(options?.ctx),
          config: (await readGlobalHandoffConfig(options?.ctx)).config,
        },
        fallback,
      })
    }

    const resolved = await resolveProjectPath(wanted, options?.registry)
    if (!resolved.ok) {
      return jsonResponse(400, { ok: false, code: resolved.code, message: resolved.message })
    }
    const configRead = await readProjectHandoffConfig(resolved.root)
    return jsonResponse(200, {
      ok: true,
      path: resolved.root,
      title: resolved.title,
      workspaceId: resolved.workspaceId,
      registered: resolved.registered,
      configPath: configRead.path,
      configExists: configRead.exists,
      config: configRead.config,
      sources: configRead.sources,
      warnings: configRead.warnings,
      defaults: DEFAULT_HANDOFF_CONFIG,
    })
  }

  if (request.method !== 'PUT') {
    return jsonResponse(405, { ok: false, code: 'method', message: '只支持读取与保存。' }, { allow: 'GET, PUT' })
  }

  let text
  try {
    text = await request.text()
  } catch {
    return jsonResponse(400, { ok: false, code: 'body', message: '请求内容读取失败。' })
  }
  if (text.length > MAX_BODY) {
    return jsonResponse(413, { ok: false, code: 'body', message: '请求内容过大。' })
  }
  let body
  try {
    body = JSON.parse(text)
  } catch {
    return jsonResponse(400, { ok: false, code: 'json', message: '请求内容不是合法 JSON。' })
  }
  if (body === null || typeof body !== 'object') {
    return jsonResponse(400, { ok: false, code: 'body', message: '请求内容应为对象。' })
  }

  // ── 项目登记簿（面板私有状态）：显示名 / 取消管理 ──────────────
  // 只写 `<DSH_HOME>/dsh-limbs/project-registry.json`，不碰项目文件，
  // 也不动 DSH 工作区标题（那是侧栏的事）。
  const projectAction = url.searchParams.get('project')
  if (projectAction === 'name' || projectAction === 'manage') {
    const target = await resolveProjectPath(body.path ?? wanted, options?.registry)
    if (!target.ok) {
      return jsonResponse(400, { ok: false, code: target.code, message: target.message })
    }
    const key = registryKey(target.root)
    if (projectAction === 'name') {
      const validation = validateProjectDisplayName(body.name)
      if (!validation.ok) {
        return jsonResponse(400, { ok: false, code: validation.code, message: validation.message })
      }
      const written = await mutateProjectRegistry(options?.ctx, (data) => {
        const names = { ...data.names }
        if (validation.name === '') delete names[key]
        else names[key] = validation.name
        return { version: 1, names, unmanaged: data.unmanaged.slice() }
      })
      if (!written.ok) {
        return jsonResponse(500, { ok: false, code: written.code, message: written.message })
      }
      return jsonResponse(200, {
        ok: true,
        path: target.root,
        displayName: validation.name === '' ? null : validation.name,
      })
    }
    // manage=false = 「取消管理」（插件内降级，可逆）；manage=true = 恢复管理。
    if (typeof body.managed !== 'boolean') {
      return jsonResponse(400, { ok: false, code: 'body', message: '`managed` 必须是布尔值。' })
    }
    const written = await mutateProjectRegistry(options?.ctx, (data) => {
      const unmanaged = data.unmanaged.filter((item) => registryKey(item) !== key)
      if (body.managed === false) unmanaged.push(target.root)
      return { version: 1, names: { ...data.names }, unmanaged }
    })
    if (!written.ok) {
      return jsonResponse(500, { ok: false, code: written.code, message: written.message })
    }
    return jsonResponse(200, { ok: true, path: target.root, managed: body.managed })
  }

  // ── 全局层写入（C 段）：`PUT ?global=1` 或者 body 里带 `global: true` ──
  // 这条路径写的是**全机生效**的 defaults.yaml，比项目级危险，所以：
  //   ① 走同一个 validateConfigPatch（坏值 400，绝不静默回退）；
  //   ② 写后回读一次，把「磁盘上现在是什么」如实回给界面；
  //   ③ 写盘失败照 500 上抛，不留「看起来保存成功」。
  if (wantsGlobal || body.global === true) {
    const patch = body.config ?? body.patch
    const written = await writeGlobalConfig(options?.ctx, patch)
    if (!written.ok) {
      return jsonResponse(400, { ok: false, code: written.code, message: written.message })
    }
    const after = await readGlobalHandoffConfig(options?.ctx)
    return jsonResponse(200, {
      ok: true,
      path: after.path,
      exists: after.exists,
      config: after.config,
      defaults: DEFAULT_HANDOFF_CONFIG,
      warnings: after.warnings,
      written: written.patch,
    })
  }

  const targetPath = body.path ?? wanted
  const resolved = await resolveProjectPath(targetPath, options?.registry)
  if (!resolved.ok) {
    return jsonResponse(400, { ok: false, code: resolved.code, message: resolved.message })
  }

  const patch = body.config ?? body.patch
  const validation = validateConfigPatch(patch)
  if (!validation.ok) {
    return jsonResponse(400, { ok: false, code: validation.code, message: validation.message })
  }

  const current = await readProjectHandoffConfig(resolved.root)
  // 只把**提交了的键**合并进生效配置；未提交的项保留其原有来源
  // （可能是项目覆盖，也可能是继承默认）。见 validateConfigPatch 的注释。
  const next = { ...current.config, ...validation.patch }
  try {
    await writeProjectHandoffConfig(resolved.root, next)
  } catch (error) {
    return jsonResponse(500, {
      ok: false,
      code: 'io',
      message: '写盘失败：' + (error instanceof Error ? error.message : String(error)),
    })
  }
  const after = await readProjectHandoffConfig(resolved.root)
  return jsonResponse(200, {
    ok: true,
    path: resolved.root,
    title: resolved.title,
    workspaceId: resolved.workspaceId,
    registered: resolved.registered,
    configPath: after.path,
    configExists: after.exists,
    config: after.config,
    sources: after.sources,
    warnings: after.warnings,
    defaults: DEFAULT_HANDOFF_CONFIG,
  })
}

/**
 * `GET /limbs/handoff-project`：单项目只读详情 / 某份 devlog 正文 / 单份文件正文。
 *
 * 三种查询：
 *   `?path=…`                二级页详情（含五层文件地图 `fileMap`）
 *   `?path=…&id=t-…`         某份 devlog 正文（旧入口，保留不动）
 *   `?path=…&file=<相对路径>` 文件地图里的任意一份文件正文（A 段 [看] 用这个）
 *
 * @param {Request} request
 * @param {object} options
 * @param {string} options.token
 * @param {object} [options.registry]
 * @returns {Promise<Response>}
 */
export async function serveHandoffProject(request, options) {
  const token = options?.token
  if (typeof token !== 'string' || token === ''
    || request.headers.get(TOKEN_HEADER) !== token) {
    return jsonResponse(403, { ok: false, code: 'forbidden', message: '没有权限读取项目详情。' })
  }
  if (!isSameOrigin(request)) {
    return jsonResponse(403, { ok: false, code: 'cross-origin', message: '跨站请求已拒绝。' })
  }
  if (request.method !== 'GET') {
    return jsonResponse(405, { ok: false, code: 'method', message: '只支持读取。' }, { allow: 'GET, HEAD' })
  }

  const url = new URL(request.url)
  const wanted = url.searchParams.get('path')
  const id = url.searchParams.get('id')
  const file = url.searchParams.get('file')
  const allDevlogs = url.searchParams.get('devlogs')
  const resolved = await resolveProjectPath(wanted, options?.registry)
  if (!resolved.ok) {
    return jsonResponse(400, { ok: false, code: resolved.code, message: resolved.message })
  }

  // 过程层全量清单（第 2 段）：只列文件名 + stat，不读正文。
  if (allDevlogs === 'all') {
    const listed = await readAllDevlogs(resolved.root)
    return jsonResponse(200, {
      ok: true,
      path: resolved.root,
      title: resolved.title,
      registered: resolved.registered,
      devlogList: listed,
    })
  }

  if (file !== null && file.trim() !== '') {
    const found = await readProjectFile(resolved.root, file)
    return jsonResponse(200, {
      ok: true,
      path: resolved.root,
      title: resolved.title,
      registered: resolved.registered,
      file: found,
    })
  }

  if (id !== null && id.trim() !== '') {
    const found = await readProjectDevlog(resolved.root, id)
    return jsonResponse(200, {
      ok: true,
      path: resolved.root,
      title: resolved.title,
      registered: resolved.registered,
      devlog: found,
    })
  }

  const detail = await readProjectDetail(resolved.root)
  const fileMap = await readProjectFileMap(resolved.root)
  const configRead = await readProjectHandoffConfig(resolved.root)
  const globalRead = await readGlobalHandoffConfig(options?.ctx)
  return jsonResponse(200, {
    ok: true,
    path: resolved.root,
    title: resolved.title,
    workspaceId: resolved.workspaceId,
    registered: resolved.registered,
    configPath: configRead.path,
    configExists: configRead.exists,
    config: configRead.config,
    configSources: configRead.sources,
    configWarnings: configRead.warnings,
    defaults: DEFAULT_HANDOFF_CONFIG,
    detail,
    fileMap,
    // C 段：全局层（值 + 落点）与三层合并后的生效值，界面用它标「值的来源」。
    global: { path: globalRead.path, exists: globalRead.exists, config: globalRead.config },
    effective: await readEffectiveConfig(options?.ctx, resolved.root),
  })
}

// ─────────────────────────────────────────────────────────────────────
// 7. 挂载到 webServer
// ─────────────────────────────────────────────────────────────────────

/**
 * 把页面报上来的 session 提示收敛成一个**真实存在**的会话 id。
 *
 * 页面自己知道它挂在哪个会话（slot 是 session 作用域），所以它会把 id 带上；
 * Host 这边再验一遍「这个 id 真的存在」，不信任前端。拿不到 live 会话列表时
 * （`ctx.sessions` 缺席）就按「格式像 session id」放行 —— 桥接本来就更窄：
 * 最坏情况是页面拿着一个不存在的 id 去收尾，那边只会「缺口令」，不会多出权限。
 *
 * @param {object} ctx Host ctx
 * @param {string|null} hinted 页面报上来的 id（或 Host 自己知道的那个）
 * @returns {string|null}
 */
export function resolveBridgeSessionId(ctx, hinted) {
  const value = typeof hinted === 'string' ? hinted.trim() : ''
  if (value === '') return null
  // 只认 session 形状的串：别让任何人把任意字符串当记账键写进令牌库。
  if (!/^[A-Za-z0-9._:-]{4,200}$/.test(value)) return null
  try {
    const sessions = typeof ctx?.get === 'function' ? ctx.get('sessions') : undefined
    if (sessions !== null && sessions !== undefined && typeof sessions.list === 'function') {
      const live = sessions.list()
      if (Array.isArray(live)) {
        return live.some(item => String(item?.id ?? '') === value) ? value : null
      }
    }
  } catch { /* 服务不在：退回格式校验（见上） */ }
  return value
}

/**
 * `GET /limbs/handoff-bridge`：给页面回**令牌 + 路由名 + 本会话 id**，别的什么都不给。
 *
 * 只回 GET、只认同源；令牌本身仍要过 `x-limbs-token` + 同源的二次校验。
 *
 * ⚠️ 为什么要把会话 id 给页面（2026-11-29 真机踩到）：
 * 令牌是**按会话记账**的（`handoff-tokens.json` 的 key 是 sessionId）。页面如果只用
 * 全局令牌去 POST 收尾，Host 那边取 `sessionId` 拿不到 → 一律「缺口令」，UI 的收尾
 * 按钮永远点不动。把**当前会话 id** 交给页面，它带上 `?session=`，令牌就能对上号。
 *
 * ⚠️ 边界（不许越）：id 只是**定位**，不是**授权**。发令牌仍然只认「项目主本轮打了
 * 口令」；UI 拿到 session id 也变不出令牌来 —— 它只能取用已经存在的那一张。
 *
 * @param {Request} request
 * @param {{token: string, sessionId?: string|null, ctx?: object}} options
 * @returns {Response}
 */
export function serveHandoffBridge(request, options) {
  if (!isSameOrigin(request)) {
    return jsonResponse(403, { ok: false, code: 'cross-origin', message: '跨站请求已拒绝。' })
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, { ok: false, code: 'method', message: '只支持读取。' }, { allow: 'GET, HEAD' })
  }
  const token = options?.token
  if (typeof token !== 'string' || token === '') {
    return jsonResponse(503, { ok: false, code: 'token', message: '桥接令牌尚未生成。' })
  }
  // 页面可以带 `?session=` 说明它挂在哪个会话；Host 自己知道就用 Host 的。
  let hinted = options?.sessionId
  if (typeof hinted !== 'string' || hinted === '') {
    try {
      hinted = new URL(request.url).searchParams.get('session')
    } catch { hinted = null }
  }
  const sessionId = resolveBridgeSessionId(options?.ctx, hinted)
  return jsonResponse(200, {
    ok: true,
    token,
    sessionId,
    configPath: HANDOFF_CONFIG_ROUTE,
    projectPath: HANDOFF_PROJECT_ROUTE,
    // 第 3 段：收尾动作的独立路由。页面从这里拿，避免自己拼路径。
    closeoutPath: HANDOFF_CLOSEOUT_ROUTE,
    // 第 4 段：新建项目的独立路由（唯一会写出新文件的接口）。
    createPath: HANDOFF_CREATE_ROUTE,
  })
}

/** 读请求体的 Node 适配（PUT 用）。 */
function readRequestBody(request, limit = MAX_BODY) {
  return new Promise((resolveBody, reject) => {
    let size = 0
    const chunks = []
    request.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求内容过大。'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => { resolveBody(Buffer.concat(chunks).toString('utf8')) })
    request.on('error', reject)
  })
}

async function nodeHandler(req, res, handle, route) {
  try {
    const host = req.headers.host || '127.0.0.1'
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) for (const item of value) headers.append(name, item)
      else if (typeof value === 'string') headers.set(name, value)
    }
    const method = req.method || 'GET'
    const body = method === 'PUT' ? await readRequestBody(req) : undefined
    const request = new Request(`http://${host}${req.url || route}`, { method, headers, body })
    const response = await handle(request)
    const outHeaders = {}
    response.headers.forEach((value, name) => { outHeaders[name] = value })
    const text = await response.text()
    res.writeHead(response.status, outHeaders)
    res.end(text)
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
    }
    res.end(JSON.stringify({
      ok: false,
      code: 'internal',
      message: '服务端处理失败：' + (error instanceof Error ? error.message : String(error)),
    }))
  }
}

/**
 * 挂载模块八的两条 Host 接口 + index 注入（令牌）。
 *
 * webServer 缺席时静默降级，不影响模块一/二/三/七。
 *
 * @param {object} ctx Host ctx
 * @param {object} [options]
 * @returns {{routes: string[], dispose: () => void}|undefined}
 */
export function createHandoffConfigBridge(ctx, options = {}) {
  const webServer = options.webServer ?? (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
  if (webServer === undefined || webServer === null || typeof webServer.register !== 'function') return undefined

  const token = typeof options.token === 'string' && options.token !== ''
    ? options.token
    : randomBytes(24).toString('hex')

  // 工作区注册表：可选服务，缺席 = 只能按「项目形态」放行（并明示未登记）。
  const registry = () => {
    try {
      const service = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : undefined
      return service !== null && service !== undefined && typeof service.list === 'function' ? service : undefined
    } catch {
      return undefined
    }
  }

  // C 段：两条数据接口都要用到 `ctx`（读/写 <DSH_HOME> 下的全局层默认配置）。
  const configHandler = request => serveHandoffConfig(request, { token, registry: registry(), ctx })
  const projectHandler = request => serveHandoffProject(request, { token, registry: registry(), ctx })
  const bridgeHandler = request => serveHandoffBridge(request, { token, ctx })

  const disposers = []
  disposers.push(webServer.register({
    kind: 'exact',
    path: HANDOFF_CONFIG_ROUTE,
    handler: (req, res) => { void nodeHandler(req, res, configHandler, HANDOFF_CONFIG_ROUTE) },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: HANDOFF_PROJECT_ROUTE,
    handler: (req, res) => { void nodeHandler(req, res, projectHandler, HANDOFF_PROJECT_ROUTE) },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: HANDOFF_BRIDGE_ROUTE,
    handler: (req, res) => { void nodeHandler(req, res, bridgeHandler, HANDOFF_BRIDGE_ROUTE) },
  }))

  if (typeof webServer.tapIndex === 'function') {
    const payload = JSON.stringify({
      token,
      configPath: HANDOFF_CONFIG_ROUTE,
      projectPath: HANDOFF_PROJECT_ROUTE,
      closeoutPath: HANDOFF_CLOSEOUT_ROUTE,
      createPath: HANDOFF_CREATE_ROUTE,
    }).replace(/</g, '\\u003c')
    disposers.push(webServer.tapIndex((html) => {
      const script = '<script>window.' + HANDOFF_BRIDGE_GLOBAL + '=' + payload + ';</script>'
      return html.includes('</head>') ? html.replace('</head>', script + '</head>') : script + html
    }))
  }

  // ⚠️ 桌面端不经过 Host 渲染 index.html：它自己从 dist 取文档，再通过
  // `dshDesktopBoot.ready()` 拿回 Host 收集的**结构化注入行**（页面侧 iG()
  // 逐行 apply，`kind: 'global'` 就是 `globalThis[name] = value`）。
  // 因此 `tapIndex` 那段在桌面端是**无效**的 —— 模块八第一次真机目视就是
  // 页面显示「Host 接口没挂上」而 Host 的路由其实活着。
  // 正解是用官方事件把同一份 payload 作为 global 行推进注入表。
  if (typeof ctx.on === 'function') {
    const payload = {
      token,
      configPath: HANDOFF_CONFIG_ROUTE,
      projectPath: HANDOFF_PROJECT_ROUTE,
      closeoutPath: HANDOFF_CLOSEOUT_ROUTE,
      createPath: HANDOFF_CREATE_ROUTE,
    }
    const off = ctx.on('webserver/index-inject', (table) => {
      if (!Array.isArray(table)) return
      table.push({ kind: 'global', name: HANDOFF_BRIDGE_GLOBAL, value: payload })
    })
    if (typeof off === 'function') disposers.push(off)
  }

  const dispose = () => {
    for (const disposer of disposers) {
      try { disposer() } catch { /* 已随 ctx.effect 清理 */ }
    }
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => dispose, 'dsh-limbs: handoff config bridge (module 8)')
  }
  return { routes: [HANDOFF_CONFIG_ROUTE, HANDOFF_PROJECT_ROUTE, HANDOFF_BRIDGE_ROUTE], token, dispose }
}
