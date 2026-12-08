/**
 * 离线回归：2026-12-08 全量体检抓到的问题（全部先在真机上复现，再修）。
 *
 * 覆盖：
 *   ① `project.updatedAt` 写盘后再读回**不能丢**（投影「最后更新」一直停在建立日）
 *   ② `limbs_render` 不碰「最后更新」（它的语义是只重建 Markdown）
 *   ③ `limbs_close` 拒绝非法 id（`../evil` 这类能把投影写到项目外）
 *   ④ 账行里的 `|` 渲染时转义、回收时还原（不漂移）
 *   ⑤ 人写小节（literal）在 `limbs_render` 后保留，新加的小节也被收进布局
 *   ⑥ 纯面板项目（只有 Markdown、没有 state）用 `limbs_state` 也能读到账
 *
 * 靶子全是临时目录，不碰真仓库。
 */

import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runState, runClose, runRender } from '../lib/limbs-tools.js'
import { readState } from '../lib/state.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

async function makeProject(write = true) {
  const root = await mkdtemp(join(tmpdir(), 'limbs-regress-'))
  await mkdir(join(root, '.dsh'), { recursive: true })
  if (write) await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')
  return root
}

const day = (text) => new Date(text + 'T10:00:00')
const roots = []

try {
  // ── ① + ② updatedAt 持久化 / render 不改日期
  console.log('=== ① updatedAt 与「最后更新」 ===')
  {
    const root = await makeProject()
    roots.push(root)
    const closed = await runClose({ title: '日期测试', conclusion: '看投影' }, root, day('2026-12-08'))
    check('收尾成功', closed.ok === true, closed.text)

    const saved = (await readState(root)).state
    check('state 里 updatedAt = 2026-12-08', saved.project.updatedAt === '2026-12-08', saved.project.updatedAt)

    const progress = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
    check('投影「最后更新」是 2026-12-08', progress.includes('最后更新：2026-12-08'))

    // 隔两天只重建投影：不该把日期改成 2026-12-10
    const rendered = await runRender({}, root, day('2026-12-10'))
    check('重建投影成功', rendered.ok === true, rendered.text)
    const after = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
    check('★ render 不改「最后更新」', after.includes('最后更新：2026-12-08'), after.match(/最后更新：[^\n]*/)?.[0])
    check('真源 updatedAt 也没被 render 改', (await readState(root)).state.project.updatedAt === '2026-12-08')
  }

  // ── ③ 非法 id
  console.log('=== ③ 非法任务 id 拒绝 ===')
  {
    const root = await makeProject()
    roots.push(root)
    for (const bad of ['../evil', '..\\evil', 't-20261208-01/../../evil', 'C:\\evil']) {
      const result = await runClose({ title: '越界', conclusion: '不该写', id: bad }, root, day('2026-12-08'))
      check(`拒绝 id ${JSON.stringify(bad)}`, result.ok === false)
      check(`说明 id 形状 ${JSON.stringify(bad)}`, /t-YYYYMMDD-NN/.test(result.text))
    }
    // 正常 id 仍然能写
    const ok = await runClose({ title: '正常', conclusion: '能写', id: 't-20261208-01' }, root, day('2026-12-08'))
    check('合法 id 能写', ok.ok === true, ok.text)
  }

  // ── ④ 竖线转义往返
  console.log('=== ④ 竖线转义往返 ===')
  {
    const root = await makeProject()
    roots.push(root)
    const closed = await runClose({
      title: '甲|乙',
      conclusion: '结论|带竖线',
      next: '下一步|也别断',
    }, root, day('2026-12-08'))
    check('含竖线的账行能收尾', closed.ok === true, closed.text)

    const progress = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
    check('投影里竖线被转义', progress.includes('甲\\|乙') && progress.includes('结论\\|带竖线'))

    // 回收一轮（runRender 会读磁盘账表并与 state 对齐）
    const rendered = await runRender({}, root, day('2026-12-08'))
    check('回收重建成功', rendered.ok === true, rendered.text)
    const state = (await readState(root)).state
    const row = state.ledger.find(entry => entry.id === closed.id)
    check('★ 回收后标题不漂移', row?.title === '甲|乙', row?.title)
    check('★ 回收后结论不漂移', row?.conclusion === '结论|带竖线', row?.conclusion)
    check('★ 回收后 next 不漂移', row?.next === '下一步|也别断', row?.next)
    check('账行没有变成两行', state.ledger.length === 1, String(state.ledger.length))
  }

  // ── ⑤ 人写小节保留
  console.log('=== ⑤ 人写小节（literal）保留 ===')
  {
    const root = await makeProject()
    roots.push(root)
    await runClose({ title: '第一笔', conclusion: '打底' }, root, day('2026-12-08'))

    const before = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
    await writeFile(
      join(root, 'PROJECT_PROGRESS.md'),
      before + '\n\n## 六、备注\n\n这是人手写的备注，不该被投影冲掉。\n',
      'utf8',
    )
    const rendered = await runRender({}, root, day('2026-12-08'))
    check('重建成功', rendered.ok === true, rendered.text)

    const after = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
    check('★ 手写小节还在', after.includes('这是人手写的备注，不该被投影冲掉。'))

    const state = (await readState(root)).state
    const section = (state.layout?.progress ?? []).find(item => /六、备注/.test(item.heading))
    check('★ 新小节已收进布局', section !== undefined && section.kind === 'literal', JSON.stringify(section))
    check('账行仍在', after.includes('第一笔'))
  }

  // ── ⑥ 纯面板项目（无 state）
  console.log('=== ⑥ 纯面板项目 read 回退 ===')
  {
    const root = await makeProject(false)
    roots.push(root)
    await writeFile(join(root, 'PROJECT_PROGRESS.md'), [
      '# 项目进度 · 纯面板',
      '',
      '## 二、任务账',
      '',
      '| id | 标题 | 状态 | 结论 | 存档 | next |',
      '|---|---|---|---|---|---|',
      '| `t-20261201-01` | 面板写的 | `done` | 手工账 | — | — |',
      '',
    ].join('\n'), 'utf8')

    const text = await runState({}, root)
    check('★ 纯面板项目也能读到账行', text.includes('面板写的'), text.slice(0, 120))
    check('说明这是回收视图', text.includes('从磁盘 Markdown 回收'))
  }
  // ── ⑦ 前言里的旧日期被替换（不是「有日期就跳过」）
  console.log('=== ⑦ 前言日期替换 ===')
  {
    const root = await makeProject(true)
    roots.push(root)
    await runClose({ title: '建布局', conclusion: '一次' }, root, day('2026-12-08'))

    // 手工把前言改成旧日期（模拟迁移来的旧前言）
    const statePath = join(root, '.dsh', 'limbs', 'state.json')
    const state = JSON.parse(await readFile(statePath, 'utf8'))
    state.layout = state.layout ?? { progress: null, progressPreamble: '', status: null, statusPreamble: '' }
    state.layout.progressPreamble = '# 项目进度 · 旧\n\n> 最后更新：2026-12-01\n\n> 说明：旧前言。'
    await writeFile(statePath, JSON.stringify(state, null, 2) + '\n', 'utf8')

    const rendered = await runRender({}, root, day('2026-12-08'))
    check('重建成功', rendered.ok === true, rendered.text)
    const after = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
    check('★ 前言旧日期被替换成新日期', after.includes('最后更新：2026-12-08'))
    check('★ 旧日期不再出现', !after.includes('2026-12-01'))
    check('前言其余内容保留', after.includes('旧前言'))
  }
} finally {
  for (const root of roots) {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
