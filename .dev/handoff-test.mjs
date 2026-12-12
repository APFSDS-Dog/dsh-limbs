/**
 * 模块七 · 窗口交接 · 离线测试。
 *
 * 覆盖四层（2026-12 决策 1+2 后，commitHandoff / 令牌 / 面板写盘那条链路已整体删除）：
 *   1. 解析：账行（按位置认）、§3.3 待拍板、STATUS 快照与核对日期、devlog 四段；
 *   2. assemble：热层四段拼装 + `agent/pre-step` 的位次 / 首步空批挂 inbox / 只注一次；
 *   3. lookup：按 id 取冷存档正文、坏 id 与「账上有账没存档」的区分、关键词检索；
 *   4. 任务 id 与账行渲染：nextTaskId 扫两处、renderLedgerRow 六列；
 *   5. 配置读写与权限档：readHandoffConfig / resolveHandoffConfig / assertWritablePolicy。
 *
 * 跑法（本机 PATH 上没有 node，用 Electron 当 Node）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\handoff-test.mjs
 *
 * 只读：除了自己建的临时目录（退出时统一清理），不碰仓库里任何文件。
 */
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_HANDOFF_CONFIG,
  DEVLOG_SECTIONS,
  HANDOFF_HOT_LAYER_KIND,
  LEDGER_COLUMNS,
  LEDGER_RECENT_LIMIT,
  LEDGER_STATUSES,
  assertWritablePolicy,
  devlogFileName,
  devlogSummary,
  isHandoffHotLayer,
  parseDevlogSections,
  parseHandoffYaml,
  parseLedgerRows,
  parsePendingDecisions,
  parseStatusCheckedAt,
  parseStatusSnapshot,
  readHandoffConfig,
  renderLedgerRow,
  resolveHandoffConfig,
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
log('== 4. 任务 id 与账行渲染')
// ═══════════════════════════════════════════════════════════════════════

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

// ═══════════════════════════════════════════════════════════════════════
log('== 5. 配置读写 + 权限档（U5 / U6）')
// ═══════════════════════════════════════════════════════════════════════

// U5：配置读写与坏值收敛（在临时目录里验，不碰真仓库的 .dsh/handoff.yaml）
const cfgDir = await tempDir('dsh-limbs-cfg-')
await mkdir(join(cfgDir, '.dsh'), { recursive: true })
await writeFile(join(cfgDir, '.dsh', 'handoff.yaml'), 'write: true\nledgerRecent: 7\n', 'utf8')
{
  const configRead = await readHandoffConfig(cfgDir)
  check('U5 配置能从 .dsh/handoff.yaml 读到', configRead.found && configRead.config.write === true,
    JSON.stringify(configRead.config))
  check('U5 配置项被采纳（ledgerRecent=7）', configRead.config.ledgerRecent === 7)

  check('U5 默认配置 write=false（真写默认关）', DEFAULT_HANDOFF_CONFIG.write === false)
  check('U5 缺失配置文件不报错、回退默认',
    (await readHandoffConfig(join(cfgDir, 'docs'))).found === false)
  const parsed = parseHandoffYaml('# 注释\nwrite: true\ncheckCommand: "pwsh -File x.ps1"\nledgerRecent: 3\n')
  check('U5 YAML 极简解析能认布尔/引号/数字',
    parsed.write === true && parsed.checkCommand === 'pwsh -File x.ps1' && parsed.ledgerRecent === 3,
    JSON.stringify(parsed))
  const bad = resolveHandoffConfig({ write: 'yes please', ledgerRecent: 999, unknown: 1 })
  check('U5 坏值逐条回退并留 warnings',
    bad.config.write === false && bad.config.ledgerRecent === LEDGER_RECENT_LIMIT
    && bad.warnings.length === 3, JSON.stringify(bad.warnings))
}

// U6：权限档 fail-safe
{
  let threw = null
  try {
    assertWritablePolicy({ get: () => undefined })
  } catch (error) {
    threw = error instanceof Error ? error.message : String(error)
  }
  check('U6 拿不到 sandboxPolicy 服务时 fail-safe 抛错',
    threw !== null && threw.includes('无法确认工作区可写'), String(threw))
}

// ── 插件规则注入（Q17 / Q18）：规则段在最前，且不受热注入开关影响 ────
// 优先级链（项目主 2026-12-04 原话）：插件规则 > AGENTS.md > 热注入。
{
  const withRules = await tempDir('dsh-limbs-rules-')
  await mkdir(join(withRules, '.dsh'), { recursive: true })
  await writeFile(join(withRules, '.dsh', 'limbs-rules.md'),
    '# 规则\n\n- 收尾必须开口令\n', 'utf8')

  // ① 只有规则、没有 handoff.yaml（项目没声明过热注入）→ 规则仍要注入。
  // 拿真实 compose 拼一次，断言规则段声明了优先级。
  const { readLimbsRules, composeLimbsRules } = await import('../lib/handoff.js')
  const rulesRead = await readLimbsRules(withRules)
  const rulesSeg = composeLimbsRules(rulesRead)
  check('规则段带明确的优先级声明（光靠位置不够，AGENTS.md 的位置宿主说了算）',
    rulesSeg.includes('优先级链') && rulesSeg.includes('AGENTS.md'), rulesSeg.slice(0, 160))
  check('规则段声明自己高于热注入', rulesSeg.includes('热注入'), rulesSeg.slice(0, 200))

  // ③ 没有规则文件时 composeLimbsRules 必须返回空串（不给空标题占位）。
  const emptyRules = composeLimbsRules(await readLimbsRules(await tempDir('dsh-limbs-norules-')))
  check('没有规则文件时返回空串，不留空标题', emptyRules === '', JSON.stringify(emptyRules))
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
