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
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\handoff-create-test.mjs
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
  // 2026-12-08：Q6 从「保持现状无桩」改成「补桩」，且补的是**真检查**不是假桩。
  // 这条断言守两件事：① 桩在 ② 它不是「永远 exit 0」那种。
  check('模板含 check-docs.ps1 桩（Q6 = B）',
    paths.includes('check-docs.ps1'), JSON.stringify(paths))
  {
    const stub = template.files.find((file) => file.path === 'check-docs.ps1')
    check('桩里真的有判据（不是永远 exit 0 的摆设）',
      /exit 1/.test(stub?.content ?? ''), '找不到 exit 1 —— 那是假桩')
    check('桩注释写明了守什么',
      /devlog/.test(stub?.content ?? ''), '看不到 devlog 字样')
  }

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

// ── 6. 源码卫生：桩可以放，但**不许是假自检** ──────────────────────────
log('== source hygiene')
{
  const source = readFileSync(join(here, '..', 'lib', 'handoff-create.js'), 'utf8')
  // 2026-12-08：Q6 改成「补桩」。原来这条断言是「不许写桩」，
  // 现在反过来守：**桩必须带真判据**。判据是「桩内容里出现 exit 1」——
  // 永远 exit 0 的桩不会有这行。
  check('放的是真自检桩（内容里有 exit 1，不是永远通过）',
    /check-docs\.ps1[\s\S]{0,4000}?exit 1/.test(source))
  check('桩里点名了它守的东西（devlog）',
    /check-docs\.ps1[\s\S]{0,4000}?devlog/.test(source))
  check('令牌闸有（写盘路由不能是 CSRF 缺口）',
    // 2026-12-12：判据收拢到 `http-origin.js` 的 `tokenMatches`（全插件一份）。
    // 这条断言的用意不变 —— 写盘路由必须过令牌闸；判法从「内联比较字符串」
    // 改成「调共用判据，且不再留内联副本」，否则改一处漏别处的老问题会回来。
    source.includes('tokenMatches')
    && source.includes("from './http-origin.js'")
    && !source.includes('request.headers.get(TOKEN_HEADER)'))
  check('有同源校验', source.includes('isSameOrigin'))
  check('回滚只删空目录（rmdir 而不是 rm -rf）',
    source.includes('rmdir') && !source.includes('rmSync'))
  check('不递归建整条链（只 mkdir 最后一层）',
    !/mkdir\(\s*root\s*,\s*\{\s*recursive:\s*true\s*\}\s*\)/.test(source))
  // 表头字面量只许有一份（在 handoff.js）。这里抄一份就会「插进去的表跟解析器认不出同一张表」。
  check('账表表头没有第二份字面量（引用 handoff.js 的 LEDGER_TABLE_HEADER）',
    !source.includes("'| id | 标题"), 'handoff-create.js 里出现了表头字面量')
  check('用的是 handoff.js 导出的表头常量',
    source.includes('LEDGER_TABLE_HEADER') && source.includes('LEDGER_TABLE_DIVIDER'))
}

// ── 6. 打包白名单：`files` 必须覆盖 lib/ 下每一个 .js ─────────────────────
log('== package whitelist')
{
  // ⚠️ 这条是 2026-12-01 现查出来的真缺陷：新加的文件没进 `files` 白名单，
  // 发出去的包里没有它，装到别人机器上 host 半边会直接加载失败。
  // 本地 `link:` 安装看不出来（读的是源码目录），只有真发包才炸。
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

// ── 7. Q12：勾选子集（`files`）───────────────────────────────────────────
log('== subset (Q12 手动选择文件)')
{
  {
    // 只勾 `.dsh/handoff.yaml`：其余模板文件一个都不许写，`Docs/devlog/` 也不许造。
    const target = join(freshParent('s1'), 'only-config')
    const picked = await preflightCreate(target, { now: NOW, files: ['.dsh/handoff.yaml'] })
    check('子集预检 ok', picked.ok === true, JSON.stringify(picked))
    check('子集预检只列那一个文件',
      (picked.files ?? []).filter((file) => file.kind === 'new').map((file) => file.path)
        .join('|') === '.dsh/handoff.yaml', JSON.stringify(picked.files))
    check('子集预检不列 Docs/devlog/（没有勾中的文件落在里面）',
      !(picked.files ?? []).some((file) => file.path === 'Docs/devlog/'),
      JSON.stringify(picked.files))
    // 2026-12-08：模板从 3 份变 4 份（补了 check-docs.ps1 桩），所以从「写死 3」
    // 改成「与模板实际文件数一致」—— 写死数量加一个模板文件就得改测试。
    check('子集预检照旧给出 selectable 全清单（数量随模板走）',
      Array.isArray(picked.selectable)
      && picked.selectable.length === buildProjectTemplate({ now: NOW }).files.length,
      JSON.stringify(picked.selectable))

    const made = await createProject(target, { now: NOW, files: ['.dsh/handoff.yaml'] })
    check('子集真建成功', made.created === true, JSON.stringify(made))
    check('子集只写了勾中的那一份', existsSync(join(target, HANDOFF_CONFIG_PATH)))
    check('子集没写账表', !existsSync(join(target, 'PROJECT_PROGRESS.md')))
    check('子集没建 Docs/devlog/', !existsSync(join(target, 'Docs', 'devlog')))
  }
  {
    // 勾到模板里没有的路径 → 拒，且不静默忽略（那是界面与模板漂移的信号）。
    const target = join(freshParent('s2'), 'unknown')
    const bad = await preflightCreate(target, { now: NOW, files: ['NOT_IN_TEMPLATE.md'] })
    check('勾了模板里没有的文件 → 拒', bad.ok === false && bad.code === 'files', JSON.stringify(bad))
    check('拒的理由点名了那个文件', String(bad.reason ?? '').includes('NOT_IN_TEMPLATE.md'),
      String(bad.reason))
    check('拒了就不写盘', !existsSync(target))
  }
  {
    // 空数组 = 没勾选 = 全套（不让「勾了 0 个」变成一个静默什么都不做的操作）。
    const full = await preflightCreate(join(freshParent('s3'), 'all'), { now: NOW, files: [] })
    check('files: [] 等价于全套',
      (full.files ?? []).length >= 4 && full.partial === false, JSON.stringify(full.files))

    // ⚠️ 2026-12-05 审计的真缺陷：预检说「全套」，`createProject` 却拿
    // `options.files.includes(...)` 自己又过滤一遍 —— 空数组的 `includes` 恒为 false
    // → 一个文件都不写。**预检与真写必须说同一件事**，这条同时守两边。
    const target = join(freshParent('s3'), 'all-write')
    const madeAll = await createProject(target, { now: NOW, files: [] })
    const planned = (full.files ?? []).filter((file) => file.kind === 'new').map((file) => file.path)
    check('files: [] 的真写真的写满了全套（预检说几个就写几个）',
      madeAll.created === true && (madeAll.files ?? []).length === planned.length,
      `预检 ${planned.length} 项 vs 真写 ${(madeAll.files ?? []).length} 项`)
    check('files: [] 真写后账表在盘上', existsSync(join(target, 'PROJECT_PROGRESS.md')))
    check('files: [] 真写后 handoff.yaml 在盘上', existsSync(join(target, HANDOFF_CONFIG_PATH)))
    check('files: [] 真写后 .gitignore 在盘上', existsSync(join(target, '.gitignore')))
  }
}

// ── 7b. 已有 `.dsh/` 目录时也必须补出 handoff.yaml（2026-12-05 审计）───────
log('== dsh dir already present')
{
  // ⚠️ 旧实现按**首段**判「这一支在不在」：模板有 `.dsh/handoff.yaml`，磁盘上有
  // `.dsh` 就算已存在 → 跳过。Q17 之后 `.dsh/limbs-rules.md` 是常态，于是任何带
  // 规则文件、但还没有 `handoff.yaml` 的目录都建不出真写开关，收尾永远卡在闸③。
  const parent = freshParent('dsh')
  const target = join(parent, 'has-rules')
  mkdirSync(join(target, '.dsh'), { recursive: true })
  writeFileSync(join(target, '.dsh', 'limbs-rules.md'), '# 规则\n', 'utf8')

  const pre = await preflightCreate(target, { now: NOW })
  check('已有 .dsh/limbs-rules.md 时预检不再把 handoff.yaml 当已存在',
    !(pre.skipped ?? []).some((file) => file.path === '.dsh/handoff.yaml'),
    JSON.stringify(pre.skipped))

  const made = await createProject(target, { now: NOW })
  check('真建后 handoff.yaml 真的存在（不再是「跳过」）',
    made.created === true && existsSync(join(target, HANDOFF_CONFIG_PATH)),
    JSON.stringify(made.files))
  check('原有的 limbs-rules.md 没被动',
    readFileSync(join(target, '.dsh', 'limbs-rules.md'), 'utf8') === '# 规则\n')

  // 反过来：`.dsh/handoff.yaml` 真的存在时必须跳过（补缺不覆盖）。
  const target2 = join(freshParent('dsh'), 'has-yaml')
  mkdirSync(join(target2, '.dsh'), { recursive: true })
  const original = 'write: true\n# 用户自己写的\n'
  writeFileSync(join(target2, HANDOFF_CONFIG_PATH), original, 'utf8')
  const pre2 = await preflightCreate(target2, { now: NOW })
  check('已有 handoff.yaml 时预检标 skip（补缺不覆盖）',
    (pre2.skipped ?? []).some((file) => file.path === '.dsh/handoff.yaml'),
    JSON.stringify(pre2.skipped))
  await createProject(target2, { now: NOW })
  check('用户写的 handoff.yaml 一字未改',
    readFileSync(join(target2, HANDOFF_CONFIG_PATH), 'utf8') === original)
}

// ── 8. `seed`：账表为空时补第一行账 ─────────────────────────────────────
log('== seed ledger (Q12 拷模板初始化)')
{
  {
    // 账表文件存在、有标题说明，但**一行账都没有** → 追加骨架，原有正文一字不动。
    const target = join(freshParent('q1'), 'no-rows')
    mkdirSync(target, { recursive: true })
    const before = [
      '# 我自己的项目进度',
      '',
      '> 自己写的说明，不许被盖掉。',
      '',
      '## 一、任务账',
      '',
      '| id | 标题 | 状态 | 结论 | 存档 | next |',
      '|---|---|---|---|---|---|',
      '',
      '## 二、待拍板清单',
      '',
      '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
      '|---|---|---|---|---|',
      '',
    ].join('\n')
    writeFileSync(join(target, 'PROJECT_PROGRESS.md'), before, 'utf8')

    const pre = await preflightCreate(target, { now: NOW, mode: 'seed' })
    check('seed 预检 ok', pre.ok === true, JSON.stringify(pre))
    check('seed 预检说只有 PROJECT_PROGRESS.md 会动',
      (pre.files ?? []).map((file) => file.path).join('|') === 'PROJECT_PROGRESS.md',
      JSON.stringify(pre.files))
    check('seed 预检标的是「追加」而不是「新建」',
      (pre.files ?? [])[0]?.kind === 'append', JSON.stringify(pre.files))

    const made = await createProject(target, { now: NOW, mode: 'seed' })
    check('seed 真写成功', made.created === true, JSON.stringify(made))
    check('seed 报明是追加（不是新建）', made.appended === true, JSON.stringify(made))
    check('seed 认出了表头、锚点定位成功', made.anchored === true, String(made.anchored))

    const after = readFileSync(join(target, 'PROJECT_PROGRESS.md'), 'utf8')
    check('原有正文一字不少', after.includes('自己写的说明，不许被盖掉。'))
    check('原有待拍板清单还在', after.includes('| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |'))
    check('原有内容前缀完全一致（只插入、不重排）', after.startsWith(before.split('\n').slice(0, 9).join('\n')),
      after.slice(0, 120))
    const rows = parseLedgerRows(after)
    check('补完之后能读出一行账', rows.length === 1, JSON.stringify(rows))
    check('补进去的账行 id 是当天 + 01', rows[0]?.id === 't-20261201-01', String(rows[0]?.id))
    // 关键：这一行必须是**六列齐全**的真账行，否则收尾照样找不到锚点。
    check('补进去的是六列账行', (after.match(/^\|\s*`t-20261201-01`/m) ?? []).length === 1)

    // 再跑一次 → 已经有账行了，拒（不是报错，是「不需要」）。
    const twice = await createProject(target, { now: NOW, mode: 'seed' })
    check('再 seed 一次被拒（already has rows）',
      twice.created === false && twice.refusedAt === 'ledger-exists', JSON.stringify(twice))
    check('拒的理由说了已有几行', String(twice.reason ?? '').includes('1 行'), String(twice.reason))
  }
  {
    // 账表文件**不存在** → 按模板整份建（那本来就是个空项目）。
    const target = join(freshParent('q2'), 'no-file')
    mkdirSync(target, { recursive: true })
    const made = await createProject(target, { now: NOW, mode: 'seed' })
    check('没有账表文件时 seed 整份建出来', made.created === true, JSON.stringify(made))
    check('新建模式下 appended 是 false', made.appended === false, JSON.stringify(made))
    check('建出来的账表能被解析器读出账行',
      parseLedgerRows(readFileSync(join(target, 'PROJECT_PROGRESS.md'), 'utf8')).length === 1)
    check('seed 只写了账表，没顺手写别的模板文件',
      !existsSync(join(target, HANDOFF_CONFIG_PATH)), '不该写 .dsh/handoff.yaml')
  }
  {
    // 表头写法不标准（没有 `## 一、任务账` 也没有标准表头）→ 整段追加，不报错。
    const target = join(freshParent('q3'), 'weird')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'PROJECT_PROGRESS.md'), '# 只有一行标题\n', 'utf8')
    const made = await createProject(target, { now: NOW, mode: 'seed' })
    check('没表头也能补（整段追加）', made.created === true && made.anchored === false,
      JSON.stringify(made))
    const text = readFileSync(join(target, 'PROJECT_PROGRESS.md'), 'utf8')
    check('原有标题还在', text.startsWith('# 只有一行标题'))
    check('追加完仍能读出账行', parseLedgerRows(text).length === 1)
  }
  {
    // seed 不碰已存在的账表里那行之外的东西 —— 用「已有账行」反证：内容一字不变。
    const target = join(freshParent('q4'), 'has-rows')
    mkdirSync(target, { recursive: true })
    const mine = [
      '# 已有项目',
      '',
      '| id | 标题 | 状态 | 结论 | 存档 | next |',
      '|---|---|---|---|---|---|',
      '| `t-20261101-01` | 早就写了 | `done` | 无 | — | — |',
      '',
    ].join('\n')
    writeFileSync(join(target, 'PROJECT_PROGRESS.md'), mine, 'utf8')
    const refused = await createProject(target, { now: NOW, mode: 'seed' })
    check('已有账行 → 拒绝', refused.created === false && refused.refusedAt === 'ledger-exists',
      JSON.stringify(refused))
    check('拒绝时一个字都没改',
      readFileSync(join(target, 'PROJECT_PROGRESS.md'), 'utf8') === mine)
  }
}

// ── 9. 路由：`mode` / `files` 走请求体，URL 上的 mode 只给 GET ────────────
log('== route: mode & files')
{
  const target = join(freshParent('r1'), 'via-route')
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'PROJECT_PROGRESS.md'), '# 空账本\n', 'utf8')

  const getWithMode = await serveHandoffCreate(new Request(
    `http://127.0.0.1:1234${HANDOFF_CREATE_ROUTE}?path=${encodeURIComponent(target)}&mode=seed`,
    { method: 'GET', headers: { 'x-limbs-token': TOKEN } },
  ), { token: TOKEN, now: NOW })
  const getBody = await getWithMode.json()
  check('GET ?mode=seed 走 seed 预检', getBody.mode === 'seed', JSON.stringify(getBody))

  const postSeed = await serveHandoffCreate(new Request(
    `http://127.0.0.1:1234${HANDOFF_CREATE_ROUTE}`,
    {
      method: 'POST',
      headers: { 'x-limbs-token': TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ path: target, mode: 'seed' }),
    },
  ), { token: TOKEN, now: NOW })
  const seeded = await postSeed.json()
  check('POST body.mode=seed 走 seed 真写', seeded.created === true && seeded.mode === 'seed',
    JSON.stringify(seeded))

  // POST 不认 URL 上的 mode：免得「预检按 seed、真建按 create 写全套」。
  const target2 = join(freshParent('r2'), 'url-mode-ignored')
  mkdirSync(target2, { recursive: true })
  writeFileSync(join(target2, 'PROJECT_PROGRESS.md'), '# 空账本\n', 'utf8')
  const postUrlMode = await serveHandoffCreate(new Request(
    `http://127.0.0.1:1234${HANDOFF_CREATE_ROUTE}?mode=seed`,
    {
      method: 'POST',
      headers: { 'x-limbs-token': TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ path: target2 }),
    },
  ), { token: TOKEN, now: NOW })
  const urlModeBody = await postUrlMode.json()
  check('POST 忽略 URL 上的 mode（只认请求体）', urlModeBody.mode === 'create',
    JSON.stringify(urlModeBody))
  check('于是它按 create 补了模板里缺的那两份',
    existsSync(join(target2, HANDOFF_CONFIG_PATH)), '没写 .dsh/handoff.yaml')
}

// ── 10. 边界：非空目录不写「行为性文件」（2026-12-12 体检收紧）──────────
log('== boundary: behavioral files in non-empty dir')
{
  // 空目录：全套照写（含 .gitignore 与 check-docs.ps1）
  const emptyDir = join(freshParent('b1'), 'empty')
  mkdirSync(emptyDir, { recursive: true })
  const emptyPre = await preflightCreate(emptyDir, { now: NOW })
  check('空目录不跳行为性文件', (emptyPre.behavioralSkipped ?? []).length === 0,
    JSON.stringify(emptyPre.behavioralSkipped))
  const emptyMade = await createProject(emptyDir, { now: NOW })
  check('空目录写了 check-docs.ps1',
    emptyMade.created === true && existsSync(join(emptyDir, 'check-docs.ps1')))

  // 非空目录（有外来文件）：Q13 容错保留，但行为性文件跳过
  const foreignDir = join(freshParent('b2'), 'foreign')
  mkdirSync(foreignDir, { recursive: true })
  writeFileSync(join(foreignDir, 'other.txt'), '别人的东西\n', 'utf8')
  const foreignPre = await preflightCreate(foreignDir, { now: NOW })
  check('非空目录预检仍通过（Q13 容错）', foreignPre.ok === true,
    JSON.stringify(foreignPre).slice(0, 200))
  check('预检报出行为性跳过', JSON.stringify(foreignPre.behavioralSkipped ?? [])
    === JSON.stringify(['.gitignore', 'check-docs.ps1']), JSON.stringify(foreignPre.behavioralSkipped))
  check('跳过项进了 skipped 清单',
    (foreignPre.skipped ?? []).some((item) => item.path === 'check-docs.ps1'),
    JSON.stringify(foreignPre.skipped))
  const foreignMade = await createProject(foreignDir, { now: NOW })
  check('非空目录仍能补契约文件', foreignMade.created === true,
    JSON.stringify(foreignMade).slice(0, 200))
  check('没写 .gitignore', !existsSync(join(foreignDir, '.gitignore')))
  check('没写 check-docs.ps1', !existsSync(join(foreignDir, 'check-docs.ps1')))
  check('账本补上了', existsSync(join(foreignDir, 'PROJECT_PROGRESS.md')))
  check('handoff.yaml 补上了', existsSync(join(foreignDir, HANDOFF_CONFIG_PATH)))
  check('外来文件原样还在',
    readFileSync(join(foreignDir, 'other.txt'), 'utf8') === '别人的东西\n')

  // 只有 .git 的空仓库 → 视为空目录（不该因为 git init 过就被拦）
  const gitOnly = join(freshParent('b3'), 'gitonly')
  mkdirSync(join(gitOnly, '.git'), { recursive: true })
  const gitPre = await preflightCreate(gitOnly, { now: NOW })
  check('.git 不算外来文件',
    gitPre.ok === true && (gitPre.behavioralSkipped ?? []).length === 0,
    JSON.stringify(gitPre.behavioralSkipped))

  // 显式勾选 .gitignore 也绕不过：非空目录一律不写行为性文件
  const pickedDir = join(freshParent('b4'), 'picked')
  mkdirSync(pickedDir, { recursive: true })
  writeFileSync(join(pickedDir, 'x.txt'), 'x', 'utf8')
  await createProject(pickedDir, { now: NOW, files: ['PROJECT_PROGRESS.md', '.gitignore'] })
  check('勾选也绕不过行为性跳过', !existsSync(join(pickedDir, '.gitignore')))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
if (failed !== 0) process.exitCode = 1
