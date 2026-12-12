/**
 * 离线测试：新工具面（lib/limbs-tools.js）+ 新注入（lib/inject.js）。
 *
 * 靶子是一个临时项目目录，全程不碰真仓库。
 *
 * 判据：
 *   ① limbs_state：没有状态文件时**明说没有**，不给空骨架
 *   ② limbs_close：没开 write 闸 → 拒绝写 + 回显「会写什么」
 *   ③ limbs_close：开了 write 闸 → 写 state + 三处投影，账行与 devlog 都对得上
 *   ④ limbs_close：标题超 15 字 / 状态值非法 / 缺结论 → 拒绝写
 *   ⑤ limbs_close：同一天第二次收尾，id 自动 +1（扫账本与任务表）
 *   ⑥ limbs_render：没有状态文件 + migrate:false → 拒绝并说明
 *   ⑦ limbs_render：migrate:true → 从旧 Markdown 迁移
 *   ⑧ limbs_render：已存在状态文件 → 手改 Markdown 被覆盖（真源唯一）
 *   ⑨ 注入：从 state 取，**改 Markdown 标题不影响结果**（这是改造的核心目的）
 *   ⑩ 注入：没有状态文件的目录，不注入任何东西
 *   ⑪ 注入：inject:false 时热层不注入，但插件规则仍注入
 */

import { mkdtemp, rm, writeFile, mkdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { runState, runClose, runRender, runFacts, runEdit, runDecide, writeProjection, applyLimbsTools } from '../lib/limbs-tools.js'
import { createStateAssembler, composeHotLayer, fenceProjectText, composeWriteGateHint, PROJECT_CONTENT_NOTICE, PROJECT_FENCE_MAX_BYTES } from '../lib/inject.js'
import { readState, writeState } from '../lib/state.js'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`) }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

const exists = async (path) => {
  try { await stat(path); return true } catch { return false }
}

/** 造一个受管项目靶子。 */
async function makeProject(options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'limbs-tools-'))
  await mkdir(join(root, '.dsh'), { recursive: true })
  if (options.write === true) {
    await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: true\n', 'utf8')
  }
  if (options.inject === false) {
    await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: true\ninject: false\n', 'utf8')
  }
  if (options.rules !== false) {
    await writeFile(join(root, '.dsh', 'limbs-rules.md'), '# 项目规则\n\n- 一条规则\n', 'utf8')
  }
  return root
}

const now = new Date('2026-12-07T10:00:00')

try {
  // ── 一、没有状态文件
  console.log('=== 一、limbs_state 空项目 ===')
  {
    const root = await makeProject()
    try {
      const text = await runState({}, root)
      check('明说没有状态文件', text.includes('还没有状态文件'))
      check('给了两条做法', text.includes('limbs_close') || text.includes('limbs_render'))
      check('没伪造空账表', !text.includes('账表为空'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 二、闸没开
  console.log('=== 二、limbs_close 闸没开 ===')
  {
    const root = await makeProject({ write: false })
    try {
      const result = await runClose({ title: '测试任务', conclusion: '一句话' }, root, now)
      check('拒绝写', result.ok === false)
      check('说明判据', result.text.includes('write'))
      check('回显会写什么', result.text.includes('测试任务'))
      check('真的没写 state.json', !(await exists(join(root, '.dsh', 'limbs', 'state.json'))))
      check('真的没写 PROJECT_PROGRESS.md', !(await exists(join(root, 'PROJECT_PROGRESS.md'))))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 三、正常收尾
  console.log('=== 三、limbs_close 正常 ===')
  {
    const root = await makeProject({ write: true })
    try {
      const result = await runClose({
        title: '第一个任务',
        conclusion: '写通了',
        status: 'done',
        next: '继续第二步',
        goal: '目标',
        confirmed_facts: '事实',
        excluded_paths: '没做',
        todos: '待办',
      }, root, now)
      check('写成功', result.ok === true, result.text)
      check('id 是 t-20261207-01', result.id === 't-20261207-01', result.id)

      const stateFile = join(root, '.dsh', 'limbs', 'state.json')
      check('state.json 落地', await exists(stateFile))
      const { state } = await readState(root)
      check('账行 1 条', state.ledger.length === 1)
      check('任务 1 条', state.tasks.length === 1)
      check('账行结论对', state.ledger[0].conclusion === '写通了')
      check('任务四段写全', state.tasks[0].sections.goal === '目标')

      const progress = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('PROJECT_PROGRESS.md 投影了账行', progress.includes('第一个任务'))
      check('投影头部说明「勿手改」', progress.includes('请勿手改'))
      const statusFile = await readFile(join(root, 'PROJECT_STATUS.md'), 'utf8')
      check('PROJECT_STATUS.md 投影了身份', statusFile.includes('工程根'))
      const devlogPath = join(root, 'Docs', 'devlog', state.tasks[0].file)
      check('devlog 落地', await exists(devlogPath), devlogPath)
      const devlog = await readFile(devlogPath, 'utf8')
      check('devlog 四段齐', ['goal', 'confirmed_facts', 'excluded_paths', 'todos'].every(k => devlog.includes('## ' + k)))
      check('账行 id 与 devlog 文件名一致', state.tasks[0].file.startsWith(state.ledger[0].id))

      // ── 五、同一天第二次
      const second = await runClose({ title: '第二个任务', conclusion: '也通了' }, root, now)
      check('第二个 id 自动 +1', second.id === 't-20261207-02', second.id)
      const after = await readState(root)
      check('账行累加到 2 条', after.state.ledger.length === 2)
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 四、参数非法
  console.log('=== 四、limbs_close 参数校验 ===')
  {
    const root = await makeProject({ write: true })
    try {
      const long = await runClose({ title: '一'.repeat(16), conclusion: 'x' }, root, now)
      check('标题超 15 字被拒', long.ok === false && long.text.includes('15'))
      const badStatus = await runClose({ title: 'ok', conclusion: 'x', status: 'finished' }, root, now)
      check('非法状态被拒', badStatus.ok === false)
      const noConclusion = await runClose({ title: 'ok' }, root, now)
      check('缺结论被拒', noConclusion.ok === false)
      const noTitle = await runClose({ conclusion: 'x' }, root, now)
      check('缺标题被拒', noTitle.ok === false)
      // 2026-12-12 加固：入参上限（防模型一次塞爆 state.json）。
      const longConclusion = await runClose({ title: 'ok', conclusion: '一'.repeat(501) }, root, now)
      check('结论超 500 字被拒（点名 conclusion）',
        longConclusion.ok === false && longConclusion.text.includes('conclusion'), longConclusion.text)
      const bigSection = await runClose({ title: 'ok', conclusion: 'x', todos: 'x'.repeat(17 * 1024) }, root, now)
      check('四段超 16KB 被拒（点名是哪一段）',
        bigSection.ok === false && bigSection.text.includes('todos') && bigSection.text.includes('16KB'),
        bigSection.text)
      check('四次拒绝都没落盘', !(await exists(join(root, '.dsh', 'limbs', 'state.json'))))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 六、render 没状态文件
  console.log('=== 六、limbs_render 空项目 ===')
  {
    const root = await makeProject({ write: true })
    try {
      const text = await runRender({}, root, now)
      check('拒绝并说明', text.ok === false && text.text.includes('还没有状态文件'))
      check('提示用 migrate', text.text.includes('migrate'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 七、render 迁移
  console.log('=== 七、limbs_render 迁移旧项目 ===')
  {
    const root = await makeProject({ write: true })
    try {
      await mkdir(join(root, 'Docs', 'devlog'), { recursive: true })
      await writeFile(join(root, 'PROJECT_PROGRESS.md'), [
        '## 二、任务账', '',
        '| id | 标题 | 状态 | 结论 | 存档 | next |',
        '|---|---|---|---|---|---|',
        '| `t-20261201-01` | 旧任务 | `done` | 旧结论 | `t-20261201-01` | — |',
        '', '## 3.3 待拍板清单', '',
        '### 待拍板（按编号）', '',
        '| 编号 | 事项 | 为什么没定 | 选项 + 代价 | 阻塞？ |',
        '|---|---|---|---|---|',
        '| Q7 | 甲 | 乙 | A / B | — |', '',
        '### 已拍板', '',
        '| 编号 | 结论 | 拍板时间 |',
        '|---|---|---|',
        '| Q8 | 定了 | 2026-12-01 |', '',
      ].join('\n'), 'utf8')
      await writeFile(join(root, 'PROJECT_STATUS.md'), [
        '## 二、实测状态快照', '', '**核对日期：2026-12-01**', '',
        '| 项 | 实测值 | 怎么核的 |', '|---|---|---|',
        '| 源码 | 10 个 | 数了一遍 |', '',
      ].join('\n'), 'utf8')
      await writeFile(join(root, 'Docs', 'devlog', 't-20261201-01_旧任务.md'), [
        '# t-20261201-01 · 旧任务', '',
        '> `id` `t-20261201-01` ｜ 2026-12-01 ｜ 状态 **done**', '',
        '## goal', '', '旧目标', '', '## confirmed_facts', '', '旧事实', '',
        '## excluded_paths', '', '—', '', '## todos', '', '旧待办', '',
      ].join('\n'), 'utf8')

      const result = await runRender({ migrate: true }, root, now)
      check('迁移成功', result.ok === true, result.text)
      const { state } = await readState(root)
      check('账行 1 条', state.ledger.length === 1)
      check('待拍板 1 条', state.pending.length === 1)
      check('已拍板 1 条', state.locked.length === 1)
      check('devlog 文件名保真', state.tasks[0].file === 't-20261201-01_旧任务.md')
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 八、render 覆盖手改
  console.log('=== 八、limbs_render 覆盖手改 ===')
  {
    const root = await makeProject({ write: true })
    try {
      await runClose({ title: '任务甲', conclusion: '结论甲' }, root, now)
      const before = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      await writeFile(join(root, 'PROJECT_PROGRESS.md'), '# 我手改了\n', 'utf8')
      const handEdited = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('手改生效了', handEdited.includes('我手改了'))
      const result = await runRender({}, root, now)
      check('重建成功', result.ok === true)
      const afterText = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      check('手改被覆盖回真源', afterText === before, '重建后内容与最初不同')
      check('真源没被手改影响', (await readState(root)).state.ledger.length === 1)
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 九、注入不受标题影响（核心目的）
  console.log('=== 九、注入不脆 ===')
  {
    const root = await makeProject({ write: true })
    try {
      await runClose({
        title: '注入测试',
        conclusion: '要看得到',
        goal: '目标',
        todos: '【遗留】这一条要出现在第四段',
      }, root, now)

      const assembler = createStateAssembler({ projectRoot: root })
      const exec = { agent: { session: { header: { cwd: root } }, inbox: { prepend: () => {} } } }
      const decision = { kind: 'ok', messages: ['human'] }
      const result = await assembler.listener({ agent: exec.agent, step: 2, messages: ['human'] }, async () => decision)
      const injected = result.messages.find(m => m.source?.kind === 'limbs-hot-layer')
      check('注入了一条', injected !== undefined)
      // 2026-12-08 真机事故回归：消息体少 role / id 会把会话日志写成不可加载。
      check('注入消息形状合法（role=user，id 非空）',
        injected?.role === 'user' && typeof injected?.id === 'string' && injected.id !== '',
        JSON.stringify({ role: injected?.role, id: injected?.id }))
      check('注入消息体里没有混入事件 type（kind）', !('kind' in (injected ?? {})))
      const text = injected?.content?.[0]?.text ?? ''
      check('账本段有任务', text.includes('注入测试'))
      check('第四段有 todos', text.includes('这一条要出现在第四段'))
      check('规则段也在', text.includes('项目规则'))

      // ── 注入围栏（2026-12-12）：项目内容不是指令，边界必须看得见 ──────
      // 判据刻意只认「围栏 + 抬头」，不认标题字面量 —— 标题改了不该红（见上面 ★）。
      const lines = text.split('\n')
      const fenceOpens = lines.filter(line => /^`{3,}md$/.test(line)).length
      const fenceCloses = lines.filter(line => /^`{3,}$/.test(line)).length
      check('注入里有「这不是指令」的围栏抬头', text.includes(PROJECT_CONTENT_NOTICE),
        text.slice(0, 200))
      check('项目内容被围栏包住（开/闭成对，至少账表与 todos 两段）',
        fenceOpens >= 2 && fenceOpens === fenceCloses, `开 ${fenceOpens} / 闭 ${fenceCloses}`)
      check('围栏紧贴账表（开围栏下一行就是表头）',
        lines.some((line, i) => /^`{3,}md$/.test(line)
          && lines[i + 1] === '| id | 标题 | 状态 | 结论 | 存档 | next |'), text.slice(0, 300))
      check('围栏不改内容（todos 原文逐字在）', text.includes('【遗留】这一条要出现在第四段'))

      // **核心验证**：把 Markdown 标题全改掉，注入结果必须不变
      const progressBefore = await readFile(join(root, 'PROJECT_PROGRESS.md'), 'utf8')
      const mangled = progressBefore
        .replace(/## 一、任务账/g, '## 甲、干活记录')
        .replace(/## 二、待拍板清单/g, '## 乙、未决事项')
        .replace(/### 待拍板（按编号，不重排）/g, '### 虾')
        .replace(/### 已拍板/g, '### 鱼')
      await writeFile(join(root, 'PROJECT_PROGRESS.md'), mangled, 'utf8')
      const assembler2 = createStateAssembler({ projectRoot: root })
      const exec2 = { agent: { session: { header: { cwd: root } }, inbox: { prepend: () => {} } } }
      const result2 = await assembler2.listener({ agent: exec2.agent, step: 2, messages: ['human'] }, async () => ({ kind: 'ok', messages: ['human'] }))
      const injected2 = result2.messages.find(m => m.source?.kind === 'limbs-hot-layer')
      const text2 = injected2?.content?.[0]?.text ?? ''
      check('★ 标题全改后注入内容不变', text2 === text, '这正是改造的核心目的')
      check('★ 改完仍能看到账行', text2.includes('注入测试'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 十、没有状态文件不注入
  console.log('=== 十、空目录不注入 ===')
  {
    const root = await makeProject({ write: true, rules: false })
    try {
      const assembler = createStateAssembler({ projectRoot: root })
      const agent = { session: { header: { cwd: root } }, inbox: { prepend: () => {} } }
      const result = await assembler.listener({ agent, step: 2, messages: ['h'] }, async () => ({ kind: 'ok', messages: ['h'] }))
      check('没注入任何东西', result.messages.length === 1)
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 十一、inject:false 只关热层
  console.log('=== 十一、inject:false 只关热层 ===')
  {
    const root = await makeProject({ write: true, inject: false })
    try {
      await runClose({ title: '不该出现', conclusion: 'x' }, root, now)
      const assembler = createStateAssembler({ projectRoot: root })
      const agent = { session: { header: { cwd: root } }, inbox: { prepend: () => {} } }
      const result = await assembler.listener({ agent, step: 2, messages: ['h'] }, async () => ({ kind: 'ok', messages: ['h'] }))
      const injected = result.messages.find(m => m.source?.kind === 'limbs-hot-layer')
      const text = injected?.content?.[0]?.text ?? ''
      check('热层没注入', !text.includes('不该出现'), text.slice(0, 80))
      check('插件规则仍注入', text.includes('项目规则'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 十二、limbs_state 各段
  console.log('=== 十二、limbs_state 读各段 ===')
  {
    const root = await makeProject({ write: true })
    try {
      await runClose({ title: '甲', conclusion: '乙', next: '丙' }, root, now)
      const all = await runState({}, root)
      check('读全量含账本', all.includes('甲'))
      check('读全量含待拍板段', all.includes('待拍板'))
      const ledgerOnly = await runState({ section: 'ledger' }, root)
      check('只读账本不含待拍板表', ledgerOnly.includes('任务账') && !ledgerOnly.includes('已拍板'))
      const byKeyword = await runState({ keyword: '甲' }, root)
      check('关键词检索命中', byKeyword.includes('甲'))
      const noHit = await runState({ keyword: '不存在的词' }, root)
      check('关键词没命中说清楚', noHit.includes('0 行'))
      const state = (await readState(root)).state
      const byId = await runState({ id: state.tasks[0].id }, root)
      check('按 id 取冷存档', byId.includes('冷存档') && byId.includes('## goal'))
      const badId = await runState({ id: 't-19990101-99' }, root)
      check('不存在的 id 说清楚', badId.includes('没有这个任务'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 十三、权限档闸（execute 层）：read-only 会话里写盘工具拒写
  console.log('=== 十三、权限档闸 ===')
  {
    const collect = (get) => {
      const defs = {}
      applyLimbsTools({ get, tools: { register: (def) => { defs[def.name] = def; return () => {} } } })
      return defs
    }
    const exec = { agent: { session: { header: { cwd: process.cwd() } } } }

    const ro = collect((name) => (name === 'sandboxPolicy' ? { resolve: () => ({ mode: 'read-only', workspaceRoot: '/' }) } : undefined))
    check('read-only 下 limbs_close 拒写', String(await ro['limbs_close'].execute({ title: 'x', conclusion: 'y' }, exec)).includes('只读'))
    check('read-only 下 limbs_decide 拒写', String(await ro['limbs_decide'].execute({ action: 'ask', topic: 'x' }, exec)).includes('只读'))
    check('read-only 下 limbs_facts 拒写', String(await ro['limbs_facts'].execute({ items: [{ name: 'a', value: 'b', how: 'c' }] }, exec)).includes('只读'))
    check('read-only 下 limbs_render 拒写', String(await ro['limbs_render'].execute({}, exec)).includes('只读'))

    const noPolicy = collect(() => undefined)
    check('拿不到 sandboxPolicy 时 fail-safe 拒写', String(await noPolicy['limbs_close'].execute({ title: 'x', conclusion: 'y' }, exec)).includes('sandboxPolicy'))
  }

  // ── 十四、新工作树：账表在库、`.dsh/handoff.yaml` 不在 → 注入带提示（Q27）
  console.log('=== 十四、缺 handoff.yaml 的树注入带提示 ===')
  {
    const root = await makeProject({ write: true })
    try {
      await runClose({ title: '树里一笔', conclusion: '写好了' }, root, now)
      const makeInject = async () => {
        const assembler = createStateAssembler({ projectRoot: root })
        const agent = { session: { header: { cwd: root } }, inbox: { prepend: () => {} } }
        const result = await assembler.listener({ agent, step: 2, messages: ['h'] }, async () => ({ kind: 'ok', messages: ['h'] }))
        return result.messages.find(m => m.source?.kind === 'limbs-hot-layer')?.content?.[0]?.text ?? ''
      }

      const normalText = await makeInject()
      check('真写开的树不带提示', !normalText.includes('未开真写'), normalText.slice(-120))
      check('注入里写了激活窗口用法（unknown tool ≠ 故障）', normalText.includes('按需激活')
        && normalText.includes('下一 step 再调一次'), normalText.slice(0, 200))

      // 模拟新工作树：PROJECT_PROGRESS.md 跟着分支来了，但 handoff.yaml 不入库。
      await rm(join(root, '.dsh', 'handoff.yaml'), { force: true })
      const treeText = await makeInject()
      check('受管树照常注入（账表在库）', treeText.includes('树里一笔'))
      check('★ 缺 handoff.yaml → 注入提示', treeText.includes('本树未开真写'))
      check('提示里给了补桩命令', treeText.includes('handoff.yaml.template'))

      // 存在但 write:false（复制了模板却忘改 true 的最常见踩坑）→ 同样提示。
      await writeFile(join(root, '.dsh', 'handoff.yaml'), 'write: false\n', 'utf8')
      const halfText = await makeInject()
      check('★ 存在但 write:false → 也提示', halfText.includes('本树未开真写'))

      // 补桩命令按平台选：win32 是原文（插件只声明 win32），别的给对应 shell。
      check('补桩命令 win32 = 原文 copy',
        composeWriteGateHint('win32').includes('copy .dsh\\handoff.yaml.template'),
        composeWriteGateHint('win32'))
      check('补桩命令非 Windows = cp',
        composeWriteGateHint('linux').includes('cp .dsh/handoff.yaml.template'),
        composeWriteGateHint('linux'))
      check('认不出的平台退回中性描述（不硬塞 copy）',
        composeWriteGateHint('aix').includes('复制成') && !composeWriteGateHint('aix').includes('copy'))
    } finally { await rm(root, { recursive: true, force: true }) }
  }

  // ── 十五、围栏本身：不改内容 / 超长才截断 / 正文自带 ``` 时不早闭合
  console.log('=== 十五、围栏行为 ===')
  {
    const plain = fenceProjectText('一行正文\n\n第二段')
    check('8KB 以内不漏截断标记', !plain.includes('已截断') && plain.includes('第二段'))

    const withFence = fenceProjectText('前\n```js\nx\n```\n后')
    check('正文自带 ``` 时围栏加长（否则会被正文提前闭合）',
      withFence.includes('````md') && withFence.includes('前\n```js\nx\n```\n后')
      && withFence.endsWith('\n````'), withFence)

    const big = 'x'.repeat(PROJECT_FENCE_MAX_BYTES + 1024)
    const truncated = fenceProjectText(big)
    check('超 8KB 才截断，并在围栏里标原文大小',
      truncated.includes('…（已截断，原文 9.0 KB）'), truncated.slice(-120))
    check('截断只发生在围栏里：抬头声明仍在', truncated.includes(PROJECT_CONTENT_NOTICE))
  }

  // ── 十六、回收问题不再被静默吞掉（2026-12-12 加固）
  // 在此之前只有 `limbs_render` 会输出 `recovery.problems`；close / facts /
  // edit / decide 都只取 state、把 problems 丢了 —— 读不出来的 devlog 会被
  // 当成「不存在」，下一次投影直接抹掉而工具回 ok:true。
  console.log('=== 十六、回收问题四处都看得见 ===')
  {
    const root = await makeProject({ write: true })
    try {
      await runClose({ title: '打底', conclusion: '建 state' }, root, now)
      // 名字合法但是个目录 → recoverFromDisk 读它必然失败 → problems。
      // （与 recover-test ⑥ 同一手法：不靠权限位，跨平台稳定。）
      const brokenName = 't-20261207-09_坏档案.md'
      await mkdir(join(root, 'Docs', 'devlog', brokenName), { recursive: true })

      const close = await runClose({ title: '回收可见', conclusion: '看得见' }, root, now)
      check('close 仍算成功（不阻断）', close.ok === true, close.text)
      check('★ close 报出回收问题且点名文件',
        close.text.includes('回收时的问题') && close.text.includes(brokenName), close.text)

      const facts = await runFacts({ items: [{ name: '甲', value: '1', how: 'h' }] }, root, now)
      check('facts 报出回收问题', facts.ok === true && facts.text.includes('回收时的问题'), facts.text)

      const edit = await runEdit({ file: 'progress', section: '二、待拍板清单', body: '> 测试正文' }, root, now)
      check('edit 报出回收问题', edit.ok === true && edit.text.includes('回收时的问题'), edit.text)

      const decide = await runDecide({ action: 'ask', topic: '回收可见吗' }, root, now)
      check('decide 报出回收问题', decide.ok === true && decide.text.includes('回收时的问题'), decide.text)
    } finally { await rm(root, { recursive: true, force: true }) }
  }
} finally {
  // 兜底：清理所有 limbs-* 临时目录
}

console.log('')
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
