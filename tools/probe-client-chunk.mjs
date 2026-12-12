#!/usr/bin/env node
/**
 * probe-client-chunk.mjs — 只读探测：本机 DSH 支不支持「客户端异步分片（chunk）」。
 *
 * 为什么必须用 Electron 跑：DSH 桌面版装成 app.asar，普通 node 的 fs 读不到 asar 内部，
 * 只有 Electron 的 asar-aware fs 能读。跑法（pwsh）：
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & '<DSH 安装目录>\DeepSeek Harness.exe' tools\probe-client-chunk.mjs
 *
 * 可覆盖的输入（都有默认值，别在脚本里写死本机绝对路径）：
 *   PROBE_DSH_DIR / --dsh-dir=<dir>          DSH 安装目录     （默认 D:\Apps\DeepSeekHarness）
 *   PROBE_PROFILE_DIR / --profile-dir=<dir>  DSH profile 目录 （默认 $DSH_HOME\profiles\desktop）
 *   不用 DSH_INSTALL_DIR：那是 DSH 自己管理的变量（本会话里指向 app.asar 内部包目录），会互相打架。
 *
 * 只读：本脚本只做 exists / stat / readFile / readdir，不写、不删、不联网。
 * 任何文件读不到只打印「未找到：<路径>」或「读不到：<路径>」并继续，退出码恒为 0。
 */

import fs from 'node:fs'
import path from 'node:path'

const DEFAULT_INSTALL_DIR = 'D:\\Apps\\DeepSeekHarness'
const DEFAULT_PROFILE_DIR = 'D:\\Apps\\DSHData\\profiles\\desktop'
const CHUNK_RULE_TEXT = '^client\\.[A-Za-z0-9][A-Za-z0-9._-]*\\.js$'

const log = (...parts) => console.log(...parts)
const section = title => { log(''); log(`== ${title} ==`) }

function parseArgs(argv) {
  const flags = {}
  const positional = []
  for (const arg of argv) {
    const match = /^--([^=]+)=(.*)$/.exec(arg)
    if (match) flags[match[1]] = match[2]
    else if (!arg.startsWith('--')) positional.push(arg)
  }
  return { flags, positional }
}

/** 读一个文件；读不到就打印原因并返回 null（绝不抛错）。 */
function readText(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      log(`未找到：${filePath}`)
      return null
    }
    return fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    log(`读不到：${filePath}（${error && error.message ? error.message : String(error)}）`)
    return null
  }
}

/** 文件信息；不存在或不是文件时返回 null。 */
function fileInfo(filePath) {
  try {
    const stat = fs.statSync(filePath)
    return stat.isFile() ? { size: stat.size } : null
  } catch {
    return null
  }
}

/** 在文本里找出正则命中的位置，返回行号 + 行内容（超长行截成命中点附近的片段）。 */
function findHits(text, pattern, limit = 4) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const rx = new RegExp(pattern.source, flags)
  const hits = []
  let match = rx.exec(text)
  while (match !== null && hits.length < limit) {
    const index = match.index
    const lineStart = text.lastIndexOf('\n', index - 1) + 1
    let lineEnd = text.indexOf('\n', index)
    if (lineEnd < 0) lineEnd = text.length
    const lineText = text.slice(lineStart, lineEnd)
    const line = text.slice(0, lineStart).split('\n').length
    const snippet = lineText.trim().length > 220
      ? `${text.slice(Math.max(lineStart, index - 70), index).replace(/\s+/g, ' ')}${text.slice(index, Math.min(lineEnd, index + 90)).replace(/\s+/g, ' ')}`
      : lineText.trim()
    hits.push({ line, snippet })
    if (rx.lastIndex === index) rx.lastIndex += 1
    match = rx.exec(text)
  }
  return hits
}

function countMatches(text, pattern) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  return (text.match(new RegExp(pattern.source, flags)) || []).length
}

/** 打印一组命中，返回命中总数。 */
function showHits(label, text, pattern, limit = 4) {
  const total = countMatches(text, pattern)
  if (total === 0) {
    log(`  ${label}：0 处`)
    return 0
  }
  const hits = findHits(text, pattern, limit)
  const more = total > hits.length ? `（只列前 ${hits.length} 处）` : ''
  log(`  ${label}：${total} 处${more}`)
  for (const hit of hits) log(`    L${hit.line}: ${hit.snippet}`)
  return total
}

/** 提取某个 `export interface <name>` 块的源码行（用于看类型里有哪几个字段）。 */
function interfaceBlock(text, name) {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex(line => new RegExp(`export interface ${name}\\b`).test(line))
  if (start < 0) return null
  let depth = 0
  let opened = false
  const body = []
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i]
    body.push({ no: i + 1, text: line })
    for (const ch of line) {
      if (ch === '{') { depth += 1; opened = true }
      else if (ch === '}') depth -= 1
    }
    if (opened && depth === 0) break
  }
  return { start: start + 1, lines: body, text: body.map(item => item.text).join('\n') }
}

/** 从 client.js 里抠出 .async(...) 引用的分片文件名。 */
function chunkRefs(text) {
  const refs = new Set()
  const rx = /\.async\s*\(\s*[`'"]((?:\.\/)?client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js)[`'"]/g
  let match = rx.exec(text)
  while (match !== null) {
    refs.add(match[1])
    match = rx.exec(text)
  }
  return [...refs]
}

/** 打印一个 client.js 样本的分片证据，返回命中的分片名。 */
function probeSample(title, clientPath) {
  log(`- ${title}`)
  log(`  文件：${clientPath}`)
  const text = readText(clientPath)
  if (text === null) return []
  const info = fileInfo(clientPath)
  log(`  大小：${info ? `${info.size} 字节` : '未知'}`)
  showHits('异步分片调用 .async(...)', text, /\.async\s*\(/, 2)
  const refs = chunkRefs(text)
  if (refs.length === 0) {
    log('  分片引用：0 处')
    return []
  }
  for (const ref of refs) {
    const fileName = ref.replace(/^\.\//, '')
    const sibling = path.join(path.dirname(clientPath), fileName)
    const siblingInfo = fileInfo(sibling)
    const state = siblingInfo ? `存在，${siblingInfo.size} 字节` : '未找到'
    log(`  分片引用：${ref} → 同目录 ${fileName}：${state}`)
  }
  return refs
}

function main() {
  const { flags, positional } = parseArgs(process.argv.slice(2))
  const installDir = path.resolve(
    flags['dsh-dir'] || positional[0] || process.env.PROBE_DSH_DIR || DEFAULT_INSTALL_DIR,
  )
  const profileDir = path.resolve(
    flags['profile-dir']
    || process.env.PROBE_PROFILE_DIR
    || (process.env.DSH_HOME ? path.join(process.env.DSH_HOME, 'profiles', 'desktop') : DEFAULT_PROFILE_DIR),
  )
  const asarDir = path.join(installDir, 'resources', 'app.asar')
  const nmDir = path.join(asarDir, 'dsh', 'node_modules', '@deepseek-ai')
  const electronNode = Boolean(process.versions.electron)

  section('0 · 环境')
  log(`DSH 安装目录   ：${installDir}`)
  log(`DSH profile 目录：${profileDir}`)
  log(`Electron-as-NODE：${electronNode ? `是（Electron ${process.versions.electron}）` : '否（普通 node 读不了 app.asar 内部，下面会报「未找到」）'}`)

  // 1. 版本
  section('1 · 本机 DSH 版本')
  let dshVersion = null
  const dshPkgText = readText(path.join(nmDir, 'dsh', 'package.json'))
  if (dshPkgText !== null) {
    try {
      const pkg = JSON.parse(dshPkgText)
      dshVersion = typeof pkg.version === 'string' ? pkg.version : null
      log(`  ${pkg.name ?? '@deepseek-ai/dsh'}：${pkg.version ?? '（无 version 字段）'}`)
    } catch (error) {
      log(`  package.json 解析失败：${error.message}`)
    }
  }
  const shellPkgText = readText(path.join(asarDir, 'package.json'))
  if (shellPkgText !== null) {
    try {
      const pkg = JSON.parse(shellPkgText)
      log(`  桌面外壳：${pkg.name ?? '?'} ${pkg.version ?? '?'}`)
    } catch (error) {
      log(`  app.asar/package.json 解析失败：${error.message}`)
    }
  }

  // 2. 运行时：dsh-client-modules/src/client/system.ts
  section('2 · 运行时源码 dsh-client-modules/src/client/system.ts')
  const systemPath = path.join(nmDir, 'dsh-client-modules', 'src', 'client', 'system.ts')
  const systemText = readText(systemPath)
  let runtimeAsync = false
  let runtimeChunkRule = null
  let runtimeImportChunk = 0
  if (systemText !== null) {
    const asyncAssign = countMatches(systemText, /require\.async\s*=/)
    runtimeAsync = asyncAssign > 0
    runtimeChunkRule = /CLIENT_CHUNK\s*=\s*(\/.*?\/)\s*$/m.exec(systemText)?.[1] ?? null
    runtimeImportChunk = countMatches(systemText, /importChunk/)
    showHits('require.async', systemText, /require\.async/, 4)
    showHits('CLIENT_CHUNK（分片文件名规则）', systemText, /CLIENT_CHUNK\s*=/, 2)
    showHits('importChunk（分片装载实现）', systemText, /importChunk/, 4)
    log(`  判定：${runtimeAsync ? '有 require.async（异步分片可用）' : '没有 require.async（异步分片不可用）'}`)
  } else {
    log('  判定：源码读不到 → 无法离线确认本机是否支持异步分片')
  }

  // 3. 契约：manifest.ts
  section('3 · 类型契约 dsh-client-modules/src/client/manifest.ts')
  const manifestPath = path.join(nmDir, 'dsh-client-modules', 'src', 'client', 'manifest.ts')
  const manifestText = readText(manifestPath)
  let requireAsyncContract = false
  let chunkFieldContract = false
  if (manifestText !== null) {
    requireAsyncContract = countMatches(manifestText, /async\(specifier: string\): Promise<unknown>/) > 0
    chunkFieldContract = countMatches(manifestText, /chunk\?: string/) > 0
    showHits('ClientBundleRequire.async', manifestText, /interface ClientBundleRequire/, 1)
    showHits('async(specifier: string)', manifestText, /async\(specifier: string\): Promise<unknown>/, 2)
    showHits('注册带 chunk?: string', manifestText, /chunk\?: string/, 2)
    showHits('factory 拿到 require.async', manifestText, /factory: \(require: ClientBundleRequire\)/, 2)
    log(`  判定：require.async 契约 ${requireAsyncContract ? '有' : '无'}，chunk 注册字段 ${chunkFieldContract ? '有' : '无'}`)
  } else {
    log('  判定：源码读不到 → 无法离线确认契约')
  }

  // 4. 入口：dsh.client 清单类型
  section('4 · dsh.client 清单类型 dsh-package-manifest/src/types.ts')
  const typesPath = path.join(nmDir, 'dsh-package-manifest', 'src', 'types.ts')
  const typesText = readText(typesPath)
  let manifestHasEntry = null
  let manifestHasChunk = null
  let manifestFields = []
  if (typesText !== null) {
    showHits('client?: DshClientManifest', typesText, /client\?: DshClientManifest/, 1)
    const block = interfaceBlock(typesText, 'DshClientManifest')
    if (block === null) {
      log('  未找到 DshClientManifest 类型定义')
    } else {
      log(`  DshClientManifest（L${block.start} 起）字段：`)
      manifestFields = [...block.text.matchAll(/^\s{2,}([A-Za-z_$][\w$]*)\??:/gm)].map(item => item[1])
      for (const field of manifestFields) log(`    · ${field}`)
      manifestHasEntry = countMatches(block.text, /\bentry\s*\??:/) > 0
      manifestHasChunk = countMatches(block.text, /\bchunk\s*\??:/) > 0
      log(`  判定：entry 字段 ${manifestHasEntry ? '有' : '无'}，chunk 字段 ${manifestHasChunk ? '有' : '无'}`)
    }
  } else {
    log('  判定：类型源码读不到 → 无法离线确认入口字段')
  }

  // 5. 现成样本（本机真的在跑的两个包）
  section('5 · 现成样本：本机真在用的分片')
  probeSample('官方 @deepseek-ai/dsh-client-ui-sidebar-terminal', path.join(nmDir, 'dsh-client-ui-sidebar-terminal', 'lib', 'client.js'))
  const sidebarPkgText = readText(path.join(nmDir, 'dsh-client-ui-sidebar-terminal', 'package.json'))
  if (sidebarPkgText !== null) {
    try {
      const pkg = JSON.parse(sidebarPkgText)
      const files = Array.isArray(pkg.files) ? pkg.files : []
      log(`  package.json：files 白名单含 lib/client.*.js：${files.includes('lib/client.*.js') ? '是' : '否'}；dsh.client=${JSON.stringify(pkg.dsh?.client ?? null)}`)
    } catch (error) {
      log(`  package.json 解析失败：${error.message}`)
    }
  }
  const costMeterDir = path.join(profileDir, 'node_modules', 'dsh-cost-meter')
  probeSample('第三方 dsh-cost-meter', path.join(costMeterDir, 'lib', 'client.js'))
  const costMeterPkgText = readText(path.join(costMeterDir, 'package.json'))
  let costMeterCompat = null
  if (costMeterPkgText !== null) {
    try {
      const pkg = JSON.parse(costMeterPkgText)
      costMeterCompat = pkg.dsh?.compatibility?.dsh ?? pkg.engines?.dsh ?? null
      log(`  package.json：版本 ${pkg.version ?? '?'}，自报兼容 DSH ${costMeterCompat ?? '（未声明）'}`)
    } catch (error) {
      log(`  package.json 解析失败：${error.message}`)
    }
  }

  // 6. 本工程的安装形态（决定拆完要不要重装）
  section('6 · 本工程（dsh-limbs）安装形态')
  const limbsInstalled = path.join(profileDir, 'node_modules', 'dsh-limbs')
  let limbsInstallForm = '未找到'
  try {
    if (fs.existsSync(limbsInstalled)) {
      const stat = fs.lstatSync(limbsInstalled)
      if (stat.isSymbolicLink()) {
        let linkTarget = '?'
        try { linkTarget = fs.readlinkSync(limbsInstalled) } catch { linkTarget = '读不到' }
        limbsInstallForm = `符号链接 → ${linkTarget}（仓库里的 lib/ 改动即时可见）`
      } else {
        limbsInstallForm = '实体目录（仓库改动要重新安装/复制才生效）'
      }
      log(`  profile 内 dsh-limbs：${limbsInstallForm}`)
    } else {
      log(`  未找到：${limbsInstalled}`)
    }
  } catch (error) {
    log(`  读不到：${limbsInstalled}（${error.message}）`)
  }

  // 7. 版本下限（本机源码没有更早版本可对比）
  section('7 · 版本下限（require.async 最早出现在哪版）')
  log('  无法离线确认：本机只装了这一版 DSH 的源码，没有更早版本可对比，包内也没有 CHANGELOG。')
  if (costMeterCompat !== null) {
    log(`  弱证据（不算源码证据）：dsh-cost-meter 自报兼容 ${costMeterCompat}，并在 fallback 路径直接调 .async(...)，没做 typeof 探测 —— 作者认为这个区间内都有。`)
  }

  // 8. 结论
  const supported = runtimeAsync && requireAsyncContract && chunkFieldContract && systemText !== null
  const supportText = systemText === null
    ? '源码读不到（先按本文件头的 ELECTRON_RUN_AS_NODE 跑法重跑）'
    : (supported ? '是（源码确认：require.async + chunk 注册 + CLIENT_CHUNK 规则都在）' : '否（源码里缺 require.async 或 chunk 注册契约）')
  const ruleText = runtimeChunkRule ? runtimeChunkRule : `/${CHUNK_RULE_TEXT}/（源码读不到，按官方正则抄的兜底）`
  let riskText
  if (systemText === null) {
    riskText = '无法离线确认（源码没读到）；在没确认之前别拆。'
  } else if (runtimeAsync) {
    riskText = `本机 ${dshVersion ?? '当前版本'} 有 require.async，拆了在本机安全；更早版本有没有无法离线确认 —— 若旧版没有，注册时直接 TypeError，整个 client.js 不执行，客户端半边消失。所以拆之前必须做 typeof require.async === 'function' 特性探测，缺失时回退单文件。`
  } else {
    riskText = '本机源码里没有 require.async，拆了会让客户端半边消失，不能拆。'
  }

  section('结论（人话）')
  log(`· 本机 DSH 版本：${dshVersion ?? '读不到'}`)
  log(`· 是否支持异步分片：${supportText}`)
  log(`· 分片文件名规则：${ruleText}`)
  log('· 入口仍唯一：dsh.client 没有 entry/chunk 字段，同步 require 只认种子词与已注册包名。')
  if (manifestHasEntry !== null) log(`  （DshClientManifest 实际字段：${manifestFields.join('、') || '无'}；entry=${manifestHasEntry ? '有' : '无'}，chunk=${manifestHasChunk ? '有' : '无'}）`)
  log('· 拆 client.js 的前置条件：')
  log('  1) package.json 的 files 白名单加 lib/client.*.js（否则发布包里没有片）')
  log('  2) 片文件用 window.__ModuleLoader__.load({ id: \'dsh-limbs\', chunk: \'client.<名>.js\', factory }) 注册')
  log('  3) 片与 client.js 同目录，用 require.async(\'./client.<名>.js\') 取（分片 URL 从 combo 批次 URL 推导，正常发布都带批次；单资源 URL 下会抛错）')
  log('  4) 先做特性探测 typeof require.async === \'function\'，缺失时整体回退单文件')
  log(`· 风险判断：${riskText}`)
  log(`· 本工程安装形态：${limbsInstallForm}`)
  return 0
}

try {
  process.exitCode = main()
} catch (error) {
  // 兜底：任何意外都只报告，不非零退出。
  log(`探测过程出错（不中断，退出码仍为 0）：${error && error.message ? error.message : String(error)}`)
  process.exitCode = 0
}
