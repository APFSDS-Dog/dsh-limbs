/**
 * run-all.mjs —— 一条命令跑完全部离线测试（供 `npm test` 与 CI 用）
 *
 * 为什么要有它：测试清单原来手敲在 README §开发 里，已经漏过一套
 * （template-check-stub-test.mjs）。清单靠人记必然漂移，改成扫目录。
 *
 * 约定：
 *   - 扫本目录下所有 `*-test.mjs`，逐个用**同一个 node**（process.execPath）跑。
 *   - 子进程 `stdio: 'inherit'`，不 pipe —— 沙箱下 pipe 捕获会 EPERM；
 *     成败只看 `status`。
 *   - `.dev/review-home-smoke.mjs` 默认跳过：它要走本机真实 DSH_HOME 并真写目录，
 *     本机可跑、CI 不能跑，所以默认关，`--include-smoke` 才带上。
 *
 * 用法：
 *   node .dev/run-all.mjs                  # 跑全部离线测试
 *   node .dev/run-all.mjs --only state     # 只跑文件名含 "state" 的
 *   node .dev/run-all.mjs --include-smoke  # 连真机冒烟一起跑（只在本机用）
 *
 * 退出码：0 = 全绿，1 = 有失败（或用法错误）。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..')

// 只有一个测试文件不许进 CI：它要求本机真实 DSH_HOME，会写真实目录。
const SMOKE = 'review-home-smoke.mjs'

const USAGE = '用法：node .dev/run-all.mjs [--only <文件名子串>] [--include-smoke]'

const argv = process.argv.slice(2)
let includeSmoke = false
let only = null
let usageError = false

for (let i = 0; i < argv.length; i++) {
  const arg = argv[i]
  if (arg === '--include-smoke') {
    includeSmoke = true
  } else if (arg === '--only') {
    only = argv[i + 1]
    i++
    if (!only) {
      console.error('--only 缺参数（要一个文件名子串）')
      console.error(USAGE)
      usageError = true
    }
  } else if (arg === '--help' || arg === '-h') {
    console.log(USAGE)
    process.exit(0)
  } else {
    console.error(`未知参数：${arg}`)
    console.error(USAGE)
    process.exit(2)
  }
}

if (usageError) {
  process.exit(2)
}

// ── 收集要跑的套 ──────────────────────────────────────────────────────
// 主名单：所有 *-test.mjs；冒烟脚本名字不匹配这个模式，单独补进来（默认跳过）。
const suites = readdirSync(here)
  .filter((name) => name.endsWith('-test.mjs'))
  .sort()

if (existsSync(join(here, SMOKE))) {
  suites.push(SMOKE)
}

const selected = only ? suites.filter((name) => name.includes(only)) : suites

if (selected.length === 0) {
  console.error(only ? `没有文件名含 "${only}" 的测试套` : '没有找到任何测试套')
  process.exitCode = 1
  process.exit()
}

const runnable = []
const skipped = []
for (const name of selected) {
  if (name === SMOKE && !includeSmoke) {
    skipped.push(name)
  } else {
    runnable.push(name)
  }
}

// ── 逐个跑 ────────────────────────────────────────────────────────────
console.log(`离线测试：${runnable.length} 套 · node ${process.version}`)
console.log(`node: ${process.execPath}`)
console.log('')

const failed = []
let passedCount = 0

for (const name of runnable) {
  const script = join(here, name)
  // stdio: 'inherit' 是关键：pipe 子进程输出在受限沙箱里会 EPERM。
  const result = spawnSync(process.execPath, [script], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: process.env,
  })

  const code = result.status === null ? 1 : result.status
  const ok = code === 0
  if (ok) {
    passedCount += 1
  } else {
    failed.push(name)
  }

  const detail = result.status === null
    ? `exit ${code} · signal ${result.signal}`
    : `exit ${code}`
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} (${detail})`)
  console.log('')
}

for (const name of skipped) {
  console.log(`SKIP ${name} (默认跳过：要真实 DSH_HOME，加 --include-smoke 才跑)`)
}

// ── 汇总 ──────────────────────────────────────────────────────────────
console.log('────────────────────────────────────────────────────')
console.log(`${passedCount} passed, ${failed.length} failed`)

if (failed.length > 0) {
  console.log('')
  console.log('失败名单：')
  for (const name of failed) {
    console.log(`  - ${name}`)
  }
  process.exitCode = 1
}
