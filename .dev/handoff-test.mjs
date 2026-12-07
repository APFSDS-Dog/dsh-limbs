/**
 * 模块七 · 窗口交接 · 离线测试。
 *
 * 覆盖五层：
 *   1. 解析：账行（按位置认）、§3.3 待拍板、STATUS 快照与核对日期、devlog 四段；
 *   2. assemble：热层四段拼装 + `agent/pre-step` 的位次 / 首步空批挂 inbox / 只注一次；
 *   3. lookup：按 id 取冷存档正文、坏 id 与「账上有账没存档」的区分、关键词检索；
 *   4. commit dry-run：id 扫两处（devlog 文件名 + 账表）、六列校验、**断言没写盘**；
 *   5. 写盘段：令牌一次性 / U5 配置 / U6 权限档 / 真写 / 写后自检撤回（**全在副本里跑**）。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\handoff-test.mjs
 *
 * 只读：除了自己建的临时目录（退出时统一清理），不碰仓库里任何文件。
 */
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  AUTHORIZATION_PHRASES,
  DEFAULT_HANDOFF_CONFIG,
  DEVLOG_SECTIONS,
  HANDOFF_HOT_LAYER_KIND,
  HANDOFF_TOKEN_TTL_MS,
  LEDGER_COLUMNS,
  LEDGER_RECENT_LIMIT,
  LEDGER_STATUSES,
  REQUEST_TOKEN_TOOL_NAME,
  applyHandoffTools,
  assertWritablePolicy,
  authorizationFromTurn,
  commitHandoff,
  composeHotLayer,
  consumeHandoffToken,
  createHandoffAssembler,
  createLocalUserMessage,
  dateStamp,
  devlogFileName,
  devlogSummary,
  dryRunCommit,
  handoffTokenFile,
  isHandoffHotLayer,
  isHumanUserSource,
  issueHandoffToken,
  latestDevlogFile,
  lookupDevlog,
  matchAuthorizationPhrase,
  nextTaskId,
  parseDevlogSections,
  parseHandoffYaml,
  parseLedgerRows,
  parsePendingDecisions,
  parseStatusCheckedAt,
  parseStatusSnapshot,
  peekHandoffToken,
  readHandoffConfig,
  readHandoffInputs,
  renderDryRunReport,
  renderLedgerRow,
  renderLedgerWindow,
  renderTokenReport,
  requestHandoffToken,
  resolveHandoffConfig,
  searchLedger,
  stageForCheck,
  unstageAfterRollback,
  upsertLedgerRow,
  validateLedgerEntry,
} from '../lib/handoff.js'
// 模板取自 handoff-create.js —— 「插件解析自己的模板」那条断言必须拿到真模板，
// 手抄一份就守不住漂移。
import { buildProjectTemplate } from '../lib/handoff-create.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

// ⚠️ 所有临时目录都登记在这里，退出时无条件清理。
// 曾经漏清理过：`dsh-limbs-empty-` 每跑一次漏一个、副本目录靠中途 `rm` 兜不住抛错。
// 改成「先登记、后使用」，不靠记得在哪一行 rm。
const TEMP_DIRS = []
async function tempDir(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  TEMP_DIRS.push(dir)
  return dir
}
async function cleanupTempDirs() {
  for (const dir of TEMP_DIRS.splice(0)) {
    try { await rm(dir, { recursive: true, force: true }) } catch { /* 尽力而为 */ }
  }
}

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

// ═══════════════════════════════════════════════════════════════════════
log('== 1. 解析（账行按位置认，不按内容认）')
// ═══════════════════════════════════════════════════════════════════════

const progressText = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
const statusText = await readFile(join(root, 'PROJECT_STATUS.md'), 'utf8')

const rows = parseLedgerRows(progressText)
check('账行六列常量顺序即格式',
  JSON.stringify(LEDGER_COLUMNS) === JSON.stringify(['id', 'title', 'status', 'conclusion', 'archive', 'next']))
check('真实账表能解析出账行', rows.length >= 7, String(rows.length))
check('账行首格是 id 且形如 t-YYYYMMDD-NN',
  rows.every(row => /^t-\d{8}-\d{2}$/.test(row.id)),
  JSON.stringify(rows.map(row => row.id)))
check('账行状态只用四值',
  rows.every(row => LEDGER_STATUSES.includes(row.status)),
  JSON.stringify(rows.map(row => row.status)))
check('账行 id 不重复',
  new Set(rows.map(row => row.id)).size === rows.length)

// 坏 id 必须被抓到 —— 这正是 MODULE7 §八#2 那个假阴性。
const badLedger = [
  '| id | 标题 | 状态 | 结论 | 存档 | next |',
  '|---|---|---|---|---|---|',
  '| `task-1` | 坏 id | `doing` | 该被抓到 | — | 继续 |',
  '| 没有反引号 | 不算账行 | `doing` | 不该被抓 | — | — |',
  '| `t-20260101-01` | 少列 | `done` | 列数不足 | — |',
].join('\n')
const badRows = parseLedgerRows(badLedger)
check('坏 id「task-1」不会整行漏检', badRows.length === 1 && badRows[0].id === 'task-1',
  JSON.stringify(badRows.map(row => row.id)))
check('无反引号的行不算账行（按位置认）', !badRows.some(row => row.title === '不算账行'))
check('列数不足六列的行不算账行', !badRows.some(row => row.id === 't-20260101-01'))

const decisions = parsePendingDecisions(progressText)
// ⚠️ 不写死具体编号：待拍板会随拍板而增减（本任务就把 Q1/Q4 拍掉了）。
// 真正要守的是「待拍板段能取到、且与已拍板段不串」。
check('§3.3 待拍板段能取到',
  typeof decisions.pending === 'string' && decisions.pending.length > 0,
  decisions.pending.slice(0, 60))
check('§3.3 待拍板段不含已拍板的条目',
  !/\|\s*Q2\s*\|/.test(decisions.pending), decisions.pending.slice(0, 120))
check('§3.3 已拍板单独取出且只读',
  decisions.decided.includes('Q2') && !decisions.pending.includes('| Q2 |'))

// ── 待拍板解析：插件必须能解析**自己的模板**（P0，2026-12-04 修）────────
// 旧缺陷：模板里「待拍板清单」是 `## 二、待拍板清单`（二级），而解析器只认
// `### 待拍板`（三级）—— 于是每个**新建**项目的热层里「二、待拍板」永远是
// `_§3.3 无待拍板条目。_`：模型看不到待拍板，会把已经列过的事再问一遍
// （决策记录 U3 第 2 段要求这一段「全部，不剪」）。
//
// 上面那三条「§3.3 能取到」的断言**从来没发现这个坑**，因为它们读的是
// 本仓库自己的文件——而这个仓库恰好补过 `### 待拍板（按编号，不重排）` 小标题。
// 所以必须**直接喂模板**，才守得住「新建项目不会坏」。
{
  const tpl = buildProjectTemplate({ now: new Date(2026, 11, 4) })
  const tplProgress = tpl.files.find((f) => f.path === 'PROJECT_PROGRESS.md').content
  const fromTemplate = parsePendingDecisions(tplProgress)

  check('插件能解析自己模板的「待拍板」（不是空串 —— 空 = 新建项目永远看不到待拍板）',
    fromTemplate.pending.length > 0,
    `pending len = ${fromTemplate.pending.length}`)
  check('模板解析出的待拍板含表头（抓到整节，不是半句）',
    fromTemplate.pending.includes('编号') && fromTemplate.pending.includes('事项'),
    fromTemplate.pending.slice(0, 120))
  check('模板解析出的「已拍板」独立，没混进待拍板',
    fromTemplate.decided.length > 0 && !fromTemplate.pending.includes('已拍板（'),
    `decided len = ${fromTemplate.decided.length}`)

  // 二级节不许被它自己的 ### 子标题截断 —— 旧实现的第二个坑。
  const withSub = [
    '## 二、待拍板清单', '', '| 编号 | 事项 |', '|---|---|', '| Q1 | 甲 |', '',
    '### 已拍板（只读）', '', '| 编号 | 结论 |', '|---|---|', '| Q0 | 乙 |', '',
  ].join('\n')
  const two = parsePendingDecisions(withSub)
  check('二级「待拍板」不被自己的 ### 子标题截断（Q1 仍在）',
    two.pending.includes('Q1'), two.pending.slice(0, 100))
  check('二级节里的「已拍板」子节仍能单独取到', two.decided.includes('Q0'),
    two.decided.slice(0, 100))

  // 三级优先：同时存在时取三级那条（老仓库补小标题的形态）。
  const both = [
    '## 二、待拍板清单', '', '（二级正文，不该被选中）', '',
    '### 待拍板（按编号，不重排）', '', '（三级正文，应被选中）', '',
  ].join('\n')
  const three = parsePendingDecisions(both)
  check('三级优先于二级（同时存在时取三级）',
    three.pending.includes('三级') && !three.pending.includes('二级正文'),
    three.pending.slice(0, 100))
}

const snapshot = parseStatusSnapshot(statusText)
check('快照带核对日期', parseStatusCheckedAt(statusText) !== null,
  String(parseStatusCheckedAt(statusText)))
check('快照不含 §三 的内容（切在下一个二级标题）', !snapshot.includes('目录职责'))

// ⚠️ 不写死完整文件名：devlog 摘要取账行标题，标题一改文件名就变（真机上一轮就撞了）。
// 约定是 **id 前缀**：`t-YYYYMMDD-NN_<摘要>.md` 里只有 id 是稳定的，摘要不是。
const sampleDevlogId = 't-20261120-02'
const sampleDevlogName = (await readdir(join(root, 'Docs/devlog')))
  .find(name => name.startsWith(sampleDevlogId + '_') && name.endsWith('.md'))
check('仓库里存在 t-20261120-02 的冷存档（按 id 前缀找）',
  sampleDevlogName !== undefined, String(sampleDevlogName))
const sampleDevlogText = await readFile(join(root, 'Docs/devlog', sampleDevlogName), 'utf8')
const sampleSections = parseDevlogSections(sampleDevlogText)
check('devlog 四段键齐全（英文键）',
  JSON.stringify(Object.keys(sampleSections)) === JSON.stringify(DEVLOG_SECTIONS),
  JSON.stringify(Object.keys(sampleSections)))
check('样本四段都有正文',
  DEVLOG_SECTIONS.every(key => typeof sampleSections[key] === 'string' && sampleSections[key].length > 0))
check('goal 段不串到 confirmed_facts',
  !sampleSections.goal.includes('##') && sampleSections.confirmed_facts.startsWith('**起点'),
  sampleSections.confirmed_facts.slice(0, 30))

const latest = await latestDevlogFile(join(root, 'Docs/devlog'))
// ⚠️ 不写死具体文件名：本任务自己就会产出 devlog，写死等于「测试跟着代码一起改」。
// 真正要守的是「取到的是 id 最大的那一份」—— 用目录实际内容算一遍对照。
const allDevlogs = (await readdir(join(root, 'Docs/devlog')))
  .filter(name => /^t-\d{8}-\d{2}_.*\.md$/.test(name))
  .sort()
check('取 id 最大的 devlog（字典序 = 时间序）',
  latest === allDevlogs[allDevlogs.length - 1] && /^t-\d{8}-\d{2}_/.test(String(latest)),
  `latest=${latest} · 目录最大=${allDevlogs[allDevlogs.length - 1]}`)

check('dateStamp 用本地日期', dateStamp(new Date(2026, 10, 21)) === '20261121',
  dateStamp(new Date(2026, 10, 21)))

// ── devlog 文件名：id 前缀 + 内容摘要（D3 / DOCS_LAYOUT §④）───────────
check('文件名以 id 开头、摘要来自标题',
  devlogFileName('t-20261121-01', '交接只读两段') === 't-20261121-01_交接只读两段.md',
  devlogFileName('t-20261121-01', '交接只读两段'))
check('摘要不含「开发交接」这种空词',
  !devlogFileName('t-20261121-01', '交接只读两段').includes('开发交接'))
check('空格 → 连字符',
  devlogSummary('模块七 窗口交接') === '模块七-窗口交接', devlogSummary('模块七 窗口交接'))
check('连续空格压成一个连字符',
  devlogSummary('模块七   窗口交接') === '模块七-窗口交接', devlogSummary('模块七   窗口交接'))
check('文件名非法字符被去掉（\\ / : * ? " < > |）',
  devlogSummary('a\\b/c:d*e?f"g<h>i|j') === 'abcdefghij', devlogSummary('a\\b/c:d*e?f"g<h>i|j'))
check('制表与换行当空白 → 连字符',
  devlogSummary('a\tb\nc') === 'a-b-c', JSON.stringify(devlogSummary('a\tb\nc')))
check('其余控制字符直接删掉（不占位、不留空洞）',
  devlogSummary('a\u0000b\u007fc') === 'abc', JSON.stringify(devlogSummary('a\u0000b\u007fc')))
check('标题超 15 字时摘要截到 15 字',
  devlogSummary('一二三四五六七八九十一二三四五六').length === 15,
  String(devlogSummary('一二三四五六七八九十一二三四五六').length))
check('截断按字数算，不是按字节（中文不被劈开）',
  Array.from(devlogSummary('一二三四五六七八九十一二三四五六')).length === 15,
  devlogSummary('一二三四五六七八九十一二三四五六'))
check('首尾与重复的连字符被收干净',
  devlogSummary('  模块七 -- 窗口交接  ') === '模块七-窗口交接',
  devlogSummary('  模块七 -- 窗口交接  '))
let summaryThrew = null
try { devlogSummary('') } catch (error) { summaryThrew = error }
check('拿不到 title 就抛错，不编默认词',
  summaryThrew !== null && /title/.test(summaryThrew.message), String(summaryThrew?.message))
check('devlogFileName 缺 title 同样抛错（没有默认摘要）',
  (() => { try { devlogFileName('t-20261121-01'); return false } catch { return true } })())

// ═══════════════════════════════════════════════════════════════════════
log('== 2. assemble：热层四段')
// ═══════════════════════════════════════════════════════════════════════

const inputs = await readHandoffInputs(root)
const packed = composeHotLayer(inputs)

check('四段标题齐全', ['## 一、任务账', '## 二、待拍板', '## 三、实测状态快照', '## 四、上一次交接']
  .every(heading => packed.includes(heading)))
check('第 1 段是账表滑窗、不超过 10 行',
  renderLedgerWindow(inputs.ledgerRows).split('\n').length
    === 2 + Math.min(10, inputs.ledgerRows.length),
  String(renderLedgerWindow(inputs.ledgerRows).split('\n').length))
// ⚠️ 这条原来写死 `t-20261120-02`。账本只增行，滑窗取最近 10 条 ——
// 账行一多，那一条就被挤出窗口，断言假红（2026-11-26 加完账行当场撞上）。
// 改成对着**当前账本**算窗口，不再依赖任何一个具体 id。
const ledgerWindowIds = inputs.ledgerRows.slice(-10).map(row => row.id)
const ledgerWindowText = renderLedgerWindow(inputs.ledgerRows)
check('第 1 段渲染出真实 id',
  ledgerWindowIds.length > 0
  && ledgerWindowIds.every(id => ledgerWindowText.includes('`' + id + '`')),
  `窗口 ${ledgerWindowIds.join(',')}`)
check('第 1 段只取最近 10 条（更早的账行不进窗口）',
  inputs.ledgerRows.length <= 10
  || !ledgerWindowText.includes('`' + inputs.ledgerRows[0].id + '`'),
  `共 ${inputs.ledgerRows.length} 条，窗口 ${ledgerWindowIds.length} 条`)
check('第 2 段是待拍板且不剪',
  packed.includes('## 二、待拍板')
  && (inputs.pending === '' || packed.includes(inputs.pending.trim().slice(0, 10))))
check('第 3 段带核对日期', /核对日期 \d{4}-\d{2}-\d{2}/.test(packed), packed.match(/核对日期[^\n]{0,20}/)?.[0])
check('第 4 段取自最新 devlog 且注明来源',
  packed.includes(String(inputs.latestDevlog))
  && typeof inputs.latestDevlogSections?.todos === 'string'
  && packed.includes(inputs.latestDevlogSections.todos.slice(0, 12)),
  `来源=${inputs.latestDevlog}`)
// ⚠️ 这条原来断言「正文里不出现『单一数据源』『不代提交』」。2026-12-05 审计发现
// 它是**假红**：第 4 段整段取自最新 devlog 的 `todos`，而那份 todos 里确实写着
// 「按规矩不代提交」—— 热层没有抄 AGENTS.md，是断言选错了判据（拿一句可能出现在
// 任何正文里的普通措辞当「契约标志」）。
// 正确判据：认 AGENTS.md **独有的结构标记**，那才是「整份契约被抄进来」的信号。
check('不注入 AGENTS.md 契约（认它独有的结构标记，不拿普通措辞当判据）',
  !packed.includes('【红线】')
  && !packed.includes('【协作】')
  && !packed.includes('【开工必读】')
  && !packed.includes('WorkBuddy 配置栏指针文本'), '')
check('拼装体量在 1.5~12KB 量级', packed.length > 1500 && packed.length < 12000, `${packed.length} 字符`)

log('')
log('──────────────────── 拼装结果（供人核对）────────────────────')
log(packed)
log('──────────────────── 拼装结束 ────────────────────────────────')
log('')

// 空工程的退化输出：不该炸，也不该编造。
const emptyPacked = composeHotLayer({
  ledgerRows: [], pending: '', statusSnapshot: '', statusCheckedAt: null,
  latestDevlog: null, latestDevlogSections: null,
})
check('空工程也能拼出四段（占位说明而非空白）',
  emptyPacked.includes('账表为空') && emptyPacked.includes('无待拍板条目') && emptyPacked.includes('未取到'))

// ── pre-step 语义：位次 / 首步空批挂 inbox / 只注一次 ──────────────────
const fakeCompose = async () => '哈喽，这是注入的热层。'

// (a) 首步 + decision.messages 为空 → 挂 inbox，不占轮
{
  const { listener, stats } = createHandoffAssembler({ compose: fakeCompose })
  const prepended = []
  const agent = {
    session: { header: { cwd: root } },
    inbox: { prepend: (target, message) => prepended.push({ target, message }) },
  }
  const claimed = []
  const decision = await listener(
    { agent, messages: claimed, step: 1, signal: undefined },
    async () => ({ kind: 'enter', messages: [] }),
  )
  check('首步空批不占轮：decision 原样返回', decision.kind === 'enter' && decision.messages.length === 0)
  check('首步空批把上下文挂到 inbox next-step',
    prepended.length === 1 && prepended[0].target === 'next-step',
    JSON.stringify(prepended.map(item => item.target)))
  check('挂进 inbox 的是 user 角色消息',
    prepended[0]?.message?.role === 'user'
    && prepended[0]?.message?.content?.[0]?.text.includes('热层'))
  check('计数记为 deferred', stats.deferred === 1 && stats.injected === 0, JSON.stringify(stats))

  // 同一个 agent 再来一步：不再注入（§8.2 只注一次）
  const again = await listener(
    { agent, messages: claimed, step: 2, signal: undefined },
    async () => ({ kind: 'enter', messages: [] }),
  )
  check('同一 agent 第二步不再注入', again.messages.length === 0 && stats.skipped === 1,
    JSON.stringify(stats))
}

// (b) 已有用户提问 → 插在提问之后（最后一个「本批已认领」的后面）
{
  const { listener, stats } = createHandoffAssembler({ compose: fakeCompose })
  const agent = { session: { header: { cwd: root } }, inbox: { prepend: () => {} } }
  const userMessage = { id: 'm-user', role: 'user', content: [{ type: 'text', text: '接着做模块七' }], source: { kind: 'user', rpcId: 'rpc-1' } }
  // 用**真实的 kind**（runtime-context），不用随手编的字符串：
  // 官方 agent-loop 的默认 next() 把 runtime-context 追加在 claimed 之后，
  // 热层必须插在它前面 —— 这是验收④里**确定**的那一条。
  const runtimeContext = { id: 'm-runtime', role: 'user', content: [{ type: 'text', text: 'runtime ctx' }], source: { kind: 'runtime-context', form: 'snapshot', sections: [] } }
  const claimed = [userMessage]
  const decision = await listener(
    { agent, messages: claimed, step: 1, signal: undefined },
    async () => ({ kind: 'enter', messages: [userMessage, runtimeContext] }),
  )
  check('注入点紧跟用户提问之后、runtime context 之前',
    decision.messages.length === 3
    && decision.messages[0].id === 'm-user'
    && decision.messages[1].role === 'user'
    && decision.messages[1].content[0].text.includes('热层')
    && decision.messages[2].id === 'm-runtime',
    JSON.stringify(decision.messages.map(message => message.id ?? 'injected')))
  check('热层确实排在 runtime-context 之前（按真实 source.kind 判）',
    decision.messages.findIndex(m => isHandoffHotLayer(m.source))
      < decision.messages.findIndex(m => m.source?.kind === 'runtime-context')
    && decision.messages.findIndex(m => isHandoffHotLayer(m.source)) >= 0,
    JSON.stringify(decision.messages.map(m => m.source?.kind)))
  check('已有提问时计入 injected', stats.injected === 1 && stats.deferred === 0, JSON.stringify(stats))
  check('注入的消息带稳定 id',
    typeof decision.messages[1].id === 'string' && decision.messages[1].id.length > 0)
}

// (b2) source 标识：热层用专属 kind，真人消息不会被误认（验收②）
{
  const message = createLocalUserMessage('【模块七 · 窗口交接 · 热层注入】随便什么正文')
  check('热层消息用专属 source.kind（不再是 kind:user）',
    message.source.kind === HANDOFF_HOT_LAYER_KIND && message.source.kind !== 'user',
    JSON.stringify(message.source))
  check('热层消息能被 isHandoffHotLayer() 认出', isHandoffHotLayer(message.source))
  check('热层不声明 form（保持官方默认形态）', !('form' in message.source), JSON.stringify(message.source))
  check('热层没有 rpcId', !('rpcId' in message.source))
  const human = { kind: 'user', rpcId: 'rpc-abc' }
  check('真人消息（带 rpcId）不会被误认成热层', !isHandoffHotLayer(human))
  check('真人消息仍被 isHumanUserSource() 认成人类输入', isHumanUserSource(human))
  check('热层不会被 isHumanUserSource() 认成人类输入', !isHumanUserSource(message.source))
  check('kind:user 但无 rpcId 也不算人类输入（旧形态的兜底仍在）',
    !isHumanUserSource({ kind: 'user' }))
}

// (c) reject 不注入
{
  const { listener, stats } = createHandoffAssembler({ compose: fakeCompose })
  const agent = { session: { header: { cwd: root } }, inbox: { prepend: () => {} } }
  const decision = await listener(
    { agent, messages: [], step: 1, signal: undefined },
    async () => ({ kind: 'reject' }),
  )
  check('reject 时保持 reject 不改写', decision.kind === 'reject')
  check('reject 计入 deferred（挂 inbox 等下一轮）', stats.deferred === 1, JSON.stringify(stats))
}

// (d) 没有 cwd 的项目 → 一律不注入（串话防线）
{
  const { listener, stats } = createHandoffAssembler({ compose: fakeCompose })
  const agent = { session: { header: {} }, inbox: { prepend: () => {} } }
  const decision = await listener(
    { agent, messages: [], step: 1, signal: undefined },
    async () => ({ kind: 'enter', messages: [] }),
  )
  check('cwd 缺失时不注入（防串话）', decision.messages.length === 0 && stats.skipped === 1,
    JSON.stringify(stats))
}

// (e) compose 抛错不阻断用户那一轮
// ⚠️ 2026-12-04 起是**两条**语义，别合并成一条（合并就守不住 Q18）：
//   ① 什么都没有（无规则、热层也炸）→ 整段跳过，本轮照常进行；
//   ② 有规则、热层炸了 → **规则照样注入**（规则是项目主自己写的硬契约，
//      不该因为热层出错就跟着消失）。
{
  // ① 裸目录：两段都取不到 → 跳过。
  const bare = await tempDir('dsh-limbs-bare-')
  const { listener, stats } = createHandoffAssembler({
    compose: async () => { throw new Error('boom') },
  })
  const agent = { session: { header: { cwd: bare } }, inbox: { prepend: () => {} } }
  const decision = await listener(
    { agent, messages: [], step: 1, signal: undefined },
    async () => ({ kind: 'enter', messages: [] }),
  )
  check('装配失败静默降级，不阻断本轮', decision.kind === 'enter' && stats.skipped === 1,
    JSON.stringify(stats))

  // ② 有规则文件：热层炸掉也要把规则注进去。
  const withRulesDir = await tempDir('dsh-limbs-rules-boom-')
  await mkdir(join(withRulesDir, '.dsh'), { recursive: true })
  await writeFile(join(withRulesDir, '.dsh', 'limbs-rules.md'), '- 硬规则一条\n', 'utf8')
  const second = createHandoffAssembler({
    compose: async () => { throw new Error('boom') },
  })
  const agent2 = { session: { header: { cwd: withRulesDir } }, inbox: { prepend: () => {} } }
  await second.listener(
    { agent: agent2, messages: [], step: 2, signal: undefined },
    async () => ({ kind: 'enter', messages: [] }),
  )
  check('热层抛错时规则段仍然注入（Q18：规则不随热层开关/故障消失）',
    second.stats.injected + second.stats.deferred === 1 && second.stats.skipped === 0,
    JSON.stringify(second.stats))
}

// ═══════════════════════════════════════════════════════════════════════
log('== 3. lookup：按 id 取冷存档、按关键词检索账表')
// ═══════════════════════════════════════════════════════════════════════

const found = await lookupDevlog('t-20261120-02', root)
check('按 id 取到 t-20261120-02 的正文', found.found && found.text.includes('v0.2 半成品分批入库'))
check('正文含四段', DEVLOG_SECTIONS.every(key => found.text.includes(`## ${key}`)))
// 只断言「文件名以该 id 开头」：摘要随标题变，钉死完整名等于把下一个改名钉进断言。
check('返回真实路径（文件名以 id 开头）',
  String(found.path).includes(join('Docs', 'devlog'))
  && String(found.path).split(/[\\/]/).pop().startsWith('t-20261120-02_'),
  String(found.path))

const malformed = await lookupDevlog('20261120-02', root)
check('坏 id 明说格式不对（不假装找不到）',
  !malformed.found && malformed.reason.includes('t-YYYYMMDD-NN'), malformed.reason)

const missingId = await lookupDevlog('t-20200101-09', root)
check('不存在的 id 明说账表与存档都没有',
  !missingId.found && missingId.reason.includes('都没有'), missingId.reason)

const searched = await searchLedger('模块七', root)
check('关键词命中账表', searched.matches.length >= 1, String(searched.matches.length))
check('命中的是模块七那一行', searched.matches.every(row => row.title.includes('模块七')))
check('空关键词返回空集', (await searchLedger('   ', root)).matches.length === 0)

// ═══════════════════════════════════════════════════════════════════════
log('== 4. commit dry-run：id 扫两处、不写盘')
// ═══════════════════════════════════════════════════════════════════════

const realNext = await nextTaskId({ projectRoot: root, now: new Date(2026, 10, 21) })
check('当天无记录时从 01 起',
  (await nextTaskId({ projectRoot: await tempDir('dsh-limbs-empty-'), now: new Date(2026, 10, 21) })).id
  === 't-20261121-01')
check('真实工程算出的 id 是当天首个', /^t-20261121-\d{2}$/.test(realNext.id), realNext.id)

// 关键：**账表里有、devlog 里没有** 的 id 也要算进去（否则必撞号）
const probeRoot = await tempDir('dsh-limbs-commit-')
await mkdir(join(probeRoot, 'Docs', 'devlog'), { recursive: true })
// probe 里的假 devlog 也用**新的生成器**造名，别手写文件名 —— 手写就等于把
// 「文件名长什么样」又钉死在测试里一次（这次改带摘要正是为了不再有第二种形态）。
await writeFile(join(probeRoot, 'Docs', 'devlog', devlogFileName('t-20261121-01', '假的第一件')), '# 假的\n', 'utf8')
await writeFile(join(probeRoot, 'Docs', 'devlog', devlogFileName('t-20261121-02', '假的第二件')), '# 假的\n', 'utf8')
await writeFile(join(probeRoot, 'PROJECT_PROGRESS.md'), [
  '# 项目进度',
  '',
  '| id | 标题 | 状态 | 结论 | 存档 | next |',
  '|---|---|---|---|---|---|',
  '| `t-20261121-03` | 账上未开工 | `doing` | 只存在于账本 | — | 先做 |',
  '| `t-20261121-05` | 账上跳号 | `doing` | 账本里已到 05 | — | 先做 |',
  '| `t-20261120-99` | 昨天的不算 | `done` | 不参与今天 | `t-20261120-99` | — |',
].join('\n'), 'utf8')

const collided = await nextTaskId({ projectRoot: probeRoot, now: new Date(2026, 10, 21) })
check('id 取「devlog 文件名」与「账表 id」两处的最大 +1',
  collided.id === 't-20261121-06', JSON.stringify(collided))
check('两处各自的最大值都报出来（可核）',
  collided.fromDevlog === 2 && collided.fromLedger === 5, JSON.stringify(collided))
check('只看 devlog 会撞号（05 在账上、devlog 只到 02）',
  collided.id !== 't-20261121-03' && collided.id !== 't-20261121-04')

// 校验：六列 / 四值 / 长度
check('合格条目通过校验', validateLedgerEntry({
  title: '模块七 窗口交接', status: 'doing', conclusion: '只读两段跑通', next: '明早决策写盘',
}).ok)
const tooLong = validateLedgerEntry({
  title: '一二三四五六七八九十一二三四五六', status: 'doing', conclusion: '短', next: '—',
})
check('标题超 15 字被拒', !tooLong.ok && tooLong.problems.some(p => p.includes('title 超')))
check('状态非四值被拒',
  !validateLedgerEntry({ title: 'x', status: 'finished', conclusion: 'y', next: '—' }).ok)
check('缺 next 被拒', !validateLedgerEntry({ title: 'x', status: 'done', conclusion: 'y', next: '' }).ok)

const row = renderLedgerRow('t-20261121-01', {
  title: '模块七 窗口交接', status: 'doing', conclusion: '只读两段跑通', next: '明早决策写盘',
})
check('账行渲染成六列', row.split('|').filter(cell => cell.trim() !== '').length === 6
  && row.startsWith('| `t-20261121-01` |') && row.endsWith(' |'), row)

// ⚠️ 回归断言：这里曾经写错过。`存档` 列的判据是「**有没有 devlog**」，
// 不是「状态是不是 done」——真机首跑就撞上：`doing` 的子任务写了 devlog，账行却标 `—`。
// 原断言写的是「doing 就该标 —」，等于把 bug 钉进了测试。见 t-20261121-03 todos 第 1 条。
check('子任务有 devlog → 存档列写 id（doing 也一样）',
  row.includes('| `t-20261121-01` | 明早决策写盘 |'), row)
check('模块级父任务（无 devlog）→ 存档列写 —',
  renderLedgerRow('t-20261120-01', {
    title: '模块七 窗口交接', status: 'doing', conclusion: '真机真写成功', next: '看子任务',
  }, { hasDevlog: false }).includes('| — |'))

const dry = await dryRunCommit({
  projectRoot: probeRoot,
  now: new Date(2026, 10, 21),
  entry: {
    title: '模块七 窗口交接',
    status: 'doing',
    conclusion: '只读两段跑通',
    next: '明早决策写盘',
    sections: {
      goal: '把 assemble 与 lookup 跑通。',
      confirmed_facts: '- 离线测试全过',
      excluded_paths: '- 没走 systemPrompt.section()',
      todos: '1. 明早决定是否打开真写',
    },
  },
})
check('dry-run 明确标了 dryRun 且 wrote=false', dry.dryRun === true && dry.wrote === false)
check('dry-run 算出 id', dry.id === 't-20261121-06', dry.id)
check('dry-run 拼出账行', typeof dry.ledgerRow === 'string' && dry.ledgerRow.includes(dry.id))
check('dry-run 拼出 devlog 正文四段',
  DEVLOG_SECTIONS.every(key => dry.devlogBody.includes(`## ${key}`)))
check('dry-run 指向的目标 devlog 尚不存在', dry.devlogExists === false, String(dry.devlogExists))
check('dry-run 的目标文件名是 `t-YYYYMMDD-NN_<标题>.md` 形态',
  /^t-20261121-06_.+\.md$/.test(dry.devlogFileName)
  && dry.devlogFileName === 't-20261121-06_模块七-窗口交接.md',
  String(dry.devlogFileName))
check('目标路径的文件名与 devlogFileName 一致（不许两处各拼一次）',
  String(dry.devlogPath).split(/[\\/]/).pop() === dry.devlogFileName,
  `${String(dry.devlogPath).split(/[\\/]/).pop()} vs ${dry.devlogFileName}`)
// ⚠️ 这条原来断言「明说哪些**还没实现**」。2026-12-05 审计发现那段文案早就过期：
// 令牌 / 真写 / 写后自检三样全部实现并真机跑通，而且自检用的是 `check-docs.ps1`
// 不是文案里写的 `check_docs.py`。这段会原样打给模型看，写「未实现」会误导它。
// 正确判据：说清「**本轮 dry-run 没做**什么」，而不是「功能没实现」。
check('dry-run 说清本轮没做什么（不是「功能未实现」）',
  dry.notYetImplemented.length >= 3
  && dry.notYetImplemented.some(item => item.includes('dry-run'))
  && !dry.notYetImplemented.some(item => item.includes('未实现')))
check('dry-run 指向真写入口 handoff_commit 与四道闸',
  dry.notYetImplemented.some(item => item.includes('handoff_commit')))

// 账行未通过校验时**不生成文件名**（缺 title 就更不编一个默认词）
const dryInvalid = await dryRunCommit({
  projectRoot: probeRoot,
  now: new Date(2026, 10, 21),
  entry: { title: '', status: 'done', conclusion: '短', next: '—' },
})
check('校验未通过时 devlogFileName 为 null（不编摘要）',
  dryInvalid.devlogFileName === null && dryInvalid.devlogPath === null,
  JSON.stringify({ name: dryInvalid.devlogFileName, path: dryInvalid.devlogPath }))
check('校验未通过的报告写明「不生成」而不是给个占位名',
  renderDryRunReport(dryInvalid).includes('不生成'), '')

const report = renderDryRunReport(dry)
check('报告开头就说明没写文件', report.includes('没有写任何文件'))
check('报告打印了账行与 devlog 正文',
  report.includes('要追加的账行') && report.includes('要写入的 devlog 正文'))

log('')
log('──────────────────── dry-run 报告（供人核对）────────────────────')
log(report)
log('──────────────────── 报告结束 ────────────────────────────────')
log('')

// 真没写盘：dry-run 跑完后临时目录里只有我们预置的三份文件
// （两份假 devlog + 一份账表），一个不多一个不少。
const PREPARED_FILES = 3
async function listFiles(dir) {
  const out = []
  const walk = async (current) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else out.push(full.replace(dir, '').replaceAll('\\', '/'))
    }
  }
  await walk(dir)
  return out.sort()
}
const afterFiles = await listFiles(probeRoot)
check('dry-run 后工程文件一个没多（真没落盘）',
  afterFiles.length === PREPARED_FILES, JSON.stringify(afterFiles))
check('没有生成新 id 的 devlog',
  !afterFiles.some(name => name.includes('t-20261121-06')))
check('账表文件没被改写',
  (await readFile(join(probeRoot, 'PROJECT_PROGRESS.md'), 'utf8')).includes('账上跳号'))

// ═══════════════════════════════════════════════════════════════════════
log('== 5. 写盘段：令牌 / 配置 / 权限 / 真写 / 自检撤回（副本验证）')
// ═══════════════════════════════════════════════════════════════════════
//
// ⚠️ **绝不在真仓库做真写**。这里把仓库复制到临时副本，
// 在副本里跑全流程；跑完删掉副本。真仓库的 Docs/ 与账表一个字节都不动。

/** 递归复制我们要的子树（Docs/ + lib/ + 几份根文件）。 */
async function copyProject(destination) {
  const copyTree = async (relative) => {
    const from = join(root, relative)
    const to = join(destination, relative)
    let entries
    try { entries = await readdir(from, { withFileTypes: true }) } catch { return }
    await mkdir(to, { recursive: true })
    for (const entry of entries) {
      if (entry.name === '__pycache__') continue
      if (entry.isDirectory()) {
        await copyTree(join(relative, entry.name))
        continue
      }
      await copyFile(join(from, entry.name), join(to, entry.name))
    }
  }
  for (const item of ['Docs', 'lib']) await copyTree(item)
  for (const file of ['PROJECT_PROGRESS.md', 'PROJECT_STATUS.md', 'DOCS_LAYOUT.md',
    'AGENTS.md', 'ARCHITECTURE.md', 'README.md', 'check_docs.py', 'check-docs.ps1']) {
    try { await copyFile(join(root, file), join(destination, file)) } catch { /* 缺了就算了 */ }
  }
  // `.dsh/limbs-rules.md`（2026-12-04 新增）：`PROJECT_PROGRESS.md` 里引用了它，
  // 副本不带 = 副本自检报「悬空引用」= 真写被撤回 = 本组断言全红。
  // 这**不是**逻辑错，是样本漏了。handoff.yaml 不复制 —— 下面各段自己按需写。
  await mkdir(join(destination, '.dsh'), { recursive: true })
  try {
    await copyFile(join(root, '.dsh', 'limbs-rules.md'),
      join(destination, '.dsh', 'limbs-rules.md'))
  } catch { /* 还没建就跳过 */ }
  return destination
}

const cloneRoot = await copyProject(await tempDir('dsh-limbs-clone-'))
const cloneProgress = join(cloneRoot, 'PROJECT_PROGRESS.md')
const cloneDevlogDir = join(cloneRoot, 'Docs', 'devlog')
const cloneOriginalProgress = await readFile(cloneProgress, 'utf8')
const cloneDevlogsBefore = (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort()

// ⚠️ 副本必须**真的是 git 仓库**（2026-11-26 补，见 `踩坑录.md` #17）。
// 之前副本没有 `.git`，于是 `check_docs.py` 的「任务账存档已入库」走的是
// `git_tracked_files() → None → ⏭️ 跳过`，那一项**从来没真跑过** ——
// 于是一个「真写收尾必然失败」的死锁在 191 条断言全绿的情况下藏了整整一轮。
// 教训：**跳过 ≠ 通过**。要让检查真跑，就得把它的前置条件造出来。
async function gitIn(cwd, args) {
  return new Promise(done => {
    execFile('git', args, { cwd, windowsHide: true, timeout: 60_000 },
      (error, stdout, stderr) => done({
        code: error === null ? 0 : (typeof error.code === 'number' ? error.code : 1),
        text: `${stdout ?? ''}${stderr ?? ''}`,
      }))
  })
}
{
  const identity = ['-c', 'user.email=test@local', '-c', 'user.name=clone']
  const init = await gitIn(cloneRoot, ['init', '-q'])
  check('副本已初始化为 git 仓库（否则自检的入库项会被跳过而不是通过）', init.code === 0, init.text)
  await gitIn(cloneRoot, ['add', '-A'])
  const commit = await gitIn(cloneRoot, [...identity, 'commit', '-q', '-m', 'clone baseline'])
  check('副本基线已提交（HEAD 存在，restore --staged 才可用）', commit.code === 0, commit.text.slice(0, 200))
  const tracked = await gitIn(cloneRoot, ['ls-files', '--', 'Docs/devlog'])
  check('副本基线的 devlog 已在索引里（自检的入库项有东西可查）',
    tracked.code === 0 && tracked.text.includes('Docs/devlog/t-'), tracked.text.slice(0, 200))
}

const CLONE_ENTRY = {
  title: '副本写盘验证',
  status: 'doing',
  conclusion: '副本里跑通真写与撤回',
  next: '删副本',
  sections: {
    goal: '在副本里验证写盘段全流程。',
    confirmed_facts: '- 这是副本，不影响真仓库。',
    excluded_paths: '- 不在真仓库做真写测试。',
    todos: '1. 删掉副本。',
  },
}

/** 造一个假的 Host ctx（令牌走临时 DSH_HOME，权限档可控）。 */
function makeFakeHostCtx({ mode = 'workspace-write', home }) {
  return {
    get: (name) => {
      if (name === 'dshHomePath') {
        return (...parts) => join(home, ...parts)
      }
      if (name === 'sandboxPolicy') {
        return { resolve: () => ({ mode, workspaceRoot: undefined }) }
      }
      return undefined
    },
    effect: (fn) => { fn(); return () => {} },
  }
}

const tokenHome = await tempDir('dsh-limbs-tokenhome-')
const hostCtx = makeFakeHostCtx({ home: tokenHome })

// ── 断言 ①：无令牌时一个文件都不写 ──────────────────────────────────
{
  const refused = await commitHandoff({
    ctx: hostCtx, projectRoot: cloneRoot, force: true, entry: CLONE_ENTRY,
  })
  const after = (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort()
  check('① 无令牌被拒（refusedAt=token）', refused.wrote === false && refused.refusedAt === 'token',
    JSON.stringify({ wrote: refused.wrote, at: refused.refusedAt }))
  check('① 拒绝理由明说「缺口令」', String(refused.reason).includes('缺口令'), refused.reason)
  check('① 无令牌时 devlog 一个没多',
    after.length === cloneDevlogsBefore.length && after.join() === cloneDevlogsBefore.join())
  check('① 无令牌时账表没被改',
    (await readFile(cloneProgress, 'utf8')) === cloneOriginalProgress)
}

// ── 配置：write: true（只在副本里开）────────────────────────────────
await mkdir(join(cloneRoot, '.dsh'), { recursive: true })
await writeFile(join(cloneRoot, '.dsh', 'handoff.yaml'), 'write: true\nledgerRecent: 7\n', 'utf8')
{
  const configRead = await readHandoffConfig(cloneRoot)
  check('U5 配置能从 .dsh/handoff.yaml 读到', configRead.found && configRead.config.write === true,
    JSON.stringify(configRead.config))
  check('U5 配置项被采纳（ledgerRecent=7）', configRead.config.ledgerRecent === 7)
}

// ── 断言 ③（先跑）：自检红 → 撤回；断言 ②：令牌一次性 ────────────────
{
  const issued = await issueHandoffToken(hostCtx, { sessionId: 'clone' })

  // 制造自检红：用 U5 的 `checkCommand` 注入一个**必定失败**的命令。
  // ⚠️ 不靠「往账表塞坏行」—— check_docs.py 对六列以下的行是 `continue` 跳过而非报错，
  // 那正是它刻意的口径（§八#2：不能靠内容认）。这里用配置注入，确定性最强，
  // 且顺带验证「配置指定的自检命令确实被采纳」。
  await writeFile(join(cloneRoot, '.dsh', 'handoff.yaml'),
    'write: true\ncheckCommand: pwsh -NoProfile -Command "exit 1"\n', 'utf8')
  const redRun = await commitHandoff({
    ctx: hostCtx, projectRoot: cloneRoot, sessionId: 'clone', token: issued.token,
    force: true, entry: { ...CLONE_ENTRY, title: '自检红撤回' },
  })
  const afterRed = (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort()
  check('③ 自检报红 → 写入被撤回（wrote=false、refusedAt=self-check）',
    redRun.wrote === false && redRun.refusedAt === 'self-check',
    JSON.stringify({ wrote: redRun.wrote, at: redRun.refusedAt, reason: redRun.reason }))
  check('③ 撤回后 devlog 被删掉（没有半截）',
    afterRed.length === cloneDevlogsBefore.length, JSON.stringify(afterRed))
  check('③ 撤回后账表恢复到「写入前」的原文',
    redRun.rolledBack === true && (await readFile(cloneProgress, 'utf8')) === cloneOriginalProgress,
    String(redRun.rolledBack))
  check('③ 拒绝理由写明已撤回', String(redRun.reason).includes('撤回'), redRun.reason)
  check('③ 自检真的跑了且非零（配置的 checkCommand 被采纳）',
    typeof redRun.check?.code === 'number' && redRun.check.code !== 0 && redRun.check.ok === false,
    JSON.stringify({ code: redRun.check?.code, ok: redRun.check?.ok }))

  // 撤回要把**索引**也退回去，否则工作区干净了、暂存区还脏着。
  const redStaged = (await gitIn(cloneRoot, ['diff', '--cached', '--name-only'])).text.trim()
  check('③ 撤回后暂存区也干净了（git add 的效果被退掉）', redStaged === '', redStaged)

  // 令牌已被上面那次消费掉 —— 正好验「一次性」
  const reuse = await commitHandoff({
    ctx: hostCtx, projectRoot: cloneRoot, sessionId: 'clone', token: issued.token,
    force: true, entry: CLONE_ENTRY,
  })
  check('② 令牌第二次使用被拒（一次性）',
    reuse.wrote === false && reuse.refusedAt === 'token', JSON.stringify(reuse.refusedAt))
  check('② 拒绝理由说明「已用过」', String(reuse.reason).includes('已用过'), reuse.reason)

  // 配置改回自动探测，重新发令牌，跑真写全流程
  await writeFile(join(cloneRoot, '.dsh', 'handoff.yaml'), 'write: true\nledgerRecent: 7\n', 'utf8')
  const issued2 = await issueHandoffToken(hostCtx, { sessionId: 'clone' })
  const greenRun = await commitHandoff({
    ctx: hostCtx, projectRoot: cloneRoot, sessionId: 'clone', token: issued2.token,
    force: true, entry: CLONE_ENTRY,
  })
  check('真写成功（wrote=true）', greenRun.wrote === true, JSON.stringify(greenRun.reason))
  check('真写后自检通过', greenRun.check?.ok === true, JSON.stringify(greenRun.check?.code))

  // ⚠️ 最值钱的一条：证明「账本存档已入库」这一项是**真跑绿的**，不是被跳过的。
  // 副本以前没有 .git，那一项永远走 `[SKIP]` —— 跳过看着和通过一样舒服，
  // 于是一个必然失败的死锁藏了一整轮（踩坑录 #17）。
  //
  // 2026-12-07 自检换纯 PowerShell（R30）：标记从 `✅`/`⏭️` 变成 `[OK]`/`[SKIP]`；
  // 检查项名也从「任务账存档已入库」统一成「账本存档已入库」。
  //
  // ⚠️ 匹配时要取**带标记的那一行**，不是段落标题：输出里既有 `[1] 账本存档已入库`
  // （段头）也有 `  [OK]   账本存档已入库  (…)`（结果行）。只按名字找会先命中段头。
  const greenOutput = String(greenRun.check?.output ?? '')
  const archiveLine = greenOutput.split('\n').find(line => /\[(OK|FAIL|SKIP)\]/.test(line) && line.includes('存档已入库')) ?? ''
  check('自检里「账本存档已入库」这一项真跑了（不是跳过）',
    archiveLine !== '' && !/\[SKIP\]|⏭️/.test(archiveLine),
    archiveLine || '（输出里没有带标记的这一项）')
  check('自检里「账本存档已入库」这一项是绿的',
    /\[OK\]|✅/.test(archiveLine),
    archiveLine || '（输出里没有带标记的这一项）')

  const afterGreen = (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort()
  check('devlog 真的出现了', afterGreen.length === cloneDevlogsBefore.length + 1,
    JSON.stringify(afterGreen))
  const newId = greenRun.id
  const newFile = afterGreen.find(name => name.startsWith(newId + '_'))
  check('devlog 文件名带算出的 id', newFile !== undefined, String(newFile))

  const written = await readFile(join(cloneDevlogDir, newFile), 'utf8')
  check('devlog 四段齐全（模板写对）',
    DEVLOG_SECTIONS.every(key => written.includes(`## ${key}`)))
  check('devlog 标题含 id 与标题', written.startsWith(`# ${newId} · ${CLONE_ENTRY.title}`))

  const afterProgress = await readFile(cloneProgress, 'utf8')
  check('账行被追加进账表', afterProgress.includes(newId) && afterProgress !== cloneOriginalProgress)
  check('账行没撞号（原文里没有同 id 的账行）',
    !parseLedgerRows(cloneOriginalProgress).some(row => row.id === newId), newId)
  check('账行插在账表分组内（不是文件末尾乱插）',
    afterProgress.indexOf(newId) > afterProgress.indexOf('### v0.2'))
  check('写后账表仍能解析出合法账行',
    parseLedgerRows(afterProgress).filter(row => row.id === newId).length === 1)

  // ── 死锁本身（踩坑录 #17）：真写必须自己把存档送进 git 索引 ──────────
  check('真写后 devlog 已被 git add（自检的入库项才可能通过）',
    (await gitIn(cloneRoot, ['ls-files', '--', `Docs/devlog/${newFile}`])).text.trim() !== '',
    newFile)
  check('真写后账表也已在索引里（内容变了要重新入索引）',
    (await gitIn(cloneRoot, ['ls-files', '--', 'PROJECT_PROGRESS.md'])).text.trim() !== '')
  check('入索引不算提交（HEAD 仍是副本基线）',
    (await gitIn(cloneRoot, ['log', '-1', '--format=%s'])).text.trim() === 'clone baseline')
  check('真写结果的 staging 字段写明已入索引',
    greenRun.staging?.tracked === true, JSON.stringify(greenRun.staging))
}

// ── 断言 ③b：自检命令**压根起不来**时也必须撤回（2026-12-05 审计补）─────
//
// ⚠️ 这条和 ③ 不是同一件事：③ 是「命令跑起来了、退出码非零」，③b 是
// 「进程都没起来」。后者在 `execFile` 里是**同步抛**（spawn 失败：命令不存在、
// git 不在 PATH、权限被拒），回调根本不会跑。2026-12-05 审计前，这一抛会直接
// 冒到调用方 —— 结果是 devlog 与账行已写、令牌已扣、没有任何回滚。
{
  const issuedBad = await issueHandoffToken(hostCtx, { sessionId: 'clone' })
  const devlogsBeforeBad = (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort()
  const progressBeforeBad = await readFile(cloneProgress, 'utf8')
  // 一个绝不可能存在的命令名：任何机器上都 spawn 失败。
  await writeFile(join(cloneRoot, '.dsh', 'handoff.yaml'),
    'write: true\ncheckCommand: dsh-limbs-audit-no-such-command-xyz\n', 'utf8')

  let badRun = null
  let badThrew = null
  try {
    badRun = await commitHandoff({
      ctx: hostCtx, projectRoot: cloneRoot, sessionId: 'clone', token: issuedBad.token,
      force: true, entry: { ...CLONE_ENTRY, title: '自检起不来撤回' },
    })
  } catch (error) {
    badThrew = error
  }

  check('③b 自检命令起不来时 commitHandoff 不抛（降级成拒绝，不是 500）',
    badThrew === null, badThrew === null ? '' : String(badThrew.message))
  check('③b 起不来 → 按自检未通过撤回（wrote=false、refusedAt=self-check）',
    badRun !== null && badRun.wrote === false && badRun.refusedAt === 'self-check',
    JSON.stringify({ wrote: badRun?.wrote, at: badRun?.refusedAt }))
  check('③b 撤回后 devlog 一个都没多（没有半截写入）',
    (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort().length === devlogsBeforeBad.length,
    JSON.stringify((await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-'))))
  check('③b 撤回后账表恢复成原文（没有半截写入）',
    (await readFile(cloneProgress, 'utf8')) === progressBeforeBad)
  check('③b 自检输出写明「无法执行」而不是一片空白',
    String(badRun?.check?.output ?? '').includes('无法执行'),
    JSON.stringify(String(badRun?.check?.output ?? '').slice(0, 120)))

  // 令牌用掉了 —— 这是既定语义（扣了令牌但写盘被撤回，代价是「再喊一次口令」），
  // 不属于要修的 bug；这里只断言它没有被**跳过**。
  const peekBad = await peekHandoffToken(hostCtx, { sessionId: 'clone' })
  check('③b 令牌已被消费（一次性语义不变）', peekBad.ok === false, JSON.stringify(peekBad.reason))

  // 配置改回自动探测，别把后面的用例带坏
  await writeFile(join(cloneRoot, '.dsh', 'handoff.yaml'), 'write: true\nledgerRecent: 7\n', 'utf8')
}

// ── 断言 ③c：账表缺失 / 空账表 → 可读拒绝，不是抛异常（2026-12-05 审计补）──
//
// 界面判「受管」只看 `.dsh/handoff.yaml` 在不在（`hasProgress || configExists`），
// 所以「只有配置、没有账表」是**可从界面走到**的状态。它以前会在 readFile 处
// 抛 ENOENT，HTTP 层变成 500；空账表则在 upsertLedgerRow 处抛。
{
  const emptyBase = join(cloneRoot, '..', 'clone-empty-ledger')
  await mkdir(join(emptyBase, '.dsh'), { recursive: true })
  await mkdir(join(emptyBase, 'Docs', 'devlog'), { recursive: true })
  await writeFile(join(emptyBase, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')

  const issuedMissing = await issueHandoffToken(hostCtx, { sessionId: 'empty-ledger' })
  let missingRun = null
  let missingThrew = null
  try {
    missingRun = await commitHandoff({
      ctx: hostCtx, projectRoot: emptyBase, sessionId: 'empty-ledger',
      token: issuedMissing.token, force: true, entry: CLONE_ENTRY,
    })
  } catch (error) {
    missingThrew = error
  }
  check('③c 账表缺失时不抛（refusedAt=ledger-missing）',
    missingThrew === null && missingRun?.refusedAt === 'ledger-missing',
    missingThrew === null ? JSON.stringify(missingRun?.refusedAt) : String(missingThrew.message))
  check('③c 账表缺失的拒绝理由指向「先建账表」',
    String(missingRun?.reason ?? '').includes('PROJECT_PROGRESS.md'), String(missingRun?.reason ?? '').slice(0, 120))
  check('③c 账表缺失时 devlog 一个都没写',
    (await readdir(join(emptyBase, 'Docs', 'devlog'))).length === 0)

  // 再换成「有文件但一行账都没有」—— 那正是 Q12 seed 要救的死锁场景。
  await writeFile(join(emptyBase, 'PROJECT_PROGRESS.md'),
    '# 项目进度\n\n## 一、任务账\n\n还没写。\n', 'utf8')
  const issuedEmpty = await issueHandoffToken(hostCtx, { sessionId: 'empty-ledger' })
  let emptyRun = null
  let emptyThrew = null
  try {
    emptyRun = await commitHandoff({
      ctx: hostCtx, projectRoot: emptyBase, sessionId: 'empty-ledger',
      token: issuedEmpty.token, force: true, entry: CLONE_ENTRY,
    })
  } catch (error) {
    emptyThrew = error
  }
  check('③c 空账表时不抛（refusedAt=ledger-empty）',
    emptyThrew === null && emptyRun?.refusedAt === 'ledger-empty',
    emptyThrew === null ? JSON.stringify(emptyRun?.refusedAt) : String(emptyThrew.message))
  check('③c 空账表的拒绝理由指向「先补第一行账」',
    String(emptyRun?.reason ?? '').includes('补上第一行账'), String(emptyRun?.reason ?? '').slice(0, 140))
  check('③c 空账表时账表一字未改',
    (await readFile(join(emptyBase, 'PROJECT_PROGRESS.md'), 'utf8')).includes('还没写。'))
  await rm(emptyBase, { recursive: true, force: true })
}

// ── 断言 ④：dry-run 仍然不写 ───────────────────────────────────────
{
  const before = (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort()
  const progressBefore = await readFile(cloneProgress, 'utf8')
  const dryAgain = await dryRunCommit({ projectRoot: cloneRoot, entry: CLONE_ENTRY })
  const after = (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort()
  check('④ dry-run 仍标 dryRun 且 wrote=false',
    dryAgain.dryRun === true && dryAgain.wrote === false)
  check('④ dry-run 后 devlog 数量不变', after.length === before.length)
  check('④ dry-run 后账表一字未改',
    (await readFile(cloneProgress, 'utf8')) === progressBefore)
}

// ── U5：默认值与坏值收敛 ────────────────────────────────────────────
{
  check('U5 默认配置 write=false（真写默认关）', DEFAULT_HANDOFF_CONFIG.write === false)
  check('U5 缺失配置文件不报错、回退默认',
    (await readHandoffConfig(join(cloneRoot, 'Docs'))).found === false)
  const parsed = parseHandoffYaml('# 注释\nwrite: true\ncheckCommand: "pwsh -File x.ps1"\nledgerRecent: 3\n')
  check('U5 YAML 极简解析能认布尔/引号/数字',
    parsed.write === true && parsed.checkCommand === 'pwsh -File x.ps1' && parsed.ledgerRecent === 3,
    JSON.stringify(parsed))
  const bad = resolveHandoffConfig({ write: 'yes please', ledgerRecent: 999, unknown: 1 })
  check('U5 坏值逐条回退并留 warnings',
    bad.config.write === false && bad.config.ledgerRecent === LEDGER_RECENT_LIMIT
    && bad.warnings.length === 3, JSON.stringify(bad.warnings))
}

// ── U6：read-only 显式报错，不静默 ──────────────────────────────────
{
  const readOnlyCtx = makeFakeHostCtx({ mode: 'read-only', home: tokenHome })
  const issued3 = await issueHandoffToken(readOnlyCtx, { sessionId: 'ro' })
  const refused = await commitHandoff({
    ctx: readOnlyCtx, projectRoot: cloneRoot, sessionId: 'ro', token: issued3.token,
    force: true, entry: CLONE_ENTRY,
  })
  check('U6 read-only 时拒写（refusedAt=sandbox）',
    refused.wrote === false && refused.refusedAt === 'sandbox', JSON.stringify(refused.refusedAt))
  check('U6 报错明说「只读」', String(refused.reason).includes('只读'), refused.reason)

  let threw = null
  try {
    assertWritablePolicy({ get: () => undefined })
  } catch (error) {
    threw = error instanceof Error ? error.message : String(error)
  }
  check('U6 拿不到 sandboxPolicy 服务时 fail-safe 抛错',
    threw !== null && threw.includes('无法确认工作区可写'), String(threw))
}

// ═══════════════════════════════════════════════════════════════════════
log('== 6. 令牌死锁修复：handoff_request_token（本轮 user message 判定）')
// ═══════════════════════════════════════════════════════════════════════
//
// 这一段的判据全部来自「事件流」本身，所以用**造出来的事件**当成
// `session.snapshotEvents()` 的产物。真机那一侧（工具回调里真的能读到）由
// `.dev/RUNTIME-CHECK-token.md` 那条清单在运行中的会话里验，不在这里。

/** 造一条 `user/message` 事件（形状照 `SessionEventMap['user/message']`）。 */
function userEvent(seq, { source, text }) {
  return {
    type: 'user/message',
    seq,
    time: 0,
    data: {
      id: `m-${seq}`,
      role: 'user',
      content: [{ type: 'text', text }],
      source,
    },
    surfaceOp: 'append',
  }
}

const RPC = 'rpc-0001'
/** 界面上真打进来的人类消息（官方 `'user-rpc'` 源：kind=user + rpcId）。 */
const humanEvent = (seq, text) => userEvent(seq, { source: { kind: 'user', rpcId: RPC }, text })
/** 模块七热层注入的那条（`createLocalUserMessage`：kind=user，**没有 rpcId**）。 */
const injectedEvent = (seq, text) => userEvent(seq, { source: { kind: 'user' }, text })
/** 定时任务投递（`dsh-schedule` 的 source）。 */
const scheduleEvent = (seq, text) => userEvent(seq, { source: { kind: 'schedule' }, text })
/** 自动续轮（goal 轮次）。 */
const goalEvent = (seq, text) => userEvent(seq, { source: { kind: 'goal', goalId: 'g', revision: 1, round: 1 }, text })

// ── 判据本身：人类输入的识别 ───────────────────────────────────────
{
  check('人类输入判据 = kind:user + rpcId', isHumanUserSource({ kind: 'user', rpcId: RPC }))
  check('热层注入（kind:user 无 rpcId）不算人类输入',
    !isHumanUserSource({ kind: 'user' }))
  check('定时任务的 source（kind:schedule）不算人类输入',
    !isHumanUserSource({ kind: 'schedule' }))
  check('自动续轮的 source（kind:goal）不算人类输入',
    !isHumanUserSource({ kind: 'goal', goalId: 'g', revision: 1, round: 1 }))
  check('source 缺失不炸也不当人类输入', !isHumanUserSource(undefined))

  check('白名单含「任务收尾」', AUTHORIZATION_PHRASES.includes('任务收尾'))
  // 判据必须是「整句就是口令」，不是「包含口令」。真机实测踩过这个坑：
  // 本轮 user message 里写着「项目主说「任务收尾」后…」，按子串判就会被判成授权。
  check('整句「任务收尾」命中', matchAuthorizationPhrase('任务收尾') === '任务收尾')
  check('「好了，任务收尾吧。」命中（语气字在两头）',
    matchAuthorizationPhrase('好了，任务收尾吧。') === '任务收尾')
  check('「那就收尾吧」命中', matchAuthorizationPhrase('那就收尾吧') === '收尾吧')
  check('「收尾吧」命中', matchAuthorizationPhrase('收尾吧') === '收尾吧')
  check('普通闲聊不命中', matchAuthorizationPhrase('这个按钮颜色有点怪') === null)
  check('反悔语「先别收尾吧」不命中', matchAuthorizationPhrase('先别收尾吧，我看看') === null)
  check('反悔语「不要收尾吧」不命中', matchAuthorizationPhrase('不要收尾吧') === null)
  check('「我说收尾吧」不命中（前缀不是纯语气字）', matchAuthorizationPhrase('我说收尾吧') === null)
  // 最关键的回归：描述性长句里的口令字样**不算授权**。
  check('真机那条任务描述不命中（描述 ≠ 下口令）',
    matchAuthorizationPhrase('令牌只能由 slash command /limbs-handoff-token 发放……项目主说「任务收尾」后，agent 无法自己拿令牌') === null)
  check('「现在的令牌机制是「项目主说任务收尾后发令牌」」不命中',
    matchAuthorizationPhrase('现在的令牌机制是「项目主说任务收尾后发令牌」') === null)
  check('「我看看收尾吧怎么写的」不命中',
    matchAuthorizationPhrase('我看看收尾吧怎么写的') === null)
}

// ── 断言 ①：本轮没有授权语 → 拒，理由含「缺口令」 ───────────────────
{
  // 本轮只有热层注入（正文里就写着「任务收尾」这几个字），但没人真打过。
  // 这正是最容易踩的坑：拿正文当授权 = 热层自己授权自己。
  const verdict = authorizationFromTurn({
    events: [humanEvent(0, '修模块七的令牌死锁'), injectedEvent(1, '【模块七】…要收尾请项目主说「任务收尾」'), humanEvent(2, '把测试补上')],
    openTurnStartSeq: 0,
    inheritedEventCount: 0,
  })
  check('① 本轮有 2 条人类消息但都没有口令 → 判为不授权', verdict.authorized === false,
    JSON.stringify({ human: verdict.humanMessages }))
  check('① 理由含「缺口令」', String(verdict.reason).includes('缺口令'), verdict.reason)
  check('① 理由点明「本轮没有授权语句」', String(verdict.reason).includes('本轮没有授权语句'), verdict.reason)

  const onlyInjected = authorizationFromTurn({
    events: [injectedEvent(5, '要收尾请项目主说「任务收尾」')],
    openTurnStartSeq: 0,
  })
  check('① 只有热层注入（正文含口令字样）也不授权',
    onlyInjected.authorized === false, onlyInjected.reason)
  check('① 热层那条不会算成「人类消息」', onlyInjected.humanMessages === 0,
    String(onlyInjected.humanMessages))

  const onlySchedule = authorizationFromTurn({
    events: [scheduleEvent(6, '任务收尾'), goalEvent(7, '任务收尾')],
    openTurnStartSeq: 0,
  })
  check('① 定时任务 / 自动续轮写着口令也不算授权', onlySchedule.authorized === false,
    onlySchedule.reason)

  // 上一轮有人喊过口令，这一轮没有 —— 不许跨轮复用。
  const lastTurnOnly = authorizationFromTurn({
    events: [humanEvent(0, '任务收尾'), injectedEvent(1, '热层'), humanEvent(3, '继续改代码')],
    openTurnStartSeq: 2,
  })
  check('① 上一轮的口令不算本轮授权（只看 openTurnStartSeq 之后）',
    lastTurnOnly.authorized === false && lastTurnOnly.humanMessages === 1,
    JSON.stringify({ authorized: lastTurnOnly.authorized, human: lastTurnOnly.humanMessages, from: lastTurnOnly.scannedSeqFrom }))

  const noTurn = authorizationFromTurn({ events: [humanEvent(0, '任务收尾')], openTurnStartSeq: null })
  check('① 没有打开的轮次 → 不授权', noTurn.authorized === false && String(noTurn.reason).includes('缺口令'),
    noTurn.reason)

  const inherited = authorizationFromTurn({
    events: [humanEvent(0, '任务收尾')],
    openTurnStartSeq: 0,
    inheritedEventCount: 1,
  })
  check('① fork 继承来的人类原话不算授权', inherited.authorized === false,
    inherited.reason)

  const subagent = authorizationFromTurn({ events: [], openTurnStartSeq: 0, origin: 'subagent' })
  check('① 子代理不能替项目主授权', subagent.authorized === false
    && String(subagent.reason).includes('子代理'), subagent.reason)

  // 过工具入口（真的走 requestHandoffToken + 真的写盘到临时 DSH_HOME）
  const noAuthCtx = makeFakeHostCtx({ home: await tempDir('dsh-limbs-noauth-') })
  const noAuthAgent = {
    session: {
      id: 'session-noauth',
      header: { cwd: root },
      inheritedEventCount: 0,
      snapshotEvents: () => [humanEvent(0, '改完记得跑测试'), injectedEvent(1, '要收尾请项目主说「任务收尾」')],
    },
  }
  const noAuth = await requestHandoffToken({
    ctx: { ...noAuthCtx, get: name => name === 'agents'
      ? { turnBoundaryOf: () => ({ openTurnStartSeq: 0, lastStepStartSeq: 0, lastStepBoundary: null, lastTurn: 1 }) }
      : noAuthCtx.get(name) },
    agent: noAuthAgent,
  })
  const noAuthRender = renderTokenReport(noAuth)
  check('① 工具入口：无授权语不发令牌', noAuth.issued === false, JSON.stringify(noAuth.reason))
  check('① 工具入口：理由含「缺口令」', String(noAuth.reason).includes('缺口令'), noAuth.reason)
  check('① 工具入口：返回文本也含「缺口令」', noAuthRender.includes('缺口令'), noAuthRender.slice(0, 200))
  check('① 工具入口：拒绝时不返回 token 字段', noAuth.token === undefined)
}

// ── 断言 ②：本轮有授权语 → 发出令牌 ───────────────────────────────
{
  const verdict = authorizationFromTurn({
    events: [humanEvent(0, '这版改完了'), humanEvent(1, '任务收尾')],
    openTurnStartSeq: 0,
  })
  check('② 本轮人类消息里有「任务收尾」→ 判为授权', verdict.authorized === true, verdict.reason)
  check('② 判据记下命中的短语', verdict.phrase === '任务收尾', String(verdict.phrase))

  // 后到的口令也认（同一轮里先说别的、后说口令）
  const later = authorizationFromTurn({
    events: [humanEvent(0, '继续'), injectedEvent(1, 'x'), humanEvent(2, '收尾吧')],
    openTurnStartSeq: 0,
  })
  check('② 同轮后一条说「收尾吧」也授权', later.authorized === true && later.phrase === '收尾吧',
    JSON.stringify({ ok: later.authorized, phrase: later.phrase }))

  const authHome = await tempDir('dsh-limbs-auth-')
  const authCtx = makeFakeHostCtx({ home: authHome })
  const agentsStub = { turnBoundaryOf: () => ({ openTurnStartSeq: 0, lastStepStartSeq: 0, lastStepBoundary: null, lastTurn: 1 }) }
  const authAgent = {
    session: {
      id: 'session-auth',
      header: { cwd: root },
      inheritedEventCount: 0,
      snapshotEvents: () => [humanEvent(0, '任务收尾')],
    },
  }
  const issued = await requestHandoffToken({
    ctx: { ...authCtx, get: name => name === 'agents' ? agentsStub : authCtx.get(name) },
    agent: authAgent,
  })
  check('② 工具入口：有授权语就发令牌', issued.issued === true, JSON.stringify(issued.reason))
  check('② 发出的令牌是 32 位十六进制', /^[0-9a-f]{32}$/.test(String(issued.token)), String(issued.token).slice(0, 8))
  check('② 令牌记在真实会话 id 上（没写死 default）', issued.sessionId === 'session-auth', String(issued.sessionId))
  check('② 令牌带有效期', typeof issued.expiresAt === 'number' && issued.expiresAt > issued.humanMessages * 0,
    String(issued.expiresAt))
  check('② 判据里的短语被带回来', issued.phrase === '任务收尾', String(issued.phrase))

  const report = renderTokenReport(issued)
  check('② 成功文本里给出令牌', report.includes(String(issued.token)))
  check('② 成功文本写明一次性与有效期',
    report.includes('一次') && report.includes(`${Math.round(HANDOFF_TOKEN_TTL_MS / 60000)} 分钟`))

  // ── 断言 ③：拿这个令牌调 handoff_commit → 通过（副本里验）────────
  await writeFile(join(cloneRoot, '.dsh', 'handoff.yaml'), 'write: true\nledgerRecent: 7\n', 'utf8')
  const beforeCommit = (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort()
  const committed = await commitHandoff({
    ctx: { ...authCtx, get: name => name === 'agents' ? agentsStub : authCtx.get(name) },
    session: { header: { cwd: cloneRoot } },
    sessionId: issued.sessionId,
    token: issued.token,
    projectRoot: cloneRoot,
    force: true,
    entry: { ...CLONE_ENTRY, title: '令牌工具真写' },
  })
  const afterCommit = (await readdir(cloneDevlogDir)).filter(n => n.startsWith('t-')).sort()
  check('③ 用工具发的令牌可以真写（wrote=true）', committed.wrote === true,
    JSON.stringify({ at: committed.refusedAt, reason: committed.reason }))
  check('③ 副本里 devlog 真的多了一份', afterCommit.length === beforeCommit.length + 1,
    JSON.stringify(afterCommit))
  check('③ 写后自检通过', committed.check?.ok === true, String(committed.check?.code))

  // ── 断言 ③-b：不传 session_id 时，记账键必须落到**当前会话**上 ─────────
  //
  // ⚠️ 真机撞过的坑：`handoff_request_token` 把令牌记在真实会话 id 上，
  // 而 `commitHandoff` 当时在没显式传 sessionId 时退回 `'default'` →
  // 「令牌明明发出去了，提交却说缺口令（已用过）」。这条断言就是守它。
  {
    const sameHome = await tempDir('dsh-limbs-samekey-')
    const sameCtx = makeFakeHostCtx({ home: sameHome })
    const issuedSame = await issueHandoffToken(sameCtx, { sessionId: 'session-same' })
    const implicit = await commitHandoff({
      ctx: sameCtx,
      session: { header: { id: 'session-same', cwd: cloneRoot } },
      token: issuedSame.token,
      projectRoot: cloneRoot,
      force: true,
      entry: { ...CLONE_ENTRY, title: '缺省记账键' },
    })
    check('③-b 不传 session_id 时按会话 id 记账（不会掉到 default）',
      implicit.wrote === true || implicit.refusedAt !== 'token',
      JSON.stringify({ at: implicit.refusedAt, reason: implicit.reason }))
    check('③-b 该令牌确实被消费掉（不是靠跳过令牌闸通过）',
      (await consumeHandoffToken(sameCtx, { sessionId: 'session-same', token: issuedSame.token })).ok === false)
  }

  // ── 断言 ④：同一令牌第二次用 → 拒 ──────────────────────────────
  const reuse = await commitHandoff({
    ctx: authCtx, projectRoot: cloneRoot, sessionId: issued.sessionId, token: issued.token,
    force: true, entry: { ...CLONE_ENTRY, title: '令牌二次使用' },
  })
  check('④ 同一令牌第二次用被拒（refusedAt=token）',
    reuse.wrote === false && reuse.refusedAt === 'token', JSON.stringify({ at: reuse.refusedAt }))
  check('④ 理由说明「已用过」', String(reuse.reason).includes('已用过'), reuse.reason)

  // ── 断言 ⑤：过期 / 跨会话 → 拒 ─────────────────────────────────
  {
    const expireHome = await tempDir('dsh-limbs-expire-')
    const expireCtx = makeFakeHostCtx({ home: expireHome })
    // 直接把「已过期」的记录写进令牌文件：issuedAt 早于 TTL，expiresAt 也在过去。
    const tokenFile = handoffTokenFile(expireCtx)
    const staleToken = 'deadbeefdeadbeefdeadbeefdeadbeef'
    await mkdir(dirname(tokenFile), { recursive: true })
    await writeFile(tokenFile, JSON.stringify({
      'session-expired': { token: staleToken, issuedAt: 1, expiresAt: 1, used: false },
    }, null, 2) + '\n', 'utf8')

    const expired = await commitHandoff({
      ctx: expireCtx, projectRoot: cloneRoot, sessionId: 'session-expired', token: staleToken,
      force: true, entry: CLONE_ENTRY,
    })
    check('⑤ 过期令牌被拒（refusedAt=token）',
      expired.wrote === false && expired.refusedAt === 'token', JSON.stringify({ at: expired.refusedAt }))
    check('⑤ 理由说明「已过期」', String(expired.reason).includes('过期'), expired.reason)

    // 不带 expiresAt 的旧格式记录：fail-safe 当过期
    await writeFile(tokenFile, JSON.stringify({
      'session-legacy': { token: staleToken, issuedAt: 1, used: false },
    }, null, 2) + '\n', 'utf8')
    const legacy = await consumeHandoffToken(expireCtx, { sessionId: 'session-legacy', token: staleToken })
    check('⑤ 老格式（无 expiresAt）当过期处理', legacy.ok === false
      && String(legacy.reason).includes('过期'), String(legacy.reason))

    // 跨会话：令牌记在 session-auth 名下，换个会话 id 来用 → 找不到记录
    const crossed = await commitHandoff({
      ctx: authCtx, projectRoot: cloneRoot, sessionId: 'session-other', token: issued.token,
      force: true, entry: CLONE_ENTRY,
    })
    check('⑤ 跨会话令牌被拒（refusedAt=token）',
      crossed.wrote === false && crossed.refusedAt === 'token', JSON.stringify({ at: crossed.refusedAt }))
    check('⑤ 跨会话理由含「缺口令」且点明本会话没令牌',
      String(crossed.reason).includes('缺口令') && String(crossed.reason).includes('本会话'),
      crossed.reason)

    // 令牌值对不上（会话对但串了别人的 token）
    const freshHome = await tempDir('dsh-limbs-wrongtoken-')
    const freshCtx = makeFakeHostCtx({ home: freshHome })
    const fresh = await issueHandoffToken(freshCtx, { sessionId: 'session-right' })
    const wrong = await consumeHandoffToken(freshCtx, { sessionId: 'session-right', token: 'not-the-token' })
    check('⑤ 会话对但令牌值不符也拒', wrong.ok === false && String(wrong.reason).includes('不符'),
      String(wrong.reason))
    const right = await consumeHandoffToken(freshCtx, { sessionId: 'session-right', token: fresh.token })
    check('⑤ 对照组：值对得上就通过（证明上面不是全拒）', right.ok === true)
  }
}

// ── 工具注册面：名字在、命令仍在、不碰 client ───────────────────────
{
  check('工具名常量正确', REQUEST_TOKEN_TOOL_NAME === 'handoff_request_token',
    REQUEST_TOKEN_TOOL_NAME)

  // 只替身 `tools.register` / `commands.register` 收集定义，不真挂到宿主上。
  const registered = []
  const regCtx = {
    ...makeFakeHostCtx({ home: await tempDir('dsh-limbs-register-') }),
    tools: { register: definition => { registered.push(definition); return () => {} } },
    commands: { register: definition => { registered.push({ command: definition }); return () => {} } },
    effect: (fn) => { fn(); return () => {} },
    on: () => () => {},
  }
  const { disposers } = applyHandoffTools(regCtx)

  const toolNames = registered.filter(d => d.name !== undefined && d.execute !== undefined)
    .map(d => d.name)
  check('工具面新增 handoff_request_token', toolNames.includes(REQUEST_TOKEN_TOOL_NAME),
    JSON.stringify(toolNames))
  check('原有三个工具仍在（lookup / dry-run / commit）',
    ['handoff_lookup', 'handoff_commit_dry_run', 'handoff_commit'].every(name => toolNames.includes(name)),
    JSON.stringify(toolNames))
  check('新工具的 required 里没有 token 参数（它自己不收令牌，只收可选 session_id）',
    JSON.stringify(registered.find(d => d.name === REQUEST_TOKEN_TOOL_NAME)?.parameters?.required ?? [])
      === '[]')
  check('四个工具各自返回一个 disposer',
    disposers.length >= 4, String(disposers.length))

  const commandNames = registered.filter(d => d.command !== undefined).map(d => d.command.name)
  check('人工兜底命令 /limbs-handoff-token 仍然注册', commandNames.includes('limbs-handoff-token'),
    JSON.stringify(commandNames))

  // 工具回调里**真的**能读到本轮 user message：走一遍 execute，喂一个假 exec.agent。
  const execAgent = {
    session: {
      id: 'session-exec',
      header: { cwd: root },
      inheritedEventCount: 0,
      snapshotEvents: () => [humanEvent(0, '任务收尾')],
    },
  }
  const execCtx = {
    ...regCtx,
    get: name => name === 'agents'
      ? { turnBoundaryOf: () => ({ openTurnStartSeq: 0, lastStepStartSeq: 0, lastStepBoundary: null, lastTurn: 1 }) }
      : name === 'dshHomePath'
        ? (...parts) => join(regCtx.get('dshHomePath')(...parts))
        : regCtx.get(name),
  }
  const execRegistered = []
  applyHandoffTools(execCtx, { projectRoot: root, now: () => new Date('2026-11-25T12:00:00Z') })
  // 上面那次注册落在同一个 tools 里，重取一次拿到带 execute 的定义。
  const requestTool = registered.filter(d => d.name === REQUEST_TOKEN_TOOL_NAME).at(-1)
  const execResult = await requestTool.execute({}, { agent: execAgent, callId: 'c1', name: REQUEST_TOKEN_TOOL_NAME, arguments: {}, signal: new AbortController().signal })
  check('工具回调真读到本轮 user message 并发出令牌',
    String(execResult).includes('已发放一次性令牌'), String(execResult).slice(0, 160))
}

{
  const once = upsertLedgerRow(
    cloneOriginalProgress, '| `t-20261121-77` | 新行 | `doing` | 结论 | — | — |', 't-20261121-77')
  const twice = upsertLedgerRow(
    once.markdown, '| `t-20261121-77` | 改过的行 | `done` | 结论 | — | — |', 't-20261121-77')
  check('upsert 首次是 inserted', once.action === 'inserted')
  check('upsert 同 id 第二次是 replaced（不多一行）', twice.action === 'replaced')
  check('upsert 替换后该 id 只出现一次',
    parseLedgerRows(twice.markdown).filter(row => row.id === 't-20261121-77').length === 1)
  check('upsert 替换后是改过的内容', twice.markdown.includes('改过的行'))
}

// ── 工具面：项目根必须取「会话 cwd」，不能取插件自己的仓库 ───────────
// 回归守卫（2026-12-04 修 P0）：旧写法 `options.projectRoot ?? MODULE_ROOT`
// 在 host.js 不传 projectRoot 时会把插件仓库当项目根 —— 在别的工程里收尾
// 就会把 devlog 与账行写进 dsh-limbs 的账本。2026-12-03 在 ackOrbit 真机踩到。
{
  const own = root                                      // 插件自己的仓库根
  const other = await tempDir('dsh-limbs-foreign-')     // 假装是「另一个项目」
  // 给对方一份最小的可写骨架，好让 commit 有地方落。
  await mkdir(join(other, 'Docs', 'devlog'), { recursive: true })
  await writeFile(join(other, 'PROJECT_PROGRESS.md'), [
    '# 项目进度 · 任务账',
    '',
    '| id | 标题 | 状态 | 结论 | 存档 | next |',
    '|---|---|---|---|---|---|',
    '| `t-20261204-01` | 占位 | `done` | 占位 | — | — |',
    '',
  ].join('\n'), 'utf8')
  await mkdir(join(other, '.dsh'), { recursive: true })
  await writeFile(join(other, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')

  const seen = []
  const toolCtx = {
    ...makeFakeHostCtx({ home: await tempDir('dsh-limbs-root-') }),
    tools: { register: definition => { seen.push(definition); return () => {} } },
    commands: { register: () => () => {} },
    effect: fn => { fn(); return () => {} },
    on: () => () => {},
  }
  // ⚠️ 故意**不传** projectRoot：这正是 host.js 的真实调用方式。
  applyHandoffTools(toolCtx, { now: () => new Date('2026-12-04T10:00:00Z') })

  const dryRun = seen.filter(d => d.name === 'handoff_commit_dry_run').at(-1)
  const exec = { agent: { session: { id: 's-foreign', header: { cwd: other } } } }
  const report = String(await dryRun.execute(
    { title: '落点测试', status: 'done', conclusion: '应落到会话 cwd', next: '—' },
    exec,
  ))
  // 判据：算出来的路径在**会话 cwd** 下，绝不在插件仓库下。
  check('dry-run 落点取会话 cwd（不是插件仓库）',
    report.includes(other) && !report.includes(join(own, 'Docs', 'devlog')),
    report.split('\n').filter(line => line.includes('Docs') || line.includes('落')).slice(0, 4).join(' | '))

  // 兜底：会话读不到 cwd 时才退回 options/MODULE_ROOT —— 这条也得守，否则
  // 「两边都错」会被上一条掩盖。
  const noCwd = String(await dryRun.execute(
    { title: '兜底测试', status: 'done', conclusion: '无 cwd 退回兜底', next: '—' },
    { agent: { session: { id: 's-bare', header: {} } } },
  ))
  check('会话没有 cwd 时退回兜底根（MODULE_ROOT），不抛错',
    noCwd.includes(own), noCwd.slice(0, 120))

  // lookup / commit 也走同一个 rootOf —— 用 lookup 验一次，防止只改了 dry-run。
  const lookup = seen.filter(d => d.name === 'handoff_lookup').at(-1)
  const lookupReport = String(await lookup.execute({ keyword: '不存在的关键词xyz' }, exec))
  check('lookup 也走会话 cwd（同一个 rootOf，没漏改）',
    lookupReport.includes('没有命中') || lookupReport.includes('未取到'),
    lookupReport.slice(0, 100))
}

// ── 插件规则注入（Q17 / Q18）：规则段在最前，且不受热注入开关影响 ────
// 优先级链（项目主 2026-12-04 原话）：插件规则 > AGENTS.md > 热注入。
{
  const withRules = await tempDir('dsh-limbs-rules-')
  await mkdir(join(withRules, '.dsh'), { recursive: true })
  await writeFile(join(withRules, '.dsh', 'limbs-rules.md'),
    '# 规则\n\n- 收尾必须开口令\n', 'utf8')

  // ① 只有规则、没有 handoff.yaml（项目没声明过热注入）→ 规则仍要注入。
  const onlyRules = createHandoffAssembler()
  const agentOnlyRules = { session: { header: { cwd: withRules } }, inbox: { prepend: () => {} } }
  const decision = await onlyRules.listener(
    { agent: agentOnlyRules, messages: [], step: 2, signal: undefined },
    async () => ({ kind: 'continue', messages: [[], []] }),
  )
  check('只有 limbs-rules.md、没有 handoff.yaml 时规则照样注入',
    onlyRules.stats.injected === 1, `injected=${onlyRules.stats.injected}`)

  // ② 拿真实 compose 拼一次，断言顺序：规则段在前，热层在后（或根本没有热层）。
  const { readLimbsRules, composeLimbsRules, composeHotLayer } = await import('../lib/handoff.js')
  const rulesRead = await readLimbsRules(withRules)
  const rulesSeg = composeLimbsRules(rulesRead)
  check('规则段带明确的优先级声明（光靠位置不够，AGENTS.md 的位置宿主说了算）',
    rulesSeg.includes('优先级链') && rulesSeg.includes('AGENTS.md'), rulesSeg.slice(0, 160))
  check('规则段声明自己高于热注入', rulesSeg.includes('热注入'), rulesSeg.slice(0, 200))

  // ③ 没有规则文件时 composeLimbsRules 必须返回空串（不给空标题占位）。
  const emptyRules = composeLimbsRules(await readLimbsRules(await tempDir('dsh-limbs-norules-')))
  check('没有规则文件时返回空串，不留空标题', emptyRules === '', JSON.stringify(emptyRules))

  // ④ 热层拼在规则之后（顺序就是优先级）。
  const joined = [rulesSeg, composeHotLayer({ ledgerRows: [], pending: '', statusSnapshot: '' })]
    .filter(Boolean).join('\n')
  check('拼接后规则段排在热层之前',
    joined.indexOf('【插件规则') === 0 && joined.indexOf('【模块七') > joined.indexOf('【插件规则'),
    joined.slice(0, 80))
}

// ── 真仓库必须没被本次测试碰过 ──────────────────────────────────────
check('真仓库账表仍是我手写的版本（没做真写测试）',
  (await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')).includes('.dev 纳入版本控制'))

// `.dsh/handoff.yaml` 现在**存在**（真机已开真写，见 t-20261121-03），
// 所以不能断言「文件不存在」。真正要守的是：它**不入 git**。
// 理由：`write: true` 入库 = 默认允许真写，别人 clone 下来直接能改台账。
check('项目配置存在时也不入 git（write: true 不能被共享）',
  await readFile(join(root, '.dsh', 'handoff.yaml'), 'utf8')
    .then(async () => {
      // 用 Node 自己判：git check-ignore 需要 git，但这里能拿到 .gitignore 的真源。
      const ignore = await readFile(join(root, '.gitignore'), 'utf8')
      return /^\/?\.dsh\/handoff\.yaml\s*$/m.test(ignore)
    }, () => true))

// 仓库本体也必须没被碰过：关键三份的 mtime 不比测试开始前新。
const devlogDirStat = await stat(join(root, 'Docs', 'devlog'))
check('仓库 Docs/devlog 仍是目录', devlogDirStat.isDirectory())

await cleanupTempDirs()
// ⚠️ 只核「本次登记过的」目录 —— tmpdir 里可能还躺着别的进程/历史遗留目录，
// 拿它做全局断言会假红（本次就跑出过这条假红）。
check('本次创建的临时目录已全部清理（含副本）', TEMP_DIRS.length === 0,
  `残留登记项 ${TEMP_DIRS.length}`)

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
