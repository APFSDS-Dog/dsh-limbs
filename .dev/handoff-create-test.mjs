/**
 * 模块八 · 「新建项目」· 离线测试（Host 侧）。
 *
 * 这一套验的是**唯一会凭空写出一个项目**的那条路，所以重点全在边界上：
 *   · 只写「不存在或空」的目录 —— 非空一律拒，绝不覆盖
 *   · 只建最后一层，父目录必须已存在（防误敲盘符造出一串目录）
 *   · 失败**全回滚**：文件删掉、自己建的目录删掉，不留半截项目
 *   · 令牌 + 同源两道闸（写盘路由不能是 CSRF 缺口）
 *   · 模板本体：账表能被同一条解析器读出来、`write` 默认是 false
 *
 * 跑法：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & 'D:\Apps\DeepSeekHarness\DeepSeek Harness.exe' .dev\handoff-create-test.mjs
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseLedgerRows, parseHandoffYaml, HANDOFF_CONFIG_PATH } from '../lib/handoff.js'
import {
  HANDOFF_CREATE_ROUTE,
  buildProjectTemplate,
  createProject,
  preflightCreate,
  rollbackCreate,
  serveHandoffCreate,
  templateProgressMarkdown,
} from '../lib/handoff-create.js'

const here = dirname(fileURLToPath(import.meta.url))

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

const TOKEN = 'test-token-abc'
const NOW = new Date('2026-12-01T10:00:00+08:00')

const sandbox = mkdtempSync(join(tmpdir(), 'dsh-limbs-create-'))
const cleanup = () => { try { rmSync(sandbox, { recursive: true, force: true }) } catch { /* 已删 */ } }
process.on('exit', cleanup)

/** 造一个「父目录存在、目标不存在」的空位。 */
function freshParent(name) {
  const parent = join(sandbox, name)
  mkdirSync(parent, { recursive: true })
  return parent
}

// ── 0. 路由常量：单源在 handoff-config.js ───────────────────────────────
log('== route')
{
  check('路由名是 /limbs/handoff-create', HANDOFF_CREATE_ROUTE === '/limbs/handoff-create', HANDOFF_CREATE_ROUTE)
  const source = readFileSync(join(here, '..', 'lib', 'handoff-config.js'), 'utf8')
  check('常量真源在 handoff-config.js（handoff-create.js 只重导出）',
    source.includes("export const HANDOFF_CREATE_ROUTE = '/limbs/handoff-create'"))
  const createSource = readFileSync(join(here, '..', 'lib', 'handoff-create.js'), 'utf8')
  check('handoff-create.js 没有第二份字面量',
    !/export const HANDOFF_CREATE_ROUTE = '\//.test(createSource))
}

// ── 1. 模板本体 ────────────────────────────────────────────────────────
log('== template')
{
  const template = buildProjectTemplate({ now: NOW })
  const paths = template.files.map((file) => file.path)
  check('模板含 PROJECT_PROGRESS.md', paths.includes('PROJECT_PROGRESS.md'), JSON.stringify(paths))
  check('模板含 .dsh/handoff.yaml（路径用正斜杠，跨平台一致）',
    paths.includes('.dsh/handoff.yaml'), JSON.stringify(paths))
  check('模板含 .gitignore', paths.includes('.gitignore'), JSON.stringify(paths))
  check('模板建 Docs/devlog/ 目录', template.dirs.includes('Docs/devlog'), JSON.stringify(template.dirs))
  check('模板**不含** check-docs 桩（Q4 降级：宁可没有，也不放假的自检）',
    !paths.some((path) => path.includes('check-docs') || path.includes('check_docs')),
    JSON.stringify(paths))

  // 账表里那条初始化账行必须能被**同一条解析器**读出来 —— 否则第一次收尾必炸
  // （upsertLedgerRow 靠「最后一条账行」定位插入点，空表直接抛）。
  const rows = parseLedgerRows(templateProgressMarkdown(NOW))
  check('模板账表能被 parseLedgerRows 读出一行', rows.length === 1, JSON.stringify(rows))
  check('那一行 id 是当天日期 + 序号 01',
    rows[0]?.id === 't-20261201-01', String(rows[0]?.id))
  check('那一行状态是四值之一', ['done', 'doing', 'blocked', 'dropped'].includes(rows[0]?.status),
    String(rows[0]?.status))
  check('存档列写 —（没有冷存档）', rows[0]?.archive === '—', String(rows[0]?.archive))

  // write 必须默认 false：抄成 true 等于「默认允许改台账」，是 .gitignore 里写明的坑。
  const handoffFile = template.files.find((file) => file.path === '.dsh/handoff.yaml')
  const parsed = parseHandoffYaml(handoffFile?.content ?? '')
  check('模板 handoff.yaml 的 write 是 false（不把坑复制出去）',
    parsed.write === false, JSON.stringify(parsed))
  check('模板 handoff.yaml 的路径常量与 handoff.js 一致（不各写一份）',
    HANDOFF_CONFIG_PATH.split('\\').join('/') === '.dsh/handoff.yaml', HANDOFF_CONFIG_PATH)

  const gitignore = template.files.find((file) => file.path === '.gitignore')?.content ?? ''
  check('.gitignore 里写了 /.dsh/handoff.yaml（真写开关不该入库）',
    gitignore.includes('/.dsh/handoff.yaml'), gitignore.slice(0, 80))

  const progress = templateProgressMarkdown(NOW)
  check('账表头部有「最后更新：2026-12-01」', progress.includes('最后更新：2026-12-01'))
  check('账表有「待拍板清单」一节（收尾链路会读它）', progress.includes('待拍板清单'))
  check('账表有「已拍板」小节', progress.includes('已拍板'))
}

// ── 2. 预检：补缺不覆盖（2026-12-01 改成容错口径） ─────────────────────
log('== preflight')
{
  const parent = freshParent('p1')
  const target = join(parent, 'brand-new')

  const missing = await preflightCreate(target, { now: NOW })
  check('目标不存在（父目录在）→ 可以建', missing.ok === true, JSON.stringify(missing))
  check('预检报 exists=false', missing.exists === false, String(missing.exists))
  check('预检列出会写的文件（含目录项）',
    Array.isArray(missing.files) && missing.files.length >= 4, JSON.stringify(missing.files))
  check('预检列出的目录项以 / 结尾',
    missing.files.some((file) => file.kind === 'dir' && String(file.path).endsWith('/')),
    JSON.stringify(missing.files))
  check('预检如实说「模板不含自检脚本」',
    String(missing.checkNote ?? '').includes('自检'), String(missing.checkNote))

  mkdirSync(target)
  const empty = await preflightCreate(target, { now: NOW })
  check('目标存在但为空 → 可以建', empty.ok === true, JSON.stringify(empty))
  check('预检报 exists=true', empty.exists === true, String(empty.exists))

  // ★ 容错口径：目录里已经有**别的**东西 → 仍然可以建，那些东西一个都不碰。
  writeFileSync(join(target, 'something.txt'), 'x', 'utf8')
  const withForeign = await preflightCreate(target, { now: NOW })
  check('目录已有别的文件 → 仍然可以建（补缺，不清空）',
    withForeign.ok === true, JSON.stringify(withForeign))
  check('预检如实报「目录里原本有几项不相关内容」',
    withForeign.foreign === 1, String(withForeign.foreign))
  check('不相关内容不进「会写入」清单',
    !(withForeign.files ?? []).some((file) => String(file.path).includes('something.txt')),
    JSON.stringify(withForeign.files))

  // ★ 模板文件已存在 → 跳过而不是覆盖。
  const partial = join(freshParent('p1b'), 'partial')
  mkdirSync(join(partial, '.dsh'), { recursive: true })
  writeFileSync(join(partial, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')
  const skipped = await preflightCreate(partial, { now: NOW })
  check('已有 .dsh/handoff.yaml → 仍然可以建', skipped.ok === true, JSON.stringify(skipped))
  check('已有那份进「跳过」清单',
    (skipped.skipped ?? []).some((file) => file.path === '.dsh/handoff.yaml'),
    JSON.stringify(skipped.skipped))
  check('已有那份**不进**「会写入」清单',
    !(skipped.files ?? []).some((file) => file.path === '.dsh/handoff.yaml'),
    JSON.stringify(skipped.files))

  // 模板文件全都在 = 这本来就是个项目 → 拒绝，并指向「登记新工作区」。
  const full = join(freshParent('p1c'), 'already-project')
  mkdirSync(join(full, '.dsh'), { recursive: true })
  mkdirSync(join(full, 'Docs', 'devlog'), { recursive: true })
  writeFileSync(join(full, 'PROJECT_PROGRESS.md'), '# x\n', 'utf8')
  writeFileSync(join(full, '.dsh', 'handoff.yaml'), 'write: false\n', 'utf8')
  writeFileSync(join(full, '.gitignore'), 'x\n', 'utf8')
  const already = await preflightCreate(full, { now: NOW })
  check('模板文件全都在 → 拒绝（这不是新建，是已有项目）',
    already.ok === false, JSON.stringify(already))
  check('拒绝码是 already-project', already.code === 'already-project', String(already.code))
  check('拒绝原因指向「登记新工作区」',
    String(already.reason).includes('登记新工作区'), String(already.reason))

  const noParent = await preflightCreate(join(sandbox, 'no-such-parent', 'x'), { now: NOW })
  check('父目录不存在 → 拒绝', noParent.ok === false, JSON.stringify(noParent))
  check('拒绝码是 missing-parent', noParent.code === 'missing-parent', String(noParent.code))

  const fileTarget = join(freshParent('p2'), 'a-file.txt')
  writeFileSync(fileTarget, 'x', 'utf8')
  const notDir = await preflightCreate(fileTarget, { now: NOW })
  check('目标是文件 → 拒绝', notDir.ok === false && notDir.code === 'not-a-directory',
    JSON.stringify(notDir))

  check('相对路径 → 拒绝',
    (await preflightCreate('relative/path', { now: NOW })).code === 'path')
  check('带 .. 的路径 → 拒绝',
    (await preflightCreate(sandbox + '\\..\\escape', { now: NOW })).code === 'path',
    JSON.stringify(await preflightCreate(sandbox + '\\..\\escape', { now: NOW })))
  check('空路径 → 拒绝', (await preflightCreate('', { now: NOW })).code === 'path')
}

// ── 3. 真建 ────────────────────────────────────────────────────────────
log('== create')
{
  const parent = freshParent('c1')
  const target = join(parent, 'made-by-test')
  const result = await createProject(target, { now: NOW })
  check('建成功', result.created === true, JSON.stringify(result))
  check('报告了新建的根目录', result.createdRoot === true, String(result.createdRoot))
  check('PROJECT_PROGRESS.md 真的写下去了',
    existsSync(join(target, 'PROJECT_PROGRESS.md')))
  check('.dsh/handoff.yaml 真的写下去了', existsSync(join(target, HANDOFF_CONFIG_PATH)))
  check('Docs/devlog/ 真的建出来了',
    existsSync(join(target, 'Docs', 'devlog')) && readdirSync(join(target, 'Docs', 'devlog')).length === 0)
  check('落盘内容与模板一致（账表里自带那条初始化行）',
    readFileSync(join(target, 'PROJECT_PROGRESS.md'), 'utf8').includes('t-20261201-01'))
  check('报告里带 checkNote（告知没有自检）',
    String(result.checkNote ?? '').includes('自检'), String(result.checkNote))

  // 已存在的空目录：只补文件，不报「新建了目录」
  const second = join(freshParent('c2'), 'already-empty')
  mkdirSync(second)
  const secondResult = await createProject(second, { now: NOW })
  check('已存在的空目录也能建（created:true）', secondResult.created === true, JSON.stringify(secondResult))
  check('并如实说没建根目录', secondResult.createdRoot === false, String(secondResult.createdRoot))

  // 目录里已经有别的文件：**照样能建**，那些东西一个都不许动（2026-12-01 改成容错口径）
  const busy = join(freshParent('c3'), 'busy')
  mkdirSync(busy)
  writeFileSync(join(busy, 'keep.txt'), 'do-not-touch', 'utf8')
  const before = readdirSync(busy).sort()
  const tolerated = await createProject(busy, { now: NOW })
  check('目录已有别的文件：仍能建（补缺不覆盖）', tolerated.created === true, JSON.stringify(tolerated))
  check('原有文件一个没少、内容没变',
    readdirSync(busy).includes('keep.txt')
    && readFileSync(join(busy, 'keep.txt'), 'utf8') === 'do-not-touch',
    JSON.stringify(readdirSync(busy)))
  check('原有文件数只增不减', readdirSync(busy).length > before.length,
    `${before.length} → ${readdirSync(busy).length}`)
  check('模板文件补上了', existsSync(join(busy, 'PROJECT_PROGRESS.md')))
  check('报告里如实说了碰了几个不相关的东西', tolerated.foreign === 1, String(tolerated.foreign))

  // 模板文件已存在 → 跳过，不覆盖（用户自己改过的那份必须原样保留）
  const partial = join(freshParent('c4'), 'partial')
  mkdirSync(join(partial, '.dsh'), { recursive: true })
  writeFileSync(join(partial, '.dsh', 'handoff.yaml'), 'write: true\n# 我自己写的\n', 'utf8')
  const partialResult = await createProject(partial, { now: NOW })
  check('部分文件已存在：仍能建', partialResult.created === true, JSON.stringify(partialResult))
  check('已存在的那份内容**原样保留**（没被覆盖）',
    readFileSync(join(partial, '.dsh', 'handoff.yaml'), 'utf8') === 'write: true\n# 我自己写的\n',
    readFileSync(join(partial, '.dsh', 'handoff.yaml'), 'utf8'))
  check('跳过清单里报了它', (partialResult.skipped ?? []).includes('.dsh/handoff.yaml'),
    JSON.stringify(partialResult.skipped))
  check('缺的那几个补上了', existsSync(join(partial, 'PROJECT_PROGRESS.md')))

  // 模板文件全都在 → 拒绝（这本来就是个项目）
  const full = join(freshParent('c5'), 'already')
  mkdirSync(join(full, '.dsh'), { recursive: true })
  mkdirSync(join(full, 'Docs', 'devlog'), { recursive: true })
  writeFileSync(join(full, 'PROJECT_PROGRESS.md'), '# mine\n', 'utf8')
  writeFileSync(join(full, '.dsh', 'handoff.yaml'), 'write: false\n', 'utf8')
  writeFileSync(join(full, '.gitignore'), 'x\n', 'utf8')
  const already = await createProject(full, { now: NOW })
  check('模板文件全在：拒绝（指向登记新工作区）',
    already.created === false && already.refusedAt === 'already-project', JSON.stringify(already))
  check('拒绝时一个文件都没改',
    readFileSync(join(full, 'PROJECT_PROGRESS.md'), 'utf8') === '# mine\n',
    readFileSync(join(full, 'PROJECT_PROGRESS.md'), 'utf8'))
}

// ── 4. 回滚：写一半失败要把现场还原 ────────────────────────────────────
log('== rollback')
{
  // ⚠️ 为什么直接打 `rollbackCreate` 而不是造一个「写一半失败」的真场景：
  // 目标目录必须为空才允许建（预检守死），所以没法靠「预先塞个同名目录」让它
  // 中途失败 —— 那会在预检就被拒，根本走不到回滚。
  // 所以这里直接构造回滚的输入，验它「只删自己写的东西」这条边界。
  const root = join(freshParent('r1'), 'half-built')
  mkdirSync(join(root, 'Docs', 'devlog'), { recursive: true })
  const ourFile = join(root, 'PROJECT_PROGRESS.md')
  writeFileSync(ourFile, 'x', 'utf8')
  // 别人（或预置）放在里面的东西：回滚**不许**碰它。
  const foreign = join(root, 'keep-me.txt')
  writeFileSync(foreign, 'not ours', 'utf8')

  const clean = await rollbackCreate({
    root,
    wroteDirs: [root, join(root, 'Docs'), join(root, 'Docs', 'devlog')],
    wroteFiles: [ourFile],
    needsRoot: true,
  })
  check('回滚：我们写的文件没了', !existsSync(ourFile))
  check('回滚：别人的文件还在（只删自己写的）', existsSync(foreign))
  check('回滚：目录里还有别人的东西 → 目录留着（rmdir 只删空目录）',
    existsSync(root), String(existsSync(root)))
  check('回滚：没清干净就如实报 false（不假装干净）', clean === false, String(clean))

  // 全是我们自己的：应该清得干干净净。
  const lone = join(freshParent('r2'), 'only-ours')
  const loneRoot = await createProject(lone, { now: NOW })
  check('（前置）干净建成功', loneRoot.created === true, JSON.stringify(loneRoot))
  const wiped = await rollbackCreate({
    root: lone,
    // 直接用真建时报出来的目录 / 文件清单 —— 回滚必须只靠自己记下的东西，
    // 不在外面另猜一遍（那正是「猜漏一层目录就回滚不干净」的来源）。
    wroteDirs: loneRoot.dirs ?? [],
    wroteFiles: loneRoot.files ?? [],
    needsRoot: true,
  })
  check('回滚：全是我们写的时候清得干净', wiped === true, String(wiped))
  check('回滚：根目录也没了', !existsSync(lone), String(existsSync(lone)))
}

// ── 4b. 「拒绝时盘上不留东西」 ──────────────────────────────────────────
log('== refusal')
{
  // 真写失败（io）分支要靠注入故障才造得出来，这里改验**另一条同样重要的**：
  // 预检不放行时，盘上什么都不许多出来。
  // 构造一个必被拒的目标：模板文件全都在（already-project）。
  const target = join(freshParent('io1'), 'full')
  mkdirSync(join(target, '.dsh'), { recursive: true })
  mkdirSync(join(target, 'Docs', 'devlog'), { recursive: true })
  writeFileSync(join(target, 'PROJECT_PROGRESS.md'), '# mine\n', 'utf8')
  writeFileSync(join(target, '.dsh', 'handoff.yaml'), 'write: false\n', 'utf8')
  writeFileSync(join(target, '.gitignore'), 'x\n', 'utf8')

  const before = readdirSync(target).sort()
  const refused = await createProject(target, { now: NOW })
  check('被拒时 created:false', refused.created === false, JSON.stringify(refused))
  check('被拒时给可读原因', String(refused.reason ?? '').length > 0, String(refused.reason))
  check('被拒时原有账表一个字没动',
    readFileSync(join(target, 'PROJECT_PROGRESS.md'), 'utf8') === '# mine\n')
  check('被拒时目录里没多出任何东西',
    JSON.stringify(readdirSync(target).sort()) === JSON.stringify(before),
    `${JSON.stringify(before)} → ${JSON.stringify(readdirSync(target).sort())}`)
}

// ── 5. HTTP：令牌 + 同源两道闸 ─────────────────────────────────────────
log('== http')
{
  const parent = freshParent('h1')
  const target = join(parent, 'via-http')

  const makeRequest = (init = {}) => new Request(
    `http://127.0.0.1:1234${HANDOFF_CREATE_ROUTE}?path=${encodeURIComponent(target)}`,
    init,
  )

  const noToken = await serveHandoffCreate(makeRequest({ method: 'GET' }), { token: TOKEN })
  check('没带令牌 → 403 forbidden', noToken.status === 403, String(noToken.status))
  check('没带令牌时响应码是 forbidden',
    (await noToken.json()).code === 'forbidden')

  const withToken = await serveHandoffCreate(makeRequest({
    method: 'GET', headers: { 'x-limbs-token': TOKEN },
  }), { token: TOKEN, now: NOW })
  check('GET 带令牌 → 200 预检', withToken.status === 200, String(withToken.status))
  const pre = await withToken.json()
  check('预检返回 ok 与文件清单',
    pre.ok === true && Array.isArray(pre.files) && pre.files.length > 0, JSON.stringify(pre))

  const crossOrigin = await serveHandoffCreate(makeRequest({
    method: 'GET', headers: { 'x-limbs-token': TOKEN, origin: 'https://evil.example' },
  }), { token: TOKEN, now: NOW })
  check('跨站来源 → 403 cross-origin', crossOrigin.status === 403, String(crossOrigin.status))

  const appOrigin = await serveHandoffCreate(makeRequest({
    method: 'GET', headers: { 'x-limbs-token': TOKEN, origin: 'dsh-app://app' },
  }), { token: TOKEN, now: NOW })
  check('桌面 app 来源（dsh-app://app）放行', appOrigin.status === 200, String(appOrigin.status))

  const wrongMethod = await serveHandoffCreate(makeRequest({
    method: 'PUT', headers: { 'x-limbs-token': TOKEN },
  }), { token: TOKEN, now: NOW })
  check('不支持的方法 → 405', wrongMethod.status === 405, String(wrongMethod.status))

  const post = await serveHandoffCreate(new Request(
    `http://127.0.0.1:1234${HANDOFF_CREATE_ROUTE}`,
    {
      method: 'POST',
      headers: { 'x-limbs-token': TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ path: target }),
    },
  ), { token: TOKEN, now: NOW })
  check('POST 真建 → 200', post.status === 200, String(post.status))
  const created = await post.json()
  check('POST 结果 created:true', created.created === true, JSON.stringify(created))
  check('POST 之后磁盘上真有账表', existsSync(join(target, 'PROJECT_PROGRESS.md')))

  const again = await serveHandoffCreate(new Request(
    `http://127.0.0.1:1234${HANDOFF_CREATE_ROUTE}`,
    {
      method: 'POST',
      headers: { 'x-limbs-token': TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ path: target }),
    },
  ), { token: TOKEN, now: NOW })
  const againBody = await again.json()
  check('同一个目录再建一次 → 拒绝（非空）', againBody.created === false, JSON.stringify(againBody))

  const badJson = await serveHandoffCreate(new Request(
    `http://127.0.0.1:1234${HANDOFF_CREATE_ROUTE}`,
    { method: 'POST', headers: { 'x-limbs-token': TOKEN }, body: '{not json' },
  ), { token: TOKEN, now: NOW })
  check('请求体不是 JSON → 400', badJson.status === 400, String(badJson.status))
}

// ── 6. 源码卫生：这个文件不许有「假自检」 ────────────────────────────────
log('== source hygiene')
{
  const source = readFileSync(join(here, '..', 'lib', 'handoff-create.js'), 'utf8')
  check('没写 check-docs 桩文件（不许放假的自检）',
    !/check-docs\.ps1['"]\s*,\s*content/.test(source))
  check('令牌闸有（写盘路由不能是 CSRF 缺口）', source.includes('x-limbs-token'))
  check('有同源校验', source.includes('isSameOrigin'))
  check('回滚只删空目录（rmdir 而不是 rm -rf）',
    source.includes('rmdir') && !source.includes('rmSync'))
  check('不递归建整条链（只 mkdir 最后一层）',
    !/mkdir\(\s*root\s*,\s*\{\s*recursive:\s*true\s*\}\s*\)/.test(source))
}

// ── 6. 打包白名单：`files` 必须覆盖 lib/ 下每一个 .js ─────────────────────
log('== package whitelist')
{
  // ⚠️ 这条是 2026-12-01 现查出来的真缺陷：`handoff-closeout.js` 与
  // `handoff-actions.js` 早就存在、`host.js` 也 import 它们，但 `files` 白名单里
  // **一直没有**这两个 —— 发出去的包里没有它们，装到别人机器上 host 半边会直接
  // 加载失败。本地 `link:` 安装看不出来（读的是源码目录），只有真发包才炸。
  const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))
  const listed = new Set(pkg.files ?? [])
  const libDir = join(here, '..', 'lib')
  const walk = (dir, prefix = '') => {
    const out = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) out.push(...walk(join(dir, entry.name), rel))
      else if (entry.name.endsWith('.js')) out.push(`lib/${rel}`)
    }
    return out
  }
  const allLib = walk(libDir)
  const uncovered = allLib.filter((rel) => !listed.has(rel) && !listed.has('lib/model-management'))
  check('lib/ 下每个 .js 都在 package.json 的 files 里（漏一个 → 装到别人机器上就炸）',
    uncovered.length === 0, JSON.stringify(uncovered))
  check('handoff-create.js 本身在包里', listed.has('lib/handoff-create.js'))
  check('handoff-closeout.js 在包里（曾漏过）', listed.has('lib/handoff-closeout.js'))
  check('handoff-actions.js 在包里（曾漏过）', listed.has('lib/handoff-actions.js'))
}

// ── 3b. 非空目录容错（2026-12-01 项目主要求） ───────────────────────────
log('== tolerance')
{
  // 真机场景：目标目录里已经有一套别的东西（AGENTS.md / src / 半套骨架）。
  // 要求「能容错」，口径是**补缺不覆盖**：模板缺的补上，模板有的跳过，别的全不碰。
  const target = join(freshParent('t1'), 'with-structure')
  mkdirSync(join(target, 'src'), { recursive: true })
  mkdirSync(join(target, 'Docs', 'design'), { recursive: true })
  writeFileSync(join(target, 'AGENTS.md'), '# 我自己的规则\n', 'utf8')
  writeFileSync(join(target, 'PROJECT_PROGRESS.md'), '# 我自己的账本\n', 'utf8')

  const result = await createProject(target, { now: NOW })
  check('有既有文件结构 → 仍然建得成', result.created === true, JSON.stringify(result))
  check('自己的 AGENTS.md 原样保留',
    readFileSync(join(target, 'AGENTS.md'), 'utf8') === '# 我自己的规则\n')
  check('自己的 PROJECT_PROGRESS.md 原样保留（不覆盖）',
    readFileSync(join(target, 'PROJECT_PROGRESS.md'), 'utf8') === '# 我自己的账本\n')
  check('自己的 src/ 原样保留', existsSync(join(target, 'src')))
  check('自己的 Docs/design/ 原样保留', existsSync(join(target, 'Docs', 'design')))
  check('缺的模板文件补上了（.dsh/handoff.yaml）',
    existsSync(join(target, HANDOFF_CONFIG_PATH)))
  check('缺的目录补上了（Docs/devlog）', existsSync(join(target, 'Docs', 'devlog')))
  check('跳过清单里有 PROJECT_PROGRESS.md',
    (result.skipped ?? []).includes('PROJECT_PROGRESS.md'), JSON.stringify(result.skipped))
  check('如实报了几个不相关的原有内容', Number(result.foreign) >= 2, String(result.foreign))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
if (failed !== 0) process.exitCode = 1
