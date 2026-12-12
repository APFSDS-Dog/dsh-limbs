# 工程架构与代码规则 ·《dsh-limbs》

> 本文件管**工程长什么样、代码规则是什么**。
> 文档该放哪、每份写什么 → 2026-12-07 起不再单设规则文件（旧的 `DOCS_LAYOUT.md`
> 已归档到 `Docs/archive/legacy-docs/`）：**状态在 `.dsh/limbs/state.json`，
> 其余文档按 §三 的目录职责放。**
>
> 最后核对：2026-12-07

---

## 一、分层与依赖方向

> 写清"谁可以调谁"，**依赖方向单向**才不会被搅成泥。
> 本工程是 DSH 插件，天然分**两半**：Host 半（Node 侧）与 Client 半（浏览器侧），
> 两半之间**只能**通过 `/limbs/*` HTTP 路由通信，不共享任何模块。

```
┌──────────────────────────────────────────────────────────┐
│  Client 半（浏览器）  lib/client.js —— 全部 UI 都在这一个文件 │
│  模型座位 · 设置分区 · 复盘面板 · 项目管理页 · 插件主区宽页      │
└──────────────────────────┬───────────────────────────────┘
                           │ fetch('/limbs/*') + x-limbs-token + 同源
                           ▼
┌──────────────────────────────────────────────────────────┐
│  入口层   lib/host.js  apply()                            │
│          注册工具 / 命令 / 技能 → 等 webServer → 挂各桥        │
├──────────────────────────────────────────────────────────┤
│  接口层   handoff-config.js / handoff-create.js           │
│          review-store.js · limbs-tools.js（六个工具执行体） │
│          ← HTTP 适配、同源校验、参数收敛                    │
├──────────────────────────────────────────────────────────┤
│  领域层   handoff.js（账表解析 / 配置读写 / 热层 / 权限档）  │
│          inject.js（新注入：从 state 取四段 + 插件规则段）    │
│          http-origin.js（同源判据，全插件唯一一份）         │
├──────────────────────────────────────────────────────────┤
│  数据层   model-management/levels.js（纯数据 + 纯函数）      │
│          state.js（状态模型真源）· render.js（state→投影）    │
│          migrate.js（旧 Markdown→state，一次性）              │
│          recover.js（磁盘多出来的账行/devlog 回收进 state）   │
│          assets/skills/（随包技能）· locale/（文案）          │
└──────────────────────────────────────────────────────────┘
        ↑ 只允许向上依赖，禁止反向（领域层不许 import 接口层）
```

| 层 | 放什么 | 不许做什么 |
|---|---|---|
| 数据层 | `model-management/levels.js`（档位表与纯函数）、`assets/skills/`、`locale/` | 不含 IO、不 import 任何运行时包 |
| 领域层 | `handoff.js`（账表解析 / 配置读写 / 热层 / 权限档）、`http-origin.js` | 不碰 webserver 注册、不碰 React |
| 接口层 | `handoff-config.js` / `handoff-create.js` / `review-store.js` | 不重复实现领域规则，只做适配与校验 |
| 入口层 | `host.js` 的 `apply()`：注册与挂载顺序 | 不写业务规则 |
| Client 半 | `client.js`（**只能有一个文件**，见 §三） | 不直接读写文件，一律走 `/limbs/*` |

> ⚠️ 唯一的例外是 `host-status.js`：它只被入口层用（记录挂载结果），不参与业务，
> 也不许被领域层反向 import。

---

## 二、数据流

> **一条主链路写清楚：数据从哪来 → 经过什么 → 到哪去。**
> 这是新人（和 AI）理解工程最快的一张图。

```
lib/host.js   apply()
  → mountHandoff(ctx)                          // 模块七：工具 + agent/pre-step 装配器；不碰 webServer，先挂
  → ctx.inject(['webServer'], mountWeb)        // webServer 晚到，用 inject 等它，不在 apply() 里当场 get
      → createModelSettingsBridge / createReviewStore / createHandoffConfigBridge
      → createCreateBridge 的 routes 并进既有 handoff 桥位
      → 挂载结果由 host-status.js 落盘：<DSH_HOME>/dsh-limbs/host-status.json

lib/client.js  apply()
  → 读 index 注入的全局对象 __DSH_LIMBS_HANDOFF__ / __DSH_LIMBS_REVIEW__
    （Host 侧由 handoff-config.js / review-store.js 经 webserver/index-inject 推 kind: 'global' 一行，
      桌面端不经过 tapIndex，所以两条通道都要有）
  → slots.inject(...) 注册座位 / 侧栏页 / 设置分区（hook 无条件调用）
  → 用户动作 → fetch('/limbs/*')（带令牌 + 同源校验）→ Host 侧上面那些 serveXxx
  → JSON 回页面 → 渲染

模块七两条链路，方向相反、落点不同
  ① 读 → 注入（每个 turn 都跑，纯只读）
     PROJECT_PROGRESS.md + Docs/devlog/ + PROJECT_STATUS.md
       → readHandoffInputs → composeHotLayer
       → createHandoffAssembler → ctx.on('agent/pre-step')
       → 注入一条 kind = HANDOFF_HOT_LAYER_KIND 的用户消息（**不占用** system prompt 区段）
  ② 写 → 收尾（闸两道：项目 `.dsh/handoff.yaml` 的 `write: true` + 权限档 read-only 不写）
     Agent 调 limbs_close → 写任务 + 账行 + 重建投影；面板「收尾」按钮只发指令，不直接写盘
```

**单一源在哪**：

| 事实 | 唯一源 | 不许在别处复述 |
|---|---|---|
| `/limbs/*` 每条路由的名字 | 各管自己的那几个常量：`handoff-config.js` 的 `HANDOFF_CONFIG_ROUTE` / `HANDOFF_PROJECT_ROUTE` / `HANDOFF_CREATE_ROUTE` / `HANDOFF_BRIDGE_ROUTE` · `host.js` 的 `MODEL_SETTINGS_ROUTE` · `review-store.js` 的 `REVIEW_ROUTE` / `REVIEW_BRIDGE_ROUTE` | `handoff-create.js` 只 `export { … }` **重导出**，绝不写第二份字面量；`client.js` 里那几条字符串只是旧 Host 桥接缺字段时的兜底值，**不是**路由真源 |
| 模块七 / 模块八配置的键与默认值 | `handoff.js` 的 `DEFAULT_HANDOFF_CONFIG`（值）+ `handoff-config.js` 的 `HANDOFF_CONFIG_KEYS`（键清单） | 界面文案只说「要 / 不要」，不抄默认数值；`PUT` 只收补丁，别按默认值重算 |
| 新建项目的模板内容 | `handoff-create.js` 的 `buildProjectTemplate()`（**纯函数**） | Client 侧不再写一份模板；`templateProgressMarkdown()` 只从它取内容 |
| 账行的列序 / 状态词 / 滑窗行数 | 状态词 `LEDGER_STATUSES` 与任务 id 文法 `TASK_ID_PATTERN` 在 `state.js`（数据层真源，`handoff.js` 只 re-export）；列序 `LEDGER_COLUMNS` / 滑窗行数 `LEDGER_RECENT_LIMIT` 在 `handoff.js` | 模板、解析、校验三处全引用它（`handoff-create.js` 的首行也只调 `renderLedgerRow`），不在别处抄一份列名 |
| 跨项目技能 | `assets/skills/<proj-xxx>/SKILL.md` | 任何项目的 `.dsh/skills/` 都不许拷一份；用户级 `~/.dsh/skills` 是**覆盖**用的，不是第二真源 |
| 插件规则的文件名与优先级链 | `handoff.js` 的 `LIMBS_RULES_PATH` + `composeLimbsRules()` | 别处不许再写死这个路径字面量；界面只显示「有 / 没有」，不抄正文 |
| 插件状态文件 | 全部落在 `<DSH_HOME>/dsh-limbs/` 一层：`model-settings.json`（模块二档位）、`defaults.yaml`（全局默认层）、`project-registry.json`（模块八项目显示名 / 取消管理标记，面板私有）、`reviews/`（模块三报告）、`host-status.json`（三桥诊断） | 文档只给路径形状，不写绝对路径；`host-status.json` / `project-registry.json` 都不是项目真源 —— 桥位名仍由 `HOST_BRIDGES` 给，项目数据仍以项目里的 `state.json` / `.dsh/handoff.yaml` 为准 |
| 模块二档位枚举 | `lib/model-management/levels.js` 的 `REASONING_LEVELS` / `DEFAULT_SETTINGS` / `mapLegacyReasoning` | `client.js` 的 `MM_FALLBACK_LEVELS` 只用于 **Host 缺席时降级**，离线测试逐项比对两份，防漂移 |
| Host 三桥的桥位清单 | `host-status.js` 的 `HOST_BRIDGES`（三个固定桥位） | `host.js` 只按名 `status.record(...)`；新路由**并进**既有桥位，不新增桥位 |
| 复盘报告的保留策略 | `review-store.js` 的 `REVIEW_KEEP_COUNT` / `REVIEW_KEEP_DAYS` | 清理只在 `pruneReviewReports` 里做，界面不写第二份天数 |

---

## 三、目录与文件结构约束

| 目录 | 结构约束 | 平铺还是分模块 |
|---|---|---|
| `lib/` | **平铺**：`host.js` · `host-status.js` · `handoff.js` · `handoff-config.js` · `handoff-create.js` · `review-store.js` · `skills.js` · `http-origin.js` · **`state.js`** · **`render.js`** · **`migrate.js`** · **`recover.js`** · **`inject.js`** · **`limbs-tools.js`** · `client.js` 全部直接躺在 `lib/` 根，之间只用相对路径 `./x.js` 互相 import。**唯一的子目录**是 `lib/model-management/`，里面只放 `levels.js`（纯数据 + 纯函数） | 平铺 + 一个专用子目录 |
| `lib/model-management/` | **只放纯数据 / 纯函数**，不许 import 任何运行时包、不许碰 IO —— 离线测试直接 import 它逐项核对 | 一个文件，不许再套子目录 |
| `lib/client.js` | Client 半边**只能有一个文件**：`dsh.client` 没有 entry 字段，浏览器侧 `require` 只认已注册的包名。**不许另开 `<x>.client.js` 再 import**，新界面在同一个文件里新开一节 + 新 `<style id>` | 单文件，按节（section）分隔 |
| `.dev/` | 离线测试 `.mjs`（`ELECTRON_RUN_AS_NODE=1` 跑）+ 只读排查脚本，**入库**（只忽略 `node_modules/`）。README 与各脚本自己的输出是测试清单的真源 | 平铺，一个测试一个文件 |
| `tools/` | 真机操作 / 造临时靶子 / 诊断脚本（`.ps1` / `.mjs` / `.py`），**入库**；不进发布包 | 平铺 |
| `assets/` | **随包发布的数据**，目前只有 `assets/skills/`（每个技能一个 `<proj-xxx>/SKILL.md`）。`package.json` 的 `files` 必须含 `"assets"` | 一个技能一个目录 |
| `Docs/` | 文档（含随包发布的插件文档）。**状态类内容不在这里**（那是 `.dsh/limbs/state.json`）；这里放设计稿、踩坑录、机器环境档案这类人读资料 | 按性质分 `design/` `tech/` `archive/` |
| `locale/` | 插件条目多语言（`zh.json` / `en.json`），经 `package.json` 的 `exports` 里的 `./locale/*.json` 对外 | 平铺，一门语言一个文件 |
| `.dsh/` | 项目级配置（`handoff.yaml` = 模块七真写闸）。**只忽略 `handoff.yaml` 这一份**，不是整目录 —— `write: true` 一旦入库就等于「默认允许真写」，别人 clone 下来直接能改台账。另有两处：`.dsh/limbs-rules.md`（插件规则，**必须入库**）与 `.dsh/limbs/state.json`（**状态模型真源，不入库** —— 投影出的 Markdown 已是备份） | 单文件忽略 + 一个子目录忽略 |
| `shots/` · `_tmp/` | 真机证据图 · 草稿与临时产物 | ✅ 忽略 |

> 🔑 **`lib/` 保持平铺** —— 这是本工程的硬约束，否则半年后必然长出子目录套子目录。
> 新模块**不按模块号建目录**（不建 `lib/module7/`、`lib/m8/`），而是按职责加一个 `lib/<模块>-<动作>.js`，
> 并在本文件 §三 / §五 各登记一行。真的需要目录时（如 `model-management/`）只允许**一层**，且只放纯数据 / 纯函数。

---

## 四、命名约定

| 类型 | 前缀 / 风格 | 例子 |
|---|---|---|
| 源码文件（Host） | `handoff-<动作>.js` —— 按**职责**切，不按模块号切；一个文件只干一件事 | `handoff-config.js`（配置读写）/ `handoff-create.js`（新建 HTTP） |
| 源码文件（通用） | 全小写 + `-` 连接；`review-store.js` / `host-status.js` / `skills.js` 这类「名词 + 名词」只表示一个职责，不表示层级 | `lib/host.js` · `lib/client.js` · `lib/review-store.js` |
| 导出常量 | 全大写 + `_` 连接，**名字里带出处**；路由常量统一以 `_ROUTE` 结尾 | `LEDGER_COLUMNS` / `HANDOFF_CONFIG_ROUTE` / `MODEL_SETTINGS_ROUTE` / `REVIEW_KEEP_COUNT` |
| Client 文案表 | 大写 `M8` 常量对象，中文文案**集中一处**，键用小写开头（`title` / `closeout`） | `M8.title` / `M8.closeout` / `M8.createHint` |
| Client 纯函数 | `m8p<动词>` —— **纯函数**，不碰 ctx、不碰网络，好离线测 | `m8pSortProjects` / `m8pDate` / `m8pKb` |
| Client 域函数 | `m8<动词>` —— **带副作用**或需要 ctx | `m8SessionRunning` / `m8RegisterWorkspace` / `m8Bridge` |
| Client 组件 | 首字母大写 `M8<名词>`（React 组件），文件名不必单独存在，全在 `client.js` 里 | `M8ProjectsPage` / `M8Modal` / `M8Viewer` |
| 图标 / 样式 | `M8P_ICONS` / `M8_CSS` / `M8_STYLE_ID` 三者绑定；CSS 类前缀 `m8p-`，模块一用 `.limbs-` —— **两套前缀不许混** | `.m8p-root` / `.limbs-trigger` |
| 测试文件 | `.dev/<主题>-test.mjs`；主题按被保护的模块或页面命名 | `.dev/handoff-create-test.mjs` / `.dev/projects-open-test.mjs` |
| 工具脚本 | 动词开头，`tools/<动词>-<对象>.<ext>`；一个脚本只干一件事 | `tools/host-diagnose.ps1` / `tools/reload-window.ps1` |
| 技能目录 | `proj-<流程>`（kebab-case，与 frontmatter 的 `name` 必须一字不差）；`sb-` 是上一代，不许混装 | `proj-closeout/` / `proj-stage-closeout/` |

**红线**：进入编译 / 构建链的标识符（文件名、模块名、类名、构建配置）**禁中文**；
`Docs/`、数据表、展示名（DisplayName）**可自由用中文**。

---

## 五、可扩展点（新增东西时改哪一处）

> 目的：让人**只改一处**就能加东西，而不是满仓库找散落的硬编码。

| 要加什么 | 改哪里 | 不用改哪里 |
|---|---|---|
| 一条新的 `/limbs/*` 路由 | ① 在 `handoff-config.js`（或归它管的那个文件）加 `HANDOFF_*_ROUTE` 常量（**唯一源**）② 新文件或既有文件写 `serveXxx` 处理函数 + `createXxxBridge()` ③ `host.js` 的 `mountWeb` 里把 `bridge.routes.push(...xxx.routes)` **并进既有 handoff 桥位** ④ 离线测试断言路由名 | 不用改 `createHandoffConfigBridge` 的注册逻辑；不用新增桥位（`HOST_BRIDGES` 固定三个，`host-status.json` 的 `bridges` 也就三个）；不用改 Client 的桥接兜底值 |
| 一个新配置项（模块七 / 八） | ① `handoff.js` 的 `DEFAULT_HANDOFF_CONFIG` 加键（默认值）② `handoff-config.js` 的 `HANDOFF_CONFIG_KEYS` 加键（校验白名单）③ `renderGlobalHandoffYaml` / `renderHandoffYaml` / `validateConfigPatch` 跟进 ④ Client 的 `M8` 文案表加标签 | 不用改三级合并逻辑（代码默认 → 全局 `defaults.yaml` → 项目 `.dsh/handoff.yaml`）；不用改 `PUT` 的补丁语义 |
| 一个新界面（槽位件） | ① `lib/client.js` 里新开一节 + 新 `<style id>`（沿用踩坑录 #7「同 id 先 `remove` 再写」）② 在 `apply()` 里 `ctx.effect(() => slots.inject(...))` ③ **hook 必须无条件调用** —— 早返回会让 hook 顺序随状态变，React 会炸 ④ 侧栏页要分两步注册：先 `sidebarTabs.register`（声明 kind），再 `slots.inject` 给同 id 的正文与标题 | 不用新开 `<x>.client.js`（一个包只认一个 bundle）；不用改 `cordis.patch.yml`（客户端已在 `package.json` 的 `dsh.client` 里声明） |
| 一个跨项目技能 | 放进 `assets/skills/<proj-xxx>/SKILL.md`（唯一源），frontmatter 的 `name` 必须 kebab-case 且与目录名一致，`description` 必须有 | 不用往任何项目的 `.dsh/skills/` 拷；不用改 `package.json` 的 `files`（已含 `assets`） |
| 一个新档位（模块二） | ① `lib/model-management/levels.js` 的 `REASONING_LEVELS` 加一项（`id` 必须稳定）② 需要的话补 `mapLegacyReasoning` 的旧值映射 | 不用改 `client.js` 的 `MM_FALLBACK_LEVELS` 里的**数值**（测试会逐项比对两份，漏改会报红）；不用改保存校验的实现 |
| 一条新的同源 / 令牌判据 | 改 `lib/http-origin.js`（**全插件唯一一份**，四处路由都 import 它） | 不许在任何路由文件里再写一遍 `isSameOrigin` —— 2026-12-05 审计就是多处各写一遍、其中一份还和别的行为不一致 |

---

## 六、新增文件的决策树

```
要加的东西是"数据"还是"代码"？
├─ 数据 → assets/skills/（随包技能）或 locale/（文案）
│         └─ 技能加一份 SKILL.md，frontmatter 的 name 必须与目录名一致
└─ 代码 → 它属于哪一层？（见 §一）
          ├─ 领域规则（账表 / 配置 / 热层 / 权限档）→ lib/handoff.js 或新开 lib/handoff-<动作>.js
          ├─ HTTP 适配            → lib/handoff-<名字>.js（照 handoff-create.js 的形态）
          ├─ 界面 / 渲染          → lib/client.js 里新开一节（**不许另开文件**，见 §三）
          └─ 验证 / 真机脚本      → .dev/（离线测试，入库）或 tools/（真机操作，入库、不进包）
                      ↓
           新增文件后：在本文件 §三/§五 登记一行（check-docs.ps1 第 2 项会守）

⚠️ 本工程**没有** `Tests/`、`scripts/`、`_delivery/`、`_archive/`，也**没有数据表**。
   测试在 `.dev/`，工具在 `tools/`，随包数据在 `assets/`。别为了齐整去建空目录。
```

---

## 七、红线速查

1. 进入编译 / 构建链的标识符**禁中文**。
2. 数据只在 `lib`，同一事实不在两处留正文。
3. 依赖方向**只允许向上**，禁止下层引用上层。
4. 数值 / 行数 / 文件数**不在文档里写死** —— 交给脚本。
5. 新增源文件**必须在本文件登记** —— `check-docs.ps1` 第 2 项会报红。
   > 判据：扫 `lib` + `lib/model-management` 的 `*.js`（**直接子文件**，不递归，
   > 子目录要显式列进扫描目录）；命中判据是**文件名精确匹配**（`[regex]::Escape($name)`，
   > 即文件名或其基名在本文件出现过就过）。

### 插件专属红线（踩过才写的）

6. **不许改 `app.asar` 里的任何官方文件** —— 排查只读。改发行包升级即丢，且用户装的是官方包。
7. **不许禁用 `@deepseek-ai/dsh-client-ui-model-selection`** —— `ctx.modelDirectories` 与 `/model` 命令都由它提供；模块一和模块二都靠它活着。
8. **不许顶掉账号行的入口** —— 这个构建把 `settings.launcher` 让给了账号行。换视觉效果时注意别把账号入口挤掉。
9. **Host 半侧不联网**：`lib/host.js` 只读写本地状态与 `<DSH_HOME>` 下的文件；要联网的能力一律走 Client 侧显式请求。
10. **改 `lib/client.js` 后必须刷新窗口、改 `lib/host.js` 后必须重启 DSH** —— 两者热重载行为不同，别混。
11. **模块七（`lib/handoff.js`）不写工程文件**：账表解析 / 配置读写 / 热层组装都只读。真写只走 `limbs_close` / `limbs_facts` / `limbs_decide` / `limbs_edit` 那几个工具（在 `limbs-tools.js`），闸两道：项目 `.dsh/handoff.yaml` 的 `write: true` + 权限档（`read-only` 不写），缺一即只回显不落盘。
12. **模块七按 cwd 注入**：走 `ctx.on('agent/pre-step')`，**不用** `ctx.systemPrompt.section()` —— 后者没有 cwd、注册是全局的，会把 A 项目的任务账注入 B 项目。
13. **模块八的配置通道只碰一个文件**：`lib/handoff-config.js` 的读写范围**只有** `<项目根>/.dsh/handoff.yaml`；Client 不直接写文件。PUT 必须是**补丁**（只含提交的键），从默认值起算会把没提交的 `write: true` 抹掉（真机踩过）。显示名 / 取消管理是唯一例外：只写插件登记簿 `<DSH_HOME>/dsh-limbs/project-registry.json`，**不碰项目里的任何文件**。
14. **桌面端的两条特殊事实**（模块八目视时踩出来的）：① 桌面端**不经过** Host 渲染 `index.html`，`webServer.tapIndex` 无效 —— 要给页面送全局，须订阅 `webserver/index-inject` 推一行 `kind: 'global'`；② 桌面主窗口 Origin 是 `dsh-app://app`，同源校验必须放行它（列表只有这一项），否则桌面端每个 `/limbs/*` 请求都 403。
15. **客户端包结构**（2026-12-12 用本机源码复核修正，旧表述「只能一个文件」只对了一半）：
    - **入口唯一**：`dsh.client` 只有 `platform` / `inject` / `immediately` / `external`，**没有 `entry` / `chunk` 字段**（`dsh-package-manifest/src/types.ts` 的 `DshClientManifest`）。
    - **同步 `require('./x')` 不支持相对路径**：只认种子词与已注册包名（`dsh-client-modules/src/client/system.ts`）。
    - **异步分片是官方能力**：`ClientBundleRequire.async(specifier)`（`manifest.ts:349-353`）+ `CLIENT_CHUNK = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/`（`system.ts:39`）+ 注册时带 `chunk: 'client.<名>.js'`。片必须与 `client.js` 同目录，`files` 白名单要加 `lib/client.*.js`。官方 `dsh-client-ui-sidebar-terminal` 与第三方 `dsh-cost-meter`（23 片）在用；本机 DSH **0.2.2-rc.5 已确认支持**（`tools/probe-client-chunk.mjs` 可复跑）。
    - **本工程暂不拆**：更早的 DSH 版本有没有 `require.async` 无法离线确认；无条件调用会在旧版上让整个客户端半边消失。要拆必须先做 `typeof require.async === 'function'` 特性探测 + 回退单文件，再按片切模块。所以：**模块八 UI 暂时仍留在 `lib/client.js` 里（新开一节 + 新 style 块）**，但这不是「物理上不可能」，是「还没做兼容探测」。
16. **收尾产物落盘后 `git status` 要干净**：`limbs_close` 新建的 devlog / 投影文件要入库（`check-docs.ps1` 的「账本存档已入库」查 `git ls-files`），否则 clone 后账本指向的文件不存在。这是落盘**之后**的收尾动作，不再是旧 commitHandoff 里那道「先 `git add` 再自检、不过就回滚」的写盘闸（那条随面板写盘链路一起删了，见决策 1+2）。
17. **模块三的报告落盘只写插件状态目录**：`lib/review-store.js` 的写盘范围**只有** `<DSH_HOME>/dsh-limbs/reviews/*.md`（与模块二 `model-settings.json` 同一层，本来就在工作区之外）。权限判据只看 `sandboxPolicy.resolve().mode`：`read-only` / 拿不到服务 → **不写并说明原因**，绝不静默。清理策略（最近 20 份 **且** 30 天内，任一条不满足就删）集中在 `REVIEW_KEEP_COUNT` / `REVIEW_KEEP_DAYS` 两个常量里。**生成逻辑不许为了落盘而改**：`analyzeData` / `generateMarkdown` 保持纯函数，落盘是 `reviewConversationOnce` 的副作用。
18. **可选服务只能用 `ctx.inject([...], cb)` 去等，不能在 `apply()` 里当场 `ctx.get()`**：`ctx.get(name)` 默认 `strict = true`，要求**提供该服务的 fiber 已经 active**。插件 `apply()` 早于别人异步激活时（`webServer` 要 bind 端口、`modelDirectories` 要等 remote 就绪）拿到的就是 `undefined`，而 `apply()` 一辈子只跑一次 → **路由/座位永久缺席且静默**。2026-11-27 真机 `/limbs/*` 六条全 404、复盘面板「读不到模型目录」同一个根因。正解：Host 侧写进 `inject` 或用 `ctx.inject`；Client 侧的槽位 `inject: (sessionId) => …` 回调里**每次现取**，别在注册那一刻取一次存进闭包。
19. **Host 三桥的挂载结果必须落盘**：`lib/host-status.js` 每次启动往 `<DSH_HOME>/dsh-limbs/host-status.json` 写一份「谁挂了、挂了哪几条路由、失败原因」。它不是业务数据也不是新真源（路由名仍由各模块自己的常量给），是**给真机排查看的现场**。没有它，面板只能给出三句并列猜测；有了它，一条 `tools/host-diagnose.ps1` 就能定位。**离线测试不许写这份文件** —— 会盖掉真机的现场（recorder 见不到真 `ctx.fiber` 就不落盘）。
20. **`proj-*` 技能的唯一源是插件包的 `assets/skills/`**（`lib/skills.js` 用 `ctx.skills.registerProvider()` 注册，rank 取 `BUNDLED_SKILL_RANK` = 600）。**别再往任何项目的 `.dsh/skills/` 拷** —— 拷一份就是第二份真源，必然漂移。用户要改就在 `~/.dsh/skills` 或项目 `.dsh/skills` 放同名技能，rank 低者胜、用户那份覆盖包内这份。两个硬约束：① `package.json` 的 `files` 必须有 `"assets"`，否则「本机能用、别人装上没技能」；② frontmatter 写坏一个字段（name 不 kebab-case / 缺 description）→ 官方注册表**静默丢弃整个技能**，模型侧无诊断，所以 `.dev/skills-test.mjs` 逐份校验。**`assets/skills/` 里的 SKILL.md 不是本项目文档**（`check-docs.ps1` 只扫 `lib/` 源文件、不碰 `assets/`），由 `.dev/skills-test.mjs` 单独逐份校验。
21. **`lib/handoff-create.js` 是模块八唯一会「凭空写出一个项目」的接口**，它的安全边界只有三条，缺一条就出事：① **补缺不覆盖**（2026-12-01 改口径：目标目录可以已经有文件结构，模板里缺的补上、模板里已有的**跳过并报出来**、别的文件一个都不碰；仍然拒的只剩「目标不是目录」「父目录不存在」「模板文件全都在 = 它本来就是个项目，该走登记」）；② **只建最后一层**，父目录必须已存在（防误敲盘符造出一串目录）；③ **失败全回滚**，而且回滚**只删自己建的东西**（`rmdir` 只删空目录，绝不用 `rm -rf` —— 预置了别人文件的目录必须留着）。配套两条实现坑：`mkdir(recursive)` 会把中间层（`Docs`）一起建出来而 `wroteDirs` 只记最末层 → 回滚漏删 → 目录非空 → `rmdir(root)` 失败 → **半截项目留在盘上**（实测踩到，现在逐层非递归建并逐层记账）；`..` 必须在 `resolve()` **折叠之前**按原始串判，否则 `C:\a\..\b` 被折成 `C:\b`，判 `..` 的那一行永远不命中。
    - **同一条路由的三个调用口（2026-12-03，Q12）**：`mode=create`（新建项目 / 非受管「一键初始化」）、`mode=create` + `files` 子集（「手动选择文件」勾选清单）、`mode=seed`（账表空态「拷模板初始化」）。**`seed` 是唯一会往「已有文件」里插内容的模式**，所以它的回滚必须写回原文而不是删文件（追加模式下删掉文件 = 把人家原有正文一起毁掉）；且**它只对「一行账都没有」的账表生效**，已经有账行一律拒 `ledger-exists`。`mode` 在 GET 上走 URL（预检），在 POST 上**只认请求体** —— 否则会出现「预检按 seed、真建却按 create 写全套」。
22. **模板里不许放 `check-docs.ps1` 桩**（与 Q4=A 的措辞有出入，结论在这里）：桩要么永远 exit 0（＝假装自检通过，踩「不许默认 pass」红线），要么永远非 0（＝新项目一收尾就被④闸撤回）。两者都比「没有自检脚本」更糟——后者正是已拍板的 Q4 **降级条款**：没有就跳过，但必须**显式告知**。新建完成时会明说一句「本项目暂无自检脚本，收尾将跳过自检并告警」。
23. **`package.json` 的 `files` 必须覆盖 `lib/` 下每一个 `.js`**。本地 `link:` 安装看不出来（读源码目录），**只有真发包才会炸**（2026-12-01 现查过真缺陷：新加的文件没进白名单）。`.dev/handoff-create-test.mjs` 里有一条遍历 `lib/` 对白名单的断言守着这条，新加文件忘了登记会直接报红。
24. **注入优先级链：插件规则 > `AGENTS.md` > 热注入**（2026-12-04 Q18 项目主原话）。插件规则 = 项目根下的插件规则文件（`LIMBS_RULES_PATH`），由 `composeLimbsRules()` 渲染成**独立一段**并排在整个注入的最前面。两段必须**分开取、分开判**：热层受 `.dsh/handoff.yaml` 的 `inject` 开关管，规则**不受它管**（只在有规则文件、没有 `handoff.yaml` 的项目里，规则照样要注入）。⚠️ 光靠位置不够 —— `AGENTS.md` 由 DSH 原生注入、位置宿主说了算，所以规则段里必须**明写**「冲突时以本段为准」，否则两份规则矛盾时模型只能猜。
25. **插件规则文件必须入库，`handoff.yaml` 必须不入库**。两者在 `.gitignore` 里相邻放着（一条挡、一条 `!` 放行），就是为了让这个区别一眼可见：前者是团队共享的硬契约（跟 `.dsh/skills` 同理），后者一旦入库等于「默认允许真写」。
26. **模块七的工具面按「会话 cwd」取项目根，不许用 `MODULE_ROOT`**（2026-12-04 修 P0）。旧写法 `options.projectRoot ?? MODULE_ROOT` 在 `host.js` 不传参时会把**插件自己的仓库**当成项目根 —— 在别的工程里调 `limbs_close`，devlog 与账行会写进 dsh-limbs 的账本（2026-12-03 在 ackOrbit 真机踩到，模型发现落点不对自己拒了执行才没写成）。热注入与工具面现在同一个来源（`agent.session.header.cwd`），两条路必须同源，否则「注入说 A 项目、写盘写进 B 项目」这类串话永远查不出来。`.dev/handoff-test.mjs` 有断言守「会话 cwd ≠ 插件根」。
27. **`main` 主区面板拿不到 `sessionId`**：`main` 是 keyed 槽位，官方定义只有保留 key `conversation` 绑会话。而收尾要给当前会话的 Agent 发指令 —— 所以左栏入口打开的宽页里，收尾按钮必须降级成「去对话里收尾」（回会话 + 开右栏 tab），**不许**随便挑一个会话发指令（那等于放宽「按会话隔离」这条边界）。
