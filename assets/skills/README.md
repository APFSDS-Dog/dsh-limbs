# 本目录是 `proj-*` 技能的唯一源（2026-11-27 从冷储存库迁入）；改只改这里，插件全局安装、所有工作区自动可用，不往任何项目拷。

<!--
为什么放在包里而不是各项目的 .dsh/skills：

  · 这 4 个技能（`proj-closeout` / `proj-discussion` / `proj-handoff` / `proj-intake`）
    是**跨项目**的工作流（收尾 / 讨论 / 派活交接 / 接策划拆解），
    跟某个具体仓库无关。放进插件的 assets/ 后，插件装一次，所有工作区都能用，
    不需要每个仓库再拷一份（拷一份就必然漂移，2026-11-13 已经栽过一次）。

  · 由 lib/skills.js 用 ctx.skills.registerProvider() 注册，rank 用
    BUNDLED_SKILL_RANK（官方最低档，600）：用户若在 ~/.dsh/skills 或项目
    .dsh/skills 里放了同名技能，按 rank 低者胜，用户那份覆盖这份。

  · ⚠️ frontmatter 写坏一个字段（name 不是 kebab-case、缺 description）
    → 整个技能被**静默丢弃**，模型侧没有任何诊断。所以 .dev/skills-test.mjs
    对每个 SKILL.md 都做一遍 frontmatter 断言。

  · package.json 的 files 白名单里必须有 "assets"，否则本机装了能用、
    别人装上没技能（2026-11-27 验收⑦⑧专门守这一条）。
-->
