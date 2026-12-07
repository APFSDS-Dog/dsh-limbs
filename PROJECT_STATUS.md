# 项目状态总账 ·《dsh-limbs》

> **本文件只装「半年后仍成立」的事** —— 它是**地图与索引**，不是流水账。
> 会随进度变化的（卡点 / 下一步 / 待拍板）→ `PROJECT_PROGRESS.md`
> 这个任务做了什么 → `Docs/devlog/`
> 怎么跑起来 → `README.md`
>
> 最后核对：2026-12-07（⚠️ 每次改动**逐项对照磁盘实际文件**，不凭记忆）
> `check_docs.py` 会守这一行：日期早于本文件最后一次 git 提交时给 ⚠️，写坏成非 `YYYY-MM-DD` 则报红。

---

## 〇、权威性地图（想知道什么 → 看哪份）

| 想知道 | 去哪 |
|---|---|
| 硬契约：红线 / 协作规则 / 技能路由 | `AGENTS.md`（仓库根，唯一真源） |
| **什么内容该写进哪份文件** | `DOCS_LAYOUT.md` |
| **工程分层 / 代码规则 / 命名约定** | `ARCHITECTURE.md` |
| 当前状态（事实）/ 目录职责 | **本文件** |
| 迄今做过啥 / 卡点 / 下一步 / 待拍板 | `PROJECT_PROGRESS.md` |
| 每个任务干了什么、为什么这么定 | `Docs/devlog/` 最新一份 |
| 设计要什么、为什么 | `Docs/design/` |
| 怎么搭、怎么配、机器环境 | `Docs/tech/` |
| 怎么操作 / 怎么跑起来 | `README.md` |
| 重复用的流程 | 技能（清单见 `DOCS_LAYOUT.md` §一 ⑨） |

---

## 一、工程身份

| 项 | 内容 |
|---|---|
| 项目名 | 《dsh-limbs》 |
| 领域 / 定位 | DSH 插件：模型选择器 · 模型管理 · 复盘 · 窗口交接（模块号见 `Docs/design/PRD.md`） |
| 工程根 | `D:\Projects\example-repo`（**换机器按主机名查 `Docs/tech/机器环境档案.md`**） |
| 技术栈 | 原生 ESM JavaScript（**无构建步骤**）+ DSH 插件宿主 API（cordis） |
| 当前阶段 | v0.2（v0.1.0 已发布上架） |
| 数据源 | **无数据表** —— 插件只读写 JSON 配置与 `<DSH_HOME>` 下的状态文件（`dsh-limbs/`：模型档位、令牌、**复盘报告**） |
| 发布物 | `lib/` · `assets/` · `locale/` · `icon.svg` · `cordis.patch.yml` · `README.md`（**真源是 `package.json` 的 `files` 白名单，以它为准**）。⚠️ **`Docs/` 不进包** —— 它只留在仓库里给开发者看 |

> ⚠️ **多机开发**：路径按 `hostname` 查表，别把某一台机器的盘符写成"工程根"。机器相关路径统一放 `Docs/tech/机器环境档案.md`。

---

## 二、实测状态快照

> ⚠️ 本小节**是唯一允许写具体数字的地方** —— 因为它标了核对日期，是"**当时的事实**"，不是永久断言。
> 每次核对**重写整节**，不要追加（追加必腐坏）。

**核对日期：2026-12-07**

| 项 | 实测值 | 怎么核的 |
|---|---|---|
| JS 源文件 | `lib/` 平铺 11 个（+ `lib/model-management/1` 个 = 递归 12） | `Get-ChildItem lib -File` / `-Recurse -Filter *.js` |
| JS 工具脚本 | `tools/` 2 个（`.mjs`：选择器渲染回归 + 收尾验收靶子） | `Get-ChildItem tools -Filter *.mjs` |
| PowerShell 工具 | 15 个（真机操作 / 造临时靶子 / 诊断） | `Get-ChildItem tools -Filter *.ps1` |
| Python 工具 | 1 个（`tools/compare.py`，并排对比图） | `Get-ChildItem tools -Filter *.py` |
| 随包技能 | `assets/skills/` 7 个 `proj-*`（模块九注册进 `ctx.skills`；`proj-intake` 于 2026-12-04 Q21 新增） | `Get-ChildItem assets\skills -Directory` |
| 文档数 | **不写死** —— 以 `check-docs.ps1` 的「扫描文档: N 份」为准 | `pwsh -File ./check-docs.ps1` |
| 文档自检 | **全绿，无跳过项**（技能已随包装上，不再有「未安装跳过」）⚠️ 但「ARCHITECTURE 覆盖全部源文件」那项是**空跑**：`source_dirs: []` 未配置 → 直接返回通过、不扫任何文件（`source_exts` 里也没有 `.js`）。新增 lib 文件时要**手工**补 ARCHITECTURE 登记 —— `http-origin.js` 就是这么补的。要不要配置这项检查挂在 `PROJECT_PROGRESS.md` §3.3 待拍板 | 同上 —— ⚠️ **不能用 `python check_docs.py`**，本机 `python` 是 WindowsApps 占位桩；**项数以脚本输出为准，不写死** |
| 依赖 / 插件 | 无自带依赖（`node_modules` 不进包）；`peerDependencies` 只有 **`@deepseek-ai/schemastery`（`>=3.18.2`，`peerDependenciesMeta` 标 `optional: true`，模块三 Host Config 用）** 一项。`react` / `cordis` 由宿主注入，**不在 peer 声明里** | `package.json` 的 `peerDependencies` / `peerDependenciesMeta` |
| 离线测试 | **不写死套数与条数** —— 模型管理 / UI 壳 / 复盘 / **复盘落盘** / **落点冒烟** / 设置跳转 / 窗口交接 / 模块八配置 / 模块八一级页 / 模块八二级页 / **模块八新建项目** / **模块八初始化三入口** / **模块八登记新工作区** / **收尾四道闸** / **收尾失败路径** / **同源判据** / **Host 三桥挂载** / **模块八全局默认层** / **模块九技能**，另有选择器回归；清单与条数都以 `README.md` §开发 与各脚本自己的输出为准。⚠️ `closeout-test` 需要 spawn 自检命令，**在 workspace-write 沙箱下必然失败**（`spawn EPERM`），要全权限才跑得完 | `$env:ELECTRON_RUN_AS_NODE='1'; & '<DSH exe>' .dev\<test>.mjs` |
| `/limbs/*` 路由 | **八条**（档位 1 / 复盘 2 / 交接 5），三个桥位（`modelSettings` / `review` / `handoff`）各登记各的；真机以 `<DSH_HOME>/dsh-limbs/host-status.json` 的 `bridges` 为准；源码以 `lib/*.js` 里 `export const …ROUTE = '/limbs/…'` 的常量为准（`lib/client.js` 里的同名路径串是客户端回退默认值，不新增路由） | 同上文件；`tools/host-diagnose.ps1` |
---

## 三、目录职责

> 只写**稳定**的目录职责；增删目录时同步改这里。
> 文档层的职责边界在 `DOCS_LAYOUT.md`，本节只讲**工程目录**。

| 目录 | 装什么 | 不进 git？ |
|---|---|---|
| `Docs/` | 全部文档（**含随包发布的插件文档**，见 `DOCS_LAYOUT.md`） | — |
| `lib/` | 全部源码：Host 半边 `host.js` · Client 半边 `client.js` · `model-management/` · 复盘报告落盘 `review-store.js` · 模块九技能注册 `skills.js` · 模块七交接 `handoff.js` · 模块八配置/收尾/新建 `handoff-config.js` / `handoff-closeout.js` / `handoff-actions.js` / `handoff-create.js` · HTTP 同源与令牌判据 `http-origin.js`（**全插件唯一一份**，五处路由都 import 它） · 三桥挂载诊断 `host-status.js` | — |
| `assets/` | **随包发布的数据**：目前只有 `assets/skills/`（7 个 `proj-*` 技能的唯一源）。⚠️ 它**不是本项目文档**，`check_docs.py` 的 `skip_dirs` 已排除；技能本身由 `skill_dirs` 单独检查 | — |
| `tools/` | 真机操作与回归脚本（PowerShell + mjs） | — |
| `locale/` | 插件多语言 | — |
| `.dev/` | 离线测试与只读排查脚本 | ⚠️ 仅忽略 `node_modules/`（脚本入库） |
| `.dsh/` | 项目级配置（`handoff.yaml` = 模块七真写闸） | ⚠️ 只忽略 `handoff.yaml` 这一份（`.gitignore` 锚定 `/.dsh/handoff.yaml`），不是整个目录 |
| `shots/` | 真机证据图 | ✅ 忽略 |
| `_tmp/` | 草稿与临时产物 | ✅ 建议忽略 |

> 本项目**没有** `Tests/`、`_delivery/`、`_archive/` —— 测试放在 `.dev/`（不进包），交付物直接走 GitHub Release。**不为了齐整去建空目录。**
>
> **`.dev/` 的脚本为什么入库**（2026-11-21）：它们是「怎么验证」的唯一载体，曾因不进 git 丢过一次（被压成一行、无备份）。发布边界由 `package.json` 的 `files` 白名单控制，不需要 gitignore 兜底。`.dsh/handoff.yaml` 相反 —— `write: true` 入库等于「默认允许真写」，必须整份忽略。

---

## 四、外部依赖与工具

| 工具 / 服务 | 用途 | 备注 |
|---|---|---|
| DSH 桌面版 | 插件宿主（`0.2.2-rc.5` 起验证过） | 路径**不写死**，见机器环境档案 |
| Electron（随 DSH） | 当 Node 跑离线测试（本机 PATH 无 node） | `ELECTRON_RUN_AS_NODE=1` |
| GitHub · `APFSDS-Dog/dsh-limbs` | 源码与 Release | `v0.1.0` 已发布，topic `dsh-plugin`；**仓库名大小写以 `APFSDS-Dog` 为准**（2026-11-27 按 GitHub 重定向提示统一） |
| awesome-dsh-plugin 市场 | 收录条目 | 条目名 **全小写** `apfsds-dog__dsh-limbs.yml`（上架时冻结的形态，**不改**），已合并 |

---

## 五、当前阶段与指针

- **当前阶段**：v0.2 → 详情见 `PROJECT_PROGRESS.md`
- **卡点 / 下一步 / 待拍板**：**不在本文件** → `PROJECT_PROGRESS.md`
