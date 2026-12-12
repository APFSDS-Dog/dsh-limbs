# check-docs.ps1 —— 文档自检（纯 PowerShell，不依赖 Python）
#
# ── 2026-12-07 改版（R30）──────────────────────────────────────────────
#
# 旧版这个文件只是 `check_docs.py`（898 行）的启动壳，为的是绕开「PATH 上的
# python 是 Microsoft Store 0 字节占位别名」这个坑。现在那个 py 连同它守护的
# 旧文档体系一起退场了（R8 / Q40），本脚本改成**独立实现**，不再依赖 Python。
#
# ── 2026-12-12 体检后增强 ─────────────────────────────────────────────
#
# 体检结论：原来的第 ③ 项只看账本 id，`pending` / `locked` / `facts` 一条不看，
# 账本为空时直接 Pass；第 ② 项是整篇子串匹配，正文提一句就算登记；全无静态检查。
# 本轮拆/收紧后的五项：
#
#   ① 账本存档已入库   —— `Docs/devlog/` 里每份被账本引用的文件都要在 git 里。
#                         磁盘上有 ≠ 能 clone 得到；这条最容易本机自测全绿、
#                         换台机器断链。
#   ② 源文件已登记     —— `lib/*.js` 每个都要在 `ARCHITECTURE.md` 的**表格行**里
#                         被反引号包着出现（正文里提到不算）。旧版整篇 `-match`
#                         子串，实测把登记行删了也照样绿（`render.js` 正文出现 2 次）。
#   ③ 投影与真源一致   —— 拆成三个子项逐项比（真源 = `.dsh/limbs/state.json`）：
#                         ③a 账本：每条 id 都要在 PROJECT_PROGRESS.md 里；
#                             账本为空 → SKIP（**不算** Pass），计入跳过。
#                         ③b 待拍板 / 已拍板：`pending[].q` 与 `locked[].q` 每条
#                             都要在投影里，且按下表行数对得上（小节内 `| Qn |` 行）。
#                         ③c 实测快照：`facts.checkedAt` 要在 PROJECT_STATUS.md，
#                             `facts.items[].name` 每条都要在「实测状态快照」小节里。
#                         state.json 不存在 → 整项 SKIP（**不算** Pass）。
#   ④ 发布包完整       —— `lib/` 下每个文件都要在 `package.json` 的 `files` 白名单里。
#                         漏了它，本机跑得好好的、**别人装上直接报模块找不到**。
#                         2026-12-07 真漏过（新加的 recover.js），所以补这一条。
#   ⑤ 静态卫生         —— 5a `node --check` 跑 `lib/` 全部 .js（失败即红）；
#                         5b 未使用 import 扫描（剥注释后只报「出现 0 次」的名字）。
#                         ✅ 5b 现在是**红线**（`$strictUnusedImport = $true`）：2026-12-12
#                         已清完那批未使用 import（11 处），此后任何一个未使用 import
#                         都直接判失败，别再把它改回警告级。
#
# **删掉了哪 15 条**：占位符检查、引用存在性、INDEX 登记、DOCS_LAYOUT 覆盖、
# 膨胀文档、职责边界启发式、最后核对日期、账表格式……它们守的是「旧文档体系
# 自不自洽」，而那套体系已经归档，没有对象可守。
#
# 用法：
#   pwsh -File .\check-docs.ps1
# 退出码：0 = 全绿 / 只有跳过，1 = 有未通过项（有跳过时总检会写「全部通过（N 项跳过）」）
#
# 手工验证用（可选参数，默认全是仓库真文件，平时别传）：
#   -ProjectRoot <目录>    换脚本的工作根（默认 = 本脚本所在目录）
#   -StatePath / -ProgressPath / -StatusPath <文件>
#                          只换 ③ 读的那份数据/投影，用来在临时副本上造失败

[CmdletBinding()]
param(
    [string]$ProjectRoot = '',
    [string]$StatePath = '',
    [string]$ProgressPath = '',
    [string]$StatusPath = ''
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if ($ProjectRoot) { $root = (Resolve-Path -LiteralPath $ProjectRoot).Path } else { $root = $scriptDir }
Set-Location $root

# ⚠️ 必须把输出编码钉成 UTF-8。
#
# 2026-12-07 实测：被 `execFile` 以管道捕获时，Windows 控制台默认代码页（936 / GBK）
# 会把中文输出吐成乱码，测试里按中文匹配断言就永远失败 —— 现象是「自检明明跑绿了，
# 测试却说输出里没有这一项」。手工在终端跑是正常的，只有捕获时才坏，最容易误判。
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch { <# 宿主不支持就跳过 #> }

$pass = 0
$fail = 0
$skipped = 0

# 5b 未使用 import 是否算失败（红线）。2026-12-12 清完并升红。
# 再冒出未使用 import 就是失败 —— 去清 import，不要把它改回 $false。
$strictUnusedImport = $true

function Pass([string]$name, [string]$detail = '') {
    $script:pass++
    $line = "  [OK]   $name"
    if ($detail) { $line += "  ($detail)" }
    Write-Host $line -ForegroundColor Green
}

function Fail([string]$name, [string]$detail = '') {
    $script:fail++
    Write-Host "  [FAIL] $name" -ForegroundColor Red
    if ($detail) { Write-Host "         $detail" -ForegroundColor Red }
}

function Skip([string]$name, [string]$why) {
    $script:skipped++
    Write-Host "  [SKIP] $name  ($why)" -ForegroundColor Yellow
}

# 剥注释（5b 用）：先剥块注释、再剥行注释，然后才数 import 名字出现次数。
#
# ⚠️ 块注释**只认行首起始的**（`^[ \t]*/*`）。原因：`lib/` 里有 `'/limbs/*'` 这类
# 字符串，通用的 `/*...*/` 正则会从那个 `/*` 一路吃到下一个 `*/` —— 实测把
# `host.js` 少掉 220 行、整段真代码被当成注释，害得「未使用 import」全报错。
# 行注释只认「行首或空白之后的 //」，`https://` 与字符串里的 `//` 不会被误剥。
# 宁可漏剥（少数内联注释里的名字仍算「用到」= 少报），也不冤枉人。
function Remove-Comments([string]$text) {
    $x = [regex]::Replace($text, '(?m)^[ \t]*/\*[\s\S]*?\*/', '')
    $lines = $x -split "`r?`n"
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $lines[$i] = [regex]::Replace($lines[$i], '(^|\s)//.*$', '$1')
    }
    return ($lines -join "`n")
}

$statePath = $StatePath
$progressPath = $ProgressPath
$statusPath = $StatusPath
if (-not $statePath) { $statePath = Join-Path $root '.dsh/limbs/state.json' }
if (-not $progressPath) { $progressPath = Join-Path $root 'PROJECT_PROGRESS.md' }
if (-not $statusPath) { $statusPath = Join-Path $root 'PROJECT_STATUS.md' }

Write-Host '=============================================================='
Write-Host ' 文档自检（纯 PowerShell）'
Write-Host '=============================================================='

# ─────────────────────────────────────────────────────────────────────
# ① 账本存档已入库
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '[1] 账本存档已入库'

if (-not (Test-Path -LiteralPath $progressPath)) {
    Skip '账本存档已入库' '项目里没有 PROJECT_PROGRESS.md'
}
else {
    # 从账表里取出所有「存档」列不是 — 的 id
    $archived = New-Object System.Collections.Generic.List[string]
    foreach ($line in (Get-Content -LiteralPath $progressPath -Encoding UTF8)) {
        if ($line -notmatch '^\|\s*`(t-\d{8}-\d{2})`') { continue }
        $cells = $line.Trim().TrimStart('|').TrimEnd('|').Split('|')
        if ($cells.Count -lt 6) { continue }
        $archive = $cells[4].Trim().Trim('`').Trim()
        if ($archive -and $archive -ne '—' -and $archive -ne '-') { $archived.Add($archive) }
    }

    if ($archived.Count -eq 0) {
        Pass '账本存档已入库' '账表里没有需要冷存档的行'
    }
    else {
        # 用 git ls-files 而不是查磁盘：磁盘上有 ≠ 能 clone 得到
        $tracked = & git ls-files -z -- Docs/devlog 2>$null
        if ($LASTEXITCODE -ne 0) {
            Skip '账本存档已入库' 'git 不可用'
        }
        else {
            $trackedSet = @{}
            foreach ($p in ($tracked -join '' -split "`0")) {
                if ($p) { $trackedSet[$p] = $true }
            }
            $missing = New-Object System.Collections.Generic.List[string]
            foreach ($id in $archived) {
                $hit = $trackedSet.Keys | Where-Object { $_ -like "Docs/devlog/$id`_*" }
                if (-not $hit) { $missing.Add($id) }
            }
            if ($missing.Count -eq 0) {
                Pass '账本存档已入库' "$($archived.Count) 份都在 git 里"
            }
            else {
                Fail '账本存档已入库' ("未入库或不存在：" + (($missing | Select-Object -First 8) -join ', '))
            }
        }
    }
}

# ─────────────────────────────────────────────────────────────────────
# ② 源文件已登记（只认表格行里的反引号文件名）
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '[2] 源文件已登记到 ARCHITECTURE.md'

$archPath = Join-Path $root 'ARCHITECTURE.md'
if (-not (Test-Path -LiteralPath $archPath)) {
    Skip '源文件已登记' '项目里没有 ARCHITECTURE.md'
}
else {
    # 收紧：只认「表格行 + 反引号里的纯 .js 路径」。正文里提一句不再算登记。
    #
    # 为什么不用「格心」写法 `\|\s*`?xxx\.js`?\s*\|`（文件名独占一格）：实测
    # ARCHITECTURE.md 里一条都匹配不到 —— 文件名都在单元格中间，例如
    #   | 领域层 | `handoff.js`（账表解析 / 配置读写 …）、`http-origin.js` | … |
    #   | `lib/` | **平铺**：`host.js` · `host-status.js` · … |
    # 所以退到「表格行里被反引号包住的 .js 文件名（允许带路径前缀）」，仍能把
    # 正文里的顺带一提排除掉。带路径（`lib/model-management/levels.js`）取文件名。
    $fileNameRx = [regex]'^(?:[A-Za-z0-9_.\-]+[\\/])*[A-Za-z0-9_.\-]+\.js$'
    $registered = @{}
    foreach ($line in (Get-Content -LiteralPath $archPath -Encoding UTF8)) {
        if ($line -notmatch '^\s*\|') { continue }   # 只扫表格行
        foreach ($m in [regex]::Matches($line, '`([^`]+)`')) {
            $token = $m.Groups[1].Value.Trim()
            if ($fileNameRx.IsMatch($token)) { $registered[(Split-Path $token -Leaf)] = $true }
        }
    }

    $sources = @()
    foreach ($dir in @('lib', 'lib/model-management')) {
        $full = Join-Path $root $dir
        if (-not (Test-Path -LiteralPath $full)) { continue }
        $sources += Get-ChildItem -LiteralPath $full -File -Filter '*.js' | Select-Object -ExpandProperty Name
    }
    $unregistered = @()
    foreach ($name in $sources) {
        if (-not $registered.ContainsKey($name)) { $unregistered += $name }
    }
    if ($unregistered.Count -eq 0) {
        Pass '源文件已登记' "$($sources.Count) 个文件都在表格行里登记"
    }
    else {
        Fail '源文件已登记' ("表格行里没登记：" + ($unregistered -join ', ') + '（正文里提到不算，要写进 ARCHITECTURE.md 的表格行）')
    }
}

# ─────────────────────────────────────────────────────────────────────
# ③ 投影与真源一致（拆成 ③a / ③b / ③c 三项逐项比）
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '[3] 投影与真源一致'

if (-not (Test-Path -LiteralPath $statePath)) {
    Skip '③a 账本投影' '这个项目还没迁移到状态模型（无 .dsh/limbs/state.json）'
    Skip '③b 待拍板/已拍板投影' '同上 —— 没有真源可比'
    Skip '③c 实测快照投影' '同上 —— 没有真源可比'
}
else {
    $state = $null
    $stateErr = ''
    try {
        $state = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        $stateErr = $_.Exception.Message
    }

    if (-not $state) {
        Fail '③a 账本投影' "state.json 读不出来：$stateErr"
        Skip '③b 待拍板/已拍板投影' 'state.json 读不出来'
        Skip '③c 实测快照投影' 'state.json 读不出来'
    }
    else {
        $progLines = @()
        $progText = ''
        if (Test-Path -LiteralPath $progressPath) {
            $progLines = @(Get-Content -LiteralPath $progressPath -Encoding UTF8)
            $progText = $progLines -join "`n"
        }
        $statusText = ''
        if (Test-Path -LiteralPath $statusPath) {
            $statusText = Get-Content -LiteralPath $statusPath -Raw -Encoding UTF8
        }

        # ── ③a 账本：每个 id 都要在投影里 ──────────────────────────────
        $ledger = @()
        foreach ($row in @($state.ledger)) { if ($row) { $ledger += $row } }
        if ($ledger.Count -eq 0) {
            # 账本为空：旧版直接 Pass（形同虚设）。现在明确跳过，且**不算** Pass。
            Skip '账本为空，无可比对' '③a：真源账本 0 条，这一项跳过（不算通过）'
        }
        elseif (-not $progText) {
            Fail '③a 账本投影' '真源有账本，但找不到 PROJECT_PROGRESS.md（投影文件缺失）'
        }
        else {
            $lost = @()
            foreach ($row in $ledger) {
                $id = [string]$row.id
                if (-not $id) { continue }
                # 投影的账表把 id 用反引号包着（` | \`t-…\` | … | `）
                if ($progText -notmatch [regex]::Escape('`' + $id + '`')) { $lost += $id }
            }
            if ($lost.Count -eq 0) {
                Pass '③a 账本投影' "账本 $($ledger.Count) 条 id 都能在投影里找到"
            }
            else {
                Fail '③a 账本投影' ("投影里丢了这些账行：" + (($lost | Select-Object -First 8) -join ', ') + '（可能是手改了 PROJECT_PROGRESS.md）')
            }
        }

        # ── ③b 待拍板 / 已拍板：每条 + 数量都要对得上 ───────────────────
        if (-not $progText) {
            Fail '③b 待拍板/已拍板投影' '真源有待拍板/已拍板，但找不到 PROJECT_PROGRESS.md（投影文件缺失）'
        }
        else {
            $statePending = @()
            foreach ($p in @($state.pending)) { if ($p -and $p.q) { $statePending += [string]$p.q } }
            $stateLocked = @()
            foreach ($p in @($state.locked)) { if ($p -and $p.q) { $stateLocked += [string]$p.q } }

            # 从投影里数行：按小节分（「### 待拍板…」 vs 「### 已拍板…」），
            # 只数 `| Qn | …` 这种编号开头的表格行。注意 `## 3.3 待拍板清单` 这种
            # 上一级标题不算小节起点（它不以「待拍板」开头），避免把前言正文数进去。
            $projPending = New-Object System.Collections.Generic.List[string]
            $projLocked = New-Object System.Collections.Generic.List[string]
            $rowRx = [regex]'^\s*\|\s*`?([A-Za-z]+\d+)`?\s*\|'
            $cur = ''
            foreach ($line in $progLines) {
                if ($line -match '^#{2,4}\s') {
                    if ($line -match '^#{2,4}\s*待拍板') { $cur = 'pending' }
                    elseif ($line -match '^#{2,4}\s*已拍板') { $cur = 'locked' }
                    else { $cur = '' }
                    continue
                }
                if ($cur -eq 'pending') {
                    $m = $rowRx.Match($line)
                    if ($m.Success) { $projPending.Add($m.Groups[1].Value) }
                }
                elseif ($cur -eq 'locked') {
                    $m = $rowRx.Match($line)
                    if ($m.Success) { $projLocked.Add($m.Groups[1].Value) }
                }
            }

            $problems = @()
            if ($projPending.Count -ne $statePending.Count) {
                $problems += "待拍板：真源 $($statePending.Count) 条 / 投影 $($projPending.Count) 行"
            }
            if ($projLocked.Count -ne $stateLocked.Count) {
                $problems += "已拍板：真源 $($stateLocked.Count) 条 / 投影 $($projLocked.Count) 行"
            }
            # 编号带边界匹配，避免「Q2」命中「Q20」
            foreach ($q in ($statePending + $stateLocked)) {
                $qRx = '(?<![A-Za-z0-9])' + [regex]::Escape($q) + '(?![0-9])'
                if ($progText -notmatch $qRx) { $problems += "投影里找不到编号 $q" }
            }
            if ($problems.Count -eq 0) {
                Pass '③b 待拍板/已拍板投影' ("待拍板 真源 $($statePending.Count) / 投影 $($projPending.Count)；已拍板 真源 $($stateLocked.Count) / 投影 $($projLocked.Count)")
            }
            else {
                Fail '③b 待拍板/已拍板投影' (($problems | Select-Object -First 8) -join '；')
            }
        }

        # ── ③c 实测快照：核对日期 + 每项名字都要在快照小节里 ────────────
        $facts = $state.facts
        if (-not $facts -or -not $facts.checkedAt) {
            Skip '③c 实测快照投影' '真源里还没有实测快照（facts.checkedAt）'
        }
        elseif (-not $statusText) {
            Fail '③c 实测快照投影' '真源有实测快照，但找不到 PROJECT_STATUS.md（投影文件缺失）'
        }
        else {
            $snapProblems = @()
            # 快照小节 = 「## …实测状态快照」那个二级标题起，到下一个二级标题止
            $snapLines = @()
            $inSnap = $false
            $foundSnap = $false
            foreach ($line in (Get-Content -LiteralPath $statusPath -Encoding UTF8)) {
                if ($line -match '^##\s') {
                    $inSnap = ($line -match '^##\s.*实测状态快照')
                    if ($inSnap) { $foundSnap = $true }
                    continue
                }
                if ($inSnap) { $snapLines += $line }
            }
            if (-not $foundSnap) { $snapProblems += 'PROJECT_STATUS.md 里没有「实测状态快照」小节' }
            $snapText = $snapLines -join "`n"
            # 核对日期要出现在**快照小节里**，不能只出现在全文别处。实测该日期在
            # STATUS 里另有 4 处（「最后核对」「当前阶段」…），只查全文的话把快照
            # 里的核对行删了照样绿，等于没检查。
            if ($foundSnap -and $snapText -notmatch [regex]::Escape([string]$facts.checkedAt)) {
                $snapProblems += "核对日期 $($facts.checkedAt) 没出现在「实测状态快照」小节里"
            }

            $names = @()
            foreach ($it in @($facts.items)) { if ($it -and $it.name) { $names += [string]$it.name } }
            $missingItems = @()
            foreach ($n in $names) {
                if ($snapText -notmatch [regex]::Escape($n)) { $missingItems += $n }
            }
            if ($missingItems.Count -gt 0) {
                $snapProblems += ('快照小节里缺：' + ($missingItems -join '、'))
            }
            if ($snapProblems.Count -eq 0) {
                Pass '③c 实测快照投影' "核对日期 $($facts.checkedAt)，$($names.Count) 项都在快照小节"
            }
            else {
                Fail '③c 实测快照投影' (($snapProblems | Select-Object -First 8) -join '；')
            }
        }
    }
}

# ─────────────────────────────────────────────────────────────────────
# ④ 发布包完整（lib 下每个文件都要在 package.json 的 files 白名单里）
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '[4] 发布包完整'

$pkgPath = Join-Path $root 'package.json'
if (-not (Test-Path -LiteralPath $pkgPath)) {
    Skip '发布包完整' '项目里没有 package.json'
}
else {
    try {
        $pkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $white = @($pkg.files)
        $libRoot = Join-Path $root 'lib'
        $notListed = @()
        if (Test-Path -LiteralPath $libRoot) {
            $libAll = Get-ChildItem -LiteralPath $libRoot -Recurse -File -Filter '*.js'
            foreach ($f in $libAll) {
                $rel = $f.FullName.Substring($root.Length + 1).Replace('\', '/')
                $listed = $false
                foreach ($entry in $white) {
                    if ($entry -eq $rel) { $listed = $true; break }
                    # 目录型白名单（如 lib/model-management）覆盖其下所有文件
                    if ($rel.StartsWith($entry + '/')) { $listed = $true; break }
                }
                if (-not $listed) { $notListed += $rel }
            }
        }
        if ($notListed.Count -eq 0) {
            Pass '发布包完整' 'lib 下文件都在 files 白名单'
        }
        else {
            Fail '发布包完整' ("未在 package.json 的 files 里：" + ($notListed -join ', ') + '（别人装上会报模块找不到）')
        }
    }
    catch {
        Fail '发布包完整' "package.json 读不出来：$($_.Exception.Message)"
    }
}

# ─────────────────────────────────────────────────────────────────────
# ⑤ 静态卫生
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '[5] 静态卫生'

$libFull = Join-Path $root 'lib'
$libFiles = @()
if (Test-Path -LiteralPath $libFull) {
    $libFiles = @(Get-ChildItem -LiteralPath $libFull -Recurse -File -Filter '*.js')
}

# 5a ── node --check：语法都通不过，别的检查都没意义
# 优先用 DSH 自带的 node（系统 node 是 v26，DSH CLI 走 v24，别混），找不到再退 PATH。
$nodeExe = ''
$dshNode = 'D:\Apps\DSHData\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
if (Test-Path -LiteralPath $dshNode) { $nodeExe = $dshNode }
if (-not $nodeExe) {
    $nodeCmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($nodeCmd) { $nodeExe = $nodeCmd.Source }
}
if (-not $nodeExe) {
    Skip '⑤a node --check' '找不到 node（DSH 自带与 PATH 都没有）'
}
elseif ($libFiles.Count -eq 0) {
    Skip '⑤a node --check' 'lib/ 下没有 .js'
}
else {
    $syntaxBad = @()
    foreach ($f in $libFiles) {
        $out = & $nodeExe '--check' $f.FullName 2>&1
        if ($LASTEXITCODE -ne 0) {
            $first = ($out | Where-Object { "$_".Trim() } | Select-Object -First 1)
            $syntaxBad += "$($f.Name)：$first"
        }
    }
    if ($syntaxBad.Count -eq 0) {
        Pass '⑤a node --check' "$($libFiles.Count) 个文件语法都通过"
    }
    else {
        Fail '⑤a node --check' ("语法错误：" + (($syntaxBad | Select-Object -First 8) -join '；'))
    }
}

# 5b ── 未使用 import：剥注释后数每个 named import 的出现次数，只报 0 次的。
# 宁可漏报（内联注释里提到也算「用到」），免得天天误报把人练成无视红点。
if ($libFiles.Count -eq 0) {
    Skip '⑤b 未使用 import' 'lib/ 下没有 .js'
}
else {
    $importRx = [regex]'(?s)\bimport\s*\{([^}]*)\}\s*from\s*[''"][^''"]+[''"]'
    $unused = @()
    foreach ($f in $libFiles) {
        $raw = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8
        $code = Remove-Comments $raw
        if (-not $importRx.IsMatch($code)) { continue }
        $body = $importRx.Replace($code, '')   # 先去掉 import 语句本身，再数名字
        $rel = $f.FullName.Substring($root.Length + 1).Replace('\', '/')
        foreach ($m in $importRx.Matches($code)) {
            foreach ($nm in ($m.Groups[1].Value -split ',')) {
                $n = $nm.Trim()
                if (-not $n) { continue }
                if ($n -match '\s+as\s+') { $n = ($n -split '\s+as\s+')[1].Trim() }
                $hit = [regex]::Matches($body, '\b' + [regex]::Escape($n) + '\b').Count
                if ($hit -eq 0) { $unused += "$rel：$n" }
            }
        }
    }
    if ($unused.Count -eq 0) {
        Pass '⑤b 未使用 import' '0 处（只报出现 0 次的，保守）'
    }
    elseif ($strictUnusedImport) {
        Fail '⑤b 未使用 import' ("$($unused.Count) 处：" + (($unused | Select-Object -First 8) -join '；'))
    }
    else {
        # 警告级分支：只有把顶部 $strictUnusedImport 改回 $false 才会走到这里（已升红，别改）。
        Pass '⑤b 未使用 import' "$($unused.Count) 处（警告级，不计失败；清理完把 `$strictUnusedImport 改成 `$true 即升红）"
        foreach ($u in $unused) { Write-Host "         [WARN] $u" -ForegroundColor Yellow }
    }
}

# ─────────────────────────────────────────────────────────────────────
# 汇总
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '=============================================================='
Write-Host " 通过 $pass / 失败 $fail / 跳过 $skipped"
if ($fail -eq 0) {
    if ($skipped -gt 0) {
        # 有跳过时不能假装全跑了 —— 明确写出来
        Write-Host " 总检: 全部通过（$skipped 项跳过）" -ForegroundColor Green
    }
    else {
        Write-Host ' 总检: 全部通过' -ForegroundColor Green
    }
    Write-Host '=============================================================='
    exit 0
}
else {
    Write-Host " 总检: 有 $fail 项未通过" -ForegroundColor Red
    Write-Host '=============================================================='
    exit 1
}
