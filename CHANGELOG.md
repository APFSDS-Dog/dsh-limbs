# Changelog

## 0.3.0 · 2026-12-12

收口「窗口交接」写盘架构：删令牌、面板收尾改走 Agent 路、全局默认进真闸。

### 删掉（决策 1+2）
- 令牌机制整体删除：`issueHandoffToken` / `peekHandoffToken` / `consumeHandoffToken` / `requestHandoffToken` 与授权语判据，连同「口令」概念。写盘闸只剩一道：`.dsh/handoff.yaml` 的 `write: true` + 权限档。
- 面板「直接写盘」链路删除：`lib/handoff-actions.js`、`lib/handoff-closeout.js` 两个文件、`/limbs/handoff-closeout` 路由、收尾表单。面板「收尾」按钮改为给当前会话 Agent 发「任务收尾」指令，由 Agent 调 `limbs_close`。
- `commitHandoff`（四道闸）与旧工具注册体（`applyHandoffTools` / `dryRunCommit` / `lookupDevlog` / `searchLedger`）等死代码清空。

### 改（决策 3）
- 全局默认三级合并进真闸：新增 `readEffectiveHandoffConfig`（代码默认 → 全局 defaults.yaml → 项目 .dsh/handoff.yaml），界面显示与真写闸同一套口径，不再有「界面显示开、实际没开」。

### 修复
- 收尾表单补 `next` 输入（账行 next 不再恒为 `—`）。
- 迁移标题正则对齐（「已定 / 状态快照 / 快照」不再静默丢数据）。
- `limbs_render` 的 `migrate:true` 写真源补 write 闸。
- `limbs_decide list` 在只读会话也能读。
- 技能 frontmatter 去 BOM 正则修正；几处落盘失败清理临时文件。

## 0.2.0 · 2026-12-11

首个可分发版本，把 v0.1.0 之后的模块与工具一并收进包里。

### 模块一 · 模型选择器
- 搜索：按模型名、id、描述、提供商名/id 过滤，跨提供商平铺
- 双栏：左侧提供商 tab + 计数，右侧模型列表，两栏独立滚动
- 键盘：`↑` `↓` 循环、`Enter` / `Tab` 确认、`Esc` 关闭
- 推理档位胶囊；单提供商失败只影响自己那一行
- 与官方 `/model` 共用 `ctx.modelDirectories`，不接管目录、不自建清单

### 模块二 · 模型管理
- 只读面板：当前模型 + 推理档位 chips + 恢复默认
- 即时保存、乐观更新、失败回滚；按账号分桶、多窗口 30 秒轮询同步

### 模块三 · 复盘分析器
- 工具 `analyze_conversation_efficiency` + 命令 `/limbs-review [top_n]`
- 投影优先、事件流兜底；费用按差分归因，缓存命中不参与排名
- 报告落盘 `<DSH_HOME>/dsh-limbs/reviews/<sessionId>.md`，只保留最近 20 份且 30 天内

### 收尾框架（模块七 / 八）
- `limbs_state` / `limbs_close` / `limbs_facts` / `limbs_edit` / `limbs_decide` / `limbs_render`
- 真源 `.dsh/limbs/state.json`，Markdown 为投影；`/limbs/*` 八条路由
- 注入链、账本渲染、项目面板、技能 4 个（`proj-*`）

### 修复
- 注入消息补 `role` / `id`，修复真机会话被判损坏
- 补 `limbs_facts` 与 `limbs_edit` 写入口
- 权限档闸、单一数据源收敛、`recover.js` 补进 `files` 白名单
- 日期 / 路径 / 转义 / 手写小节 / 原子写一批修正
- 热注入写明按需工具激活窗口（激活结果下一 step 才进白名单，`unknown tool` 下一 step 重试）

### 移除
- 「Limbs 配置」设置页（`settings.section` / `id: 'limbs'`）整页删除：`effort`（默认推理强度）与 `costWarn`（费用超限提示）写进 profile 配置后没有任何代码消费，属不生效的假控件。
- 连带撤掉该页的 Client 代码（store / 文案 / 只属该页的 CSS）与 Host 侧 `Config` schema（`LIMBS_CONFIG_SPEC` / `buildLimbsConfig`）。
- `package.json` 不再声明 `@deepseek-ai/schemastery` peer 依赖（唯一用途就是那份 Config）。
- 设置分区现在只剩模块二的「模型管理」（`limbs-model`）。

## 0.1.0 · 2026-11-14

- 初始版本：composer 模型选择器替换与基础宿主接线
