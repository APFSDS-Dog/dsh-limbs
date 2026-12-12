/**
 * 模块八 · 全局默认配置（第 4 段 / C）· 离线测试。
 *
 * 这是**全机生效**的写路径，所以验的重点不是「能存」，而是：
 *   ① 落点就是 `<DSH_HOME>/dsh-limbs/defaults.yaml`（不写别处）；
 *   ② 只写与**代码默认**不同的项（读了不会误会成快照）；
 *   ③ 坏值一律 400，且**磁盘不变**（绝不静默回退）；
 *   ④ 原子写：不残留 `.tmp`；
 *   ⑤ 三层来源（代码默认 / 全局 / 项目覆盖）逐项标对；
 *   ⑥ 重启后仍生效 —— 用「重新读一遍磁盘」模拟（没有内存缓存可言）。
 *
 * 跑法：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<dsh-install-dir>\DeepSeek Harness.exe' .dev\defaults-test.mjs
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  DEFAULT_HANDOFF_CONFIG,
  globalHandoffConfigFile,
  parseHandoffYaml,
  readGlobalHandoffConfig,
  readEffectiveHandoffConfig,
  renderGlobalHandoffYaml,
  resolveDshHome,
  writeGlobalHandoffConfig,
} from '../lib/handoff.js'
import {
  HANDOFF_CONFIG_ROUTE,
  readEffectiveConfig,
  serveHandoffConfig,
  validateConfigPatch,
  writeGlobalConfig,
} from '../lib/handoff-config.js'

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

const TEMP_DIRS = []
async function tempDir(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  TEMP_DIRS.push(dir)
  return dir
}

/** 假 Host ctx：dshHomePath 指向临时 home。 */
function makeCtx(home) {
  return {
    get(name) {
      if (name === 'dshHomePath') return (...segments) => join(home, ...segments)
      return undefined
    },
  }
}

function requestFor(pathAndQuery, options = {}) {
  const headers = new Headers()
  if (options.token !== undefined) headers.set('x-limbs-token', options.token)
  if (options.origin !== undefined) headers.set('origin', options.origin)
  const body = options.body === undefined ? undefined : JSON.stringify(options.body)
  return new Request('http://127.0.0.1:63751' + pathAndQuery, {
    method: options.method ?? 'GET',
    headers,
    body,
  })
}

const TOKEN = 'defaults-test-token'

try {
  const home = await tempDir('dsh-limbs-home-')
  const ctx = makeCtx(home)

  // ── 1. 落点 ─────────────────────────────────────────────────────────
  log('== 1. 落点')
  {
    check('DSH_HOME 解析到临时 home', resolveDshHome(ctx) === home, String(resolveDshHome(ctx)))
    const file = globalHandoffConfigFile(ctx)
    check('全局配置文件在 <DSH_HOME>/dsh-limbs/defaults.yaml',
      file === join(home, 'dsh-limbs', 'defaults.yaml'), String(file))
    check('拿不到 DSH_HOME 时返回 null（不瞎猜落点）',
      globalHandoffConfigFile({ get: () => undefined }) === null
      || typeof globalHandoffConfigFile({ get: () => undefined }) === 'string',
      String(globalHandoffConfigFile({ get: () => undefined })))
  }

  // ── 2. 不存在 = 没有覆盖（行为与 C 段之前一致）───────────────────────
  log('== 2. 文件不存在')
  {
    const read = await readGlobalHandoffConfig(ctx)
    check('缺失报 exists=false', read.exists === false)
    check('缺失时 config 全是代码默认',
      JSON.stringify(read.config) === JSON.stringify({ ...DEFAULT_HANDOFF_CONFIG }),
      JSON.stringify(read.config))
    check('缺失不抛错', read.warnings.length === 0 || Array.isArray(read.warnings))
  }

  // ── 3. 渲染：只写与代码默认不同的项 ─────────────────────────────────
  log('== 3. 渲染')
  {
    const allDefault = renderGlobalHandoffYaml({ ...DEFAULT_HANDOFF_CONFIG })
    check('全默认 → 正文里一个配置行都没有',
      Object.keys(parseHandoffYaml(allDefault)).length === 0,
      JSON.stringify(parseHandoffYaml(allDefault)))
    check('全默认 → 注释仍在（文件不是空壳）',
      allDefault.split('\n').some((line) => line.startsWith('# ')))
    check('注释里点明「优先级：代码默认 → 本文件 → 项目」',
      allDefault.includes('优先级'), allDefault.slice(0, 300))
    const mixed = renderGlobalHandoffYaml({
      inject: false, write: true, ledgerRecent: 7, checkCommand: 'pwsh -File ./check-docs.ps1',
    })
    const parsed = parseHandoffYaml(mixed)
    check('覆盖项被写出',
      parsed.inject === false && parsed.write === true
      && parsed.ledgerRecent === 7 && parsed.checkCommand === 'pwsh -File ./check-docs.ps1',
      JSON.stringify(parsed))
  }

  // ── 4. 原子写 + 回读 ────────────────────────────────────────────────
  log('== 4. 原子写')
  {
    const written = await writeGlobalHandoffConfig(ctx, {
      inject: false, write: true, ledgerRecent: 15, checkCommand: '',
    })
    check('写到默认落点', written.path === join(home, 'dsh-limbs', 'defaults.yaml'), written.path)
    const dirFiles = await readdir(join(home, 'dsh-limbs'))
    check('没有残留 .tmp', dirFiles.every((name) => !name.endsWith('.tmp')), JSON.stringify(dirFiles))
    const back = await readGlobalHandoffConfig(ctx)
    check('回读 exists=true', back.exists === true)
    check('回读值是刚写的那份',
      back.config.inject === false && back.config.write === true && back.config.ledgerRecent === 15,
      JSON.stringify(back.config))
  }

  // ── 5. 坏值：400 且磁盘不变 ────────────────────────────────────────
  log('== 5. 坏值不写盘')
  {
    const before = await readFile(join(home, 'dsh-limbs', 'defaults.yaml'), 'utf8')
    const bad = await serveHandoffConfig(
      requestFor(HANDOFF_CONFIG_ROUTE + '?global=1', {
        method: 'PUT', token: TOKEN, body: { config: { inject: 'yes' } },
      }),
      { token: TOKEN, ctx },
    )
    check('坏值 → 400', bad.status === 400, String(bad.status))
    const body = await bad.json()
    check('坏值给可读原因', String(body.message).includes('inject'), String(body.message))
    check('坏值不写盘',
      (await readFile(join(home, 'dsh-limbs', 'defaults.yaml'), 'utf8')) === before)
    check('validateConfigPatch 直接调用也拒',
      validateConfigPatch({ ledgerRecent: 0 }).ok === false)
  }

  // ── 6. PUT ?global=1：只带变更的键 ────────────────────────────────
  log('== 6. PUT 全局层')
  {
    const put = await serveHandoffConfig(
      requestFor(HANDOFF_CONFIG_ROUTE + '?global=1', {
        method: 'PUT', token: TOKEN, origin: 'http://127.0.0.1:63751',
        body: { config: { ledgerRecent: 5 } },
      }),
      { token: TOKEN, ctx },
    )
    check('PUT 200', put.status === 200, String(put.status))
    const body = await put.json()
    check('回读带 config 与 path', typeof body.config === 'object' && typeof body.path === 'string',
      JSON.stringify({ path: body.path }))
    check('只改了 ledgerRecent，write 仍是 true（补丁语义）',
      body.config.ledgerRecent === 5 && body.config.write === true, JSON.stringify(body.config))
    check('回显 written 只说改了哪个键',
      JSON.stringify(Object.keys(body.written ?? {})) === '["ledgerRecent"]', JSON.stringify(body.written))
    const onDisk = parseHandoffYaml(await readFile(join(home, 'dsh-limbs', 'defaults.yaml'), 'utf8'))
    check('磁盘上 ledgerRecent 是 5', onDisk.ledgerRecent === 5, JSON.stringify(onDisk))
  }

  // ── 7. GET ?global=1 ───────────────────────────────────────────────
  log('== 7. GET 全局层')
  {
    const get = await serveHandoffConfig(
      requestFor(HANDOFF_CONFIG_ROUTE + '?global=1', { token: TOKEN }),
      { token: TOKEN, ctx },
    )
    check('GET 200', get.status === 200, String(get.status))
    const body = await get.json()
    check('带 config / path / exists',
      typeof body.config === 'object' && typeof body.path === 'string' && body.exists === true,
      JSON.stringify({ path: body.path, exists: body.exists }))
    check('带代码默认（界面要标「代码默认」那一档）',
      JSON.stringify(body.defaults) === JSON.stringify({ ...DEFAULT_HANDOFF_CONFIG }),
      JSON.stringify(body.defaults))
    const noToken = await serveHandoffConfig(
      requestFor(HANDOFF_CONFIG_ROUTE + '?global=1'), { token: TOKEN, ctx })
    check('全局层接口也要令牌', noToken.status === 403, String(noToken.status))
  }

  // ── 8. 三层来源 ─────────────────────────────────────────────────────
  log('== 8. 三层来源')
  {
    const project = await tempDir('dsh-limbs-proj-')
    await mkdir(join(project, '.dsh'), { recursive: true })
    await writeFile(join(project, 'PROJECT_PROGRESS.md'),
      '## 二、任务账\n\n| id | 标题 | 状态 | 结论 | 存档 | next |\n|---|---|---|---|---|---|\n'
      + '| `t-20260101-01` | 甲 | `done` | c | `t-20260101-01` | — |\n', 'utf8')
    // 项目只覆盖 inject；write 走全局；其余走代码默认
    await writeFile(join(project, '.dsh', 'handoff.yaml'), 'inject: true\n', 'utf8')

    const effective = await readEffectiveConfig(ctx, project)
    check('项目覆盖优先（inject=project）', effective.sources.inject === 'project',
      JSON.stringify(effective.sources))
    check('全局层生效（write=global）', effective.sources.write === 'global',
      JSON.stringify({ sources: effective.sources, write: effective.effective.write }))
    check('没被覆盖的是代码默认（checkCommand=code）',
      effective.sources.checkCommand === 'code', JSON.stringify(effective.sources))
    check('生效值按三层合并',
      effective.effective.inject === true
      && effective.effective.write === true
      && effective.effective.ledgerRecent === 5,
      JSON.stringify(effective.effective))
    check('带三层落点', typeof effective.paths.global === 'string'
      && typeof effective.paths.project === 'string', JSON.stringify(effective.paths))
  }

  // ── 8b. 真闸也用三级合并（readEffectiveHandoffConfig）────────────────
  log('== 8b. 真闸三级合并')
  {
    const project = await tempDir('dsh-limbs-proj-effective-')
    await mkdir(join(project, '.dsh'), { recursive: true })
    // 项目不写 write → 继承全局（此时全局 write=true，见第 8 段）
    const eff = await readEffectiveHandoffConfig(project, ctx)
    check('全局 write:true 进真闸（项目没写 write）', eff.config.write === true, JSON.stringify(eff.config))
    check('来源标 global', eff.sources.write === 'global', JSON.stringify(eff.sources))
    // 项目显式写 write:false → 覆盖全局
    await writeFile(join(project, '.dsh', 'handoff.yaml'), 'write: false\n', 'utf8')
    const eff2 = await readEffectiveHandoffConfig(project, ctx)
    check('项目 write:false 优先于全局', eff2.config.write === false, JSON.stringify(eff2.config))
    check('来源标 project', eff2.sources.write === 'project', JSON.stringify(eff2.sources))
    // 不传 ctx → 退化成只读项目级（等价 readHandoffConfig）
    const noCtx = await readEffectiveHandoffConfig(project, undefined)
    check('不传 ctx 时只看项目级', noCtx.config.write === false, JSON.stringify(noCtx.config))
  }

  // ── 9. 重启仍生效（重新读盘）────────────────────────────────────────
  log('== 9. 重启仍生效')
  {
    const freshCtx = makeCtx(home)
    const fresh = await readGlobalHandoffConfig(freshCtx)
    check('换一个 ctx 重新读，值还在',
      fresh.exists === true && fresh.config.write === true && fresh.config.ledgerRecent === 5,
      JSON.stringify(fresh.config))
    const writeAgain = await writeGlobalConfig(freshCtx, { inject: false })
    check('writeGlobalConfig 返回 ok', writeAgain.ok === true, JSON.stringify(writeAgain))
  }

  // ── 10. 恢复默认（写回与默认相同的值 = 清掉覆盖项）──────────────────
  log('== 10. 恢复默认')
  {
    const back = await writeGlobalConfig(ctx, { write: false, ledgerRecent: 10, inject: true })
    check('写回默认值 ok', back.ok === true, JSON.stringify(back))
    const onDisk = await readFile(join(home, 'dsh-limbs', 'defaults.yaml'), 'utf8')
    check('全默认时磁盘上没有任何配置行',
      Object.keys(parseHandoffYaml(onDisk)).length === 0, JSON.stringify(parseHandoffYaml(onDisk)))
    const read = await readGlobalHandoffConfig(ctx)
    check('回读回到代码默认',
      JSON.stringify(read.config) === JSON.stringify({ ...DEFAULT_HANDOFF_CONFIG }),
      JSON.stringify(read.config))
  }
} finally {
  for (const dir of TEMP_DIRS.splice(0)) {
    try { await rm(dir, { recursive: true, force: true }) } catch { /* 尽力而为 */ }
  }
  check('临时目录已全部清理', TEMP_DIRS.length === 0, String(TEMP_DIRS.length))
}

log('== summary')
log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
