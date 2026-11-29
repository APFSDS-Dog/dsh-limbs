<#
.SYNOPSIS
  建一个**临时受管项目**，专门用来验收收尾链路。

.DESCRIPTION
  为什么要这个（2026-11-29 的教训）：
  那天验收模块八的收尾按钮，直接拿真仓库当真靶子跑了一次，结果一条空壳账行
  （`t-20261129-02`，标题写着项目名、四段全是「（待填）」）进了真账本，事后还得
  改名 + 补内容 + 写修订记录。

  判据：**验收收尾链路 = 往账本写一条假任务**。假任务不该落在真账本里。
  所以先造一个「长得像项目」的临时目录，在那边跑，看结果，然后删掉。

  造出来的目录满足 `resolveProjectPath` 的「未注册但像项目」判据：
    · PROJECT_PROGRESS.md（有账表头 + 一行示例，账表不能为空）
    · .dsh/handoff.yaml（write: true —— 真写闸要看它）
    · Docs/devlog/（放示例 devlog，账行的「存档」列才指得住）
    · check-docs.ps1（自检桩，exit 0）
    · git init + 一次基线提交（收尾并提交要真的能 commit）

.PARAMETER CheckCommand
  自检命令。默认用桩 `cmd /c exit 0`；想看真自检就传
  `pwsh -NoProfile -File ./check-docs.ps1` 并把整个真仓库拷过去（一般不需要）。

.PARAMETER Keep
  跑完不删（默认打印路径后由调用方决定；这个开关只是给 -NoCleanup 语义留个明白的入口）。

.EXAMPLE
  $p = pwsh -File ./tools/temp-managed-project.ps1
  # 收尾后清理
  Remove-Item -Recurse -Force $p
#>
[CmdletBinding()]
param(
  [string]$CheckCommand = 'cmd /c exit 0',
  [switch]$Keep
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$dir = Join-Path ([System.IO.Path]::GetTempPath()) ('dsh-limbs-accept-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $dir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $dir 'Docs\devlog') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $dir '.dsh') -Force | Out-Null

# 账本：必须有账表头，且**至少要有一行账**（upsertLedgerRow 找不到插入点会抛错）。
$progress = @(
  '# 项目进度 · 收尾验收临时项目'
  ''
  '> 这份是临时靶子，验完就删。'
  '>'
  '> 最后更新：2026-01-01'
  ''
  '## 二、任务账'
  ''
  '| id | 标题 | 状态 | 结论 | 存档 | next |'
  '|---|---|---|---|---|---|'
  '| `t-20260101-01` | 基线示例 | `done` | 造靶子用 | `t-20260101-01` | — |'
  ''
) -join "`n"
Set-Content -Path (Join-Path $dir 'PROJECT_PROGRESS.md') -Value $progress -Encoding utf8 -NoNewline

Set-Content -Path (Join-Path $dir 'Docs\devlog\t-20260101-01_基线示例.md') -Value "# t-20260101-01 · 基线示例`n" -Encoding utf8 -NoNewline

Set-Content -Path (Join-Path $dir 'check-docs.ps1') -Value "exit 0`n" -Encoding utf8 -NoNewline

$yaml = @(
  'write: true'
  "checkCommand: $CheckCommand"
  ''
) -join "`n"
Set-Content -Path (Join-Path $dir '.dsh\handoff.yaml') -Value $yaml -Encoding utf8 -NoNewline

# git：收尾并提交要真的能 commit，所以得有仓库 + 至少一次提交。
Push-Location $dir
try {
  git init --quiet 2>&1 | Out-Null
  git config user.email 'accept@local' 2>&1 | Out-Null
  git config user.name 'accept' 2>&1 | Out-Null
  git add --all 2>&1 | Out-Null
  git commit --quiet -m 'baseline: 收尾验收临时项目' 2>&1 | Out-Null
} finally {
  Pop-Location
}

Write-Output $dir
