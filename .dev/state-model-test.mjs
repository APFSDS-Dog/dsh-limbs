/**
 * 离线测试：状态模型（lib/state.js）+ 投影（lib/render.js）+ 迁移（lib/migrate.js）。
 *
 * 起一片临时项目目录当靶子，全程不碰真仓库。
 *
 * 判据（每条都对应一个曾经踩过或将要踩的坑）：
 *   ① 空状态能建、能原子写、能读回 —— 往返不丢字段
 *   ② 坏 JSON / 坏字段 → 回退 + 警告，**不抛**
 *   ③ 原子写：中途失败不留下半个 JSON（`.tmp` 不残留）
 *   ④ nextTaskId 要扫账本与任务表两处，只看任务表会撞号
 *   ⑤ 投影可重复（同状态渲染两次结果一致）
 *   ⑥ 迁移：待拍板不能把已拍板整段吞进来（老实现踩过）
 *   ⑦ 迁移：devlog 文件名必须原样保留，不许按标题重算
 */

import { mkdtemp, rm, readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createEmptyState,
  resolveState,
  readState,
  writeState,
  statePath,
  upsertLedger,
  upsertPending,
  lockDecision,
  setFacts,
  upsertTask,
  nextTaskId,
  isoDate,
} from '../lib/state.js'
import { renderAll, renderProgress, renderStatus, renderDevlog, devlogSummary, devlogFileName } from '../lib/render.js'
import { migrateFromLegacy, parseLegacyPending, parseLegacyLocked, parseLegacyLedger } from '../lib/migrate.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

const root = await mkdtemp(join(tmpdir(), 'limbs-state-'))
const cleanup = () => rm(root, { recursive: true, force: true })

try {
  // ── 一、往返
  console.log('=== 一、空状态往返 ===')
  {
    const state = createEmptyState({ name: '靶子', root, now: new Date('2026-12-07T10:00:00') })
    state.ledger = [{
      id: 't-20261207-01', title: '测试', status: 'done',
      conclusion: '结论', archive: 't-20261207-01', next: '—',
    }]
    const written = await writeState(root, state)
    check('写入成功', written.bytes > 0)
    const back = await readState(root)
    check('读回存在', back.exists === true)
    check('读回零警告', back.warnings.length === 0, back.warnings.join('；'))
    check('账行往返一致', back.state.ledger[0].title === '测试')
    check('版本号写进去了', back.state.version === 1)
  }

  // ── 二、坏输入
  console.log('=== 二、坏输入不抛 ===')
  {
    const bad = resolveState({ version: 'x', ledger: 'not-array', pending: [{}], facts: 7, tasks: [{ id: '' }] })
    check('坏 version 给警告', bad.warnings.some(w => w.includes('version')))
    check('坏 ledger 给警告', bad.warnings.some(w => w.includes('ledger')))
    check('缺 id 的条目被跳过', bad.state.ledger.length === 0)
    check('坏 facts 给警告', bad.warnings.some(w => w.includes('facts')))
  }
  {
    await mkdir(join(root, '.dsh', 'limbs'), { recursive: true })
    await writeFile(statePath(root), '{ 这不是 JSON', 'utf8')
    const broken = await readState(root)
    check('坏 JSON 回退为空状态', broken.state.ledger.length === 0)
    check('坏 JSON 有警告', broken.warnings.some(w => w.includes('JSON')))
  }

  // ── 三、原子写不留渣
  console.log('=== 三、原子写 ===')
  {
    const state = createEmptyState({ name: '靶子', root })
    await writeState(root, state)
    const names = await readdir(join(root, '.dsh', 'limbs'))
    check('没有残留 .tmp 文件', !names.some(n => n.endsWith('.tmp')), names.join(','))
  }

  // ── 四、nextTaskId 扫两处
  console.log('=== 四、任务 id 生成 ===')
  {
    const state = createEmptyState({ root })
    state.ledger = [{ id: 't-20261207-03', title: '', status: 'done', conclusion: '', archive: '—', next: '—' }]
    state.tasks = [{ id: 't-20261207-05', title: 'x', date: '', status: 'done', file: '', sections: {} }]
    const id = nextTaskId(state, new Date('2026-12-07T12:00:00'))
    check('取两处最大值 +1 = 06', id === 't-20261207-06', id)
    const other = nextTaskId(state, new Date('2026-12-08T12:00:00'))
    check('换一天从 01 起', other === 't-20261208-01', other)
  }

  // ── 五、投影可重复
  console.log('=== 五、投影 ===')
  {
    const state = createEmptyState({ name: '靶子', root })
    state.ledger = [{ id: 't-20261207-01', title: 'A|B', status: 'done', conclusion: 'x', archive: '—', next: '—' }]
    state.pending = [{ q: 'Q1', topic: 't', why: 'w', options: 'o', suggestion: 's', blocking: '—' }]
    state.locked = [{ q: 'Q2', conclusion: 'c', at: '2026-12-01' }]
    const a = renderAll(state)
    const b = renderAll(state)
    check('渲染两次结果一致', a['PROJECT_PROGRESS.md'] === b['PROJECT_PROGRESS.md'])
    check('单元格里的 | 被转义', a['PROJECT_PROGRESS.md'].includes('A\\|B'))
    check('空待拍板有占位', renderProgress(createEmptyState({ name: 'x' })).includes('无待拍板条目'))
    check('STATUS 无事实时有占位', renderStatus(createEmptyState({ name: 'x' })).includes('尚无快照条目'))
  }

  // ── 六、迁移：待拍板不能吞已拍板
  console.log('=== 六、迁移解析（老坑）===')
  {
    const markdown = [
      '## 3.3 待拍板清单',
      '',
      '### 待拍板（按编号）',
      '',
      '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
      '|---|---|---|---|---|',
      '| Q1 | 甲 | 乙 | A / B | — |',
      '',
      '### 已拍板（只读）',
      '',
      '| 编号 | 结论 | 拍板时间 |',
      '|---|---|---|',
      '| Q9 | 定了 | 2026-12-01 |',
      '',
    ].join('\n')
    const pending = parseLegacyPending(markdown)
    const locked = parseLegacyLocked(markdown)
    check('待拍板只拿到 1 条', pending.items.length === 1, `实际 ${pending.items.length}`)
    check('待拍板是 Q1', pending.items[0]?.q === 'Q1')
    check('已拍板拿到 1 条', locked.items.length === 1, `实际 ${locked.items.length}`)
    check('已拍板是 Q9', locked.items[0]?.q === 'Q9')
  }

  // ── 七、迁移：文件名保真
  console.log('=== 七、迁移端到端 ===')
  {
    const proj = await mkdtemp(join(tmpdir(), 'limbs-mig-'))
    try {
      await mkdir(join(proj, 'Docs', 'devlog'), { recursive: true })
      await writeFile(join(proj, 'PROJECT_PROGRESS.md'), [
        '# 项目进度',
        '',
        '## 二、任务账',
        '',
        '| id | 标题 | 状态 | 结论 | 存档 | next |',
        '|---|---|---|---|---|---|',
        '| `t-20261201-01` | **改过的标题** | `done` | 结论甲 | `t-20261201-01` | — |',
        '',
        '## 3.3 待拍板清单',
        '',
        '### 待拍板（按编号）',
        '',
        '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
        '|---|---|---|---|---|',
        '| Q7 | 甲 | 乙 | A / B | — |',
        '',
        '### 已拍板',
        '',
        '| 编号 | 结论 | 拍板时间 |',
        '|---|---|---|',
        '| Q8 | 定了 | 2026-12-01 |',
        '',
      ].join('\n'), 'utf8')
      await writeFile(join(proj, 'PROJECT_STATUS.md'), [
        '# 状态',
        '',
        '## 二、实测状态快照',
        '',
        '**核对日期：2026-12-01**',
        '',
        '| 项 | 实测值 | 怎么核的 |',
        '|---|---|---|',
        '| 源码 | 10 个 | 数了一遍 |',
        '',
      ].join('\n'), 'utf8')
      // 磁盘文件名与账行标题**故意不一致**（历史真相就是这样）
      await writeFile(join(proj, 'Docs', 'devlog', 't-20261201-01_旧摘要.md'), [
        '# t-20261201-01 · 当年的标题',
        '',
        '> `id` `t-20261201-01` ｜ 2026-12-01 ｜ 状态 **done**',
        '',
        '## goal',
        '',
        '目标甲',
        '',
        '## confirmed_facts',
        '',
        '事实甲',
        '',
        '## excluded_paths',
        '',
        '没做甲',
        '',
        '## todos',
        '',
        '待办甲',
        '',
      ].join('\n'), 'utf8')

      const { state, problems } = await migrateFromLegacy(proj, { name: '靶子' })
      check('迁移零问题', problems.length === 0, problems.join('；'))
      check('账行 1 条', state.ledger.length === 1)
      check('账行标题取账本而非 devlog 标题', state.ledger[0].title === '**改过的标题**')
      check('待拍板 1 条', state.pending.length === 1)
      check('已拍板 1 条', state.locked.length === 1)
      check('事实 1 条', state.facts.items.length === 1)
      check('核对日取到', state.facts.checkedAt === '2026-12-01')
      check('任务 1 条', state.tasks.length === 1)
      check('devlog 文件名原样保留', state.tasks[0].file === 't-20261201-01_旧摘要.md', state.tasks[0].file)
      check('四段正文读全', state.tasks[0].sections.goal === '目标甲')

      const projected = renderAll(state)
      const keys = Object.keys(projected)
      check('投影用回原文件名', keys.some(k => k.includes('t-20261201-01_旧摘要.md')), keys.join(','))
      check('没有生成新文件名', !keys.some(k => k.includes('改过的标题')))

      // 写状态并读回，确认端到端
      await writeState(proj, state)
      const back = await readState(proj)
      check('端到端读回一致', back.state.ledger.length === 1 && back.state.tasks[0].file === 't-20261201-01_旧摘要.md')
    } finally {
      await rm(proj, { recursive: true, force: true })
    }
  }

  // ── 八、变更函数是纯函数
  console.log('=== 八、变更纯函数 ===')
  {
    const base = createEmptyState({ root })
    const withRow = upsertLedger(base, { id: 't-20261207-01', title: 'a', status: 'done', conclusion: '', archive: '—', next: '—' })
    check('原状态未被修改', base.ledger.length === 0)
    check('新状态有 1 行', withRow.ledger.length === 1)
    const sameId = upsertLedger(withRow, { id: 't-20261207-01', title: 'b', status: 'doing', conclusion: '', archive: '—', next: '—' })
    check('同 id 覆盖不新增', sameId.ledger.length === 1 && sameId.ledger[0].title === 'b')

    const withPending = upsertPending(base, { q: 'Q1', topic: 't', why: 'w', options: 'o', suggestion: 's', blocking: '—' })
    const locked = lockDecision(withPending, 'Q1', '定了', '2026-12-07')
    check('锁定后从待拍板移除', locked.pending.length === 0)
    check('锁定后进已拍板', locked.locked.length === 1)
    check('锁定不存在的编号原样返回', lockDecision(base, 'Q99', 'x', 'y') === base)

    const facts = setFacts(base, '2026-12-07', [{ name: 'a', value: 'b', how: 'c' }])
    check('事实可整体替换', facts.facts.items.length === 1)

    const task = upsertTask(base, { id: 't-20261207-01', title: 'a', date: '2026-12-07', status: 'done', file: '', sections: {} })
    check('任务可加', task.tasks.length === 1)
  }

  // ── 九、文件名摘要
  console.log('=== 九、devlog 摘要 ===')
  {
    check('非法字符被洗掉', devlogSummary('a/b:c*d') === 'abcd')
    check('超长按字数截断', Array.from(devlogSummary('一'.repeat(30))).length === 15)
    check('空标题抛错', (() => { try { devlogSummary(''); return false } catch { return true } })())
    check('带 file 时原样返回', devlogFileName('t-1', 'x', 'given.md') === 'given.md')
    check('不带 file 时按标题生成', devlogFileName('t-20261207-01', '测试') === 't-20261207-01_测试.md')
  }
} finally {
  await cleanup()
}

console.log('')
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
