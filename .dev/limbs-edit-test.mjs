/**
 * 离线测试：`limbs_edit`（人写小节 / 前言写入口）。
 *
 * 靶子是临时项目目录，不碰真仓库。
 *
 * 判据：
 *   ① 闸没开 → 拒绝写，明说判据
 *   ② 改前言 → state 的 …Preamble 与投影都更新
 *   ③ 改 literal 小节 → state.layout 与投影都更新
 *   ④ 改生成类小节 → 拒绝（插件自动重画，不能手改）
 *   ⑤ 找不到小节 → 拒绝并列出现有小节
 *   ⑥ file 非法 / 缺 body → 拒绝且不写盘
 *   ⑦ 空串 body → 清空该段
 *   ⑧ execute 层权限档闸：read-only 会话里 limbs_edit 拒写
 */

import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runClose, runEdit, applyLimbsTools } from '../lib/limbs-tools.js'
import { readState } from '../lib/state.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

async function makeProject(write = true) {
  const root = await mkdtemp(join(tmpdir(), 'limbs-edit-'))
  await mkdir(join(root, '.dsh'), { recursive: true })
  if (write) await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')
  return root
}

const now = new Date('2026-12-08T10:00:00')
const roots = []

try {
  // ── ① 闸没开
  console.log('=== ① 闸没开 ===')
  {
    const root = await makeProject(false)
    roots.push(root)
    const result = await runEdit({ file: 'status', body: '新前言' }, root, now)
    check('拒绝写', result.ok === false)
    check('说明判据', result.text.includes('write'))
    check('没建 state', !(await readFile(join(root, '.dsh', 'limbs', 'state.json'), 'utf8').then(() => true).catch(() => false)))
  }

  // ── ② 改前言
  console.log('=== ② 改前言 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await runClose({ title: '打底', conclusion: '建 state' }, root, now)
    const result = await runEdit({ file: 'status', body: '# 前言一\n\n这是新前言。' }, root, now)
    check('写成功', result.ok === true, result.text)

    const state = (await readState(root)).state
    check('前言进 state', state.layout.statusPreamble === '# 前言一\n\n这是新前言。', JSON.stringify(state.layout.statusPreamble))

    const status = await readFile(join(root, 'PROJECT_STATUS.md'), 'utf8')
    check('投影含新前言', status.includes('这是新前言。'), status.slice(0, 80))
  }

  // ── ③ 改 literal 小节
  console.log('=== ③ 改 literal 小节 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await runClose({ title: '打底', conclusion: '建 state' }, root, now)
    const result = await runEdit({ file: 'progress', section: '二、待拍板清单', body: '> 拍板当场写，别攒。' }, root, now)
    check('写成功', result.ok === true, result.text)

    const state = (await readState(root)).state
    const section = state.layout.progress.find(s => String(s.heading).includes('待拍板清单'))
    check('小节正文进 state', section !== undefined && section.body === '> 拍板当场写，别攒。', JSON.stringify(section))

    const progress = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
    check('投影含新正文', progress.includes('拍板当场写，别攒。'), progress.slice(0, 80))
  }

  // ── ④ 改生成类小节 → 拒绝
  console.log('=== ④ 改生成类小节拒绝 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await runClose({ title: '打底', conclusion: '建 state' }, root, now)
    const result = await runEdit({ file: 'progress', section: '一、任务账', body: 'x' }, root, now)
    check('拒绝改生成类', result.ok === false && result.text.includes('生成类'), result.text.slice(0, 80))
    check('没写盘', (await readState(root)).state.layout.progress.find(s => String(s.heading).includes('任务账')).body === '')
  }

  // ── ⑤ 找不到小节 → 拒绝
  console.log('=== ⑤ 找不到小节拒绝 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await runClose({ title: '打底', conclusion: '建 state' }, root, now)
    const result = await runEdit({ file: 'status', section: '不存在的节', body: 'x' }, root, now)
    check('拒绝并列出小节', result.ok === false && result.text.includes('现有小节'), result.text.slice(0, 120))
  }

  // ── ⑥ file 非法 / 缺 body
  console.log('=== ⑥ 参数校验 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await runClose({ title: '打底', conclusion: '建 state' }, root, now)
    const badFile = await runEdit({ file: 'other', body: 'x' }, root, now)
    check('file 非法拒绝', badFile.ok === false && badFile.text.includes('status / progress'))
    const noBody = await runEdit({ file: 'status' }, root, now)
    check('缺 body 拒绝', noBody.ok === false && noBody.text.includes('body'))
    // 2026-12-12 加固：body 上限 64KB（防模型把整篇文档贴进来 → state.json 膨胀）。
    const hugeBody = await runEdit({ file: 'status', body: 'x'.repeat(64 * 1024 + 1) }, root, now)
    check('body 超 64KB 拒绝（说清字节数）',
      hugeBody.ok === false && hugeBody.text.includes('64KB') && hugeBody.text.includes('body'),
      hugeBody.text)
  }

  // ── ⑦ 空串 body 清空
  console.log('=== ⑦ 空串 body 清空 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await runClose({ title: '打底', conclusion: '建 state' }, root, now)
    const result = await runEdit({ file: 'progress', section: '二、待拍板清单', body: '' }, root, now)
    check('写成功', result.ok === true, result.text)
    const state = (await readState(root)).state
    const section = state.layout.progress.find(s => String(s.heading).includes('待拍板清单'))
    check('小节正文被清空', section !== undefined && section.body === '', JSON.stringify(section))
  }

  // ── ⑧ execute 层权限档闸
  console.log('=== ⑧ 权限档闸 ===')
  {
    const defs = {}
    applyLimbsTools({
      get: (name) => (name === 'sandboxPolicy' ? { resolve: () => ({ mode: 'read-only', workspaceRoot: '/' }) } : undefined),
      tools: { register: (def) => { defs[def.name] = def; return () => {} } },
    })
    const text = String(await defs['limbs_edit'].execute({ file: 'status', body: 'x' }, { agent: { session: { header: { cwd: process.cwd() } } } }))
    check('read-only 下 limbs_edit 拒写', text.includes('只读'), text.slice(0, 80))
  }
} finally {
  for (const root of roots) {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
}

console.log('')
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
