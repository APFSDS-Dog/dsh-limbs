<#
.SYNOPSIS
  造三个**初始化验收靶子**，专门验 Q12 那三个按钮（账表空态 / 非受管 / 对照）。

.DESCRIPTION
  为什么要有这个：三个按钮验的是「点下去会不会真写出东西」，在真仓库上点
  就等于往真账本写假账行（2026-11-29 已经栽过一次）—— 一律在临时目录里验。

  造出三个目录，各自对应一个待验的按钮：

    ② ledger-empty · 账表空
       有 PROJECT_PROGRESS.md（有标题、有说明、**有表头但一行账都没有**）
       → 二级页应出现「这个项目还没有任务账」+「拷模板初始化」
       → 点它，只该插一行账，原有标题与说明一个字都不该变

    ③ unmanaged · 非受管
       空目录（没有 PROJECT_PROGRESS.md、没有 .dsh/handoff.yaml）
       → 二级页应整页接管「这不是受管项目」+「一键初始化 / 手动选择文件」
       → 点「一键初始化」，该补齐三份模板文件
       → 点「手动选择文件」，该先列勾选清单再写勾中的那几个

    对照 managed · 正常受管
       账表非空 + handoff.yaml 在
       → 三个按钮**都不该出现**（不该空态误报）

  三个目录都自带 `git init` + 基线提交，方便你验完看 `git status` 判断到底写了什么。

.PARAMETER Keep
  不给这个开关时，只打印路径、**不删**（等你验完了手动删或再跑一次带 -Cleanup）。

.PARAMETER Cleanup
  删掉上一次造的三个目录（路径记在 `$env:TEMP\dsh-limbs-init-targets.json`）。

.EXAMPLE
  pwsh -File ./tools/init-accept-target.ps1
  # 验完
  pwsh -File ./tools/init-accept-target.ps1 -Cleanup
#>
[CmdletBinding()]
param(
  [switch]$Cleanup
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$manifest = Join-Path ([System.IO.Path]::GetTempPath()) 'dsh-limbs-init-targets.json'

if ($Cleanup) {
  if (-not (Test-Path $manifest)) {
    Write-Host '没有找到上一次的靶子记录，没什么可清的。' -ForegroundColor Yellow
    return
  }
  $record = Get-Content $manifest -Raw | ConvertFrom-Json
  foreach ($name in 'ledgerEmpty', 'unmanaged', 'managed') {
    $path = $record.$name
    if ([string]::IsNullOrWhiteSpace($path)) { continue }
    # 确认要删的确实是临时目录里的靶子，不是别的什么路径。
    $resolved = [System.IO.Path]::GetFullPath($path)
    $tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
    if (-not $resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
      Write-Host "跳过（不在临时目录里）：$resolved" -ForegroundColor Yellow
      continue
    }
    if (-not (Test-Path $resolved)) { continue }
    Remove-Item -LiteralPath $resolved -Recurse -Force
    Write-Host "已删：$resolved"
  }
  Remove-Item -LiteralPath $manifest -Force
  Write-Host '靶子已清理。记得在项目页把这三个工作区也从列表移除。' -ForegroundColor Green
  return
}

function New-Target([string]$label) {
  $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("dsh-limbs-init-$label-" + [guid]::NewGuid().ToString('N').Substring(0, 6))
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  return $dir
}

function Initialize-Git([string]$dir) {
  Push-Location $dir
  try {
    git init --quiet 2>&1 | Out-Null
    git config user.email 'init-accept@local' 2>&1 | Out-Null
    git config user.name 'init-accept' 2>&1 | Out-Null
    git add --all 2>&1 | Out-Null
    git commit --quiet -m 'baseline: 初始化验收靶子' 2>&1 | Out-Null
  } finally {
    Pop-Location
  }
}

# ── ② 账表空：有文件、有表头、**一行账都没有** ─────────────────────────
$ledgerEmpty = New-Target 'ledger-empty'
$progress = @(
  '# 我自己的项目进度'
  ''
  '> 这句说明是手写的，初始化**不许**把它改掉或盖掉。'
  ''
  '## 一、任务账'
  ''
  '| id | 标题 | 状态 | 结论 | 存档 | next |'
  '|---|---|---|---|---|---|'
  ''
  '## 二、待拍板清单'
  ''
  '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |'
  '|---|---|---|---|---|'
  ''
) -join "`n"
Set-Content -Path (Join-Path $ledgerEmpty 'PROJECT_PROGRESS.md') -Value $progress -Encoding utf8 -NoNewline
# 配置在，所以它算「受管」→ 会走到账表空态而不是非受管整页。
New-Item -ItemType Directory -Path (Join-Path $ledgerEmpty '.dsh') -Force | Out-Null
Set-Content -Path (Join-Path $ledgerEmpty '.dsh\handoff.yaml') -Value "write: false`n" -Encoding utf8 -NoNewline
Initialize-Git $ledgerEmpty

# ── ③ 非受管：两份落点都没有（连 .dsh 都没有）─────────────────────────
$unmanaged = New-Target 'unmanaged'
Set-Content -Path (Join-Path $unmanaged 'README.md') -Value "# 一个还没接入的老项目`n" -Encoding utf8 -NoNewline
Initialize-Git $unmanaged

# ── 对照：正常受管（账表非空）→ 三个按钮都不该出现 ────────────────────
$managed = New-Target 'managed'
New-Item -ItemType Directory -Path (Join-Path $managed 'Docs\devlog') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $managed '.dsh') -Force | Out-Null
$managedProgress = @(
  '# 正常受管（对照）'
  ''
  '> 账表**有**账行，所以空态 ②③ 都不该出现。'
  ''
  '> 最后更新：2026-12-03'
  ''
  '## 一、任务账'
  ''
  '| id | 标题 | 状态 | 结论 | 存档 | next |'
  '|---|---|---|---|---|---|'
  '| `t-20261203-01` | 对照用账行 | `done` | 有这个就不该报空态 | `t-20261203-01` | — |'
  ''
) -join "`n"
Set-Content -Path (Join-Path $managed 'PROJECT_PROGRESS.md') -Value $managedProgress -Encoding utf8 -NoNewline
Set-Content -Path (Join-Path $managed 'Docs\devlog\t-20261203-01_对照用账行.md') -Value "# t-20261203-01 · 对照用账行`n" -Encoding utf8 -NoNewline
Set-Content -Path (Join-Path $managed '.dsh\handoff.yaml') -Value "write: false`n" -Encoding utf8 -NoNewline
Initialize-Git $managed

@{ ledgerEmpty = $ledgerEmpty; unmanaged = $unmanaged; managed = $managed } |
  ConvertTo-Json | Set-Content -Path $manifest -Encoding utf8

Write-Host ''
Write-Host '三个靶子造好了（都是临时目录，验完用 -Cleanup 删）：' -ForegroundColor Green
Write-Host ''
Write-Host '  ② 账表空   → ' -NoNewline; Write-Host $ledgerEmpty -ForegroundColor Cyan
Write-Host '  ③ 非受管   → ' -NoNewline; Write-Host $unmanaged -ForegroundColor Cyan
Write-Host '  对照 受管  → ' -NoNewline; Write-Host $managed -ForegroundColor Cyan
Write-Host ''
Write-Host '下一步：重启 DSH → 项目页「登记新工作区」把这几个目录加进来 → 逐个点进去验。' -ForegroundColor Yellow
