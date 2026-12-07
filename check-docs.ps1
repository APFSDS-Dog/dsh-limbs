# check-docs.ps1 —— 文档自检（纯 PowerShell，不依赖 Python）
#
# ── 2026-12-07 改版（R30）──────────────────────────────────────────────
#
# 旧版这个文件只是 `check_docs.py`（898 行）的启动壳，为的是绕开「PATH 上的
# python 是 Microsoft Store 0 字节占位别名」这个坑。现在那个 py 连同它守护的
# 旧文档体系一起退场了（R8 / Q40），本脚本改成**独立实现**，不再依赖 Python。
#
# **保留哪几条**：只留「错了会导致真损失」的，其余随体系一起退场。
#
#   ① 账本存档已入库   —— `Docs/devlog/` 里每份被账本引用的文件都要在 git 里。
#                         磁盘上有 ≠ 能 clone 得到；这条最容易本机自测全绿、
#                         换台机器断链。
#   ② 源文件已登记     —— `lib/*.js` 每个都要在 ARCHITECTURE.md 里出现。
#                         新增文件忘了登记，半年后没人认得出它是干什么的。
#   ③ 投影/真源一致     —— 若 `.dsh/limbs/state.json` 存在，投影出来的
#                         `PROJECT_PROGRESS.md` 里必须含有账本里每一个 id。
#                         防的是「手改投影把账行删了」这种事。
#   ④ 发布包完整       —— `lib/` 下每个文件都要在 `package.json` 的 `files` 白名单里。
#                         漏了它，本机跑得好好的、**别人装上直接报模块找不到**。
#                         2026-12-07 真漏过（新加的 recover.js），所以补这一条。
#
# **删掉了哪 15 条**：占位符检查、引用存在性、INDEX 登记、DOCS_LAYOUT 覆盖、
# 膨胀文档、职责边界启发式、最后核对日期、账表格式……它们守的是「旧文档体系
# 自不自洽」，而那套体系已经归档，没有对象可守。
#
# 用法：
#   pwsh -File .\check-docs.ps1
# 退出码：0 = 全绿，1 = 有未通过项

[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

# ⚠️ 必须把输出编码钉成 UTF-8。
#
# 2026-12-07 实测：被 `execFile` 以管道捕获时，Windows 控制台默认代码页（936 / GBK）
# 会把中文输出吐成乱码，测试里按中文匹配断言就永远失败 —— 现象是「自检明明跑绿了，
# 测试却说输出里没有这一项」。手工在终端跑是正常的，只有捕获时才坏，最容易误判。
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch { /* 宿主不支持就跳过 */ }

$pass = 0
$fail = 0
$skipped = 0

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

Write-Host '=============================================================='
Write-Host ' 文档自检（纯 PowerShell）'
Write-Host '=============================================================='

# ─────────────────────────────────────────────────────────────────────
# ① 账本存档已入库
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '[1] 账本存档已入库'

$progressPath = Join-Path $root 'PROJECT_PROGRESS.md'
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
# ② 源文件已登记
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '[2] 源文件已登记到 ARCHITECTURE.md'

$archPath = Join-Path $root 'ARCHITECTURE.md'
if (-not (Test-Path -LiteralPath $archPath)) {
    Skip '源文件已登记' '项目里没有 ARCHITECTURE.md'
}
else {
    $archText = Get-Content -LiteralPath $archPath -Raw -Encoding UTF8
    $sources = @()
    foreach ($dir in @('lib', 'lib/model-management')) {
        $full = Join-Path $root $dir
        if (-not (Test-Path -LiteralPath $full)) { continue }
        $sources += Get-ChildItem -LiteralPath $full -File -Filter '*.js' | Select-Object -ExpandProperty Name
    }
    $unregistered = @()
    foreach ($name in $sources) {
        if ($archText -notmatch [regex]::Escape($name)) { $unregistered += $name }
    }
    if ($unregistered.Count -eq 0) {
        Pass '源文件已登记' "$($sources.Count) 个文件都在"
    }
    else {
        Fail '源文件已登记' ("未在 ARCHITECTURE.md 出现：" + ($unregistered -join ', '))
    }
}

# ─────────────────────────────────────────────────────────────────────
# ③ 迁移/投影一致性（只在有状态文件时检查）
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '[3] 投影与真源一致'

$statePath = Join-Path $root '.dsh/limbs/state.json'
if (-not (Test-Path -LiteralPath $statePath)) {
    Skip '投影与真源一致' '这个项目还没迁移到状态模型（无 .dsh/limbs/state.json）'
}
elseif (-not (Test-Path -LiteralPath $progressPath)) {
    Skip '投影与真源一致' '项目里没有 PROJECT_PROGRESS.md'
}
else {
    try {
        $state = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
        $progressText = Get-Content -LiteralPath $progressPath -Raw -Encoding UTF8
        $ledgerIds = @()
        foreach ($row in $state.ledger) {
            if ($row.id) { $ledgerIds += [string]$row.id }
        }
        $lost = @()
        foreach ($id in $ledgerIds) {
            if ($progressText -notmatch [regex]::Escape("``$id``")) { $lost += $id }
        }
        if ($lost.Count -eq 0) {
            Pass '投影与真源一致' "账本 $($ledgerIds.Count) 条 id 都能在投影里找到"
        }
        else {
            Fail '投影与真源一致' ("投影里丢了这些账行：" + (($lost | Select-Object -First 8) -join ', ') + '（可能是手改了 PROJECT_PROGRESS.md）')
        }
    }
    catch {
        Fail '投影与真源一致' "state.json 读不出来：$($_.Exception.Message)"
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
            $libFiles = Get-ChildItem -LiteralPath $libRoot -Recurse -File -Filter '*.js'
            foreach ($f in $libFiles) {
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
            Pass '发布包完整' "lib 下文件都在 files 白名单"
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
# 汇总
# ─────────────────────────────────────────────────────────────────────
Write-Host ''
Write-Host '=============================================================='
Write-Host " 通过 $pass / 失败 $fail / 跳过 $skipped"
if ($fail -eq 0) {
    Write-Host ' 总检: 全部通过' -ForegroundColor Green
    Write-Host '=============================================================='
    exit 0
}
else {
    Write-Host " 总检: 有 $fail 项未通过" -ForegroundColor Red
    Write-Host '=============================================================='
    exit 1
}
