# 项目状态总账 · dsh-limbs

> **本文件只装「半年后仍成立」的事** —— 它是**地图与索引**，不是流水账。
> 会随进度变化的（卡点 / 下一步 / 待拍板）→ `PROJECT_PROGRESS.md`
> 这个任务做了什么 → `Docs/devlog/`
> 怎么跑起来 → `README.md`
>
> 最后核对：2026-12-15（⚠️ 每次改动**逐项对照磁盘实际文件**，不凭记忆）

---

> ⚠️ 本文件由 dsh-limbs 维护的部分请勿手改（手改会被下一次投影覆盖）；
> 没有标记的小节是人写的，插件不碰。

---

## 〇、权威性地图（想知道什么 → 看哪份）

| 想知道 | 去哪 |
|---|---|
| 硬契约：红线 / 协作规则 / 技能路由 | `AGENTS.md`（仓库根，唯一真源） |
| **工程分层 / 代码规则 / 文件该放哪 / 命名约定** | `ARCHITECTURE.md` |
| 当前状态（事实）/ 目录职责 | **本文件** |
| 迄今做过啥 / 卡点 / 下一步 / 待拍板 | `PROJECT_PROGRESS.md` |
| 每个任务干了什么、为什么这么定 | `Docs/devlog/` 最新一份 |
| 设计要什么、为什么 | `Docs/design/` |
| 怎么搭、怎么配、机器环境 | `Docs/tech/` |
| 怎么操作 / 怎么跑起来 | `README.md` |
| 重复用的流程 | 技能（`assets/skills/` 的 `proj-*`） |

---

## 一、工程身份

| 项 | 内容 |
|---|---|
| 项目名 | 《dsh-limbs》 |
| 领域 / 定位 | DSH 插件：模型选择器 · 模型管理 · 复盘 · 窗口交接（模块号见 `Docs/design/PRD.md`） |
| 工程根 | `D:\Projects\dsh-limbs`（**换机器按主机名查 `Docs/tech/机器环境档案.md`**） |
| 技术栈 | 原生 ESM JavaScript（**无构建步骤**）+ DSH 插件宿主 API（cordis） |
| 当前阶段 | **v0.3.1 已打 tag 并推 `origin`（2026-12-13），GitHub Release 仍停在 `v0.2.0`**（2026-12-15 核对）—— 0.3.0 收口写盘架构（删令牌、面板收尾改走 Agent）；六角体检四批修复（数据守卫 / 体验 / 测试基建 / 安全加固）；0.3.1 补齐三段收尾动作（收尾 / 收尾并提交 / 收尾并推送，推送每次确认）。六个落地模块全部完成；2b / 4 / 5 / 6 四个未做模块带进下一阶段，对外发版动作仍待项目主定 |
| 数据源 | **无数据表** —— 插件只读写 JSON 配置与 `<DSH_HOME>` 下的状态文件（`dsh-limbs/`：模型档位、项目登记簿、复盘报告）。0.3.0 起**不再有令牌** |
| 平台 | **仅 Windows**（`package.json` 的 `dsh.bundle.platforms` = `["win32"]`）—— mac / Linux 不装、不适配 |
| 发布物 | `lib/` · `assets/` · `locale/` · `icon.svg` · `cordis.patch.yml` · `detail/`（插件详情页） · `README.md`（**真源是 `package.json` 的 `files` 白名单，以它为准**）。⚠️ **`Docs/` 不进包** |

> ⚠️ **多机开发**：路径按 `hostname` 查表，别把某一台机器的盘符写成"工程根"。机器相关路径统一放 `Docs/tech/机器环境档案.md`。

---

## 二、实测状态快照

> ⚠️ 本小节**是唯一允许写具体数字的地方** —— 因为它标了核对日期，是"**当时的事实**"，不是永久断言。
> 每次核对**重写整节**，不要追加（追加必腐坏）。

**核对日期：2026-12-15**

| 项 | 实测值 | 怎么核的 |
|---|---|---|
| JS 源文件 | `lib/` 平铺 15 个（+ `lib/model-management/` 1 个 = 递归 16） | `Get-ChildItem lib -Recurse -Filter *.js -File` → 16 个 |
| JS 工具脚本 | `tools/` 2 个 .mjs（`render-check.mjs` + `probe-client-chunk.mjs`） | `Get-ChildItem tools -Filter *.mjs` |
| PowerShell 工具 | 15 个（真机操作 / 造临时靶子 / 诊断） | `Get-ChildItem tools -Filter *.ps1` |
| Python 工具 | 1 个（`tools/compare.py`） | `Get-ChildItem tools -Filter *.py` |
| 随包技能 | `assets/skills/` 4 个 `proj-*`（模块九注册进 `ctx.skills`） | `Get-ChildItem assets\skills -Directory`；本会话技能目录已列出 4 个 `proj-*` |
| 模型侧工具 | 6 个：`limbs_state` / `limbs_close` / `limbs_facts` / `limbs_edit` / `limbs_decide` / `limbs_render`（五写一读；写入口带 `guardStateForWrite` 真源守卫） | `lib/limbs-tools.js` 的 `*_TOOL_NAME` 导出 + `guardStateForWrite(` 调用点（6 处）；`limbs_state` 本会话实调通 |
| 离线测试 | **30 套**，一条命令 `npm test`（默认跳过要真 `DSH_HOME` 的 `review-home-smoke`）。主机常规 shell：**30 passed, 0 failed**；DSH 受限沙箱会话里跑：**29 / 30**，唯一失败是 `template-check-stub-test` 的 `execFile` 被沙箱拒绝管道式 stdio（`spawn EPERM`），属环境限制不是插件缺陷 | `node .dev/run-all.mjs`（2026-12-15 主机与受限会话各跑一次） |
| 文档自检 | **8 项**（③ 拆成账本 / 待拍板·已拍板 / 快照三条，⑤ 拆成 `node --check` 与未使用 import 两条） | `pwsh -File ./check-docs.ps1` → `通过 8 / 失败 0 / 跳过 0`（2026-12-15） |
| 依赖 / 插件 | 无自带依赖（`node_modules` 不进包）；**无 `peerDependencies`**；`react` / `cordis` 由宿主注入 | `package.json`（无 `dependencies` / `peerDependencies` / `peerDependenciesMeta`） |
| 发布平台 | **仅 Windows**：`dsh.bundle.platforms: ["win32"]`（mac / Linux 不装、不适配） | `package.json` 的 `dsh.bundle.platforms` |
| 发布包 | `npm pack --dry-run` 共 **31 个文件**（`dsh-limbs-0.3.1.tgz`），`Docs/*` 命中 0；`files` 白名单覆盖 `lib/*.js` · `assets` · `locale/*.json` · `cordis.patch.yml` · `icon.svg` · `detail/` · `README.md` · `LICENSE` | `npm pack --dry-run --json --cache _tmp/npm-cache` |
| /limbs/* 路由 | **七条**（档位 1 / 复盘 2 / 交接 4），三个桥位各登记各的；令牌判据只剩 `http-origin.js` 一份 | `<DSH_HOME>/dsh-limbs/host-status.json` 三桥均 mounted、`webServer` active、`error` null（2026-12-15 复核） |
| CI | GitHub Actions 双 job（离线测试 / 文档自检），windows-latest + node 24 | `.github/workflows/ci.yml` |
| 版本与标签 | `package.json` version **0.3.1**；本地与 `origin` 的 tag `v0.3.1` 都指向 `5a9dfdf`；GitHub Release 最新仍是 **v0.2.0**（没有 v0.3.1 Release） | `package.json`；`git log -5 --oneline --decorate`；`gh api repos/APFSDS-Dog/dsh-limbs/git/matching-refs/tags/v0.3`；`gh release list` |
| DSH 兼容声明 | `engines.dsh` = `>=0.2.0 <0.4.0-0`；**已验 0.2.2-rc.5 与 0.3.0-rc.2**（2026-12-15 在 0.3.0-rc.2 上复核：三桥挂载正常、六个集成面全在、注入与工具可用） | `package.json`；`runtime/primary-runtime/runtime.json` 的 `desktopVersion`；`dsh-app-boot/lib/index.js:1423` 的 `satisfies()` 用 `semver.satisfies(v, range, { includePrerelease: true })`，实测 `0.3.0-rc.2` 判 true、`0.4.0-rc.1` 判 false |

---

## 三、目录职责

> 只写**稳定**的目录职责；增删目录时同步改这里。
> 文档层的职责边界在 `ARCHITECTURE.md` §三，本节只讲**工程目录**。

| 目录 | 装什么 | 不进 git？ |
|---|---|---|
| `Docs/` | 全部文档（含随包发布的插件文档） | — |
| `lib/` | 全部源码：Host 半边 `host.js` · Client 半边 `client.js` · `model-management/` · **状态真源与投影**：`state.js`（`.dsh/limbs/state.json`）/ `render.js`（Markdown 投影）/ `migrate.js`（旧 Markdown 迁移）/ `recover.js`（投影前回收磁盘上多出来的账行与 devlog）· 模型侧六个工具 `limbs-tools.js` · 热注入 `inject.js` · 复盘报告落盘 `review-store.js` · 模块九技能注册 `skills.js` · 模块七交接 `handoff.js` · 模块八配置/新建 `handoff-config.js` / `handoff-create.js` · HTTP 同源判据 `http-origin.js`（**全插件唯一一份**，handoff-config / handoff-create / host / review-store 四处都 import 它） · 三桥挂载诊断 `host-status.js` | — |
| `assets/` | **随包发布的数据**：目前只有 `assets/skills/`（4 个 `proj-*` 技能的唯一源）。⚠️ 它**不是本项目文档**，由 `.dev/skills-test.mjs` 单独校验 | — |
| `tools/` | 真机操作与回归脚本（PowerShell + mjs） | — |
| `locale/` | 插件多语言 | — |
| `.dev/` | 离线测试与只读排查脚本 | ⚠️ 仅忽略 `node_modules/`（脚本入库） |
| `.dsh/` | 项目级配置：`handoff.yaml`（模块七真写闸）、`limbs-rules.md`（**插件规则，必须入库**）、`limbs/state.json`（**状态真源，不入库** —— 投影出的 Markdown 已是备份） | ⚠️ 只忽略 `handoff.yaml` 这一份（`.gitignore` 锚定 `/.dsh/handoff.yaml`）与 `limbs/` 子目录，不是整个目录 |
| `shots/` | 真机证据图 | ✅ 忽略 |
| `_tmp/` | 草稿与临时产物 | ✅ 建议忽略 |

> 本项目**没有** `Tests/`、`_delivery/`、`_archive/` —— 测试放在 `.dev/`（不进包），交付物直接走 GitHub Release。**不为了齐整去建空目录。**
>
> **`.dev/` 的脚本为什么入库**（2026-11-21）：它们是「怎么验证」的唯一载体，曾因不进 git 丢过一次（被压成一行、无备份）。发布边界由 `package.json` 的 `files` 白名单控制，不需要 gitignore 兜底。`.dsh/handoff.yaml` 相反 —— `write: true` 入库等于「默认允许真写」，必须整份忽略。
>
> **0.3.0 删掉的文件**（2026-12-12）：`lib/handoff-actions.js` 与 `lib/handoff-closeout.js`，连同 `/limbs/handoff-closeout` 路由、`commitHandoff` 与令牌机制一起删除；面板收尾改成给会话里的 Agent 发「任务收尾」指令。

---

## 四、外部依赖与工具

| 工具 / 服务 | 用途 | 备注 |
|---|---|---|
| DSH 桌面版 | 插件宿主（`0.2.2-rc.5` 实测过） | 路径**不写死**，见机器环境档案；`engines.dsh` = `>=0.2.0 <0.4.0-0`（上限放到 0.4，`cd27ddd`），仍只在这个版本验过 |
| Node | 跑 `.dev` 离线测试 | 本机另有系统 `node` v26；DSH 自带 v24.21.0，与真机同版本（2026-12-15 用自带 node 复跑 30 套全绿）。**别拿系统 node 26 跑 DSH 自己的 CLI** |
| Electron（随 DSH） | 无系统 node 时的备用跑法 | `$env:ELECTRON_RUN_AS_NODE='1'; & <DSH exe> <script.mjs>` |
| GitHub · `APFSDS-Dog/dsh-limbs` | 源码与 Release | 最新 Release `v0.2.0`（2026-12-11）；`v0.3.1` 已打 tag 并推 `origin`（本地与远端 tag 都在），但 GitHub Release 还没有 `v0.3.1`（2026-12-15 查）。topic `dsh-plugin`；**仓库名大小写以 `APFSDS-Dog` 为准**（2026-11-27 按 GitHub 重定向提示统一） |
| awesome-dsh-plugin 市场 | 收录条目 | 条目名 **全小写** `apfsds-dog__dsh-limbs.yml`（上架时冻结的形态，**不改**），已合并 |

---

## 五、当前阶段与指针

- **当前阶段**：**v0.3.1 已打 tag 并推 `origin`，GitHub Release 仍停在 `v0.2.0`**（2026-12-15 核对）。旧账 `t-20261212-03`（六角体检四批修复）后来已由 `c0c6136` 入库并推送；该会话末段的「收尾并推送」第三按钮已随 `5aa9a03` 入库，`cd27ddd` 把 `engines.dsh` 上限收到 `<0.4.0-0`、`5a9dfdf` 把版本抬到 `0.3.1`。补收尾记在 `t-20261215-01`，详情见 `PROJECT_PROGRESS.md`
- **卡点 / 下一步 / 待拍板**：**不在本文件** → `PROJECT_PROGRESS.md`
- **体检结论与执行状态**：`Docs/design/审计-2026-12-12-六角体检.md`
