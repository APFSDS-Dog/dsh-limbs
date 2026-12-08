// 验证模板生成的 check-docs.ps1 桩：它必须是**真检查**，不是摆设。
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { buildProjectTemplate } from '../lib/handoff-create.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

/** 跑 pwsh 脚本，拿退出码与输出。 */
function runPs(scriptPath, cwd) {
  return new Promise((done) => {
    execFile('pwsh', ['-NoProfile', '-File', scriptPath], { cwd, windowsHide: true, timeout: 60_000 },
      (error, stdout, stderr) => done({
        code: error === null ? 0 : 1,
        text: `${stdout ?? ''}${stderr ?? ''}`,
      }))
  })
}

const template = buildProjectTemplate({ now: new Date('2026-12-08') })
const stub = template.files.find(f => f.path === 'check-docs.ps1')

console.log('=== 一、模板确实带了这个文件 ===')
check('模板含 check-docs.ps1', stub !== undefined)
check('内容非空', typeof stub?.content === 'string' && stub.content.length > 200)

try {
  // ── 二、空账表必须通过（关键：不然建项目就被自己拦住）
  console.log('=== 二、空账表必须通过（不能拦住建项目）===')
  {
    const root = await mkdtemp(join(tmpdir(), 'stub-empty-'))
    try {
      await writeFile(join(root, 'check-docs.ps1'), stub.content, 'utf8')
      // 用模板自己的 PROJECT_PROGRESS.md（空账表）
      const progress = template.files.find(f => f.path === 'PROJECT_PROGRESS.md')
      await writeFile(join(root, 'PROJECT_PROGRESS.md'), progress.content, 'utf8')
      const r = await runPs(join(root, 'check-docs.ps1'), root)
      check('★ 空账表 → exit 0', r.code === 0, r.text.slice(0, 200))
      check('输出说「全部通过」', /全部通过/.test(r.text), r.text.slice(0, 200))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 三、没账本文件也要通过（跳过而不是失败）
  console.log('=== 三、没有 PROJECT_PROGRESS.md 也要通过 ===')
  {
    const root = await mkdtemp(join(tmpdir(), 'stub-noprogress-'))
    try {
      await writeFile(join(root, 'check-docs.ps1'), stub.content, 'utf8')
      const r = await runPs(join(root, 'check-docs.ps1'), root)
      check('★ 没账本 → exit 0（跳过）', r.code === 0, r.text.slice(0, 200))
      check('明说跳过', /SKIP/.test(r.text), r.text.slice(0, 200))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 四、★ 核心：有账行但 devlog 缺失 → 必须 fail
  console.log('=== 四、★ 有账行但缺 devlog → 必须报红（这才叫真检查）===')
  {
    const root = await mkdtemp(join(tmpdir(), 'stub-missing-'))
    try {
      await mkdir(join(root, 'Docs', 'devlog'), { recursive: true })
      await writeFile(join(root, 'check-docs.ps1'), stub.content, 'utf8')
      await writeFile(join(root, 'PROJECT_PROGRESS.md'), [
        '# 项目进度',
        '',
        '## 二、任务账',
        '',
        '| id | 标题 | 状态 | 结论 | 存档 | next |',
        '|---|---|---|---|---|---|',
        '| `t-20261208-01` | 有账没文件 | `done` | 结论 | `t-20261208-01` | — |',
        '',
      ].join('\n'), 'utf8')
      const r = await runPs(join(root, 'check-docs.ps1'), root)
      check('★ 缺 devlog → exit 1', r.code === 1, 'code=' + r.code + ' ' + r.text.slice(0, 200))
      check('点名了缺哪个 id', /t-20261208-01/.test(r.text), r.text.slice(0, 200))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 五、账行 + devlog 都在 → 通过
  console.log('=== 五、账行与 devlog 都在 → 通过 ===')
  {
    const root = await mkdtemp(join(tmpdir(), 'stub-ok-'))
    try {
      await mkdir(join(root, 'Docs', 'devlog'), { recursive: true })
      await writeFile(join(root, 'check-docs.ps1'), stub.content, 'utf8')
      await writeFile(join(root, 'Docs', 'devlog', 't-20261208-01_有账有文件.md'), '# t-20261208-01\n', 'utf8')
      await writeFile(join(root, 'PROJECT_PROGRESS.md'), [
        '# 项目进度',
        '',
        '## 二、任务账',
        '',
        '| id | 标题 | 状态 | 结论 | 存档 | next |',
        '|---|---|---|---|---|---|',
        '| `t-20261208-01` | 有账有文件 | `done` | 结论 | `t-20261208-01` | — |',
        '',
      ].join('\n'), 'utf8')
      const r = await runPs(join(root, 'check-docs.ps1'), root)
      check('★ 齐全 → exit 0', r.code === 0, r.text.slice(0, 200))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 六、存档列写 — 的行不检查（没有冷存档是合法的）
  console.log('=== 六、存档列写 — 的行不要求文件 ===')
  {
    const root = await mkdtemp(join(tmpdir(), 'stub-dash-'))
    try {
      await mkdir(join(root, 'Docs', 'devlog'), { recursive: true })
      await writeFile(join(root, 'check-docs.ps1'), stub.content, 'utf8')
      await writeFile(join(root, 'PROJECT_PROGRESS.md'), [
        '# 项目进度',
        '',
        '## 二、任务账',
        '',
        '| id | 标题 | 状态 | 结论 | 存档 | next |',
        '|---|---|---|---|---|---|',
        '| `t-20261208-01` | 父任务 | `doing` | 结论 | — | 见子任务 |',
        '',
      ].join('\n'), 'utf8')
      const r = await runPs(join(root, 'check-docs.ps1'), root)
      check('★ 存档写 — → exit 0', r.code === 0, r.text.slice(0, 200))
    } finally { await rm(root, { recursive: true, force: true }) }
  }
} finally {
  // 各块自己清理
}

console.log('')
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
