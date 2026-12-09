# Changelog

## 0.2.1 · 2026-12-09（未发布）

### 移除
- 「Limbs 配置」设置页（`settings.section` / `id: 'limbs'`）整页删除：`effort`（默认推理强度）与 `costWarn`（费用超限提示）写进 profile 配置后没有任何代码消费，属不生效的假控件。
- 连带撤掉该页的 Client 代码（store / 文案 / 只属该页的 CSS）与 Host 侧 `Config` schema（`LIMBS_CONFIG_SPEC` / `buildLimbsConfig`）。
- `package.json` 不再声明 `@deepseek-ai/schemastery` peer 依赖（唯一用途就是那份 Config）。
- 设置分区现在只剩模块二的「模型管理」（`limbs-model`）。

## 0.2.0 · 2026-12-08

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
- 设置项：`effort`（默认推理强度）、`costWarn`（费用超限提示）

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

## 0.1.0 · 2026-11-14

- 初始版本：composer 模型选择器替换与基础宿主接线
