# dsh-limbs

**DSH 的模型选择器增强**：把 composer 里朴素的模型下拉换成可搜索、双栏、键盘可用的抽屉，另附模型管理页与对话结束后的 token 复盘报告。模型数据来自 DSH 官方目录与原生事件流 —— 不联网、不自建清单。

> 此外还内置一套**窗口交接收尾框架**（`limbs_state` / `limbs_close` 等六个模型侧工具 + 项目面板 + 热注入）：以 `.dsh/limbs/state.json` 为唯一真源，自动维护项目账本 / 待拍板 / 任务 / 实测快照，投影成 `PROJECT_PROGRESS.md` / `PROJECT_STATUS.md`。细节见下文「数据与隐私」里的收尾框架条目。

![MIT](https://img.shields.io/badge/license-MIT-blue)

| 模型选择器 | 模型管理 | 复盘报告 |
| :---: | :---: | :---: |
| ![模型选择器](Docs/screenshots/model-picker.jpg) | ![模型管理](Docs/screenshots/model-management.jpg) | ![复盘报告](Docs/screenshots/review-report.jpg) |

## 快速开始

**本地 bundle（推荐先这样试）**

1. 把仓库放到任意目录，DSH 插件管理里选「安装本地 bundle」，指向仓库根（含 `package.json` 的那一层）
2. 安装器会写入 `link:<仓库路径>` 并生成符号链接，改源码后刷新即生效
3. 刷新页面或重启 DSH，打开 composer 的模型选择器即可看到效果

**npm**：尚未发布到 npm —— 请先用上面的本地 bundle 方式安装；发布后会在这里更新一行命令。手动安装与卸载细节见下方 [安装](#安装)。

**兼容**：DSH `>= 0.2.0 < 0.4.0`（**0.2.2-rc.5** 与 **0.3.0-rc.2** 上实测通过） · Node >= 20 · **仅 Windows**（`package.json` 的 `dsh.bundle.platforms` 已声明 `win32`；macOS / Linux 不安装、不做适配）

### 装上之后怎么开始（交接框架是重点，但不在第一屏）

1. **左栏点「项目」** → 右上「+ 新建项目」→ 挑一个**空目录**（非空目录也能用，但只补缺、不动你的文件）
2. **进项目页 → 配置条把「真写」打开** —— 默认是关的；关着时收尾只回显、不落盘（这是故意的）
3. 回对话把这一轮的活干完 → 说「**任务收尾**」，或点项目页的「收尾」按钮（它会给当前会话的 Agent 发一条指令）
4. Agent 调 `limbs_close` 写账行 + 建 devlog；项目页的**文件地图**和账本能看到结果
5. **下次新会话开头会自动带上**上次的任务账 / 待拍板 / 实测快照 —— 不用再重讲项目背景

> 随包注册了 4 个技能，命中关键词会自动加载：说「任务收尾」「要拍板 / 列个选项」「把这事派出去」「收到一份策划」即可。
> 账本真源是 `<项目>/.dsh/limbs/state.json`（不入库）；`PROJECT_PROGRESS.md` / `PROJECT_STATUS.md` 是它的投影，**别手改**。

## 这是什么

DSH（DeepSeek Harness）的模型选择座位 `conversation.input.model` 默认只显示一个简单下拉。**dsh-limbs** 用同一个槽位、`priority: -1` 遮蔽官方控件，替换为一个更完整的抽屉：

- 搜索框：按模型名、模型 id、描述、提供商名/id 过滤，大小写不敏感，命中后跨提供商平铺并标注来源
- 双栏：左侧提供商 tab（带模型计数），右侧该提供商的模型列表；两栏独立滚动
- 键盘操作：`↑` `↓` 循环移动、`Enter` / `Tab` 确认、`Esc` 关闭并回到触发按钮
- 推理档位：选中模型声明了 reasoning 时，底部出现档位胶囊，随时切换
- 状态提示：单提供商加载失败只影响自己那一行，其余照常可用
- 显示层元数据（倍率 / 折扣 / 负载圆点）预留了填写位，默认留空不显示任何数字

它**不**接管官方目录、**不**自带模型清单：切换结果与 `/model` 命令共用同一份 `ctx.modelDirectories`，两边永远显示同一个选择。

## 功能一览

| 区域 | 行为 |
|---|---|
| 触发按钮 | 显示当前模型名与推理档位；忙碌时显示脉冲点 |
| 搜索 | 输入即过滤；`✕` 清空并回到输入框 |
| 左栏 | 「全部提供商」+ 每个提供商（名称 + 模型数），点击即筛选右栏 |
| 右栏 | 行动态分组标题（全部视图下吸顶）；选中行有品牌色底 + `✓` |
| 底栏 | `N 提供商 · M 模型 · K 失败`、「重新读取」、键盘提示 |
| 主题 | 全部颜色走 `--dsw-alias-*` / `--dsw-specific-*` 令牌，浅色/深色自动跟随 |

## 模块二 · 档位化模型管理（2026-11-26 缩水）

设置里的「模型管理」是一个单页、全中文、居中 400–640px 的只读面板：显示当前模型，底部一个「恢复默认」。

**原来的两样已经删掉**，原因写进了 PRD：

| 删掉的 | 为什么 |
|---|---|
| **上下文挡位**（300K / 600K / 1M） | 假控件 —— 代码里从未把 `context` 传给模型请求，存了不生效 |
| **档位条滑杆**（`LevelSlider`） | 与 chips 功能重复，chips 更轻：一眼看全、单击即选 |

**保留**：推理档位 chips（提供方默认 / Off / Low / High / Max），在输入框模型选择器底部，**它真进 provider 的 effort**，位置与交互都没动。

- **保存**：即时保存 + 乐观更新 + 失败回滚；Host 侧按账号分桶、按 `updatedAt` 最新优先，多窗口通过 30 秒轮询和窗口 focus 同步。
- **恢复默认**：二次确认后只恢复推理挡位，当前模型不变。
- **「Limbs 配置」设置页已于 2026-12-09 整页删除**：`effort`（默认推理强度）与 `costWarn`（费用超限提示）两项写进配置后没有任何代码消费，属不生效的假控件；页面、store、文案与 Host Config schema 一并撤掉，设置里只剩「模型管理」。

完整设计与协议见 [Docs/design/MODULE2.md](Docs/design/MODULE2.md)（仓库内文档，不随包发布）。Host 保存接口 `GET/PUT /limbs/model-settings` 的令牌由 Host 启动时注入页面；`lib/host.js` 改动需要重启 DSH 才生效。

## 模块三 · 事后复盘分析器

对话结束后复盘「钱花在哪儿」，找出浪费模式并给出可执行的优化建议。

两个入口：

| 入口 | 用法 |
|---|---|
| 工具 | `analyze_conversation_efficiency`，模型可自行调用；参数 `top_n` 控制归因榜单长度（默认 3） |
| 命令 | `/limbs-review [top_n]`，直接面向人，不经过模型 |

报告包含：置顶的**最该做的三条**（摘要），以及全文六章 —— 总账、费用大头（Top N 工具归因）、上下文构成、效率诊断、效率评分、优化建议。

> 置顶那一节只是把「优化建议」的前 3 条原样搬到顶部，**不新生成**；第六章的全文照旧保留。报告生成逻辑没变，变的只是顺序。

### 报告落盘：切会话 / 重启都还在

复盘跑完会自动写一份到 `<DSH_HOME>/dsh-limbs/reviews/<sessionId>.md`（Host 侧写盘，受 `sandboxPolicy` 权限档约束：`read-only` 会话不写并明说原因）。面板打开时先读这个文件：有就显示，并在标题旁标 **生成于 <时间>**（时间取自文件的 mtime，正文保持纯报告）。按钮随之变成「重新复盘」，覆盖同一份文件。

**清理策略**（每次写盘后跑一次，实现在 `lib/review-store.js` 的 `pruneReviewReports`）：只保留同时满足两个条件的报告 —— 最近 **20 份**、且 **30 天内**；任一条不满足就从最旧删起。这样数量和时长两个方向都不会永久增长。

### 数据源：投影优先，事件流兜底

- **装了 `dsh-context` 时**，读它已经算好的 `contextTimeline` 投影（走公开接口 `ctx.sessionProjections.snapshot`，不是逆向它的私有实现）：
  美元金额、上下文按类别拆分、每个工具耗时、终端输出字符数。
- **没装、键未注册或版本不匹配时**，自动退回纯事件流口径：从 `tool/call` / `tool/result` / `assistant/message` 自己算。
  功能完整、不报错，只是没有金额与类别构成。

### 费用归因口径

`inputTokens` 是**整段前缀的总量，不是增量**。直接按步累加会重复计费、虚高到没法看。
所以用差分：第 N 步的输入减去第 N−1 步的输入，归给第 N−1 步的工具，按各工具结果体量分摊；输出 token 直接归本步。
缓存命中只展示、不参与排名——没有可指认的折扣价就不编一个。

### 诊断规则

重复调用（同名同参 ≥ 3 次）、全量读大文件（≥ 20KB 且未指定范围）、终端输出过大（≥ 8KB）、
单次结果过大（≥ 30KB）、工具报错。阈值集中在 [lib/host.js](lib/host.js) 的 `THRESHOLDS`，按真实数据调。

## 安装

前置：已安装并能正常使用的 DSH（桌面版或带 Web GUI 的环境），以及你要安装到的 profile 目录（例如 `profiles/desktop`）。

### 方式 A · 插件管理器（推荐）

把本仓库放在任意目录，在 DSH 的插件管理里选择**安装本地 bundle**，指向仓库根目录（含 `package.json` 的那一层）。安装器会做三件事：

1. 在 profile 的 `package.json` 里写入 `"dsh-limbs": "link:<仓库路径>"`；
2. 把 `dsh-limbs` 加进 `dsh.profile.bundles`；
3. 执行安装、生成指向仓库的符号链接（链接安装 = 改源码后刷新即可生效）。

首次安装后如果 composer 里没变化，刷新页面或重启 DSH。

### 方式 B · 手动链接

编辑 profile 的 `package.json`：

```jsonc
{
  "dependencies": {
    "dsh-limbs": "link:D:/Projects/example-repo"   // 换成你的仓库绝对路径，正斜杠
  },
  "dsh": {
    "profile": {
      "bundles": [
        // …其它 bundle…
        "dsh-limbs"
      ]
    }
  }
}
```

然后在 profile 目录执行包管理器安装（生成符号链接），再刷新 / 重启：

```pwsh
pnpm install
```

### 安装后的结构

```
<profile>/
├─ package.json          # link 依赖 + bundles 列表
└─ node_modules/dsh-limbs -> <仓库路径>   # 符号链接
```

`package.json` 里的 `dsh.bundle.patch` 指向 [cordis.patch.yml](cordis.patch.yml)，由它在加载器里插入插件条目；`dsh.client` 声明这是 Web 客户端插件。

### 安装后自检（5 步）

| # | 看哪里 | 正常的样子 |
|---|---|---|
| ① | 插件管理列表里的 `dsh-limbs` 条目 | 有图标（`icon.svg`）和标题「手脚 (Limbs)」 |
| ② | composer 的模型座位 | 点开是**可搜索抽屉**（搜索框 + 左侧提供商栏），不是原生下拉 |
| ③ | 设置 → 分区列表 | 多一项「模型管理」 |
| ④ | 右栏 | 多出「复盘」「项目」两个 tab |
| ⑤ | `<DSH_HOME>/dsh-limbs/host-status.json` | `bridges` 里 `modelSettings` / `review` / `handoff` 三个桥都是 `mounted` |

⑤ 是唯一能一眼分开「插件没装上」和「Host 路由没挂上」的证据：写着 `pending` / `skipped` / `error` 就是 Host 半侧没起来，**刷新页面没用，要重启 DSH**（`lib/host.js` 不随页面刷新重载）。①②③④ 缺一项时，先看 ⑤ 再动别的。

## 关闭 · 恢复内置选择器

不需要卸载，停用这一行即可，内置控件立刻回来：

```yaml
# <profile>/cordis.patch.yml
- id: dsh-limbs
  name: dsh-limbs
  disabled: true
```

也可以在插件管理页把这一条关掉。本插件的样式（`<style id="dsh-limbs-styles">`）和事件监听都注册在 `ctx.effect` 上，条目卸载即清理，不留 CSS/DOM 残留。

彻底移除时，把 `dsh.profile.bundles` 里的 `dsh-limbs` 和 `dependencies` 里的那一行一起去掉，再重新安装依赖。

> ⚠️ **不要**去禁用官方的 `@deepseek-ai/dsh-client-ui-model-selection`。`ctx.modelDirectories` 服务和 `/model` 命令都由它提供，禁掉会连带失去目录数据，本插件就无模型可选了。替换靠的是同槽位 `priority: -1`，不是禁用。

### 卸载会留下什么

停用或整个移除插件后，下面这些**不会自动删**（要清就手动删）：

**`<DSH_HOME>/dsh-limbs/`（全机，跟项目无关）**

| 文件 | 是什么 |
|---|---|
| `model-settings.json` | 模型档位（按账号分桶） |
| `defaults.yaml` | 全局默认交接配置（真写闸的全局层） |
| `project-registry.json` | 项目登记簿（面板里那份项目列表） |
| `reviews/` | 复盘报告（`<sessionId>.md`，只留最近 20 份 / 30 天内） |
| `host-status.json` | 桥诊断（三个桥挂没挂） |

**每个被管理的项目里**

| 路径 | 是什么 | 值得注意 |
|---|---|---|
| `.dsh/limbs/state.json` | 项目状态**真源**（账本 / 待拍板 / 事实快照 / 任务） | **删了等于丢账本** —— `PROJECT_PROGRESS.md` 只是它的投影，真源没了就渲染不回来 |
| `.dsh/handoff.yaml` | 真写闸（`write: true` + 权限档） | 删了写盘闸就是关的（只回显不落盘）；要恢复就把 `.dsh/handoff.yaml.template` 复制回来再开 `write: true` |
| `.dsh/limbs-rules.md` | 插件规则（每轮注入） | **跟着仓库走，要入库**；卸载插件不删它，它也不该被删 |

> `state.json` 与 `handoff.yaml` 是故意不入库的（后者入库 = 默认允许真写），所以它们只在本机 —— 换机器 / 新 clone 时按「数据与隐私」里的补桩说明重建 `handoff.yaml`。

## 配置

### 显示层元数据

官方模型目录（`ModelCatalogModel`）只有 `id / name / description / reasoning / badge`，**没有**价格、倍率、实时负载，也没有模型 Logo。这些展示项集中在 [lib/client.js](lib/client.js) 顶部的 `LIMBS_META`，默认全部留空——界面上不出现任何数字，负载圆点统一灰色「未知」，图标用提供商首字母占位块。

有可信数据源后填进去，界面立即生效，不用改结构：

```js
const LIMBS_META = {
  providers: {
    scnet: { mark: 'S' },            // 标志块文字，缺省取提供商名首字母
  },
  models: {
    // 键为 `providerId/modelId`
    'scnet/GLM-5.3-Flash': {
      multiplier: '0.69x',           // 倍率，右列显示
      discount: '夜间折扣',           // 折扣标签，支持 { zh, en }
      status: 'idle',                // idle 绿 / warn 黄 / busy 红 / 缺省灰
    },
  },
}
```

字段说明：

| 字段 | 位置 | 类型 |
|---|---|---|
| `providers[id].mark` | 首字母块 / 行内标志 | `string`（取前 2 字符） |
| `models[key].multiplier` | 行右侧 | `string` |
| `models[key].discount` | 模型名旁标签 | `string` 或 `{ zh, en }` |
| `models[key].status` | 行首圆点 | `'idle' \| 'warn' \| 'busy'` |

> 原则：没有可指认来源的数字就不填。界面宁可空着，也不编造。

### 模块二设置

模块二的推理档位设置由 Host 保存到 `<DSH_HOME>/dsh-limbs/model-settings.json`，按账号分桶（`deepseekAccount.getDeviceIdentity().userId`，未登录用 `local`）。保存接口只接受推理档位这一个字段，带 `x-limbs-token`，并拒绝跨站来源。

想改档位本身，编辑 [lib/model-management/levels.js](lib/model-management/levels.js)（数组即配置）；Client 侧有一份同构内置表用于 Host 缺席时降级，测试会比对两份数据。最高档展示开关：

```js
localStorage['dsh-limbs:level-config'] = JSON.stringify({ showMax: false })
```

其它语言文案仍在 `lib/client.js` 的 `STR`（`zh` / `en` 两套）；模块二为了满足「全中文」要求，使用独立的 `MM` 文案对象，不随浏览器语言切换。

## 主题与样式令牌

插件里的每一个颜色、边框和阴影都取自 DSH 官方设计令牌（`--dsw-*`），没有自造的颜色变量。**任何主题只要覆盖了官方令牌，本插件就自动跟着变**，不需要改插件代码。全部 23 个令牌已对照当前 DSH 版本的主题表逐个核对，均存在（数字以 [lib/client.js](lib/client.js) 实际使用为准）。

| 用途 | 令牌 | 浅色 / 深色 |
|---|---|---|
| 弹层实心底 | `--dsw-alias-bg-base` | `#fff` / `rgb(21,21,23)` |
| 弹层色调 | `--dsw-menu-surface-fill` | `rgba(252,253,254,.7)` / `rgba(48,49,54,.64)` |
| 分组吸顶标题 | `--dsw-alias-menu-group-header-fill` | `rgba(248,249,250,.94)` / `rgba(48,49,54,.94)` |
| 弹层阴影 | `--dsw-elevation-panel` | 官方面板投影 |
| 边框 / 分隔线 / 焦点环 | `--dsw-alias-border-l1`、`-l2` | 随主题 |
| 文字层级 | `--dsw-alias-label-primary` / `-secondary` / `-tertiary` / `-dimmed` | 随主题 |
| 悬停 / 危险底色 | `--dsw-alias-interactive-bg-hover`、`-hover-danger` | 随主题 |
| 品牌色（高亮、勾选） | `--dsw-alias-brand-primary` | 随主题 |
| 状态点 / 折扣标签 | `--dsw-alias-state-{success,warn,error,idle}-primary`、`-warn-label` | 随主题 |
| 搜索框底色 | `--dsw-alias-bg-layer-2` | 随主题 |

### 为什么弹层是实心的

官方菜单的表面色本身是半透明玻璃（配合 `backdrop-filter: blur(40px)` 使用）。本插件没有模糊层，直接用它就会「透视」底下的对话。所以这里用官方令牌做了一次叠加：

```css
background-color: var(--dsw-alias-bg-base, #fff);
background-image: linear-gradient(var(--dsw-menu-surface-fill, transparent),
                                 var(--dsw-menu-surface-fill, transparent));
```

实心底 + 同色半透明蒙层 → 色调与官方菜单一致，但完全不透明。想换回官方的毛玻璃效果，把这两行换成：

```css
background: var(--dsw-specific-menu);
backdrop-filter: var(--dsw-menu-backdrop-filter);
```

### 不可换的部分

尺寸（弹层 480px、行高 36px、圆角 14px/9px、字号 13px/11px）是写死在 CSS 里的——当前 DSH 没有暴露 radius / spacing / 字号令牌。换主题不会影响这些尺寸。

## 数据与隐私

- 模块三（[lib/host.js](lib/host.js) 的复盘分析器）只读会话事件流与投影、注册一个工具和一条命令，不写会话日志、不联网。复盘完会把报告写到 `<DSH_HOME>/dsh-limbs/reviews/<sessionId>.md`（本机状态目录，**不进 git**，也不进项目），并按「最近 20 份 / 30 天内」清理旧文件。
- 模块二的 Host 保存接口只写 `<DSH_HOME>/dsh-limbs/model-settings.json`：推理档位字段 + 账号分桶 + 时间戳，不写会话日志、不联网、不碰模型目录。
- 模块三不发送任何模型请求，报告在本地算完直接返回。
- 所有模型数据来自官方 `ctx.modelDirectories`（底层 `session.modelCatalog` / `session.selectModel`），插件自己不维护第二份目录。
- 没有外部网络请求；`LIMBS_META` 是编译在文件里的静态表，不是远程拉取。
- **收尾框架**：真源是 `<项目根>/.dsh/limbs/state.json`（插件自己读写，**不进 git**）；`PROJECT_PROGRESS.md` / `PROJECT_STATUS.md` / `Docs/devlog/*.md` 是它的**投影**，跟着状态自动重建。
  模型侧六个工具：`limbs_state`（读）、`limbs_close`（收尾）、`limbs_facts`（实测快照）、`limbs_edit`（人写小节/前言正文）、`limbs_decide`（决策）、`limbs_render`（重建投影）。
  热注入从状态里取四段（任务账 / 待拍板 / 事实快照 / 上次遗留），**不解析 Markdown**，所以改标题不会让它失效。
  面板「收尾」按钮 = 给当前会话的 Agent 发「任务收尾」指令，由 Agent 调 `limbs_close` 写盘（面板不再直接写盘）；`lib/recover.js` 在投影前回收磁盘上多出来的账行 / devlog（只增不删、state 赢），兜住「人手补一行账」这类情况。
  写盘只认 `write: true` + 权限档：项目里 `.dsh/handoff.yaml` 写 `write: true`，且权限档不是 `read-only`；缺一即只回显不落盘。
  工作树 / 新 clone 补桩：`.dsh/handoff.yaml` 故意不入库（入库 = 默认允许真写），所以新树里没有它；把 `.dsh/handoff.yaml.template` 复制成 `.dsh/handoff.yaml`，再把 `write` 改成 `true` 即可（模板跟着分支 / 工作树走）。

## 已知限制

- **不做「管理提供商」入口**：客户端插件可用的服务目录里没有打开设置页的导航接口，提供商仍用 `/model` 命令管理。
- **不支持模型 Logo 图片**：不内置品牌资源、不下载外部图片，统一用首字母占位块（可用 `providers[id].mark` 定制文字）。
- **不接管子槽**：不渲染 `conversation.input.model.label` / `.options` 的第三方贡献（官方控件仍会渲染它们）。
- **subagent 会话不显示该座位**：与官方行为一致。
- 推理档位切换只对声明了 `reasoning` 的模型出现；没有该字段的提供商不显示胶囊。
- **模块二的「模型选择」是只读展示**：设置分区没有 session，模型仍在 composer 选择器里切换；恢复默认不改变当前模型。
- **模块二的同步范围是同一台 Host**：Host 文件按账号分桶、多窗口可同步；跨设备需要 DSH 账号后端接口，当前版本没有该通道，页面会明确显示「已保存到本机」或「服务端已同步」。
- **模块二不再有档位控件**：上下文挡位与档位条滑杆已于 2026-11-26 删除（假控件 + 与 chips 重复，见 `Docs/design/PRD.md` §5）；原「Limbs 配置」页（默认推理强度 + 费用超限提示）已于 2026-12-09 删除，两项均无消费方。

## 目录结构

```
package.json        # bundle 清单：dsh.bundle.patch + dsh.client
cordis.patch.yml    # 加载器补丁：插入 dsh-limbs 条目
lib/host.js         # Host 半侧：复盘分析器 + 模型档位保存 + 各模块挂载点
lib/state.js        # 状态模型真源：原子读写 + 校验 + 纯函数变更
lib/render.js       # state → Markdown 投影（布局驱动，人写小节原样保留）
lib/migrate.js      # 旧 Markdown → state，一次性迁移
lib/recover.js      # 回收：磁盘上多出来的账行 / devlog 收进真源
lib/inject.js       # 热注入：从 state 取四段 + 插件规则段
lib/limbs-tools.js  # 六个工具的执行体（state / close / facts / edit / decide / render）
lib/review-store.js # 复盘报告落盘 / 读回 / 清理
lib/handoff.js      # 交接：账表解析 / 配置读写 / 热层组装 / 权限档
lib/handoff-config.js # 项目管理配置接口（/limbs/handoff-config + /limbs/handoff-project）
lib/client.js       # Client 半侧：座位注册 + 双栏抽屉 + 模型管理页 + 项目管理页 + 全部 CSS
lib/model-management/levels.js  # 模型档位单一真源 + 旧配置映射
locale/en.json      # 插件列表标题/描述（英文）
locale/zh.json      # 插件列表标题/描述（中文）
detail/DETAIL.md    # 插件管理详情页：一句介绍 + 一张功能图（随包发布）
detail/preview.png  # 详情页那张图（`meta.detail` 引用，图必须和文档同级）
icon.svg            # 插件图标
```

> **`Docs/` 与 `tools/` 不随包发布** —— `Docs/` 是工程治理文档（设计、决策、踩坑、任务记录），
> 只有这个 README 是给用户的。要看设计细节请到仓库：
> <https://github.com/APFSDS-Dog/dsh-limbs/tree/main/Docs>

## 开发

无构建步骤，`lib/client.js` 就是浏览器直接加载的模块。改完保存 → 刷新页面（桌面版 `Ctrl+R`）即可看到效果；[tools/reload-window.ps1](tools/reload-window.ps1) 可以代你给 DSH 窗口发一次 `Ctrl+R`。

`lib/host.js` 是 Host 半侧，**刷新页面不会重载它——改完必须重启 DSH**。

离线测试（不启动 DSH，用 Electron 当 Node）：

**一条命令跑全部**（30 套，跳过要真实 `DSH_HOME` 的 `review-home-smoke.mjs`）：

```pwsh
npm test                 # = node .dev/run-all.mjs
npm run test:only -- state-model   # 只跑名字匹配的套
```

下面是可以单跑的完整清单（排查时按需）：

```pwsh
$env:ELECTRON_RUN_AS_NODE='1'
& '<DSH 可执行文件>' .dev\postmortem-test.mjs
& '<DSH 可执行文件>' .dev\postmortem-test.mjs --print   # 附带打印一份样例报告
& '<DSH 可执行文件>' .dev\review-store-test.mjs         # 模块三报告落盘 / 读回 / 清理
& '<DSH 可执行文件>' .dev\review-home-smoke.mjs          # 用真实 DSH_HOME 冒烟落点（写完就删）
& '<DSH 可执行文件>' .dev\model-management-test.mjs     # 模块二档位
& '<DSH 可执行文件>' .dev\open-settings-test.mjs        # 设置跳转回归
& '<DSH 可执行文件>' .dev\ui-shell-test.mjs             # 模块三 UI 回归
& '<DSH 可执行文件>' .dev\handoff-test.mjs              # 模块七（账表解析 / 配置读写 / 热层组装 / 权限档）
& '<DSH 可执行文件>' .dev\handoff-config-test.mjs       # 模块八段 1：inject 开关 + 配置接口
& '<DSH 可执行文件>' .dev\projects-ui-test.mjs          # 模块八段 2：右栏 tab + 一级页
& '<DSH 可执行文件>' .dev\host-bridge-test.mjs        # Host 三桥挂载（webServer 迟到 / 缺席 / 重复）
& '<DSH 可执行文件>' .dev\projects-detail-test.mjs      # 模块八段 3：二级页
& '<DSH 可执行文件>' .dev\projects-design-test.mjs      # 模块八：设计稿文案逐条比对
& '<DSH 可执行文件>' .dev\projects-busy-test.mjs        # 模块八：收尾按钮忙闲（会话 running 置灰 / 读不到降级为 idle）
& '<DSH 可执行文件>' .dev\projects-open-test.mjs        # 模块八：「登记新工作区」（选目录 → 确认 → 登记 → 刷新；零写盘 / 取消不算失败 / 工作区增减自动同步）
& '<DSH 可执行文件>' .dev\handoff-create-test.mjs        # 模块八：「新建项目」+ 初始化（补缺不覆盖 / 逐层回滚 / 令牌同源双闸 / 勾选子集 / seed 补第一行账 / files 白名单覆盖 lib）
& '<DSH 可执行文件>' .dev\projects-init-test.mjs         # 模块八：Q12 三个初始化入口（账表空态 seed / 非受管一键初始化 / 手动勾选清单）
& '<DSH 可执行文件>' .dev\projects-sections-test.mjs     # 模块八：一级页分区（受管 / 非受管 / 默认工作区）+ 起名框 / 管理 / 取消管理 / 真删除
& '<DSH 可执行文件>' .dev\http-origin-test.mjs           # /limbs/* 的闸门：同源判据四处一致 + 令牌判据 + 两道闸互不替代
& '<DSH 可执行文件>' .dev\defaults-test.mjs             # 模块八全局默认层：原子写 / 坏值 / 三层来源
& '<DSH 可执行文件>' .dev\skills-test.mjs              # 模块九：proj-* 技能的 frontmatter / rank / 打包白名单
& '<DSH 可执行文件>' .dev\state-model-test.mjs          # 状态模型：原子写 / 坏输入回退 / 布局保真 / 历史档案原样输出
& '<DSH 可执行文件>' .dev\limbs-tools-test.mjs          # 六个工具（state/close/facts/edit/decide/render）+ 权限档闸 + 注入不脆（改标题不影响）
& '<DSH 可执行文件>' .dev\limbs-edit-test.mjs           # limbs_edit：人写小节/前言写入口（闸 / 替换 / 清空 / 生成类拒绝）
& '<DSH 可执行文件>' .dev\limbs-decide-test.mjs         # limbs_decide：ask / lock / reopen / list + 编号不撞
& '<DSH 可执行文件>' .dev\limbs-facts-test.mjs          # limbs_facts：闸 / 整节替换 / 参数校验 / 纯面板项目
& '<DSH 可执行文件>' .dev\write-lock-test.mjs           # Q25：进程内写盘互斥（并发两笔收尾不互相覆盖 / 失败不阻断）
& '<DSH 可执行文件>' .dev\regress-20261208-test.mjs     # 2026-12-08 体检回归：updatedAt / 非法 id / 竖线转义 / 手写小节保留
& '<DSH 可执行文件>' .dev\write-guard-test.mjs           # 写盘守卫：坏真源 / 旧数据未迁移 / 显式 write:false / 全新项目
& '<DSH 可执行文件>' .dev\decisions-fields-test.mjs      # 二级页决策摘要：结构化字段 + 真源优先 + 坏真源回退
& '<DSH 可执行文件>' .dev\recover-test.mjs              # 回收：账行/devlog 收进真源（state 赢 / 幂等 / 坏档案进 problems）
& '<DSH 可执行文件>' .dev\template-check-stub-test.mjs  # 新建项目模板里的 check-docs.ps1 桩（空账表必过 / 缺文件必红）
& '<DSH 可执行文件>' tools\render-check.mjs             # 模块一选择器回归
```

> 条数以每套脚本自己的输出为准（`passed, 0 failed`），**不在文档里写死** —— 加了断言就会过期。
>
> `.dev/asar-*.mjs`（`asar-grep` / `asar-list` / `asar-probe` …）是**只读排查脚本** —— 翻 `app.asar` 看源码用的，不跑断言、**不是测试**，所以不在上面这份清单里，别塞进回归。

**验收收尾链路走 Agent 路**：面板点「收尾」会给当前会话的 Agent 发一条「任务收尾」指令，
由 Agent 调 `limbs_close` 写账本（`write:true` + 权限档两道闸）。没有独立的「面板直接写盘」验收脚本；
要造临时靶子自测，仍可用 `pwsh -File tools\temp-managed-project.ps1`。

真机复查（**只读**、重启 DSH 后跑）：

```pwsh
pwsh -File tools\host-diagnose.ps1       # ① 三桥挂没挂 ② 诊断文件 ③ 路由探活 ④ 源码/进程时间对照
pwsh -File tools\review-store-check.ps1  # ⑤ 报告落盘的落点是否成立
```

`host-diagnose.ps1` 是排查「面板显示 Host 接口没挂上」时的**第一条命令**。它先验对照组（未注册路径也必须是 404，否则 404 不能当证据），再逐个探六条 `/limbs/*`，最后读插件自己写的 `<DSH_HOME>/dsh-limbs/host-status.json`。

`review-store-check.ps1` 判据五条：目录里有报告 / 正文含「最该做的三条」/ 章节号没乱 / 份数 ≤ 20 / 正文无 frontmatter。全 PASS 才算 B2 在真机上成立。

调试样式最快的办法：DevTools 里直接改 `<style id="dsh-limbs-styles">`（或模块八的 `dsh-limbs-m8-styles`），满意后再同步回 `lib/client.js` 的 `CSS` / `M8_CSS` 模板字符串。

> 模块八（项目管理）的 Host 侧只在 `lib/handoff-config.js` 里动 `<项目根>/.dsh/handoff.yaml`；
> Client 不直接写文件。桌面端不经过 Host 渲染 `index.html`，所以页面全局令牌走
> `webserver/index-inject` 的结构化注入，`tapIndex` 那条是 Web 部署才用。

## License

MIT
