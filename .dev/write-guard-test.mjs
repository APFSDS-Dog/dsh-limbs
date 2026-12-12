/**
 * 写盘守卫回归（2026-12-12 体检修复）：
 *   ① state.json 损坏 / 读不出来 → 五个写工具拒写，字节不变
 *   ② 磁盘上有旧决策、真源不存在 → 拒写并提示先 migrate（不许凭空白重画）
 *   ③ 全新项目 → 收第一笔照常成功
 *   ④ 项目级 PUT 能显式写出 `write: false`（否则全局层的 true 关不掉）
 *
 * 为什么要有这一套：这两类缺陷的共同点是「静默」——
 * 旧实现坏文件当空状态、空状态照写，44 条已拍板与实测快照会消失而工具回 ok:true。
 * 纯 node 可跑：不带 DSH 依赖。
 */

import { mkdtemp, rm, mkdir, writeFile, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runClose, runFacts, runDecide, runEdit, runRender } from '../lib/limbs-tools.js'
import { readProjectHandoffConfig, writeProjectHandoffConfig, renderHandoffYaml } from '../lib/handoff-config.js'

let passed = 0
let failed = 0
function check(name, cond, detail = '') {
  if (cond) { passed += 1; console.log('  PASS  ' + name) }
  else { failed += 1; console.log('  FAIL  ' + name + (detail ? ' :: ' + String(detail).slice(0, 200) : '')) }
}

const HANDOFF = '# 测试靶子\nwrite: true\n'

const progressWithLegacy = [
  '# 项目进度 · 靶子',
  '',
  '| id | 标题 | 状态 | 结论 | 存档 | next |',
  '|---|---|---|---|---|---|',
  '| `t-20260101-01` | 老任务 | `done` | 完成 | t-20260101-01 | — |',
  '',
  '### 待拍板（按编号，不重排）',
  '',
  '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
  '|---|---|---|---|---|',
  '| `Q1` | 选哪个方案 | 还没看 | A / B | — |',
  '',
  '### 已拍板（**只读 —— 只能由项目主说「重开 Qx」才动**）',
  '',
  '| 编号 | 结论 | 拍板时间 |',
  '|---|---|---|',
  '| `Q2` | 选 A | 2026-01-01 |',
  '',
].join('\n')

async function makeProject(progressText) {
  const root = await mkdtemp(join(tmpdir(), 'guard-'))
  await mkdir(join(root, '.dsh'), { recursive: true })
  await writeFile(join(root, '.dsh', 'handoff.yaml'), HANDOFF, 'utf8')
  if (progressText !== null) await writeFile(join(root, 'PROJECT_PROGRESS.md'), progressText, 'utf8')
  return root
}

const closeArgs = { title: '体检修复', conclusion: '守卫生效', status: 'done' }
const factsArgs = { items: [{ name: '条数', value: '1', how: '测试' }] }
const editArgs = { file: 'status', section: '三、目录职责', body: '测试正文' }
const decideArgs = { action: 'ask', topic: '测试待拍板' }

// ─────────────────────────────────────────────────────────────────────
console.log('\n=== ③ 基线：全新项目收第一笔 ===')
{
  const root = await makeProject(null)
  const r = await runClose(closeArgs, root)
  check('全新项目收尾成功', r.ok === true, r.text)
  check('真源已建立', (await stat(join(root, '.dsh', 'limbs', 'state.json'))).size > 0)
  await rm(root, { recursive: true, force: true })
}

// ─────────────────────────────────────────────────────────────────────
console.log('\n=== ① 坏 JSON：五个写工具一律拒写，字节不变 ===')
{
  const root = await makeProject(null)
  await runClose(closeArgs, root) // 先建正常真源
  const stateFile = join(root, '.dsh', 'limbs', 'state.json')
  await writeFile(stateFile, '{ "version": 1, "ledger": [ 坏掉的', 'utf8')
  const before = await readFile(stateFile, 'utf8')

  const results = [
    ['limbs_close', await runClose({ ...closeArgs, title: '第二笔' }, root)],
    ['limbs_facts', await runFacts(factsArgs, root)],
    ['limbs_edit', await runEdit(editArgs, root)],
    ['limbs_decide', await runDecide(decideArgs, root)],
    ['limbs_render', await runRender({}, root)],
  ]
  for (const [name, r] of results) {
    check(`${name} 拒绝坏真源`, r.ok === false, r.text)
    check(`${name} 文案点名损坏`, String(r.text).includes('状态文件损坏'), r.text)
  }
  const after = await readFile(stateFile, 'utf8')
  check('坏文件字节未变', before === after)
  await rm(root, { recursive: true, force: true })
}

// ─────────────────────────────────────────────────────────────────────
console.log('\n=== ② 有旧决策、无真源：拒写并提示迁移 ===')
{
  const root = await makeProject(progressWithLegacy)
  const r = await runClose(closeArgs, root)
  check('拒绝凭空白重画', r.ok === false, r.text)
  check('提示 migrate: true', String(r.text).includes('migrate: true'), r.text)
  check('点名已拍板条数', String(r.text).includes('已拍板 1 条'), r.text)
  let exists = true
  try { await stat(join(root, '.dsh', 'limbs', 'state.json')) } catch { exists = false }
  check('没有凭空建出真源', exists === false)
  await rm(root, { recursive: true, force: true })
}

// ─────────────────────────────────────────────────────────────────────
console.log('\n=== ②b 同样场景：limbs_render 不带 migrate 时的提示仍然对 ===')
{
  const root = await makeProject(progressWithLegacy)
  const r = await runRender({}, root)
  check('render 提示先迁移', r.ok === false && String(r.text).includes('migrate'), r.text)
  await rm(root, { recursive: true, force: true })
}

// ─────────────────────────────────────────────────────────────────────
console.log('\n=== ④ 项目级 PUT 能显式写出 write: false ===')
{
  const root = await mkdtemp(join(tmpdir(), 'guard-cfg-'))
  await mkdir(join(root, '.dsh'), { recursive: true })
  // 模拟全局层已开真写：项目里先写一份 write:true
  await writeProjectHandoffConfig(root, { ...(await readProjectHandoffConfig(root)).config, write: true }, ['write'])
  const withTrue = await readProjectHandoffConfig(root)
  check('先落 write: true', withTrue.config.write === true && withTrue.sources.write === 'project')

  // 用户把它关掉
  await writeProjectHandoffConfig(root, { ...(await readProjectHandoffConfig(root)).config, write: false }, ['write'])
  const withFalse = await readProjectHandoffConfig(root)
  check('关掉后 config.write = false', withFalse.config.write === false)
  check('来源仍是 project（不是继承默认）', withFalse.sources.write === 'project')
  const text = await readFile(join(root, '.dsh', 'handoff.yaml'), 'utf8')
  check('文件里留着 write: false 这一行', /^write: false$/m.test(text), text)

  // 不传 explicit 的旧调用方行为不变
  const plain = renderHandoffYaml({ inject: true, write: false, ledgerRecent: 10, checkCommand: '' })
  check('不传 explicit 时不写默认值', /^write:/m.test(plain) === false)
  await rm(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
