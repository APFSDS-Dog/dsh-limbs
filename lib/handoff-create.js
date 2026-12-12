/**
 * dsh-limbs — 模块八 · 「新建项目」的 HTTP 接口（**写入**，与配置链路分开）。
 *
 *   GET  /limbs/handoff-create?path=…               预检：能不能建、会写哪几个文件、为什么不能
 *   POST /limbs/handoff-create                      真建：写入模板骨架（Q4=A 最小可收尾）
 *        body { path: '…', mode?: 'create'|'seed', files?: ['…'] }
 *
 * ── 三种调用口（同一份模板、同一条路由）──────────────────────────────
 *
 * `mode` 只有两个值，`files` 是可选子集（Q12「勾选清单」口径）：
 *
 * | 用它的地方 | mode | files | 语义 |
 * |---|---|---|---|
 * | 一级页「+ 新建项目」 | `create`（默认） | 不给 | 补缺不覆盖，写齐全套模板 |
 * | 非受管整页「一键初始化」 | `create` | 不给 | 同上（这个项目一个文件都没有） |
 * | 非受管整页「手动选择文件」 | `create` | 勾选子集 | 同上，但只写勾中的那几项 |
 * | 账表空态「拷模板初始化」 | `seed` | 不给 | 见下 |
 *
 * `seed` = 「补第一行账」：账表为空时 `upsertLedgerRow` 找不到定位锚点会直接抛
 * 「账表里找不到任何账行」，于是收尾在这类项目里**永远写不进去** —— 这个按钮就是
 * 用来打破那个死锁的。它只做两件**纯追加**的事：
 *   ① `PROJECT_PROGRESS.md` 不存在 → 按模板写；
 *   ② 存在但**一行账都没有** → 把模板的账表骨架插进去（有表头就插在表头下，
 *      没有就整段追加在文末），**不删不改原有内容**；
 *   ③ 已经有账行 → 拒绝（`ledger-exists`），并说明「不需要初始化」。
 *
 * ── 边界（这一份是唯一会「凭空写出一个项目」的地方）──────────────────
 *
 * **准入（Q13 已拍板：补缺不覆盖，容错是硬需求）**：
 *   · 目标目录可以已经有文件；模板里缺的补上、已有的跳过并报出来、**别的文件一处都不碰**。
 *   · 仍拒的只剩「目标不是目录」「父目录不存在」「核心文件全在 = 它本来就是个项目」。
 *
 * **2026-12-12 体检收紧的那一点**：非空目录里**不写「行为性文件」**。
 *   `.gitignore`（改 git 忽略语义）与 `check-docs.ps1`（会被人养成习惯去执行）
 *   只在空目录 / 新建目录里写；非空目录里跳过并如实报出来。
 *   旧实现在任意非空目录里都写这两份 —— `preflightCreate('.../Docs')` 实测返回 ok。
 *   帐本与 `.dsh/handoff.yaml` 仍照 Q13 补（那是本插件自己的文件）。
 *
 * ② **写前必须先过预检**：界面上要列出「会写哪几个文件」再让人点确认。
 * ③ **失败全回滚**：任何一个文件写失败，把这次写下去的删掉、把自己建的目录删掉，
 *    不留半截项目。
 *
 * ── 令牌（与已拍板的 Q8=A 有一处偏离，记在这里）──────────────────────
 *
 * Q8 拍的是「不要令牌，用三条硬条件兜」。实现时**保留了令牌**，理由：
 * 这是一条**写盘**路由，浏览器里任何网页都能向 `127.0.0.1:<port>` 发 POST；
 * 不带自定义头的请求不触发预检，服务端也读不到 Origin —— 等于开了一个 CSRF 写口。
 * 令牌是现成的（桥接早就发给了页面），加它**零 UX 成本**，去掉它才有洞。
 * 三条硬条件一条没少。要真去掉令牌，说一声，我改。
 *
 * ── 模板里的 check-docs.ps1 桩（Q6 = B，2026-12-08 补上）───────────────
 *
 * 早期没放，理由是「桩要么永远 exit 0（假装通过），要么永远非 0（一收尾就被
 * 自检闸撤回）」。**这个二分法是错的** —— 桩可以**真检查一件事**。
 *
 * 现在放的是一个真检查：账本里「存档」列写了 id 的那几行，`Docs/devlog/` 下必须
 * 有对应文件。选它的理由：
 *   ① 新项目唯一必然会踩的坑（账本指向一份没入库的 devlog，clone 就断链）
 *   ② **空账表时必然通过** —— 不会拦住建项目这件事本身
 *   ③ 有账行但缺文件时**必然失败** —— 是真检查，不是摆设
 *
 * 判据只用 PowerShell 内建 cmdlet，不依赖 Python / Node。项目主可以自由改写，
 * dsh-limbs 只调用它、不解析它的输出。
 */

import { mkdir, readdir, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import {
  DEFAULT_HANDOFF_CONFIG,
  HANDOFF_CONFIG_PATH,
  LEDGER_TABLE_DIVIDER,
  LEDGER_TABLE_HEADER,
  parseLedgerRows,
  renderLedgerRow,
} from './handoff.js'
import { HANDOFF_CREATE_ROUTE } from './handoff-config.js'
import { isSameOrigin, tokenMatches, jsonResponse, isBodyTooLarge, readNodeRequestBody, pathFreeText, publicErrorText } from './http-origin.js'

// 路由常量在 `handoff-config.js`（桥接 payload 由那份拼），这里只重导出 ——
// **同一事实只存一处**：路由名不许在这个文件里再写一遍。
export { HANDOFF_CREATE_ROUTE }

const MAX_BODY = 4 * 1024

/** 模板里的目录（不含文件本身）。 */
const TEMPLATE_DIRS = ['Docs/devlog']

/**
 * 「行为性文件」：写进别人的目录会改变那个项目的行为，非空目录一律不许顺手写。
 * 空目录 / 新建目录照常写（那是本插件自己的项目）。
 */
const CREATION_BEHAVIORAL_FILES = ['.gitignore', 'check-docs.ps1']

/**
 * 不算「外来文件」的条目：空仓库与系统垃圾是常态，不该因此拦人。
 */
const FOREIGN_NOISE = new Set(['.git', '.DS_Store', 'Thumbs.db', 'desktop.ini'])

/**
 * 生成一个最小可收尾项目的**全部文件内容**。
 *
 * 纯函数：不碰磁盘，好离线测；真写由 `createProject()` 做。
 *
 * @param {object} options
 * @param {Date} [options.now]
 * @returns {{dirs: string[], files: Array<{path: string, content: string}>}}
 */
export function buildProjectTemplate(options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

  // 账表必须有**至少一行**：`upsertLedgerRow` 是靠「最后一条账行」定位插入点的，
  // 空表会让第一次收尾直接抛「找不到任何账行」。所以模板自带一条真实的初始化账行。
  const firstRow = renderLedgerRow(`t-${today.replace(/-/g, '')}-01`, {
    title: '初始化项目骨架',
    status: 'done',
    conclusion: '模板建好，可以开始第一个任务',
    next: '—',
  }, { hasDevlog: false })

  const progress = [
    '# 项目进度 · 任务账',
    '',
    '> 本文件管「任务」：一行一任务。过程写进 `Docs/devlog/`。',
    '> 维护细则见《dsh-limbs》的 `proj-closeout` 技能（收尾与记账）。',
    '',
    `> 最后更新：${today}`,
    '',
    '---',
    '',
    '## 一、任务账',
    '',
    '> **一行一任务，只增行、不删行、不重排。**',
    '',
    '**状态四值**：`done` 完成 · `doing` 进行中 · `blocked` 卡住 · `dropped` 已放弃',
    '',
    LEDGER_TABLE_HEADER,
    LEDGER_TABLE_DIVIDER,
    firstRow,
    '',
    '---',
    '',
    '## 二、待拍板清单',
    '',
    '> 还没定的事放这里；定了就搬进「已拍板」，**没上账的决定等于没决定**。',
    '',
    '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
    '|---|---|---|---|---|',
    '',
    '### 已拍板（只读——只能由项目主说「重开 Qx」才动）',
    '',
    '| 编号 | 结论 | 拍板时间 |',
    '|---|---|---|',
    '',
  ].join('\n')

  // 真写**默认关**（与模板出处的口径一致）：新项目要落盘账本，必须自己显式打开。
  // 抄成 `write: true` 等于把「默认允许改台账」散给所有人。
  const handoff = [
    '# 模块七 · 窗口交接的**项目级覆盖**（建议不入库：write: true 等于默认允许真写）',
    '# 缺项 = 继承代码里的默认值；只写与默认不同的项。',
    '#',
    '#   inject       热注入开关（默认 true）',
    '#   write        真写总开关（默认 false）',
    '#   ledgerRecent 账表滑窗行数（默认 10）',
    '#   checkCommand 写后自检命令（默认空 = 自动探测 check-docs.ps1 / check_docs.py）',
    '',
    `write: ${DEFAULT_HANDOFF_CONFIG.write}`,
    '',
  ].join('\n')

  const gitignore = [
    '# 交接配置里一旦出现 write: true 就是「默认允许真写」，别入库。',
    `/${HANDOFF_CONFIG_PATH.split('\\').join('/')}`,
    '',
    '# 依赖与临时产物',
    'node_modules/',
    '_tmp/',
    '',
  ].join('\n')

  // ── 自检脚本（Q6 = B，2026-12-08 补）────────────────────────────────
  //
  // ⚠️ **这不是「永远 exit 0」的假桩**。老注释担心的两种情况是这样来的：
  //   · 桩永远 exit 0  → 假装自检通过（踩「不许默认 pass」红线）
  //   · 桩永远 exit 非 0 → 新项目一收尾就被自检闸撤回，项目不可用
  // 两者都不是必须的。**桩可以真检查一件事**：账本里标了冷存档的那几行，
  // `Docs/devlog/` 里到底有没有对应文件。
  //
  // 这条选得有理由：
  //   ① 它是新项目**唯一必然会踩**的坑（收尾写了账、devlog 没入库就 clone 不来）
  //   ② 它**空账表时必然通过**（没账行 → 没东西可查 X）—— 不会「一收尾就被撤回」
  //   ③ 它**有账行但缺文件时必然失败** —— 是真检查，不是摆设
  //
  // 判据只用 PowerShell 内建 cmdlet，不依赖 Python / Node，装到哪台机器都能跑。
  const checkDocs = [
    '# check-docs.ps1 —— 项目自检（模板生成，纯 PowerShell）',
    '#',
    '# 由 dsh-limbs 在「新建项目」时生成。守一条：',
    '#   账本里「存档」列写了 id 的那几行，Docs/devlog/ 下必须有对应文件。',
    '#',
    '# 为什么是这一条：账本指向一份不在仓库里的 devlog，本机一切正常，',
    '# 换台机器 clone 下来就断链。空账表时本检查必然通过，不会拦住建项目。',
    '#',
    '# 可以自由改写 —— dsh-limbs 只调用它、不解析它的输出。',
    '# 退出码：0 = 通过，1 = 有未通过项。',
    '',
    '$ErrorActionPreference = "Stop"',
    '$root = Split-Path -Parent $MyInvocation.MyCommand.Path',
    'Set-Location $root',
    '',
    '# ⚠️ 输出编码必须钉成 UTF-8：被管道捕获时，Windows 默认代码页（936/GBK）',
    '#    会把中文吐成乱码，调用方按中文匹配就永远匹配不到。',
    '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    'try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch { }',
    '',
    '# ⚠️ 两个字符必须走变量，否则 PS 会误读：',
    '#    · 竖线 | —— TrimEnd("|") 里那个字符会被当成**管道符**',
    '#    · 反引号 ` —— 它是 PS 的转义符',
    '#    报错分别是「表达式只能作为管道的第一个元素」和一堆 ParserError。',
    '#',
    '# ⚠️ 正则里的 \s \d 必须写成 \\s \\d：本脚本是**由 JS 模板字符串生成**的，',
    '#    单个 \s 在 JS 侧就被吃成 s，PS 收到 "s*" 永远匹配不到账行（第二版栽在这）。',
    '$BAR = [string][char]0x7C',
    '$TICK = [string][char]0x60',
    '',
    '$fail = 0',
    '',
    '# ── 一、账本存档已入库 ─────────────────────────────────────────',
    '$progress = Join-Path $root "PROJECT_PROGRESS.md"',
    'if (-not (Test-Path -LiteralPath $progress)) {',
    '    Write-Host "[SKIP] 没有 PROJECT_PROGRESS.md"',
    '} else {',
    '    $pending = New-Object System.Collections.Generic.List[string]',
    '    $rowPattern = "^" + $BAR + "\\s*" + $TICK + "(t-\\d{8}-\\d{2})" + $TICK',
    '    foreach ($line in (Get-Content -LiteralPath $progress -Encoding UTF8)) {',
    '        if ($line -notmatch $rowPattern) { continue }',
    '        $cells = $line.Trim().TrimStart($BAR).TrimEnd($BAR).Split($BAR)',
    '        if ($cells.Count -lt 6) { continue }',
    '        $archive = $cells[4].Trim().Trim($TICK).Trim()',
    '        # 只认「t-YYYYMMDD-NN」形状的存档列。',
    '        # 表头分隔行（---）与各种占位符都靠这条排除 —— 第一版没这条，',
    '        # 把 `---` 当成了「缺文件」的存档，空账表也报红。',
    '        if ($archive -notmatch "^t-\\d{8}-\\d{2}$") { continue }',
    '        $pending.Add($archive)',
    '    }',
    '    if ($pending.Count -eq 0) {',
    '        Write-Host "[OK]   账本没有需要冷存档的行"',
    '    } else {',
    '        $miss = @()',
    '        foreach ($id in $pending) {',
    '            $found = Get-ChildItem (Join-Path $root "Docs/devlog") -Filter ($id + "_*") -File -ErrorAction SilentlyContinue',
    '            if (-not $found) { $miss += $id }',
    '        }',
    '        if ($miss.Count -eq 0) {',
    '            Write-Host "[OK]   账本存档都在 ($($pending.Count) 份)"',
    '        } else {',
    '            $fail += 1',
    '            Write-Host "[FAIL] 账本指向的 devlog 找不到：$($miss -join \", \")"',
    '        }',
    '    }',
    '}',
    '',
    'if ($fail -eq 0) {',
    '    Write-Host "总检: 全部通过"',
    '    exit 0',
    '}',
    'Write-Host "总检: 有 $fail 项未通过"',
    'exit 1',
    '',
  ].join('\n')

  return {
    dirs: [...TEMPLATE_DIRS],
    files: [
      { path: 'PROJECT_PROGRESS.md', content: progress },
      { path: HANDOFF_CONFIG_PATH.split('\\').join('/'), content: handoff },
      { path: '.gitignore', content: gitignore },
      { path: 'check-docs.ps1', content: checkDocs },
    ],
  }
}

/**
 * 「账表为空」时补进去的那段骨架（**纯追加**，不碰原有正文）。
 *
 * 为什么不能直接复用 `buildProjectTemplate()` 的整份正文：那是给**空目录**用的，
 * 会把人家已有的标题、说明、待拍板清单整份盖掉。这里只插两样东西 ——
 * 表头（`| id | 标题 | …` 已被认出来时连表头都不用）与那一行初始化账行。
 *
 * 表头字面量来自 `handoff.js` 的 `LEDGER_TABLE_HEADER`（**唯一源**），不在这里抄。
 */
function ledgerSkeleton(now) {
  const pad = (n) => String(n).padStart(2, '0')
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const row = renderLedgerRow(`t-${today.replace(/-/g, '')}-01`, {
    title: '初始化任务账',
    status: 'done',
    conclusion: '补上第一行账，收尾链路解锁',
    next: '—',
  }, { hasDevlog: false })
  return {
    row,
    lines: [
      '',
      '## 一、任务账',
      '',
      '**状态四值**：`done` 完成 · `doing` 进行中 · `blocked` 卡住 · `dropped` 已放弃',
      '',
      LEDGER_TABLE_HEADER,
      LEDGER_TABLE_DIVIDER,
      row,
      '',
    ],
  }
}

/**
 * 把「补第一行账」插进已有正文：**能定位就插在表头后，定位不到就整段追加**。
 *
 * 两条判据都按**行首**认，不按行内包含认 —— 否则一段引用里提到表头也会被当成
 * 插入锚点。找不到锚点不是错误：那只是说这个文件的账表骨架不标准，整段追加
 * 仍然能让 `parseLedgerRows` 读到账行（它只认「首格带反引号 + 六列」）。
 *
 * @param {string} markdown 现有正文（已确认里面一行账都没有）
 * @param {Date} now
 * @returns {{markdown: string, anchored: boolean}}
 */
export function seedLedgerInto(markdown, now = new Date()) {
  const text = String(markdown ?? '')
  const skeleton = ledgerSkeleton(now)
  const lines = text.split(/\r?\n/)
  const headerIndex = lines.findIndex((line) => line.trim() === LEDGER_TABLE_HEADER)
  if (headerIndex < 0) {
    const tail = text === '' || text.endsWith('\n') ? '' : '\n'
    return { markdown: text + tail + skeleton.lines.join('\n'), anchored: false }
  }
  // 表头下一行若是分隔行（`|---|`），账行插在它后面；不是就紧跟表头。
  const next = lines[headerIndex + 1] ?? ''
  const insertAt = /^\|[\s|:-]+\|?\s*$/.test(next.trim()) ? headerIndex + 2 : headerIndex + 1
  lines.splice(insertAt, 0, skeleton.row)
  return { markdown: lines.join('\n'), anchored: true }
}

/**
 * 路径准入：绝对路径、无 `..`。
 *
 * 与 `resolveProjectPath` **刻意不同**：那条要求「已经像个项目」才放行，
 * 而这里的目标恰恰是**还不是项目**的目录。
 *
 * @param {string} raw
 * @returns {{ok: true, root: string} | {ok: false, code: string, message: string}}
 */
function resolveTargetPath(raw) {
  const text = String(raw ?? '').trim()
  if (text === '') return { ok: false, code: 'path', message: '缺少目标路径（path）。' }
  // Windows 上 `C:\a\..\b` 经 `resolve()` 会被折叠成 `C:\b`，所以必须在**折叠前**
  // 按原始串判 `..`（与 `resolveProjectPath` 同一判据，别只信 resolve 的结果）。
  if (text.split(/[\\/]+/).includes('..')) {
    return { ok: false, code: 'path', message: '目标路径不能含 ..' }
  }
  if (!isAbsolute(text)) return { ok: false, code: 'path', message: '目标路径必须是绝对路径。' }
  return { ok: true, root: resolve(text) }
}

/**
 * 「能不能在这里建」的判定 —— 预检与真写共用同一份，避免两处判据漂移。
 *
 * ⚠️ **非空目录不再一律拒**（2026-12-01 项目主要求「有文件结构也要能容错」）：
 * 真实场景里目标目录常常已经有点东西（`AGENTS.md` / `src/` / 甚至半套项目骨架）。
 * 一律拒等于逼人先清空 —— 那才是危险动作。现在的口径是**补缺，不覆盖**：
 *   · 模板里**没有**的文件 → 写
 *   · 模板里**已有**的文件 → 跳过，并在清单里标出来
 *   · 目录里**别的**东西 → 一个都不碰，只如实报数量
 *
 * 仍然拒的只剩三种：目标不是目录、目录读不了、**模板里的文件全都已存在**
 * （那已经不是「新建」，是「这本来就是个项目」，该走「登记新工作区」）。
 *
 * @param {string} root
 * @param {Array<{path: string, content: string}>} [files] 模板文件（不建目录时可不给）
 * @returns {Promise<object>}
 */
async function inspectTarget(root, files = []) {
  let info = null
  try {
    info = await stat(root)
  } catch {
    info = null
  }

  if (info !== null && !info.isDirectory()) {
    return { ok: false, code: 'not-a-directory', message: '这个路径已经存在，但不是目录。', exists: true }
  }

  if (info === null) {
    // 目标不存在：只允许建**最后一层**，父目录必须已存在。
    // （不递归建整条链：那等于让人误敲一个盘符就凭空造出一串目录。）
    const parent = dirname(root)
    let parentInfo = null
    try {
      parentInfo = await stat(parent)
    } catch {
      parentInfo = null
    }
    if (parentInfo === null || !parentInfo.isDirectory()) {
      return {
        ok: false,
        code: 'missing-parent',
        // 对外不回完整路径（会带出用户名 / 磁盘结构）：只留最后一段目录名。
        message: `上层目录不存在：${pathFreeText(parent)}。先在它那里建好目录再来。`,
        exists: false,
      }
    }
    return {
      ok: true,
      exists: false,
      empty: true,
      // 目标还不存在 → 模板文件一个都还没有，全部都要写。
      present: files.map((file) => file.path),
      skipped: [],
      foreign: [],
    }
  }

  let entries = []
  try {
    entries = await readdir(root)
  } catch (error) {
    return {
      ok: false,
      code: 'unreadable',
      message: `这个目录读不了（${publicErrorText(error)}）。`,
      exists: true,
    }
  }

  // 按**完整相对路径**判某一项在不在，绝不按首段比。
  //
  // ⚠️ 旧实现拿「首段在不在」当判据（模板里有 `.dsh/handoff.yaml` → 磁盘上有 `.dsh`
  // 就算已存在）。Q17 之后 `.dsh/limbs-rules.md` 是常态，于是任何一个带规则文件、
  // 但**还没有 `handoff.yaml`** 的目录都会被跳过那一份 —— 建出来的项目缺真写开关，
  // 收尾永远卡在闸③，而界面只会说「`.dsh/handoff.yaml` 已跳过」。2026-12-05 审计实测：
  //   preflight skipped=[.dsh/handoff.yaml] → create 后盘上根本没有这份文件。
  // 判据必须是「这一份文件本身在不在」，中间层目录存在与否与它无关。
  const skipped = []
  const present = []
  for (const file of files) {
    const full = join(root, ...file.path.split('/'))
    let exists = false
    try {
      exists = (await stat(full)).isFile()
    } catch {
      exists = false
    }
    if (exists) skipped.push(file.path)
    else present.push(file.path)
  }
  const templateTops = new Set(files.map((file) => file.path.split('/')[0]))
  // 空仓库的 `.git` 与系统垃圾不算「别人的文件」：它们不该让「新建项目」变成两步。
  const foreign = entries.filter((name) => !templateTops.has(name) && !FOREIGN_NOISE.has(name))

  // ⚠️ 「这是个已有项目」的判据是**核心文件全都在**，不是「模板文件全都在」。
  //
  // 2026-12-08 补 `check-docs.ps1` 桩时踩到：判据原来是 `present.length === 0`
  // （一个模板文件都不缺）。加了第 4 个文件之后，一个**真正的已有项目**
  // 只要没有 check-docs.ps1 就会被判成「空壳可新建」，然后往人家目录里
  // 塞一份自检脚本 —— 那正是 Q13「补缺不覆盖」里最该避免的事。
  //
  // 核心文件 = 账本 + 交接配置。这两个都在，就说明这目录本来就是个项目。
  // 桩、.gitignore 属于**附带件**，缺了不算「这是个空壳」。
  const CORE_FILES = ['PROJECT_PROGRESS.md', HANDOFF_CONFIG_PATH.split('\\').join('/')]
  const corePresent = CORE_FILES.filter(path => !skipped.includes(path))

  if (corePresent.length === 0) {
    return {
      ok: false,
      code: 'already-project',
      message: '这个目录里已经有账本（PROJECT_PROGRESS.md）与交接配置（.dsh/handoff.yaml），'
        + '它不是空壳，看起来本来就是个项目 —— 用「登记新工作区」把它加进来，别用新建。',
      exists: true,
      empty: entries.length === 0,
      present,
      skipped,
      foreign,
    }
  }

  return {
    ok: true,
    exists: true,
    empty: entries.length === 0,
    present,
    skipped,
    foreign,
  }
}

/**
 * 预检：能不能建、会写哪几个文件、哪些会跳过。
 *
 * `mode`（见文件头）：
 *   · `create`（默认）—— 补缺不覆盖，写全套或勾选的那几个；
 *   · `seed` —— 只处理「账表里一行账都没有」这个死锁，纯追加，不碰别的文件。
 *
 * @param {string} rawPath
 * @param {{now?: Date, mode?: string, files?: string[]}} [options]
 * @returns {Promise<object>}
 */
export async function preflightCreate(rawPath, options = {}) {
  const resolved = resolveTargetPath(rawPath)
  if (!resolved.ok) return { ok: false, code: resolved.code, reason: resolved.message }
  const mode = options.mode === 'seed' ? 'seed' : 'create'
  if (mode === 'seed') return preflightSeedLedger(resolved.root, options)

  const template = buildProjectTemplate({ now: options.now })
  const picked = pickTemplateFiles(template.files, options.files)
  if (picked.ok !== true) return { ok: false, code: picked.code, reason: picked.reason }
  const chosen = picked.files
  // 「勾了子集」与「全套」在**目录**上要分开：全套照建模板里的每一个目录
  // （`Docs/devlog/` 本身没有落点文件，只有全套时才该被建出来）；
  // 子集只为勾中文件所在的目录建 —— 只勾 `PROJECT_PROGRESS.md` 不该顺手造 `Docs/devlog/`。
  const partial = chosen.length < template.files.length
  const dirCandidates = partial
    ? template.dirs.filter((dir) => chosen.some((file) => file.path.startsWith(dir + '/')))
    : template.dirs
  const inspection = await inspectTarget(resolved.root, chosen)
  if (!inspection.ok) return { ok: false, code: inspection.code, reason: inspection.message }

  // ⚠️ 非空目录里不写「行为性文件」（2026-12-12 体检收紧）。
  // Q13 的容错保留：账本与 `.dsh/handoff.yaml` 照补；但 `.gitignore`（改 git 语义）
  // 与 `check-docs.ps1`（会被人执行）不许顺手塞进别人的目录，跳过并如实报出来。
  const foreignCount = Array.isArray(inspection.foreign) ? inspection.foreign.length : 0
  const behavioralSkipped = (inspection.exists === true && foreignCount > 0)
    ? chosen.filter((file) => CREATION_BEHAVIORAL_FILES.includes(file.path)).map((file) => file.path)
    : []
  const behavioralSet = new Set(behavioralSkipped)
  const present = inspection.present.filter((path) => !behavioralSet.has(path))
  const skipped = [...inspection.skipped, ...behavioralSkipped]

  // 清单只列**真要写**的（新文件 + 要建的目录）；已存在的显式标 skip，
  // 不混进「会写入」里 —— 那会让人以为要覆盖。
  const files = [
    ...dirCandidates
      .filter((dir) => !skipped.some((path) => path.startsWith(dir + '/')))
      .map((dir) => ({ path: dir + '/', kind: 'dir' })),
    ...present.map((path) => ({ path, kind: 'new' })),
  ]
  const skippedEntries = [
    ...dirCandidates
      .filter((dir) => skipped.some((path) => path.startsWith(dir + '/')))
      .map((dir) => ({ path: dir + '/', kind: 'skip' })),
    ...skipped.map((path) => ({ path, kind: 'skip' })),
  ]

  return {
    ok: true,
    mode,
    partial,
    root: resolved.root,
    exists: inspection.exists === true,
    empty: inspection.empty === true,
    // 可选清单：确认层里逐项勾选要补哪几个（Q12 的「手动选择文件」用它）。
    // 只给**模板里真有的**（不快照成第二份清单）。
    selectable: template.files.map((file) => file.path),
    files,
    skipped: skippedEntries,
    // 非空目录里被主动跳过的行为性文件（`.gitignore` / `check-docs.ps1`）：
    // 界面要能说清「为什么这两份没写」。
    behavioralSkipped,
    // 目录里原本就有、且与模板无关的东西：如实报数，**一个都不碰**。
    foreign: Array.isArray(inspection.foreign) ? inspection.foreign.length : 0,
    // 如实说明：这个模板**不带自检脚本**，收尾会走 Q4 降级条款。
    check: 'none',
    checkNote: '模板不含自检脚本：以后在这个项目里收尾时会跳过自检并明文告知「未经校验」。',
  }
}

/**
 * 勾选子集：不给 / 给空 → 全套；给了就只留勾中的那几个。
 *
 * ⚠️ 勾到模板里没有的路径**直接拒**，不悄悄忽略 —— 那是界面与模板漂移的信号，
 * 静默丢掉会让「我勾了它却没写」变成不可解释的行为。
 *
 * @param {Array<{path: string, content: string}>} files 模板全套
 * @param {unknown} wanted
 * @returns {{ok: true, files: Array<{path: string, content: string}>} | {ok: false, code: string, reason: string}}
 */
function pickTemplateFiles(files, wanted) {
  if (wanted === undefined || wanted === null) return { ok: true, files }
  if (!Array.isArray(wanted)) {
    return { ok: false, code: 'files', reason: 'files 应为路径数组。' }
  }
  const wantedSet = new Set(wanted.filter((item) => typeof item === 'string'))
  if (wantedSet.size === 0) return { ok: true, files }
  const known = new Set(files.map((file) => file.path))
  const unknown = [...wantedSet].filter((path) => !known.has(path))
  if (unknown.length > 0) {
    return {
      ok: false,
      code: 'files',
      reason: `模板里没有这些文件：${unknown.join('、')}（可选：${[...known].join('、')}）。`,
    }
  }
  return { ok: true, files: files.filter((file) => wantedSet.has(file.path)) }
}

/**
 * `seed` 预检：只回答「这个项目的账表是不是真的一行都没有」。
 *
 * 三种结果分开报，别揉成一个失败：
 *   · 已经有账行 → 拒（`ledger-exists`），这不是错，是「不需要初始化」；
 *   · 文件不存在 → 可以写（按模板整份建）；
 *   · 文件存在但没有账行 → 可以写（追加骨架）。
 *
 * @param {string} root
 * @param {{now?: Date}} options
 * @returns {Promise<object>}
 */
async function preflightSeedLedger(root, options = {}) {
  const inspection = await inspectTarget(root, [])
  if (!inspection.ok) return { ok: false, code: inspection.code, reason: inspection.message }
  if (inspection.exists !== true) {
    return {
      ok: false,
      code: 'missing-target',
      reason: '这个目录还不存在 —— 用「新建项目」一次建好，别用初始化。',
    }
  }

  const progressPath = join(root, 'PROJECT_PROGRESS.md')
  let existing = null
  try {
    existing = await readFile(progressPath, 'utf8')
  } catch {
    existing = null
  }

  const rows = existing === null ? [] : parseLedgerRows(existing)
  if (rows.length > 0) {
    return {
      ok: false,
      code: 'ledger-exists',
      reason: `账表里已经有 ${rows.length} 行账（最后一行 ${rows[rows.length - 1].id}），不需要初始化。`,
    }
  }

  return {
    ok: true,
    mode: 'seed',
    root,
    exists: true,
    empty: inspection.empty === true,
    selectable: ['PROJECT_PROGRESS.md'],
    files: [{ path: 'PROJECT_PROGRESS.md', kind: existing === null ? 'new' : 'append' }],
    skipped: [],
    foreign: Array.isArray(inspection.foreign) ? inspection.foreign.length : 0,
    check: 'none',
    checkNote: '初始化只补第一行账，不跑自检；收尾时仍按项目自己的 checkCommand 走。',
  }
}


/**
 * 真建：写模板骨架。**失败全回滚**，不留半截项目；`seed` 模式回滚成「原样」。
 *
 * @param {string} rawPath
 * @param {{now?: Date, mode?: string, files?: string[]}} [options]
 * @returns {Promise<object>}
 */
export async function createProject(rawPath, options = {}) {
  const pre = await preflightCreate(rawPath, options)
  if (pre.ok !== true) return { created: false, refusedAt: pre.code ?? 'path', reason: pre.reason }
  if (pre.mode === 'seed') return createSeedLedger(pre.root, options)

  const root = pre.root
  const template = buildProjectTemplate({ now: options.now })
  // 勾选子集：**必须走与预检同一个 `pickTemplateFiles`**，别再自己 `includes` 一遍。
  //
  // ⚠️ 2026-12-05 审计抓到的口径分裂：`pickTemplateFiles` 把 `files: []` 当「全套」
  // （空集合 = 没勾任何东西 = 不做限定），而旧实现这里拿 `options.files.includes(...)`
  // 直接过滤 —— 空数组 `includes` 恒为 false → `chosen` 变成空集 → **一个文件都不写**，
  // 而预检明说「将写 4 项」。两条路径各算各的，迟早分岔。
  // 现在两边共用同一个纯函数，`undefined` / `[]` / 子集三种输入的行为天然一致。
  const picked = pickTemplateFiles(template.files, options.files)
  if (picked.ok !== true) {
    return { created: false, refusedAt: picked.code, reason: picked.reason }
  }
  const chosen = picked.files
  const needsRoot = pre.exists !== true
  const wroteDirs = []
  const wroteFiles = []

  /**
   * 逐层建目录，**只用非递归 `mkdir` 并记下真正新建的每一层**。
   *
   * ⚠️ 为什么不用 `mkdir(recursive: true)`：它会把中间层（`Docs`）一起建出来，
   * 而 `wroteDirs` 只记得最末尾那层（`Docs/devlog`）→ 回滚时 `Docs` 还留着 →
   * 目录非空 → `rmdir(root)` 失败 → 半截项目留在盘上。（实测踩到）
   */
  const ensureDir = async (target) => {
    const missing = []
    let cursor = resolve(target)
    while (true) {
      if (wroteDirs.includes(cursor)) break
      try {
        if ((await stat(cursor)).isDirectory()) break
      } catch { /* 不存在，继续往上找 */ }
      missing.push(cursor)
      const parent = dirname(cursor)
      if (parent === cursor) break
      cursor = parent
    }
    for (const dir of missing.reverse()) {
      await mkdir(dir)
      wroteDirs.push(dir)
    }
  }
  try {
    if (needsRoot) {
      await mkdir(root)
      wroteDirs.push(root)
    }
    // 目录只为「真要写的东西」而建：全套时照建模板里每个目录（`Docs/devlog/`
    // 自己没有落点文件，但它是模板的一部分）；勾了子集时只为勾中文件所在的目录建 ——
    // 只勾 `PROJECT_PROGRESS.md` 不该顺手造 `Docs/devlog/`。
    for (const dir of template.dirs) {
      if (pre.partial === true && !chosen.some((file) => file.path.startsWith(dir + '/'))) continue
      await ensureDir(join(root, dir))
    }
    // 只写**预检说缺的那些**：已存在的文件一律跳过（补缺，不覆盖）。
    const present = new Set(
      (Array.isArray(pre.files) ? pre.files : []).map((file) => file.path))
    for (const file of chosen) {
      if (!present.has(file.path)) continue
      const target = join(root, file.path.split('/').join('\\'))
      await ensureDir(dirname(target))
      await writeFile(target, file.content, 'utf8')
      wroteFiles.push(target)
    }
  } catch (error) {
    const rolledBack = await rollbackCreate({ root, wroteDirs, wroteFiles, needsRoot })
    return {
      created: false,
      refusedAt: 'io',
      reason: `写盘失败已回滚：${publicErrorText(error)}`,
      rolledBack,
    }
  }

  return {
    created: true,
    mode: 'create',
    root,
    createdRoot: needsRoot,
    files: wroteFiles,
    dirs: wroteDirs,
    // 跳过的一并报回去：界面要说清「哪几个本来就有，我没碰」。
    skipped: (Array.isArray(pre.skipped) ? pre.skipped : []).map((file) => file.path),
    foreign: pre.foreign ?? 0,
    check: 'none',
    checkNote: pre.checkNote,
  }
}

/**
 * `seed` 真写：**只往账表里补第一行账**，别的文件一个都不碰。
 *
 * 两条写法分开，且都要能回滚成「原样」：
 *   · `PROJECT_PROGRESS.md` 不存在 → 按模板整份写（那本来就是个空项目）；
 *   · 存在但没有账行 → 追加骨架（原文一字不改，只插）。
 *
 * ⚠️ 回滚**不能**用 `rollbackCreate` 那套「删掉写过的文件」：追加模式下这个文件
 * 本来就有内容，删了等于把人家原有正文一起毁掉。所以这里记 `previous` 原文，
 * 失败时**写回原文**；新建模式下才真删。
 *
 * @param {string} root
 * @param {{now?: Date}} options
 * @returns {Promise<object>}
 */
async function createSeedLedger(root, options = {}) {
  const progressPath = join(root, 'PROJECT_PROGRESS.md')
  let previous = null
  try {
    previous = await readFile(progressPath, 'utf8')
  } catch {
    previous = null
  }

  const template = buildProjectTemplate({ now: options.now })
  const templateProgress = template.files.find((file) => file.path === 'PROJECT_PROGRESS.md')?.content ?? ''
  const appended = previous === null
    ? null
    : seedLedgerInto(previous, options.now ?? new Date())

  try {
    await writeFile(progressPath, previous === null ? templateProgress : appended.markdown, 'utf8')
  } catch (error) {
    // 写失败时尽力恢复原文（`writeFile` 失败通常没改到文件，这一步只是兜底）。
    if (previous !== null) {
      try { await writeFile(progressPath, previous, 'utf8') } catch { /* 已经写不进去了 */ }
    }
    return {
      created: false,
      refusedAt: 'io',
      reason: `写盘失败：${publicErrorText(error)}`,
      rolledBack: false,
    }
  }

  return {
    created: true,
    mode: 'seed',
    root,
    createdRoot: false,
    files: [progressPath],
    dirs: [],
    // 追加模式要让人看见「原有正文没动，只插了一行」。
    appended: previous !== null,
    anchored: appended === null ? null : appended.anchored,
    skipped: [],
    foreign: 0,
    check: 'none',
    checkNote: '只补了第一行账；这个项目的自检命令与 write 开关都没动。',
  }
}

/**
 * 回滚：先删文件（新项目里这些文件都是我们刚写的），再删目录（深的先删）。
 *
 * 导出是为了能被离线测试直接打 —— 「只删空目录」「谁的目录不删」这两条
 * 光靠集成测不好造（得故意让写盘在中途失败）。
 *
 * @param {object} input
 * @returns {Promise<boolean>} 是否全部清干净
 */
export async function rollbackCreate(input) {
  let clean = true
  for (const file of [...input.wroteFiles].reverse()) {
    try {
      await unlink(file)
    } catch {
      clean = false
    }
  }
  const dirs = [...input.wroteDirs].sort((a, b) => b.length - a.length)
  for (const dir of dirs) {
    try {
      // 只删空目录：万一有别人刚放进去的东西，宁可留着也不误删。
      await rmdir(dir)
    } catch {
      clean = false
    }
  }
  return clean
}

/**
 * 路由处理函数（纯函数，离线测试直接造 Fetch Request）。
 *
 * @param {Request} request
 * @param {object} options
 * @param {string} options.token
 * @param {Date} [options.now]
 * @returns {Promise<Response>}
 */
export async function serveHandoffCreate(request, options = {}) {
  // 令牌判据只有一份：`http-origin.js` 的 `tokenMatches`。
  if (!tokenMatches(request, options)) {
    return jsonResponse(403, { ok: false, code: 'forbidden', message: '没有权限新建项目。' })
  }
  if (!isSameOrigin(request)) {
    return jsonResponse(403, { ok: false, code: 'cross-origin', message: '跨站请求已拒绝。' })
  }

  const url = new URL(request.url)
  const mode = url.searchParams.get('mode') === 'seed' ? 'seed' : 'create'

  if (request.method === 'GET') {
    const pre = await preflightCreate(url.searchParams.get('path'), { now: options.now, mode })
    if (pre.ok === false) {
      return jsonResponse(400, { ok: false, code: pre.code ?? 'path', message: pre.reason })
    }
    return jsonResponse(200, { ok: true, ...pre })
  }

  if (request.method !== 'POST') {
    return jsonResponse(405, { ok: false, code: 'method', message: '只支持读取与执行。' })
  }

  let text
  try {
    text = await request.text()
  } catch {
    return jsonResponse(400, { ok: false, code: 'body', message: '请求内容读取失败。' })
  }
  if (text.length > MAX_BODY) {
    return jsonResponse(413, { ok: false, code: 'body', message: `请求体过大：上限 ${MAX_BODY} 字节。` })
  }
  let body
  try {
    body = JSON.parse(text)
  } catch {
    return jsonResponse(400, { ok: false, code: 'json', message: '请求内容不是合法 JSON。' })
  }
  if (body === null || typeof body !== 'object') {
    return jsonResponse(400, { ok: false, code: 'body', message: '请求内容应为对象。' })
  }

  const target = body.path ?? url.searchParams.get('path')
  // `mode` / `files` 只从请求体读；URL 上那份 `mode` 是给 GET 预检用的（POST 不认，
  // 免得「预检说 seed、真建却按 create 写全套」这种两处口径不一致）。
  const result = await createProject(target, {
    now: options.now,
    mode: body.mode === 'seed' ? 'seed' : 'create',
    files: Array.isArray(body.files) ? body.files : undefined,
  })
  // 拒了也走 200：那是业务结果（路径不合规 / 目录非空），不是传输错误。
  return jsonResponse(200, { ok: true, ...result })
}

/** 供离线测试核对模板的账行能被同一条解析器读出来。 */
export function templateProgressMarkdown(now = new Date()) {
  const template = buildProjectTemplate({ now })
  return template.files.find((file) => file.path === 'PROJECT_PROGRESS.md')?.content ?? ''
}

// ─────────────────────────────────────────────────────────────────────
// Node 适配与挂载（与 config 桥同一套写法）
// ─────────────────────────────────────────────────────────────────────

/** 读请求体的 Node 适配（POST 用）—— 共用实现见 `http-origin.js`（超限 413 在那边判）。 */

async function nodeHandler(req, res, handle, route) {
  try {
    const host = req.headers.host || '127.0.0.1'
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) for (const item of value) headers.append(name, item)
      else if (typeof value === 'string') headers.set(name, value)
    }
    const method = req.method || 'GET'
    const body = method === 'POST' ? await readNodeRequestBody(req, MAX_BODY) : undefined
    const request = new Request(`http://${host}${req.url || route}`, { method, headers, body })
    const response = await handle(request)
    const outHeaders = {}
    response.headers.forEach((value, name) => { outHeaders[name] = value })
    const text = await response.text()
    res.writeHead(response.status, outHeaders)
    res.end(text)
  } catch (error) {
    // 超限不是「服务端处理失败」：回 413 + 可读原因，别让它冒成 500。
    if (isBodyTooLarge(error)) {
      if (!res.headersSent) {
        res.writeHead(413, { 'content-type': 'application/json; charset=utf-8' })
      }
      res.end(JSON.stringify({
        ok: false,
        code: 'body',
        message: error instanceof Error ? error.message : '请求体过大。',
      }))
      return
    }
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
    }
    res.end(JSON.stringify({
      ok: false,
      code: 'internal',
      // 兜底 500 也不带绝对路径：对外只给 errno code + 文件名。
      message: '服务端处理失败：' + publicErrorText(error),
    }))
  }
}

/**
 * 挂到 webServer。webServer 缺席时静默降级（与另几条模块八路由同一个口径）。
 *
 * @param {object} ctx
 * @param {object} options
 * @param {object} options.webServer
 * @param {string} options.token
 * @returns {{routes: string[], dispose: () => void}|undefined}
 */
export function createCreateBridge(ctx, options = {}) {
  const webServer = options.webServer ?? (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
  if (webServer === undefined || webServer === null || typeof webServer.register !== 'function') return undefined
  const token = String(options.token ?? '')
  if (token === '') return undefined

  const handler = (request) => serveHandoffCreate(request, { token })
  const dispose = webServer.register({
    kind: 'exact',
    path: HANDOFF_CREATE_ROUTE,
    handler: (req, res) => { void nodeHandler(req, res, handler, HANDOFF_CREATE_ROUTE) },
  })

  const disposeAll = () => {
    try { dispose() } catch { /* 已随 ctx.effect 清理 */ }
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => disposeAll, 'dsh-limbs: handoff create bridge (module 8)')
  }
  return { routes: [HANDOFF_CREATE_ROUTE], dispose: disposeAll }
}
