#!/usr/bin/env node
/**
 * Dev-only render check for lib/client.js.
 *
 * Renders the seat component through react-dom/server with a fake
 * `ctx.modelDirectories` directory, in both the closed (trigger) and open
 * (menu) states, and prints the text the DOM would show. It does not touch the
 * running app and is not shipped.
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const require = createRequire(join(root, '.dev', 'package.json'))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')

/** Render one state of the component. */
function render({ open, metaPatch, state, slot, menuHeight }) {
  let captured = null
  const noop = () => {}
  globalThis.window = { __ModuleLoader__: { load: (spec) => { captured = spec } } }
  if (menuHeight === undefined) {
    globalThis.localStorage = undefined
  } else {
    globalThis.localStorage = { getItem: () => String(menuHeight), setItem: noop, removeItem: noop }
  }
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'zh-CN' }, configurable: true, writable: true,
  })
  globalThis.document = {
    getElementById: () => null,
    createElement: () => ({ set id(value) {}, set textContent(value) {}, remove: noop }),
    head: { appendChild: noop },
    addEventListener: noop,
    removeEventListener: noop,
    body: {},
  }

  let code = source
  if (metaPatch !== undefined) {
    code = code.replace(
      /const LIMBS_META = \{[\s\S]*?\n    \}/,
      'const LIMBS_META = ' + JSON.stringify(metaPatch, null, 2),
    )
  }
  if (open) code = code.replace('const [open, setOpen] = useState(false)', 'const [open, setOpen] = useState(true)')
  // react-dom/server renders from the third (server) snapshot argument, which
  // the app never uses; point it at the fake directory so state gets rendered.
  code = code.replace(
    '\n        useCallback(() => EMPTY_STATE, []),',
    '\n        useCallback(() => (directory === null ? EMPTY_STATE : directory.getSnapshot()), [directory]),',
  )

  // eslint-disable-next-line no-new-func
  new Function(code)()

  const store = {
    getSnapshot: () => state,
    subscribe: () => noop,
    update: noop,
    set: noop,
  }
  const directory = {
    store,
    load: async () => state,
    select: async () => ({ ok: true, value: undefined }),
  }

  let registered = null
  const byName = new Map()
  const slots = {
    inject: (_key, callback) => { callback(); return noop },
    register: (options, component) => {
      // The plugin now registers several slots; keep them all and pick the one
      // under test, instead of letting the last registration win.
      byName.set(options.name, { options, component })
      registered = { options, component }
      return noop
    },
  }
  const ctx = {
    get: (name) => {
      if (name === 'slots') return slots
      if (name === 'modelDirectories') return { directoryFor: () => directory }
      if (name === 'sessions') return { subagentAddress: () => undefined }
      // The UI-shell registrations are exercised by .dev/ui-shell-test.mjs;
      // here they only need to not throw while the seat is set up.
      if (name === 'sidebarRightTabs') return { register: () => noop }
      if (name === 'sidebarRight') return { openTab: () => {} }
      return undefined
    },
    effect: (fn) => { fn(); return noop },
  }

  const plugin = captured.factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  })
  plugin.apply(ctx)

  // The seat is the registration this check is about.
  registered = byName.get('conversation.input.model') || null
  if (registered === null) throw new Error('seat was not registered')
  const face = registered.options.inject('session-1')
  if (face.available !== true) throw new Error('seat reported unavailable: ' + JSON.stringify(face))

  // Fake the child-slot dispatcher the real renderer injects when an entry
  // declares `children`. `slot === undefined` renders without it, which is the
  // "no other plugin contributed" case.
  const slotCalls = []
  const renderSlot = (key, owner) => {
    slotCalls.push({ key, owner })
    return slot
  }

  return {
    html: renderToStaticMarkup(React.createElement(registered.component, {
      locked: false,
      ...face,
      ...(slot === undefined ? {} : { renderSlot }),
    })),
    priority: registered.options.priority,
    registrant: registered.options.registrant,
    // The seat must declare the options child slot itself: shadowing the stock
    // occupant otherwise leaves agent-team's toggle with nobody to render it.
    declaresOptions: registered.options.children?.['conversation.input.model.options'] !== undefined,
    slotCalls,
  }
}

const state = {
  current: { provider: 'scnet', model: 'DeepSeek-V4.1-Flash-1017-Event' },
  groups: [
    {
      id: 'scnet',
      name: '超算互联网scnet',
      models: [
        {
          id: 'GLM-5.3-Flash',
          name: 'GLM-5.3-Flash',
          description: 'Fast general model',
          reasoning: { efforts: [{ id: 'max', name: 'max' }], defaultEffort: 'max' },
        },
        {
          id: 'DeepSeek-V4.1-Flash-1017-Event',
          name: 'DeepSeek-V4.1-Flash-1017-Event',
          reasoning: {
            efforts: [{ id: 'off', name: 'off' }, { id: 'low', name: 'low' }, { id: 'high', name: 'high' }],
          },
        },
      ],
    },
    {
      id: 'tokenrhythm',
      name: '基元流动tokenrhythm',
      models: [
        { id: 'deepseek-v4.1-flash-1017', name: 'deepseek-v4.1-flash-1017' },
        { id: 'night-model', name: 'Night Owl', badge: { text: 'new', tone: 'info' } },
      ],
    },
  ],
  failures: [{ id: 'deepseek-account', name: 'DeepSeek 账号', message: 'not signed in' }],
  status: 'ready',
  pending: null,
  error: null,
  retainedEffort: undefined,
}

function textOf(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(' | ')
}

const meta = {
  providers: { scnet: { mark: 'S' }, tokenrhythm: { mark: 'T' } },
  models: {
    'scnet/GLM-5.3-Flash': { multiplier: '0.69x', discount: '夜间折扣', status: 'idle' },
    'scnet/DeepSeek-V4.1-Flash-1017-Event': { multiplier: '0.11x', status: 'warn' },
    'tokenrhythm/night-model': { status: 'busy' },
  },
}

const closed = render({ open: false, metaPatch: meta, state })
const opened = render({ open: true, metaPatch: meta, state })

// The turn the composer's "Agent 协作" switch exists at all: it lives in
// `conversation.input.model.options`, which only renders when the seat that
// shadows the stock one forwards it.
const TEAM_ROW = React.createElement('div', { className: 'fake-team-row' }, '启用智能体团队协作')
const forwarded = render({ open: true, metaPatch: meta, state, slot: TEAM_ROW })

// 会话选项分组整块无内容时不该留一个空标题：挑一个没有推理档位的模型，
// 且不转发任何 options。
const bare = render({
  open: true,
  metaPatch: meta,
  state: { ...state, current: { provider: 'tokenrhythm', model: 'deepseek-v4.1-flash-1017' } },
})

// 拖过顶部把手之后，高度以内联值为准 —— CSS 的默认封顶不能再压回去，
// 否则用户拖到 480 以上就没反应（值记住了、视觉不动）。
const dragged = render({ open: true, metaPatch: meta, state, menuHeight: 700 })

console.log('== registration')
console.log('registrant: ' + closed.registrant + ' · priority: ' + closed.priority)
console.log('== closed (trigger)')
console.log(textOf(closed.html))
console.log('== open (menu)')
console.log(textOf(opened.html).slice(0, 1600))
console.log('== open (menu, forwarded options slot)')
console.log(textOf(forwarded.html).slice(0, 1600))

const slotIndex = forwarded.html.indexOf('limbs-options')
const checks = [
  ['priority is -1', closed.priority === -1],
  ['trigger shows current model', closed.html.includes('DeepSeek-V4.1-Flash-1017-Event')],
  ['trigger shows effort caption', closed.html.includes('提供方默认')],
  ['trigger shows provider mark', closed.html.includes('limbs-triggerMark')],
  ['search box', opened.html.includes('limbs-search')],
  ['provider tab counts', opened.html.includes('limbs-providerCount')],
  ['row status dots', opened.html.includes('limbs-dot-idle') && opened.html.includes('limbs-dot-warn') && opened.html.includes('limbs-dot-busy')],
  ['multiplier shown', opened.html.includes('0.69x') && opened.html.includes('0.11x')],
  ['discount tag', opened.html.includes('夜间折扣')],
  ['check mark on selection', opened.html.includes('✓')],
  ['failure row', opened.html.includes('not signed in')],
  ['footer counts', opened.html.includes('2 提供商') && opened.html.includes('4 模型') && opened.html.includes('1 失败')],
  ['effort chips', opened.html.includes('limbs-effortBtn')],
  ['keyboard hint', opened.html.includes('Enter')],
  // 顶替官方座位后必须自己声明并转发 options 子槽位，否则 agent-team 的
  // 「启用智能体团队协作」开关会消失。
  ['seat declares options child slot', closed.declaresOptions === true],
  ['no contribution -> no empty block', !opened.html.includes('limbs-options')],
  ['options slot forwarded', forwarded.html.includes('启用智能体团队协作')],
  ['forwards the right slot key', forwarded.slotCalls.length === 1
    && forwarded.slotCalls[0].key === 'conversation.input.model.options'],
  ['owner props handed over', forwarded.slotCalls.length === 1
    && forwarded.slotCalls[0].owner.locked === false
    && typeof forwarded.slotCalls[0].owner.dismiss === 'function'
    && typeof forwarded.slotCalls[0].owner.reportFailure === 'function'],
  ['options sits after effort chips', slotIndex >= 0
    && forwarded.html.indexOf('limbs-effort') < slotIndex],
  ['options sits before footer', slotIndex >= 0
    && slotIndex < forwarded.html.indexOf('limbs-footer')],
  // 「会话选项」分组：档位与转发的会话开关共用一个小标题，且整块排在模型
  // 列表之后；没有内容时整块（含标题）不出现。
  ['session group label shown', forwarded.html.includes('会话选项')],
  ['group label precedes effort chips', forwarded.html.indexOf('limbs-sessionLabel') < forwarded.html.indexOf('limbs-effort')],
  ['group wraps the forwarded slot', forwarded.html.indexOf('limbs-session') < slotIndex],
  ['group starts after the model list', forwarded.html.indexOf('limbs-list') < forwarded.html.indexOf('limbs-session')],
  ['empty group renders nothing', !bare.html.includes('limbs-session')
    && !bare.html.includes('会话选项')],
  // 高度：默认不带内联高度；拖过之后内联高度生效，且只留视口安全网。
  ['no inline height by default', !opened.html.includes('height:')],
  ['dragged height applied', dragged.html.includes('height:700px')],
  ['dragged height keeps viewport guard', dragged.html.includes('max-height:calc(100vh - 120px)')],
]
let failed = 0
console.log('== checks')
for (const [label, ok] of checks) {
  if (!ok) failed++
  console.log((ok ? 'PASS ' : 'FAIL ') + label)
}
process.exitCode = failed === 0 ? 0 : 1
