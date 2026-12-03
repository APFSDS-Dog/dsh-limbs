# Q12-HANDOFF · 三个初始化入口的真机验收

> 给「能点界面的人」的**一次性任务书**。完工后 `git mv` 进 `Docs/archive/`（按 `DOCS_LAYOUT.md` §⑦）。
> 派出去的是「要人眼看界面 + 要点按钮」那一档 —— 离线断言只能证明**请求带对了参数**，
> 证明不了「点下去界面上确实补出来了」。

---

## 【任务】

在真机 DSH 里验收模块八 Q12 的三个初始化按钮（2026-12-03 才从死按钮接上来）：

1. 空态 ②（账表空）的「拷模板初始化」→ 只补一行账，原有正文一字不改
2. 空态 ③（非受管）的「一键初始化」→ 补齐三份模板文件
3. 空态 ③（非受管）的「手动选择文件」→ 先出勾选清单，只写勾中的那几个

三个靶子用 `tools/init-accept-target.ps1` 现造（**不许拿真仓库验**），造完会打印各自路径。

---

## 【文件】

**不用改任何文件。** 这一轮是纯验证。

被验的行为在：
- `lib/client.js` —— 三处按钮的接线、`M8PickFiles` 勾选层
- `lib/handoff-create.js` —— `mode=create` / `mode=seed` / `files` 子集

---

## 【怎么改】

**0. 先造靶子**

```pwsh
pwsh -File ./tools/init-accept-target.ps1
```

记下打印出来的三条路径（②账表空 / ③非受管 / 对照受管）。

**1. 重启 DSH（必须，不是刷新页面）**

`lib/host.js` 与 `lib/handoff-create.js` 都是 Host 半侧，刷新页面不重载。重启后核对三桥：

```pwsh
$a = Get-Content "$env:DSH_HOME\dsh-limbs\host-status.json" -Raw | ConvertFrom-Json
$a.bridges.handoff.routes
$a.pid
```

**验收点**：输出里必须**含** `/limbs/handoff-create`，且 `status` 是 `mounted`。

**2. 把三个靶子登记成工作区**

项目页（右侧栏「项目管理」）→「登记新工作区」→ 逐个选路径 → 确认。列表里应出现 3 张卡片。

**3. 验 ② 账表空**

点进「②账表空」那张卡。

**该看到**：
- 头部状态行「账表 0 条」
- ④ 过程层位置是「这个项目还没有任务账 / 收尾一次才会产生第一行账。」
- 下面一颗 **「拷模板初始化」**，**不置灰**
- 悬停 title：「账表为空时收尾写不进去：补上第一行账…只插一行，不改原有正文。」

**点它** → 确认层标题应是「**补第一行账 · 确认**」（不是「新建项目」），
清单里**只有一行**，前面是 `~`（追加）而不是 `+`（新建）：`PROJECT_PROGRESS.md`

点确认 → 绿字「已补上第一行账：…」，页面原地刷新，账表变 1 条。

**回去核磁盘**（「不许盖原有正文」的硬证据）：

```pwsh
$p = '<②账表空 的路径>'
Get-Content "$p\PROJECT_PROGRESS.md" -Raw
(Get-Content "$p\PROJECT_PROGRESS.md" | Select-String '^\| `t-').Count
```

**验收点**：
- `# 我自己的项目进度` 还在
- `> 这句说明是手写的，初始化**不许**把它改掉或盖掉。` 还在
- `## 二、待拍板清单` 还在（没顺手删）
- 账行数 = **1**，id 形如 `t-20261203-01`

**4. 验 ③ 非受管 · 一键初始化**

点进「③非受管」那张卡。

**该看到**：整页接管「这不是受管项目 / 缺 PROJECT_PROGRESS.md 和 .dsh/handoff.yaml」，
两个按钮**都不置灰**：「一键初始化」（主）、「手动选择文件」（次）。**整页不该有动作区**。

点「**一键初始化**」→ 确认层标题「**一键初始化 · 确认要补的文件**」，清单 4 项：
目录一项是 `▸` 打头的 `Docs/devlog/`，另外三项是 `+` 打头的 `PROJECT_PROGRESS.md`、
`.dsh/handoff.yaml`、`.gitignore`（`▸` 目录、`+` 新建）。

点确认 → 绿字「项目已建好：…」，页面切到正常二级页（账表 1 条）。

```pwsh
$p = '<③非受管 的路径>'
Get-ChildItem $p -Force | Select-Object Name
Test-Path "$p\Docs\devlog"
(Select-String -Path "$p\PROJECT_PROGRESS.md" -Pattern '^\| `t-').Count
Test-Path "$p\check-docs.ps1"
```

**验收点**：`PROJECT_PROGRESS.md` / `.dsh` / `.gitignore` / `Docs` 都在（原 `README.md` 仍在）·
`Docs/devlog` = **True** · 账行数 = **1** · `check-docs.ps1` = **False**（模板**故意**不放桩，ARCHITECTURE 红线 22）

**5. 验 ③ 非受管 · 手动选择文件**

**先重建靶子**（上一步已经把它初始化了，不复原验不出勾选）：

```pwsh
pwsh -File ./tools/init-accept-target.ps1 -Cleanup
pwsh -File ./tools/init-accept-target.ps1
```

⚠️ 重造后**路径会变**。项目页里把旧的移除、新的登记进来。

点进新的非受管靶子 → 点「**手动选择文件**」→ 确认层标题「**手动选择文件 · 勾要补的那几个**」。

**该看到**：
- 三个复选框：`PROJECT_PROGRESS.md`、`.dsh/handoff.yaml`、`.gitignore`（一个都没勾）
- 写「已勾 0 项」，下一行「**一个都没勾 —— 不会写任何文件。**」
- 「建」按钮**置灰**

**只勾 `.dsh/handoff.yaml`** → 按钮变亮，写「已勾 1 项」。点「建」→ 绿字「项目已建好：…」。

```pwsh
$q = '<新造出来的 ③非受管 路径>'
Get-ChildItem $q -Force | Select-Object Name
Test-Path "$q\PROJECT_PROGRESS.md"
Test-Path "$q\Docs\devlog"
```

**验收点**：`.dsh` 在、`.gitignore` 不在 · `PROJECT_PROGRESS.md` = **False**（没勾就不许写）·
`Docs/devlog` = **False**（**这条最容易错**：只勾配置文件时不该顺手建 devlog 目录）

**6. 验对照（三个按钮都不该出现）**

点进「对照受管」那张卡（账表有 1 行账）。

**验收点**：不出现「这个项目还没有任务账」· 不出现「这不是受管项目」·
三个按钮（拷模板初始化 / 一键初始化 / 手动选择文件）**一个都不该出现**

---

## 【注意】

1. **全程只在临时靶子里点**。真仓库（`D:\Projects\example-repo`）账表一行都不许动 ——
   2026-11-29 拿真仓库当真靶子，账本里多了一条空壳账行，事后改名 + 补内容 + 写修订记录。
2. **重启不是刷新**。`/limbs/handoff-create` 不在 `host-status.json` 里就是 Host 旧代码，
   点按钮只会报「请求失败」——那是**没重启**，不是代码坏了（现在 404 且无业务码会直说「重启」）。
3. **第 5 步必须先重建靶子**。非受管靶子被第 4 步初始化过就变成受管了，届时「手动选择文件」根本不会出现。
4. **验完把三个工作区从项目页移除**，再跑 `pwsh -File ./tools/init-accept-target.ps1 -Cleanup`。
5. **发现不对先抄现场**：点之前页面写了什么、点之后绿字/红字原文、`host-status.json` 的 `pid`。
   报错先要日志。

---

## 【验收】

派活方（我）要跑的命令 —— 你验完把输出贴回来：

```pwsh
# ① 三桥状态（应含 /limbs/handoff-create，status=mounted）
$a = Get-Content "$env:DSH_HOME\dsh-limbs\host-status.json" -Raw | ConvertFrom-Json
$a.bridges.handoff.routes
$a.pid

# ② 账表空靶子：原有正文必须一字不改、账行必须恰好 1 行
$p = '<第 3 步用的 ledger-empty 路径>'
Get-Content "$p\PROJECT_PROGRESS.md" -Raw

# ③ 非受管靶子：勾选只写勾中的（PROJECT_PROGRESS.md 与 Docs/devlog 都该是 False）
$q = '<第 5 步用的 unmanaged 路径>'
Get-ChildItem $q -Force | Select-Object Name

# ④ 对照靶子：确认没被任何按钮误伤
git -C '<对照受管 路径>' status --short
```

**判据（四条全过才算过）**：

| # | 判据 | 不过说明什么 |
|---|---|---|
| 1 | `host-status.json` 含 `/limbs/handoff-create` 且 `mounted` | Host 没重启，验的是旧代码 |
| 2 | 账表空靶子：两句原文都在 + 账行恰好 1 行 | `seed` 盖了原有正文，或没插进去 |
| 3 | 非受管靶子（勾选后）：`PROJECT_PROGRESS.md` = False **且** `Docs/devlog` = False | 勾选子集没生效，或目录被无条件建出来 |
| 4 | 对照靶子 `git status --short` 为空 | 空态误报，或按钮在正常项目里也出现了 |

**第 4 条不空就立刻停手回报** —— 说明判据写错了，在正常项目上按下去会真写盘。

---

## 附：为什么 ② 必须是 `mode=seed` 而不是 `mode=create`

这不是设计偏好，是实测出来的死循环（2026-12-03 拿真靶子跑过）：

```
开工前账行数: 0
走 create 之后账行数: 0（created=true，跳过=["PROJECT_PROGRESS.md"]）
  ⇒ create 补得上账行吗: false
走 seed 之后账行数: 1（created=true，appended=true）
  ⇒ seed 补得上账行吗: true
```

`create` 的规矩是「已存在就跳过、不覆盖」，而账表空的项目**恰好有** `PROJECT_PROGRESS.md`
（只是里面没账行）→ 整个文件被跳过 → 账行永远是 0 → `upsertLedgerRow` 永远找不到锚点 →
**收尾永远写不进去**。所以 ② 必须走 `seed`：它只认「有没有账行」，有正文就追加、
没有就连表头一起补。
