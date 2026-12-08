/**
 * dsh-limbs — Client half: the composer model seat (`conversation.input.model`).
 *
 * REPLACEMENT, NOT STACKING. The shipped seat
 * (`@deepseek-ai/dsh-client-ui-model-selection`) stays mounted and keeps its
 * `ctx.modelDirectories` service and its `/model` popup command alive. This
 * module registers the SAME named seat at `priority: -1`; the slot core keeps
 * entries sorted by priority and the lowest priority renders, so the stock
 * occupant (0) is shadowed instead of duplicated. Disabling this plugin's row
 * removes the entry and the stock control is back — no CSS or DOM residue,
 * because every style and effect below is registered under `ctx.effect`.
 *
 * DATA: one directory per session, the stock `ctx.modelDirectories`
 * (`directoryFor(sessionId)` → `.store/.load()/.select()`), i.e. the very same
 * instance `/model` reads and writes. This module never keeps a catalogue of
 * its own and never calls the Host directly, so a switch made here is what
 * `/model` shows next, and vice versa.
 *
 * DISPLAY-ONLY METADATA: price multipliers, discount labels and load dots have
 * no field in the Host model catalogue (`ModelCatalogModel` = id/name/
 * description/reasoning/badge). They are driven by LIMBS_META below: an empty
 * entry renders nothing (no invented numbers). Fill it with values you can
 * source, or leave it empty.
 */
window.__ModuleLoader__.load({
  id: 'dsh-limbs',
  factory: (require) => {
    const React = require('react')
    const {
      Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore,
    } = React
    const h = React.createElement

    // ── Display-only metadata ───────────────────────────────────────────────
    // Empty by design (2026-11-14 decision): the Host catalogue carries no
    // price, multiplier or load data, so this picker shows none until a sourced
    // feed exists. Nothing here is fetched and no value is invented — fill a
    // key only when you have a value you can point at.
    //
    // Keys: `providerId/modelId` for models, `providerId` for providers.
    //
    // provider: { title?: string, mark?: string }
    // model:    { multiplier?: string, discount?: string | { zh, en },
    //             status?: 'idle' | 'warn' | 'busy' | 'unknown' }
    //
    // `mark` is the short label in the logo tile; unset uses the provider's
    // first letter (the deliberate placeholder — no brand artwork is bundled).
    const LIMBS_META = {
      providers: {
        // 'scnet': { mark: 'S' },
      },
      models: {
        // 'scnet/GLM-5.3-Flash': { multiplier: '0.69x', discount: '夜间折扣', status: 'idle' },
      },
    }

    // ── Copy ────────────────────────────────────────────────────────────────
    const STR = {
      zh: {
        triggerEmpty: '选择模型',
        search: '搜索模型或提供商…',
        clear: '清除搜索',
        providers: '提供商',
        allProviders: '全部提供商',
        models: '模型',
        loading: '正在读取模型目录…',
        noModels: '暂无可用模型',
        noMatch: '没有匹配的模型',
        providerEmpty: '该提供商暂无模型',
        retry: '重试',
        refresh: '重新读取',
        config: '配置',
        configHint: '打开设置 · 模型',
        failed: '选择失败',
        loadFailed: '目录读取失败',
        groupFailed: '加载失败',
        footerProviders: '提供商',
        footerModels: '模型',
        footerFailures: '失败',
        effort: '推理档位',
        providerDefault: '提供方默认',
        accountProvider: 'DeepSeek 账号',
        statusIdle: '空闲',
        statusWarn: '轻微拥堵',
        statusBusy: '极度拥堵',
        statusUnknown: '未知',
        keyHint: '↑↓ 选择 · Enter 确认 · Esc 关闭',
        // Settings tab + review panel. The values live in the Host Config of
        // the `dsh-limbs` entry; the panel runs the real analyzer through
        // `/limbs-review`.
        settingsNav: 'Limbs 配置',
        settingsEffort: '默认推理强度',
        settingsEffortHint: '新会话默认使用的推理档位',
        settingsWarn: '费用超限时提示',
        settingsWarnHint: '估算花费超过预算时在对话里提醒',
        settingsLoading: '正在读取 DSH 配置…',
        settingsHostMissing: 'DSH 还没提供这条插件的配置（Host 侧首次加载 Config schema 需要重启一次 DSH），这几项暂时改不了。',
        settingsReadOnly: '当前 profile 不接受写入，这几项暂时改不了。',
        settingsSaved: '已保存到 DSH 配置',
        settingsFailed: '保存失败，已恢复上一次的值',
        reviewNav: 'Limbs 复盘',
        reviewEntry: '复盘',
        reviewQuickModel: '快捷切换模型',
        reviewQuickModelHint: '本次会话使用的模型',
        reviewNoModels: '读不到模型目录（modelDirectories 服务未挂载）',
        reviewNoModelsEmpty: '模型目录为空（这个账号没配到任何模型）',
        reviewRun: '一键复盘',
        reviewRerun: '重新复盘',
        reviewRunning: '正在复盘…',
        reviewFailed: '复盘失败：',
        reviewEmpty: '还没有报告。点「一键复盘」跑一次本会话的复盘。',
        reviewReport: '复盘报告',
        reviewGeneratedAt: '生成于',
        reviewStorageOff: '没确认落盘：',
        reviewStorageReason: '读不回落盘文件。报告本身已生成（可正常查看），这一句只说明「没读到磁盘上那份」。先看 <DSH_HOME>/dsh-limbs/host-status.json：review 桥 pending/skipped = 路由没注册，需重启 DSH；mounted = 路由在，那就是只读权限档或令牌。',
        reviewGuideDesc: '在当前会话里跑一次复盘并查看报告',
      },
      en: {
        triggerEmpty: 'Select model',
        search: 'Search models or providers…',
        clear: 'Clear search',
        providers: 'Providers',
        allProviders: 'All providers',
        models: 'Models',
        loading: 'Loading model directory…',
        noModels: 'No models available',
        noMatch: 'No matching models',
        providerEmpty: 'No models for this provider',
        retry: 'Retry',
        refresh: 'Reload',
        config: 'Settings',
        configHint: 'Open Settings → Models',
        failed: 'Selection failed',
        loadFailed: 'Directory load failed',
        groupFailed: 'Failed to load',
        footerProviders: 'providers',
        footerModels: 'models',
        footerFailures: 'failed',
        effort: 'Reasoning',
        providerDefault: 'Provider default',
        accountProvider: 'DeepSeek account',
        statusIdle: 'Idle',
        statusWarn: 'Light load',
        statusBusy: 'Heavy load',
        statusUnknown: 'Unknown',
        keyHint: '↑↓ to move · Enter to accept · Esc to close',
        // Settings tab + review panel. The values live in the Host Config of
        // the `dsh-limbs` entry; the panel runs the real analyzer through
        // `/limbs-review`.
        settingsNav: 'Limbs settings',
        settingsEffort: 'Default reasoning effort',
        settingsEffortHint: 'Reasoning level a new Session starts from',
        settingsWarn: 'Warn when cost exceeds the limit',
        settingsWarnHint: 'Call out an estimated spend over budget in the chat',
        settingsLoading: 'Reading DSH configuration…',
        settingsHostMissing: 'DSH does not serve this plugin entry\'s configuration yet (the Host must reload its Config schema once), so these fields cannot change for now.',
        settingsReadOnly: 'This profile does not accept writes, so these fields cannot change yet.',
        settingsSaved: 'Saved to DSH configuration',
        settingsFailed: 'Save failed; the previous value is back',
        reviewNav: 'Limbs review',
        reviewEntry: 'Review',
        reviewQuickModel: 'Quick model switch',
        reviewQuickModelHint: 'Model used by this Session',
        reviewNoModels: 'No model directory (modelDirectories service is not mounted)',
        reviewNoModelsEmpty: 'Model directory is empty (this account has no models configured)',
        reviewRun: 'Run review',
        reviewRerun: 'Review again',
        reviewRunning: 'Reviewing…',
        reviewFailed: 'Review failed: ',
        reviewEmpty: 'No report yet. Press "Run review" to analyze this Session.',
        reviewReport: 'Review report',
        reviewGeneratedAt: 'Generated',
        reviewStorageOff: 'Not confirmed saved: ',
        reviewStorageReason: 'the saved file could not be read back. The report itself was generated and is shown above; this sentence only says the on-disk copy was not read. Check <DSH_HOME>/dsh-limbs/host-status.json: review bridge pending/skipped = routes were never registered, restart DSH; mounted = routes exist, so it is the read-only permission mode or the token.',
        reviewGuideDesc: 'Run one review in this Session and read the report',
      },
    }

    let LOCALE = 'en'
    try {
      const nl = String(navigator.language || navigator.userLanguage || '')
      if (nl.toLowerCase().startsWith('zh')) LOCALE = 'zh'
    } catch { /* keep en */ }

    const t = (key) => (STR[LOCALE] && STR[LOCALE][key]) || STR.en[key] || key

    /** Localize a LIMBS_META text value that may be a plain string or {zh,en}. */
    function metaText(value) {
      if (value === undefined || value === null) return undefined
      if (typeof value === 'string') return value
      return value[LOCALE] || value.en
    }

    // ── Styles ──────────────────────────────────────────────────────────────
    // Every color is a theme token (light/dark follow the app); the fallbacks
    // only matter if a token ever disappears.
    const CSS = `
.limbs-root{position:relative;display:inline-flex;min-width:0;max-width:100%}
.limbs-trigger{display:flex;align-items:center;gap:6px;min-width:0;max-width:240px;height:28px;padding:0 8px;border:none;border-radius:24px;outline:none;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:13px;line-height:20px;cursor:pointer}
.limbs-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.limbs-trigger:focus-visible{box-shadow:0 0 0 2px var(--dsw-alias-border-l2,#c8ccd1)}
.limbs-trigger:disabled{color:var(--dsw-alias-label-dimmed,#9aa0a6);cursor:default}
.limbs-triggerMark{display:var(--dsh-composer-model-icon-display,none);flex:0 0 auto}
.limbs-triggerLabel{display:var(--dsh-composer-model-text-display,inline);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.limbs-triggerEffort{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:12px}
.limbs-chevron{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:10px;transition:transform 120ms ease}
.limbs-chevronOpen{transform:rotate(180deg)}
.limbs-resize{position:absolute;top:0;left:0;right:0;height:7px;z-index:1;cursor:row-resize;touch-action:none}
.limbs-resize::after{content:'';position:absolute;left:50%;top:2px;transform:translateX(-50%);width:28px;height:3px;border-radius:2px;background:var(--dsw-alias-border-l2,#c8ccd1);opacity:0;transition:opacity 120ms ease}
.limbs-resize:hover::after{opacity:.7}
.limbs-busy{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-brand-primary,#4f8cff);animation:limbs-pulse 900ms ease-in-out infinite}
@keyframes limbs-pulse{0%,100%{opacity:.35}50%{opacity:1}}
.limbs-menu{position:absolute;right:0;bottom:calc(100% + 8px);z-index:60;display:flex;flex-direction:column;width:min(480px,calc(100vw - 32px));max-height:min(480px,calc(100vh - 120px));overflow:hidden;padding:6px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:14px;background-color:var(--dsw-alias-bg-base,#fff);background-image:linear-gradient(var(--dsw-menu-surface-fill,transparent),var(--dsw-menu-surface-fill,transparent));box-shadow:var(--dsw-elevation-panel,var(--dsw-shadow-lv3,0 12px 32px rgba(0,0,0,.18)));color:var(--dsw-alias-label-primary,#1f2328)}
.limbs-searchRow{display:flex;align-items:center;gap:6px;flex:0 0 auto;margin:6px 2px 2px}
.limbs-search{flex:1;min-width:0;padding:6px 10px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:9px;outline:none;background:var(--dsw-alias-bg-layer-2,#f4f6f8);color:inherit;font:inherit;font-size:13px;line-height:20px}
.limbs-search::placeholder{color:var(--dsw-alias-label-tertiary,#8b949e)}
.limbs-search:hover:not(:focus-visible){border-color:var(--dsw-alias-border-l2,#c8ccd1)}
.limbs-search:focus-visible{border-color:var(--dsw-alias-brand-primary,#4f8cff)}
.limbs-clear{flex:0 0 auto;width:22px;height:22px;padding:0;border:none;border-radius:50%;background:transparent;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:14px;line-height:22px;cursor:pointer}
.limbs-clear:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.limbs-body{display:flex;flex:1;min-height:0;gap:6px}
.limbs-providers{flex:0 0 152px;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:2px;padding:2px}
.limbs-provider{display:flex;align-items:center;gap:6px;width:100%;min-height:30px;padding:0 8px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:12px;line-height:18px;text-align:left;cursor:pointer}
.limbs-provider:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.limbs-providerActive{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f8cff) 14%,transparent);color:var(--dsw-alias-brand-primary,#4f8cff);font-weight:600}
.limbs-providerName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.limbs-providerCount{flex:0 0 auto;padding:0 6px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;line-height:16px}
.limbs-list{flex:1;min-width:0;min-height:0;overflow-y:auto;border-left:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18));padding:2px 2px 2px 6px}
.limbs-groupLabel{position:sticky;top:0;z-index:1;padding:6px 6px 4px;background-color:var(--dsw-alias-bg-base,#fff);background-image:linear-gradient(var(--dsw-alias-menu-group-header-fill,transparent),var(--dsw-alias-menu-group-header-fill,transparent));color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;line-height:16px;letter-spacing:.02em;text-transform:none}
.limbs-row{display:grid;grid-template-columns:10px 18px minmax(0,1fr) auto 16px;align-items:center;gap:8px;width:100%;min-height:36px;padding:5px 8px;border:none;border-radius:9px;outline:none;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.limbs-row:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.limbs-row:focus-visible{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.limbs-rowActive{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f8cff) 10%,transparent)}
.limbs-rowSelected{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f8cff) 16%,transparent)}
.limbs-rowSelected:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f8cff) 22%,transparent)}
.limbs-row:disabled{color:var(--dsw-alias-label-dimmed,#9aa0a6);cursor:default}
.limbs-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-idle-primary,#9aa0a6);opacity:.45}
.limbs-dot-idle{background:var(--dsw-alias-state-success-primary,#1a7f37);opacity:1}
.limbs-dot-warn{background:var(--dsw-alias-state-warn-primary,#bf8700);opacity:1}
.limbs-dot-busy{background:var(--dsw-alias-state-error-primary,#cf222e);opacity:1}
.limbs-mark{display:flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:5px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));color:var(--dsw-alias-label-secondary,#57606a);font-size:10px;font-weight:700;line-height:1;overflow:hidden;text-transform:uppercase}
.limbs-nameCell{display:flex;align-items:center;gap:6px;min-width:0}
.limbs-name{min-width:0;overflow:hidden;color:inherit;font-size:13px;line-height:20px;font-weight:500;text-overflow:ellipsis;white-space:nowrap}
.limbs-subName{min-width:0;overflow:hidden;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;line-height:16px;text-overflow:ellipsis;white-space:nowrap}
.limbs-discount{flex:0 0 auto;padding:0 6px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 16%,transparent);color:var(--dsw-alias-state-success-primary,#1a7f37);font-size:10px;line-height:16px;font-weight:600}
.limbs-multiplier{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;font-variant-numeric:tabular-nums;white-space:nowrap}
.limbs-check{color:var(--dsw-alias-brand-primary,#4f8cff);font-size:13px;line-height:1;text-align:center}
.limbs-state{padding:10px;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:13px;line-height:20px}
.limbs-error,.limbs-warning{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin:4px 2px;padding:7px 8px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover-danger,rgba(207,34,46,.1));color:var(--dsw-alias-state-error-primary,#cf222e);font-size:12px;line-height:18px}
.limbs-warning{background:var(--dsw-alias-bg-module-platform,rgba(191,135,0,.1));color:var(--dsw-alias-state-warn-label,#8a6100)}
.limbs-retry{flex:0 0 auto;padding:0;border:none;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer}
.limbs-effort{display:flex;align-items:center;gap:4px;flex-wrap:wrap;flex:0 0 auto;padding:8px 6px 0;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18))}
.limbs-effortLabel{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;line-height:18px}
.limbs-effortBtn{flex:0 0 auto;height:22px;padding:0 9px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:11px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:11px;line-height:20px;cursor:pointer}
.limbs-effortBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.limbs-effortOn{border-color:var(--dsw-alias-brand-primary,#4f8cff);background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f8cff) 10%,transparent);color:var(--dsw-alias-brand-primary,#4f8cff)}
.limbs-footer{display:flex;align-items:center;gap:8px;flex:0 0 auto;margin-top:6px;padding:6px 6px 2px;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18))}
.limbs-counts{flex:1;min-width:0;overflow:hidden;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;line-height:18px;text-overflow:ellipsis;white-space:nowrap}
.limbs-footerBtn{flex:0 0 auto;height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:12px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:11px;line-height:22px;cursor:pointer}
.limbs-footerBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.limbs-footerBtn:disabled{color:var(--dsw-alias-label-dimmed,#9aa0a6);cursor:default}
.limbs-hint{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:10px}

/* ── Settings section + review panel (UI shell, mock data) ──────────────
   Layout copies a stock settings page: a title, one group panel with 0.5px
   dividers, and label/control rows. Controls are hand-written instead of
   imported from ui-primitives, which is not a loadable Client package. */
.limbs-page{display:flex;flex-direction:column;gap:16px;min-width:0;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:20px}
.limbs-pageTitle{margin:0;font-size:15px;font-weight:600;line-height:22px}
.limbs-pageNote{margin:0;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,#f4f6f8);color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;line-height:18px}
.limbs-group{border:0.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden}
.limbs-row2{display:flex;align-items:center;gap:16px;padding:12px 14px}
.limbs-row2 + .limbs-row2{border-top:0.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24))}
.limbs-rowText{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.limbs-rowLabel{color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:20px;font-weight:500}
.limbs-rowHint{color:var(--dsw-alias-label-tertiary,#8b949e);font-size:12px;line-height:18px}
.limbs-select{flex:0 0 auto;min-width:132px;height:30px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:8px;outline:none;background:var(--dsw-alias-bg-layer-2,#f4f6f8);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;cursor:pointer}
.limbs-select:hover{border-color:var(--dsw-alias-border-l2,#c8ccd1)}
.limbs-select:focus-visible{border-color:var(--dsw-alias-label-secondary,#57606a);box-shadow:0 0 0 2px var(--dsw-alias-border-l1,rgba(127,127,127,.24))}
/* Contrast is derived, never assumed. From the shipped palette
   (ui-theme lib/client.js), the two tokens this control needs are exact
   opposites in BOTH themes:
     light: label-primary #0f1115 · bg-base #ffffff
     dark : label-primary #f9fafb · bg-base #151517
   So the knob is always the opposite of its track: label-primary while off
   (over a 34% track), bg-base while on (over a full-strength track). Pairing a
   fixed bg-base knob with a dark track is what made the off state vanish.
   NOTE: this whole block is inside a template literal — never write a
   backtick in these comments or the CSS string ends early. */
.limbs-switch{position:relative;flex:0 0 auto;width:36px;height:20px;padding:0;border:none;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2328) 34%,transparent);cursor:pointer;transition:background 120ms ease}
.limbs-switch[aria-checked="true"]{background:var(--dsw-alias-label-primary,#1f2328)}
.limbs-switch:focus-visible{outline:2px solid var(--dsw-alias-label-secondary,#57606a);outline-offset:2px}
.limbs-switchKnob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform 120ms ease,background 120ms ease}
.limbs-switch[aria-checked="true"] .limbs-switchKnob{background:var(--dsw-alias-bg-base,#fff);transform:translateX(16px)}
.limbs-panel{display:flex;flex-direction:column;gap:12px;min-width:0;height:100%;padding:12px;box-sizing:border-box;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:20px}
.limbs-panelHead{display:flex;flex-direction:column;gap:6px;flex:0 0 auto}
.limbs-panelLabel{color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;line-height:18px}
.limbs-panelSelectRow{display:flex;align-items:center;gap:8px;min-width:0}
.limbs-panelSelectRow .limbs-select{flex:1;min-width:0}
/* The primary action INVERTS the surface instead of using brand-primary:
   in this theme brand-primary resolves to near-white, so white-on-brand was
   invisible. Pairing label-primary with bg-base keeps full contrast in both
   light and dark, which is what a filled action needs here. */
.limbs-run{flex:0 0 auto;display:flex;align-items:center;justify-content:center;gap:8px;width:100%;height:38px;padding:0 16px;border:none;border-radius:9px;background:var(--dsw-alias-label-primary,#1f2328);color:var(--dsw-alias-bg-base,#fff);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.limbs-run:hover:not(:disabled){filter:brightness(1.08)}
.limbs-run:active:not(:disabled){filter:brightness(.92)}
.limbs-run:focus-visible{outline:2px solid var(--dsw-alias-border-l2,#c8ccd1);outline-offset:2px}
.limbs-run:disabled{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.24));color:var(--dsw-alias-label-secondary,#57606a);cursor:default;filter:none}
.limbs-runNotice{flex:0 0 auto;margin:0;padding:7px 9px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 12%,transparent);color:var(--dsw-alias-state-success-primary,#1a7f37);font-size:12px;line-height:18px}
.limbs-report{display:flex;flex-direction:column;gap:6px;flex:1;min-height:0}
.limbs-reportHead{display:flex;align-items:center;gap:6px;flex:0 0 auto}
.limbs-reportTitle{color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;line-height:18px;font-weight:600}
/* 「生成于 <时间>」：报告来自磁盘时才有，是本机 mtime —— 见 lib/review-store.js。 */
.limbs-reportWhen{color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}
.limbs-storageNotice{flex:0 0 auto;margin:0;padding:7px 9px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#9a6700) 12%,transparent);color:var(--dsw-alias-state-warn-primary,#9a6700);font-size:12px;line-height:18px}
.limbs-md{flex:1;min-height:120px;padding:10px;border:0.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-family:inherit;font-size:12px;line-height:18px;overflow:auto;word-break:break-word}
/* Rendered-report element styles: only what the smallest reasonable Markdown
   subset needs to be legible — spacing and weight, all on theme tokens. The
   renderer escapes the whole document first, so everything below sees only
   tags it emitted itself. */
.limbs-md h1,.limbs-md h2,.limbs-md h3,.limbs-md h4,.limbs-md h5{margin:10px 0 4px;font-size:13px;line-height:20px;font-weight:600}
.limbs-md h1,.limbs-md h2{font-size:14px;line-height:22px}
.limbs-md p{margin:4px 0}
.limbs-md ul,.limbs-md ol{margin:4px 0;padding-left:20px}
.limbs-md li{margin:2px 0}
.limbs-md code{padding:0 4px;border-radius:4px;background:var(--dsw-alias-bg-layer-2,#f4f6f8);font-family:inherit;font-size:11px;line-height:16px}
.limbs-md pre{margin:6px 0;padding:8px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,#f4f6f8);overflow:auto;white-space:pre-wrap}
.limbs-md pre code{padding:0;background:none;font-size:11px;line-height:16px}
.limbs-md table{margin:6px 0;border-collapse:collapse;font-size:11px;line-height:16px}
.limbs-md th,.limbs-md td{padding:3px 6px;border:0.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));text-align:left}
.limbs-md blockquote{margin:6px 0;padding:2px 8px;border-left:2px solid var(--dsw-alias-border-l2,#c8ccd1);color:var(--dsw-alias-label-secondary,#57606a)}
.limbs-md hr{margin:8px 0;border:none;border-top:0.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24))}
.limbs-reportEmpty{flex:1;min-height:120px;margin:0;padding:10px;border:0.5px dashed var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-tertiary,#8b949e);font-size:12px;line-height:18px}
.limbs-headerBtn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:14px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:12px;line-height:20px;cursor:pointer}
.limbs-headerBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.limbs-headerBtn:focus-visible{box-shadow:0 0 0 2px var(--dsw-alias-border-l2,#c8ccd1)}

/* ── 模块二 · 档位化模型管理 ────────────────────────────────────────────
   A single centered column (400–640px) that stays readable without
   hunting through nested menus. Colors stay on theme tokens; text
   and marks carry every state so color is never the only signal. */
.mm-page{display:flex;flex-direction:column;gap:18px;width:100%;min-width:400px;max-width:640px;margin:0 auto;box-sizing:border-box;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:20px}
.mm-head{display:flex;flex-direction:column;gap:4px}
.mm-title{margin:0;font-size:17px;font-weight:600;line-height:24px}
.mm-intro{margin:0;color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;line-height:18px}
.mm-hero{display:flex;flex-direction:column;gap:10px;padding:16px;border:0.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 1px 2px rgba(0,0,0,.04)}
.mm-heroTop{display:flex;align-items:center;justify-content:space-between;gap:10px}
.mm-eyebrow{color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;line-height:16px;letter-spacing:.02em}
.mm-sync{flex:0 0 auto;padding:2px 8px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,#f4f6f8);color:var(--dsw-alias-label-secondary,#57606a);font-size:11px;line-height:16px}
.mm-heroModel{margin:0;font-size:20px;font-weight:600;line-height:28px;overflow-wrap:anywhere}
.mm-chips{display:flex;flex-wrap:wrap;gap:8px}
.mm-chip{display:inline-flex;align-items:center;gap:6px;min-height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:12px;background:var(--dsw-alias-bg-layer-2,#f4f6f8);color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;line-height:18px;transition:background-color 180ms ease,color 180ms ease,border-color 180ms ease}
.mm-chipOff{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#bf8700) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#bf8700) 12%,transparent);color:var(--dsw-alias-state-warn-label,#8a6100)}
.mm-section{display:flex;flex-direction:column;gap:10px;padding:16px;border:0.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fff)}
.mm-sectionHead{display:flex;align-items:flex-start;gap:10px}
.mm-icon{flex:0 0 auto;display:block;color:var(--dsw-alias-label-secondary,#57606a)}
.mm-sectionText{display:flex;flex-direction:column;gap:2px;min-width:0}
.mm-sectionTitle{margin:0;font-size:14px;font-weight:600;line-height:20px}
.mm-sectionHint{margin:0;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:12px;line-height:18px}
.mm-note{display:flex;align-items:flex-start;gap:6px;margin:0;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,#f4f6f8);color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;line-height:18px}
.mm-noteWarn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#bf8700) 12%,transparent);color:var(--dsw-alias-state-warn-label,#8a6100)}
.mm-row{display:flex;align-items:center;gap:10px;min-height:40px}
.mm-rowText{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.mm-rowLabel{color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;line-height:16px}
.mm-rowValue{color:var(--dsw-alias-label-primary,#1f2328);font-size:14px;line-height:20px;font-weight:600;overflow-wrap:anywhere}
.mm-rowHint{color:var(--dsw-alias-label-tertiary,#8b949e);font-size:11px;line-height:16px}
.mm-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:2px}
.mm-status{display:flex;align-items:center;gap:6px;min-width:0;color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;line-height:18px}
.mm-statusDot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#1a7f37)}
.mm-statusSaving .mm-statusDot{background:var(--dsw-alias-state-warn-primary,#bf8700)}
.mm-statusError .mm-statusDot{background:var(--dsw-alias-state-error-primary,#cf222e)}
.mm-reset{flex:0 0 auto;height:32px;padding:0 14px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:16px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:12px;line-height:20px;cursor:pointer}
.mm-reset:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.mm-reset:focus-visible{box-shadow:0 0 0 2px var(--dsw-alias-border-l2,#c8ccd1)}
.mm-overlay{position:fixed;inset:0;z-index:120;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.38)}
.mm-dialog{display:flex;flex-direction:column;gap:10px;width:min(400px,100%);padding:18px;border:0.5px solid var(--dsw-alias-border-l2,#c8ccd1);border-radius:14px;background:var(--dsw-alias-bg-overlay,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 18px 48px rgba(0,0,0,.28)}
.mm-dialogTitle{margin:0;font-size:15px;font-weight:600;line-height:22px}
.mm-dialogBody{margin:0;color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;line-height:18px}
.mm-dialogActions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.mm-dialogCancel,.mm-dialogConfirm{height:32px;padding:0 14px;border-radius:9px;font:inherit;font-size:12px;line-height:20px;cursor:pointer}
.mm-dialogCancel{border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));background:transparent;color:var(--dsw-alias-label-secondary,#57606a)}
.mm-dialogConfirm{border:none;background:var(--dsw-alias-label-primary,#1f2328);color:var(--dsw-alias-bg-base,#fff);font-weight:600}
.mm-dialogCancel:focus-visible,.mm-dialogConfirm:focus-visible{outline:2px solid var(--dsw-alias-border-l2,#c8ccd1);outline-offset:2px}
.mm-toast{position:fixed;left:50%;bottom:28px;z-index:130;display:flex;align-items:center;gap:8px;max-width:min(520px,calc(100vw - 40px));padding:9px 10px 9px 12px;border:0.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:12px;background:var(--dsw-alias-bg-overlay,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 10px 30px rgba(0,0,0,.2);font-size:12px;line-height:18px;transform:translateX(-50%)}
.mm-toastSuccess .mm-icon{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.mm-toastError .mm-icon{color:var(--dsw-alias-state-error-primary,#cf222e)}
.mm-toastInfo .mm-icon{color:var(--dsw-alias-brand-primary,#4f8cff)}
.mm-toastText{flex:1;min-width:0}
.mm-toastClose{flex:0 0 auto;width:22px;height:22px;padding:0;border:none;border-radius:50%;background:transparent;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:14px;line-height:22px;cursor:pointer}
.mm-toastClose:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.mm-loading{display:flex;align-items:center;justify-content:center;min-height:180px;color:var(--dsw-alias-label-tertiary,#8b949e);font-size:12px}
@media (prefers-reduced-motion: reduce){
  .mm-chip{transition:none}
}
`

    // ── 模块八 · 独立 style 块 ──────────────────────────────────────────────
    //
    // 样式**照设计稿** `Docs/design/project-panel/panel.html` 逐条搬过来：
    // 类名前缀 `m8p-`、独立 style id；模块一的 `.limbs-*` 与模块二的 `.mm-*`
    // 一个字都不动（改它们会改坏选择器座位与设置页）。
    //
    // 与原型的三处必要差异（都不改视觉，只改「交给宿主的那一层」）：
    //   ① 原型写死 560px 宽、892px 高；实挂载取父容器 100%，宽度靠 container
    //      query 断点（460 / 640）自适应 —— 这正是原型 §1 要求的 400–800 行为；
    //   ② 原型用 `:root` 变量；这里全部收进 `.m8p-root`，免得污染全局主题；
    //   ③ 颜色 token 顺序反过来：**优先宿主主题 token**，oklch 值只做 fallback
    //      （原型 §9 要求「复用现有语义 token，深色值在样式里给 fallback」）。
    //
    // ⚠️ 这是模板字符串：注释里不许出现反引号（踩坑录 #8；.dev 测试会断言）。
    const M8_STYLE_ID = 'dsh-limbs-m8-styles'
    const M8_CSS = `.m8p-root{
  --f-ui:"Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif;
  --f-dp:"Segoe UI Variable Display","Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif;
  --mono:"Cascadia Mono","Cascadia Code",Consolas,"Courier New",monospace;
  --bg:var(--dsw-alias-bg-base,oklch(0.176 0.007 255));
  --bg-deep:var(--dsw-alias-bg-layer-1,oklch(0.163 0.007 255));
  --bg-raise:var(--dsw-alias-bg-layer-2,oklch(0.205 0.007 255));
  --line:var(--dsw-alias-border-l2,oklch(0.300 0.009 255));
  --line-2:var(--dsw-alias-border-l1,oklch(0.255 0.008 255));
  --line-3:oklch(0.228 0.007 255);
  --tx:var(--dsw-alias-label-primary,oklch(0.945 0.004 255));
  --tx-2:var(--dsw-alias-label-secondary,oklch(0.755 0.008 255));
  --tx-3:var(--dsw-alias-label-tertiary,oklch(0.670 0.009 255));
  --tx-4:var(--dsw-alias-label-dimmed,oklch(0.500 0.008 255));
  --accent:oklch(0.755 0.095 215);
  --accent-hi:oklch(0.820 0.090 215);
  --accent-ink:oklch(0.190 0.020 215);
  --ok:var(--dsw-alias-state-success-primary,oklch(0.790 0.120 158));
  --warn:var(--dsw-alias-state-warn-primary,oklch(0.810 0.115 76));
  --danger:var(--dsw-alias-state-error-primary,oklch(0.700 0.150 25));
  position:relative;display:flex;flex-direction:column;height:100%;min-height:0;
  /* 右侧栏 tab：宽度由宿主 pane 给（默认 560，可拖 400–800）。
     设计稿 §1 就是这个尺寸，所以这里**不封顶也不铺满**，跟着父容器走。 */
  width:100%;
  background:var(--bg);color:var(--tx);font-family:var(--f-ui);font-size:13px;line-height:20px;
  container-type:inline-size;overflow:hidden;
  -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;
}
.m8p-root *{box-sizing:border-box}
.m8p-root button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}
.m8p-root button:disabled{cursor:not-allowed}
.m8p-root button:focus-visible,.m8p-root [tabindex]:focus-visible,.m8p-root .lk:focus-visible{outline:2px solid var(--accent);outline-offset:1px;border-radius:4px}
.m8p-root .i{flex:0 0 auto;display:block}
.m8p-root .mono{font-family:var(--mono);font-variant-numeric:tabular-nums}

/* ── ① 项目头 ─────────────────────────────────────────────── */
.m8p-root .phead{padding:8px 14px 10px 16px;display:flex;flex-direction:column;gap:3px;flex:0 0 auto}
.m8p-root .prow{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;height:22px}
/* 返回按钮要给底色（项目主 2026-12-04 拍板：**橙色**）。
   原来只有一个箭头 + 灰字，跟正文的层级几乎一样，扫过去找不到。
   橙色是「导航动作」的语义色，与主操作（冰蓝实心）分得开 ——
   主按钮仍然只有一颗，返回不会抢它的位置。 */
.m8p-root .back{display:inline-flex;align-items:center;gap:3px;color:oklch(0.88 0.118 76);font-size:10.5px;letter-spacing:.01em;padding:3px 8px;border-radius:5px;background:oklch(0.81 0.115 76 / .16);border:1px solid oklch(0.81 0.115 76 / .40);cursor:pointer}
.m8p-root .back:hover{color:oklch(0.94 0.118 76);background:oklch(0.81 0.115 76 / .28);border-color:oklch(0.81 0.115 76 / .58)}
.m8p-root .back .i{color:inherit}
.m8p-root .ptools{display:flex;align-items:center;gap:2px;position:relative}
.m8p-root .managed{display:inline-flex;align-items:center;gap:4px;height:17px;padding:0 6px 0 5px;margin-right:2px;border:1px solid var(--line-2);border-radius:3px;color:var(--tx-2);font-size:9.5px;letter-spacing:.02em;white-space:nowrap}
.m8p-root .managed i{width:4px;height:4px;border-radius:50%;background:var(--accent)}
.m8p-root .ibtn{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:4px;color:var(--tx-3)}
.m8p-root .ibtn:hover{background:oklch(1 0 0 / .07);color:var(--tx)}
.m8p-root .ptitle{display:flex;align-items:center;gap:4px;min-width:0;margin-top:4px;position:relative}
.m8p-root .ptitle h1{font-family:var(--f-dp);font-size:17px;line-height:22px;font-weight:650;letter-spacing:-.01em;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .sw{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:4px;color:var(--tx-3)}
.m8p-root .sw:hover{background:oklch(1 0 0 / .07);color:var(--tx)}
.m8p-root .path{display:inline-flex;align-items:center;gap:5px;height:18px;color:var(--tx-3);font-family:var(--mono);font-size:10.5px;max-width:100%;min-width:0;border-radius:4px;padding-right:4px}
.m8p-root .path:hover{color:var(--tx-2)}
.m8p-root .path span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.m8p-root .status{display:flex;align-items:center;gap:5px;margin:4px 0 0;font-size:11px;line-height:16px;color:var(--tx-2);white-space:nowrap;min-width:0}
.m8p-root .status .b{color:var(--tx);font-weight:600;font-variant-numeric:tabular-nums}
.m8p-root .status .sep{color:var(--tx-4);margin:0 1px}
.m8p-root .status .check{display:inline-flex;align-items:center;gap:4px;min-width:0}
.m8p-root .status .check i{font-style:normal;font-family:var(--mono);font-size:9px;color:var(--tx-3);margin-left:1px;white-space:nowrap}
.m8p-root .status .check--pass{color:var(--ok)}
.m8p-root .status .check--pass .i{color:var(--ok)}
.m8p-root .status .check--unknown{color:var(--tx-3)}
.m8p-root .status .check--unknown .ring{display:block;width:6px;height:6px;border:1px solid var(--tx-4);border-radius:50%;flex:0 0 auto}
.m8p-root .status .check--fail{color:var(--danger)}
.m8p-root .status .sdot{width:4px;height:4px;border-radius:50%;background:var(--tx-4);margin-right:2px}
@container (max-width:470px){
  .m8p-root .status{white-space:normal;flex-wrap:wrap;row-gap:2px}
}

/* ── ② 文件地图 ───────────────────────────────────────────── */
.m8p-root .map{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:oklch(0.36 0.008 255) transparent;border-top:1px solid var(--line-2)}
.m8p-root .layer{position:relative;padding:0 14px 7px 16px;box-shadow:inset 3px 0 0 var(--rail);background:var(--band)}
.m8p-root .layer + .layer{border-top:1px solid var(--line-3)}
.m8p-root .l1{--band:oklch(0.234 0.008 255);--rail:oklch(0.780 0.022 215)}
.m8p-root .l2{--band:oklch(0.214 0.008 255);--rail:oklch(0.600 0.014 240)}
.m8p-root .l3{--band:oklch(0.206 0.008 255);--rail:oklch(0.470 0.011 240)}
.m8p-root .l4{--band:oklch(0.194 0.007 255);--rail:oklch(0.360 0.010 240)}
.m8p-root .l5{--band:oklch(0.184 0.006 255);--rail:oklch(0.280 0.008 240)}
.m8p-root .lhead{display:flex;align-items:center;gap:8px;height:33px;min-width:0}
.m8p-root .lidx{font-family:var(--mono);font-size:11px;color:var(--tx-3);flex:0 0 auto;letter-spacing:0}
.m8p-root .lname{font-family:var(--f-dp);font-size:12.5px;font-weight:650;letter-spacing:.01em;color:var(--tx);flex:0 0 auto}
.m8p-root .l1 .lname{font-size:13px}
.m8p-root .ldesc{font-size:10.5px;line-height:14px;color:var(--tx-3);flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-left:2px}
.m8p-root .lmeta{flex:0 0 auto;margin-left:auto;font-family:var(--mono);font-size:9.5px;letter-spacing:.01em;color:var(--tx-3);white-space:nowrap}
.m8p-root .lmeta--chip{padding:0 5px;height:15px;line-height:14px;border:1px solid oklch(0.755 .095 215 / .32);border-radius:3px;color:var(--accent);font-size:9px;font-family:var(--f-ui);letter-spacing:.04em}
@container (max-width:372px){
  .m8p-root .ldesc{display:none}
}

/* 单文件行（①②③） */
.m8p-root .frow{display:grid;grid-template-columns:minmax(0,1fr) 74px 40px 64px;align-items:center;gap:8px;height:39px;margin:0 -6px;padding:0 6px;border-radius:5px}
.m8p-root .frow:hover{background:oklch(1 0 0 / .045)}
.m8p-root .frow:hover .fname .mono{color:#fff}
.m8p-root .fname{display:flex;align-items:center;gap:6px;min-width:0}
.m8p-root .fname .mono{font-size:11.5px;color:var(--tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .fname .ftick{width:3px;height:3px;border-radius:50%;background:var(--rail);flex:0 0 auto;opacity:.95}

/* ── ①②③ 合并行（Q20，2026-12-04）──────────────────────────────
   原来「层头 + 文件行」是上下两条（层头 33px + 行 39px = 72px），
   合并后一行 44px，高度减半，且「规则层」这个名字与 AGENTS.md 这个文件
   出现在同一行上 —— 看的人不需要自己把两行拼起来。
   编号、层名、灰色一句说明都保留，只是挪进同一行。 */
.m8p-root .mrow{display:grid;grid-template-columns:minmax(0,1fr) 74px 40px 70px;align-items:center;gap:8px;height:44px;margin:0 -6px;padding:0 6px;border-radius:5px;cursor:pointer;user-select:none}
.m8p-root .mrow:hover{background:oklch(1 0 0 / .045)}
.m8p-root .mrow:hover .mname{color:#fff}
.m8p-root .mhead{display:flex;align-items:baseline;gap:7px;min-width:0;padding-right:2px}
.m8p-root .mhead .lidx{font-family:var(--mono);font-size:11px;color:var(--tx-3);flex:0 0 auto;letter-spacing:0}
.m8p-root .mhead .lname{font-family:var(--f-dp);font-size:12.5px;font-weight:650;letter-spacing:.01em;color:var(--tx);flex:0 0 auto}
.m8p-root .l1 .mhead .lname{font-size:13px}
.m8p-root .mhead .mdesc{font-size:10.5px;line-height:14px;color:var(--tx-3);flex:0 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .mfile{display:flex;align-items:center;gap:6px;min-width:0}
.m8p-root .mfile .mname{font-family:var(--mono);font-size:11.5px;color:var(--tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
.m8p-root .mfile .ftick{width:3px;height:3px;border-radius:50%;background:var(--rail);flex:0 0 auto;opacity:.95}
.m8p-root .mhead .mmeta{margin-left:auto;font-family:var(--mono);font-size:9.5px;letter-spacing:.01em;color:var(--tx-3);white-space:nowrap;flex:0 0 auto;padding-left:8px}
/* 文件与层名之间一条极淡的分隔，让「层 → 文件」的对应关系一眼可读 */
.m8p-root .mfile::before{content:"";width:1px;height:13px;background:oklch(1 0 0 / .12);flex:0 0 auto;margin-right:1px}
.m8p-root .mrow--missing .mname{color:var(--tx-3)}
.m8p-root .mrow .fsize,.m8p-root .mrow .fdate{pointer-events:none}
@container (max-width:470px){
  /* 窄了先丢说明文字，再丢日期 —— 层名与文件名永远不丢 */
  .m8p-root .mhead .mdesc{display:none}
  .m8p-root .mrow{grid-template-columns:minmax(0,1fr) 60px 0 70px}
  .m8p-root .mrow .fdate{display:none}
}
.m8p-root .fsize{display:flex;align-items:center;justify-content:flex-end;gap:6px;font-family:var(--mono);font-size:10px;color:var(--tx-2);font-variant-numeric:tabular-nums}
.m8p-root .bar{position:relative;display:block;height:4px;border-radius:0.5px;background:oklch(1 0 0 / .16);flex:0 0 auto;overflow:hidden}
.m8p-root .bar::after{content:"";position:absolute;left:0;top:0;bottom:0;width:calc(100% * var(--v));background:oklch(0.86 0.006 240 / .88)}
.m8p-root .fsize b{font-weight:400;color:var(--tx-2)}
.m8p-root .fsize u{text-decoration:none;color:var(--tx-4);font-size:9px;margin-left:1px}
.m8p-root .fdate{font-family:var(--mono);font-size:10px;color:var(--tx-3);text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;display:flex;align-items:center;justify-content:flex-end;gap:4px}
.m8p-root .fdate.is-new{color:var(--tx-2)}
.m8p-root .fdate.is-new::before{content:"";width:4px;height:4px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 2px oklch(0.755 .095 215 / .14);flex:0 0 auto}
.m8p-root .fbtns{display:flex;justify-content:flex-end;gap:5px}
.m8p-root .lk{font-size:10px;color:var(--tx-3);padding:4px 6px;border-radius:3px;white-space:nowrap;line-height:12px}
.m8p-root .lk:hover{background:oklch(1 0 0 / .09);color:var(--tx)}
.m8p-root .lk + .lk{color:var(--tx-2)}
.m8p-root .lk:disabled{color:var(--tx-4);cursor:not-allowed}
.m8p-root .lk:disabled:hover{background:none;color:var(--tx-4)}

/* 过程层：密排流水 */
.m8p-root .logs{display:flex;flex-direction:column;margin:0 -6px}
.m8p-root .log{display:grid;grid-template-columns:86px minmax(0,1fr) 50px 32px 20px;align-items:center;gap:8px;height:22px;padding:0 6px;border-radius:3px;box-shadow:inset 0 1px 0 oklch(1 0 0 / .035);width:100%;text-align:left}
.m8p-root .log:hover{background:oklch(1 0 0 / .05);box-shadow:none}
.m8p-root .lid{font-family:var(--mono);font-size:9.5px;color:var(--tx-3);letter-spacing:-.01em;white-space:nowrap}
.m8p-root .log:hover .lid{color:var(--tx-2)}
.m8p-root .ltitle{font-size:11px;color:var(--tx-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .log:hover .ltitle{color:var(--tx)}
.m8p-root .lsz{display:flex;align-items:center;justify-content:flex-end;gap:5px;font-family:var(--mono);font-size:9px;color:var(--tx-3);font-variant-numeric:tabular-nums}
.m8p-root .lsz .bar{height:3px}
.m8p-root .ldate{font-family:var(--mono);font-size:9px;color:var(--tx-3);text-align:right}
.m8p-root .log .lk{justify-self:end;padding:2px 3px}
.m8p-root .more{display:flex;align-items:center;gap:5px;height:26px;margin:2px -6px 0;padding:0 6px;border-radius:4px;color:var(--tx-2);font-size:10.5px;width:calc(100% + 12px);text-align:left}
.m8p-root .more:hover{background:oklch(1 0 0 / .05);color:var(--tx)}
.m8p-root .more .n{font-family:var(--mono);font-size:9.5px;color:var(--tx-3)}
.m8p-root .more .i{color:var(--tx-4);margin-left:1px}

/* 知识层：目录入口 */
.m8p-root .docrow{display:flex;align-items:center;gap:8px;height:32px;margin:0 -6px;padding:0 6px;border-radius:5px;width:calc(100% + 12px);text-align:left}
.m8p-root .docrow:hover{background:oklch(1 0 0 / .05)}
.m8p-root .docrow .fico{color:var(--tx-3)}
.m8p-root .docrow .dp{font-family:var(--mono);font-size:11.5px;color:var(--tx);white-space:nowrap}
.m8p-root .docrow:hover .dp{color:#fff}
.m8p-root .docrow .dmeta{margin-left:auto;font-family:var(--mono);font-size:9.5px;color:var(--tx-3);white-space:nowrap}
.m8p-root .docrow .chev{color:var(--tx-4);margin-left:2px}

/* ── ③ 动作区 ─────────────────────────────────────────────── */
.m8p-root .acts{display:flex;flex-direction:column;gap:7px;padding:10px 14px 11px 16px;border-top:1px solid var(--line);background:var(--bg-deep);flex:0 0 auto}
.m8p-root .arow{display:flex;gap:7px}
.m8p-root .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;border-radius:6px;font-size:12.5px;font-weight:600;letter-spacing:.01em;transition:background 120ms ease,border-color 120ms ease,color 120ms ease}
.m8p-root .btn--primary{flex:1 1 auto;background:var(--accent);color:var(--accent-ink);box-shadow:inset 0 1px 0 oklch(1 0 0 / .22)}
.m8p-root .btn--primary:hover{background:var(--accent-hi)}
.m8p-root .btn--primary:active{background:oklch(0.70 0.095 215)}
.m8p-root .btn--secondary{flex:0 0 auto;min-width:98px;padding:0 16px;color:var(--tx);border:1px solid var(--line);background:oklch(1 0 0 / .012)}
.m8p-root .btn--secondary:hover{background:oklch(1 0 0 / .06);border-color:oklch(0.380 0.010 255)}
.m8p-root .btn--secondary:active{background:oklch(1 0 0 / .03)}
.m8p-root .btn:disabled{background:oklch(1 0 0 / .025);color:oklch(0.548 0.008 255);border-color:oklch(1 0 0 / .075);box-shadow:none}
.m8p-root .btn:disabled .i{color:var(--tx-4);opacity:.9}
.m8p-root .hint{display:flex;align-items:flex-start;gap:5px;margin:0;font-size:10.5px;line-height:15px;color:var(--tx-3);min-width:0}
.m8p-root .hint>span{min-width:0}
.m8p-root .hint .i{margin-top:1.5px;color:var(--tx-4)}
.m8p-root .hint code{font-family:var(--mono);font-size:9.5px;color:var(--tx-2);background:oklch(1 0 0 / .05);padding:0 3px;border-radius:2px}
.m8p-root .hint b{font-weight:600;color:var(--tx-2)}
.m8p-root .asec{display:flex;align-items:center;gap:2px;margin-top:1px}
.m8p-root .tbtn{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 7px;border-radius:4px;font-size:11px;color:var(--tx-2);border:1px solid transparent}
.m8p-root .tbtn .i{color:var(--tx-3)}
.m8p-root .tbtn:hover{background:oklch(1 0 0 / .06);border-color:var(--line-3);color:var(--tx)}
.m8p-root .tbtn:hover .i{color:var(--tx-2)}
.m8p-root .tbtn:disabled{color:var(--tx-4);background:none;border-color:transparent}
.m8p-root .tbtn:disabled .i{color:var(--tx-4)}
.m8p-root .lastcheck{margin-left:auto;font-family:var(--mono);font-size:9px;color:var(--tx-4);white-space:nowrap}
.m8p-root .state{display:flex;align-items:center;gap:6px;font-size:10.5px;line-height:15px;color:var(--warn);margin:-1px 0 1px}
.m8p-root .state .i{color:var(--warn)}
.m8p-root .state .pulse{width:5px;height:5px;border-radius:50%;background:var(--warn);box-shadow:0 0 0 3px oklch(0.81 .115 76 / .14)}
.m8p-root .state--warn{color:var(--tx-2)}
.m8p-root .state--warn .i{color:var(--warn)}
/* E（无会话宽页）：这是「说明」不是「警告」—— 用信息色，别让人以为出错了。 */
.m8p-root .state--info{color:var(--tx-2)}
.m8p-root .state--info .i{color:var(--accent)}
/* 「去对话里收尾」用次按钮外形：它是个导航动作，不是真写。
   给它主按钮的实心冰蓝，会跟右栏那个真收尾按钮长得一样，人分不清哪个会写盘。 */
.m8p-root .acts .btn--ghost{background:oklch(1 0 0 / .045);border:1px solid var(--line);color:var(--tx)}
.m8p-root .acts .btn--ghost:hover{background:oklch(1 0 0 / .085);border-color:oklch(0.380 0.010 255)}
.m8p-root .acts--locked .arow,.m8p-root .acts--locked .asec,.m8p-root .acts--locked .hint{opacity:.92}
.m8p-root .acts--locked .btn{color:oklch(0.56 0.008 255);border-color:oklch(0.235 0.007 255)}
@container (min-width:640px){
  .m8p-root .acts .arow{justify-content:flex-start}
  .m8p-root .acts .arow .btn--primary{flex:0 0 auto;min-width:200px;padding:0 26px}
}

/* ── ④ 配置区 ─────────────────────────────────────────────── */
.m8p-root .cfgbar{display:flex;align-items:center;gap:7px;width:100%;height:36px;padding:0 14px 0 16px;border-top:1px solid var(--line);background:var(--bg-deep);color:var(--tx-2);font-size:11px;text-align:left;flex:0 0 auto}
.m8p-root .cfgbar:hover{background:oklch(0.185 0.007 255)}
.m8p-root .cfgbar .i{color:var(--tx-3)}
.m8p-root .cfgbar .nm{font-weight:600;color:var(--tx);letter-spacing:.01em}
.m8p-root .cfgbar .src{display:inline-flex;align-items:center;gap:4px;font-size:9.5px;color:var(--tx-3);border:1px solid var(--line-3);border-radius:3px;padding:0 5px;height:15px;line-height:14px;margin-left:2px}
.m8p-root .cfgbar .src i{width:4px;height:4px;border-radius:50%;background:var(--accent)}
.m8p-root .cfgbar .sum{margin-left:auto;font-family:var(--mono);font-size:9.5px;color:var(--tx-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .cfgbar .chev{color:var(--tx-4);margin-left:2px;transition:transform 140ms ease}
.m8p-root .cfgbar[aria-expanded="true"] .chev{transform:rotate(180deg)}
@container (max-width:386px){
  .m8p-root .cfgbar .sum{display:none}
}
.m8p-root .cfg{padding:0 14px 12px 16px;background:var(--bg-deep);border-top:1px solid var(--line-3);flex:0 0 auto;max-height:44vh;overflow-y:auto}
/* 接策划弹层（Q21）：一段可复制的提示词。等宽、可选中、能滚动。 */
.m8p-root .intake{padding:12px 16px 14px;display:flex;flex-direction:column;gap:10px}
.m8p-root .intake-note{margin:0;font-size:10.5px;line-height:16px;color:var(--tx-3)}
.m8p-root .intake-pre{margin:0;padding:10px 12px;border:1px solid var(--line);border-radius:6px;background:var(--bg-deep);color:var(--tx);font-family:var(--mono);font-size:10.5px;line-height:17px;white-space:pre-wrap;word-break:break-word;max-height:44vh;overflow:auto;user-select:text}
.m8p-root .intake-ok{margin:0;font-size:10.5px;color:var(--ok)}
.m8p-root .intake-fail{margin:0;font-size:10.5px;color:var(--danger)}
.m8p-root .intake-acts{display:flex;align-items:center;gap:8px}

/* 收尾表单以覆盖层形式出现（见 .m8modal），自身不再限制高度：让 .m8modal-body 滚。 */
.m8p-root .cfg.cfgform{max-height:none;overflow:visible;border-top:0}
/* ── 覆盖层（收尾表单用）────────────────────────────────────────────────
   铺满整个面板：底下的地图 / 动作区 / 配置条一起被盖住，避免「两排同名按钮」。 */
.m8p-root .m8modal{position:absolute;inset:0;z-index:20;display:flex;flex-direction:column}
.m8p-root .m8modal-backdrop{position:absolute;inset:0;background:oklch(0.140 0.006 255 / .72);backdrop-filter:blur(1.5px)}
.m8p-root .m8modal-panel{position:relative;display:flex;flex-direction:column;min-height:0;max-height:100%;margin:auto;width:100%;height:100%;background:var(--bg-deep);border-top:1px solid var(--line-3)}
.m8p-root .m8modal-head{display:flex;align-items:center;gap:8px;height:36px;padding:0 12px 0 16px;flex:0 0 auto;border-bottom:1px solid var(--line-3);font-size:11px;font-weight:600;color:var(--tx)}
.m8p-root .m8modal-head .cur{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.m8p-root .m8modal-x{width:22px;height:22px;line-height:20px;text-align:center;border-radius:4px;color:var(--tx-3);font-size:15px}
.m8p-root .m8modal-x:hover{background:oklch(1 0 0 / .06);color:var(--tx)}
.m8p-root .m8modal-body{flex:1 1 auto;min-height:0;overflow-y:auto}
.m8p-root .hier{display:flex;align-items:center;gap:5px;height:32px;border-bottom:1px solid var(--line-3);font-size:10px;color:var(--tx-3)}
.m8p-root .hier .i{color:var(--tx-4)}
.m8p-root .hier .cur{color:var(--tx);font-weight:600}
.m8p-root .hier .cnt{margin-left:auto;font-family:var(--mono);font-size:9px;color:var(--tx-4);white-space:nowrap}
.m8p-root .crow{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid oklch(1 0 0 / .045)}
.m8p-root .crow:last-of-type{border-bottom:0;padding-bottom:4px}
.m8p-root .clabel{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--tx);line-height:16px}
.m8p-root .chip{font-size:8.5px;line-height:13px;padding:0 4px;border-radius:2px;border:1px solid var(--line-3);color:var(--tx-3);letter-spacing:.02em;white-space:nowrap}
.m8p-root .chip.is-own{border-color:oklch(0.755 .095 215 / .30);color:oklch(0.80 .08 215)}
.m8p-root .chint{margin:2px 0 0;font-size:10px;line-height:14px;color:var(--tx-3)}
/* 表单顶部那句小字：单独一行、留出上边距，别和外框挤在一起（560px 下要能整句读完）。 */
.m8p-root .chint.formnote{margin:7px 0 2px;padding-left:0;color:var(--tx-2);line-height:15px}
.m8p-root .chint code{font-family:var(--mono);font-size:9.5px;color:var(--tx-2);white-space:nowrap}
.m8p-root .cctl{display:flex;align-items:center;gap:6px;justify-self:end}
.m8p-root .sw-state{font-family:var(--mono);font-size:9.5px;color:var(--tx-3);width:12px;text-align:left}
.m8p-root .switch{position:relative;width:32px;height:18px;border-radius:9px;background:oklch(0.285 0.008 255);transition:background 140ms ease;flex:0 0 auto}
.m8p-root .switch::after{content:"";position:absolute;top:3px;left:3px;width:12px;height:12px;border-radius:50%;background:oklch(0.78 0.006 255);transition:transform 140ms ease,background 140ms ease}
.m8p-root .switch[aria-checked="true"]{background:var(--accent)}
.m8p-root .switch[aria-checked="true"]::after{transform:translateX(14px);background:var(--accent-ink)}
.m8p-root .switch--warn[aria-checked="true"]{background:var(--warn)}
.m8p-root .switch--warn[aria-checked="true"]::after{background:oklch(0.24 0.03 76)}
.m8p-root .switch:hover{filter:brightness(1.1)}
.m8p-root .switch:disabled{opacity:.5;cursor:not-allowed}
.m8p-root .sel{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 7px;border:1px solid var(--line);border-radius:4px;background:oklch(1 0 0 / .03);font-family:var(--mono);font-size:10.5px;color:var(--tx);min-width:58px;justify-content:space-between}
.m8p-root .sel:hover{background:oklch(1 0 0 / .06);border-color:oklch(0.36 0.009 255)}
.m8p-root .sel .i{color:var(--tx-3)}
.m8p-root .field{display:flex;flex-direction:column;justify-content:center;gap:0;height:34px;padding:3px 7px;border:1px solid var(--line);border-radius:4px;background:oklch(1 0 0 / .03);text-align:left;min-width:132px}
.m8p-root .field:hover{background:oklch(1 0 0 / .06);border-color:oklch(0.36 0.009 255)}
.m8p-root .field .k{font-size:8.5px;line-height:11px;color:var(--tx-3);letter-spacing:.02em}
.m8p-root .field .v{font-family:var(--mono);font-size:10px;line-height:14px;color:var(--tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root input.fieldIn{height:34px;padding:0 7px;border:1px solid var(--line);border-radius:4px;background:oklch(1 0 0 / .03);color:var(--tx);font-family:var(--mono);font-size:10px;min-width:132px;outline:none}
.m8p-root input.fieldIn:focus{border-color:var(--accent)}
/* 收尾表单的多行输入（四段）。与单行 input 同色同边，只多高度与换行。 */
.m8p-root textarea.fieldIn{min-height:44px;height:auto;padding:6px 7px;resize:vertical;line-height:15px;font-family:var(--f-ui);font-size:10.5px;max-width:220px}
.m8p-root textarea.fieldIn:focus{border-color:var(--accent)}

/* ── 一级页 ───────────────────────────────────────────────── */
.m8p-root .projhead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:14px 16px 10px;flex:0 0 auto}
.m8p-root .projhead h1{font-family:var(--f-dp);font-size:17px;line-height:22px;font-weight:650;margin:0}
.m8p-root .projsub{margin:3px 0 0;font-size:10px;line-height:14px;color:var(--tx-3)}
.m8p-root .newbtn{flex:0 0 auto;height:29px;padding:0 11px;border-radius:6px;font-size:11px;font-weight:600;display:inline-flex;align-items:center;gap:4px}
/* 头部两个入口并排：次按钮（登记新工作区）在前、主按钮在后，右对齐不换行。 */
.m8p-root .projacts{display:flex;align-items:center;gap:6px;flex:0 0 auto}
.m8p-root .newbtn--ghost{color:var(--tx-2);border:1px solid var(--line);background:oklch(1 0 0 / .012)}
.m8p-root .newbtn--ghost:hover{background:oklch(1 0 0 / .06);color:var(--tx);border-color:oklch(0.380 0.010 255)}
.m8p-root .newbtn--ghost:disabled{color:oklch(0.548 0.008 255);border-color:oklch(1 0 0 / .075);background:oklch(1 0 0 / .025)}
.m8p-root .newbtn--ghost:disabled .i{color:var(--tx-4);opacity:.9}
@container (max-width:460px){
  /* 窄栏：两个入口降到图标 + 短词，别把标题挤掉。 */
  .m8p-root .projacts .newbtn{padding:0 8px;font-size:10.5px}
}
.m8p-root .pgrid-wrap{flex:1 1 auto;overflow-y:auto;min-height:0}
.m8p-root .psect{padding-top:10px}
.m8p-root .psect-h{margin:0 16px 6px;font-size:11px;line-height:15px;font-weight:650;color:var(--tx-2);letter-spacing:.02em}
.m8p-root .pgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:0 16px 12px;align-content:start}
@container (max-width:460px){
  .m8p-root .pgrid{grid-template-columns:minmax(0,1fr)}
}
@container (min-width:640px){
  .m8p-root .pgrid{grid-template-columns:repeat(3,minmax(0,1fr))}
}
.m8p-root .pcard{display:flex;flex-direction:column;gap:5px;min-width:0;padding:12px;border:1px solid var(--line-2);border-radius:8px;background:oklch(0.205 0.007 255);text-align:left;cursor:pointer;transition:background 120ms ease,border-color 120ms ease}
.m8p-root .pcard:hover{background:oklch(0.238 0.008 255);border-color:oklch(0.36 0.009 255)}
.m8p-root .pcard--default{border-style:dashed}
.m8p-root .pc-head{display:flex;align-items:center;gap:8px;min-width:0}
.m8p-root .pc-name{flex:0 1 auto;min-width:0;font-family:var(--f-dp);font-size:14px;line-height:18px;font-weight:650;color:var(--tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .pc-rename{flex:0 0 auto;width:128px;height:26px;padding:0 8px;border:1px solid var(--line-2);border-radius:5px;background:oklch(1 0 0 / .03);color:var(--tx);font-family:var(--f-ui);font-size:11px;outline:none}
.m8p-root .pc-rename::placeholder{color:var(--tx-4)}
.m8p-root .pc-rename:focus{border-color:var(--accent)}
.m8p-root .pc-path{font-family:var(--mono);font-size:9.5px;line-height:13px;color:var(--tx-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .pc-rule{height:1px;background:var(--line-3);margin:4px 0 2px}
.m8p-root .pc-bottom{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}
.m8p-root .pc-stats{font-size:9.5px;line-height:14px;color:var(--tx-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .pc-stats b{color:var(--tx-2);font-weight:600;font-variant-numeric:tabular-nums}
.m8p-root .pc-actions{display:flex;align-items:center;gap:6px;margin-top:2px}
.m8p-root .pact{height:24px;padding:0 9px;border:1px solid var(--line-2);border-radius:5px;background:oklch(1 0 0 / .02);color:var(--tx-2);font-size:11px;font-weight:600;cursor:pointer}
.m8p-root .pact:hover{background:oklch(1 0 0 / .06);color:var(--tx)}
.m8p-root .pact--primary{color:var(--accent);border-color:oklch(0.755 0.095 215 / .4)}
.m8p-root .pact--danger{color:var(--warn);border-color:oklch(0.81 .115 76 / .35)}
.m8p-root .pact:disabled{opacity:.5;cursor:not-allowed}
.m8p-root .badge{flex:0 0 auto;font-size:17px;line-height:30px;padding:0 10px;border:1px solid var(--line-2);border-radius:6px;color:var(--tx-3);font-weight:600}
.m8p-root .badge--on{color:var(--accent);border-color:oklch(0.755 0.095 215 / .45);background:oklch(0.755 0.095 215 / .08)}
.m8p-root .badge--off{border-color:oklch(0.81 .115 76 / .35);color:var(--warn)}
.m8p-root .badge--default{border-color:var(--line-2);color:var(--tx-3)}
@container (max-width:460px){
  .m8p-root .pc-head{flex-wrap:wrap}
  .m8p-root .pc-rename{width:100%}
}
.m8p-root .pfoot{margin-top:auto;padding:9px 16px 11px;border-top:1px solid var(--line-3);display:flex;justify-content:space-between;gap:8px;font-family:var(--mono);font-size:9px;color:var(--tx-4);flex:0 0 auto}

/* ── 空态 ─────────────────────────────────────────────────── */
.m8p-root .empty{flex:1 1 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px 26px;min-height:0}
.m8p-root .eicon{color:var(--tx-4);margin-bottom:10px}
.m8p-root .empty h2{font-family:var(--f-dp);font-size:15px;line-height:21px;font-weight:650;margin:0;color:var(--tx)}
.m8p-root .empty .ep{margin:6px 0 0;font-size:10.5px;line-height:16px;color:var(--tx-3);max-width:330px}
.m8p-root .empty code{font-family:var(--mono);font-size:9.5px;color:var(--tx-2);background:oklch(1 0 0 / .05);padding:0 3px;border-radius:2px}
.m8p-root .empty .eacts{display:flex;flex-direction:column;align-items:center;gap:4px;margin-top:16px}
.m8p-root .empty .ebtn{height:32px;padding:0 18px;border-radius:6px;font-size:11.5px;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:5px}
.m8p-root .empty .ebtn--line{color:var(--tx);border:1px solid var(--line);background:transparent}
.m8p-root .empty .ebtn--line:hover{background:oklch(1 0 0 / .06);border-color:oklch(0.38 0.010 255)}
.m8p-root .empty .elink{font-size:10.5px;color:var(--tx-2);padding:5px 8px;border-radius:4px}
.m8p-root .empty .elink:hover{background:oklch(1 0 0 / .06);color:var(--tx)}
.m8p-root .empty .efine{margin-top:12px;font-size:9px;line-height:14px;color:var(--tx-4);max-width:300px}

/* 项目页里的账表空态 */
.m8p-root .leblock{padding:12px 12px 11px;border:1px solid var(--line-3);border-radius:6px;background:oklch(1 0 0 / .018);margin:2px 0 4px}
.m8p-root .le-t{margin:0;font-size:11.5px;line-height:16px;color:var(--tx-2)}
.m8p-root .le-d{margin:3px 0 9px;font-size:10px;line-height:14px;color:var(--tx-3)}
/* 「手动选择文件」的勾选行：整行可点（label 包住复选框），悬停给一点底 */
.m8p-root label.le-d{display:flex;align-items:center;gap:6px;margin:0;padding:3px 4px;border-radius:4px;cursor:pointer}
.m8p-root label.le-d:hover{background:oklch(1 0 0 / .045);color:var(--tx-2)}
.m8p-root label.le-d input[type="checkbox"]{margin:0;accent-color:oklch(.755 .095 215);cursor:pointer}
.m8p-root .le-btn{height:24px;padding:0 9px;border:1px solid var(--line);border-radius:4px;font-size:10.5px;color:var(--tx-2);background:transparent}
.m8p-root .le-btn:hover{background:oklch(1 0 0 / .06);border-color:oklch(0.36 0.009 255);color:var(--tx)}
.m8p-root .le-btn:disabled{opacity:.45;cursor:not-allowed}
.m8p-root .le-btn:disabled:hover{background:transparent;border-color:var(--line);color:var(--tx-2)}
/* 「登记新工作区」确认层里的路径：等宽、可选中、长路径折行（别截断到看不见尾段）。 */
.m8p-root .regpath{margin:2px 12px 9px;padding:7px 9px;border:1px solid var(--line-3);border-radius:5px;background:oklch(1 0 0 / .022);word-break:break-all;user-select:text}

/* 非受管整页 */
.m8p-root .managed--off{border-color:oklch(0.81 .115 76 / .35);color:var(--warn)}
.m8p-root .managed--off i{background:var(--warn)}
.m8p-root .sdot--warn{background:var(--warn);box-shadow:0 0 0 3px oklch(0.81 .115 76 / .12)}
.m8p-root .mut{color:var(--tx-4)}

/* ── 知识层目录 ───────────────────────────────────────────── */
.m8p-root .dochead{display:flex;align-items:center;gap:8px;padding:11px 16px;border-bottom:1px solid var(--line-2);flex:0 0 auto}
.m8p-root .dochead .back{flex:0 0 auto}
.m8p-root .dochead .dt{font-family:var(--mono);font-size:11.5px;color:var(--tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .dochead .dm{margin-left:auto;font-family:var(--mono);font-size:9px;color:var(--tx-3);white-space:nowrap}
.m8p-root .doclist{display:flex;flex-direction:column;padding:4px 16px 2px;overflow-y:auto;min-height:0;flex:1 1 auto}
.m8p-root .drow{display:grid;grid-template-columns:minmax(0,1fr) 56px 34px 54px;align-items:center;gap:8px;height:30px;border-bottom:1px solid oklch(1 0 0 / .045)}
.m8p-root .dname{font-family:var(--mono);font-size:10.5px;color:var(--tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .dsize{display:flex;align-items:center;justify-content:flex-end;gap:5px;font-family:var(--mono);font-size:9px;color:var(--tx-3)}
.m8p-root .dsize .bar{width:18px;height:3px}
.m8p-root .ddate{font-family:var(--mono);font-size:9px;color:var(--tx-3);text-align:right}
.m8p-root .dacts{display:flex;justify-content:flex-end;gap:2px}
.m8p-root .dfoot{padding:8px 16px 10px;font-family:var(--mono);font-size:9px;color:var(--tx-4);flex:0 0 auto}

/* ── 阅读器（[看] 的预览层）─────────────────────────────────
   设计稿把「看」写成「面板内预览，不跳页」；正文本身不在设计稿的图里，
   所以这里只做「盖住地图区、顶部一行标题 + 收起」的最小结构，字号与
   地图正文一致（10.5–11.5），不引入新配色。 */
.m8p-root .viewer{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;border-top:1px solid var(--line-2)}
.m8p-root .vhead{display:flex;align-items:center;gap:8px;padding:9px 16px;border-bottom:1px solid var(--line-2);flex:0 0 auto}
.m8p-root .vhead .vt{font-family:var(--mono);font-size:11px;color:var(--tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.m8p-root .vhead .vm{margin-left:auto;font-family:var(--mono);font-size:9px;color:var(--tx-3);white-space:nowrap}
.m8p-root .vbody{flex:1 1 auto;min-height:0;overflow-y:auto;padding:10px 16px 14px;font-size:11px;line-height:17px;color:var(--tx)}
.m8p-root .vbody h1,.m8p-root .vbody h2,.m8p-root .vbody h3,.m8p-root .vbody h4,.m8p-root .vbody h5{font-family:var(--f-dp);margin:12px 0 4px;font-size:12px;line-height:18px;font-weight:650}
.m8p-root .vbody h1,.m8p-root .vbody h2{font-size:13px;line-height:20px}
.m8p-root .vbody p{margin:4px 0}
.m8p-root .vbody ul,.m8p-root .vbody ol{margin:4px 0;padding-left:18px}
.m8p-root .vbody li{margin:2px 0}
.m8p-root .vbody code{font-family:var(--mono);font-size:10px;background:oklch(1 0 0 / .05);padding:0 3px;border-radius:2px}
.m8p-root .vbody pre{margin:6px 0;padding:8px;border-radius:4px;background:oklch(1 0 0 / .04);overflow:auto;white-space:pre-wrap}
.m8p-root .vbody pre code{padding:0;background:none}
.m8p-root .vbody table{margin:6px 0;border-collapse:collapse;font-size:10px;line-height:15px}
.m8p-root .vbody th,.m8p-root .vbody td{padding:3px 6px;border:1px solid var(--line-3);text-align:left}
.m8p-root .vbody blockquote{margin:6px 0;padding:2px 8px;border-left:2px solid var(--line);color:var(--tx-2)}
.m8p-root .vbody hr{margin:8px 0;border:none;border-top:1px solid var(--line-3)}
.m8p-root .vempty{padding:14px 16px;color:var(--tx-3);font-size:10.5px;line-height:16px}

/* ── 下拉菜单（⋯ / 项目切换）：设计稿里画了这两个按钮，没画展开态，
   这里用面板同款底色 + 行内 10.5px 文字，保持密度不引入新控件。 */
.m8p-root .menu{position:absolute;z-index:20;top:calc(100% + 4px);right:0;min-width:172px;padding:4px;border:1px solid var(--line);border-radius:6px;background:var(--bg-raise);box-shadow:0 12px 32px rgba(0,0,0,.45)}
.m8p-root .ptitle .menu{left:0;right:auto;top:calc(100% + 2px)}
.m8p-root .mi{display:flex;align-items:center;gap:6px;width:100%;height:26px;padding:0 8px;border-radius:4px;font-size:10.5px;color:var(--tx-2);text-align:left;white-space:nowrap}
.m8p-root .mi:hover{background:oklch(1 0 0 / .07);color:var(--tx)}
.m8p-root .mi:disabled{color:var(--tx-4);cursor:not-allowed}
.m8p-root .mi:disabled:hover{background:none;color:var(--tx-4)}
.m8p-root .notice{margin:0 16px 8px;padding:7px 9px;border-radius:5px;background:oklch(0.81 .115 76 / .12);color:var(--warn);font-size:10.5px;line-height:15px;flex:0 0 auto}
.m8p-root .notice--ok{background:oklch(0.79 .12 158 / .12);color:var(--ok)}`
    // ── Helpers ─────────────────────────────────────────────────────────────
    const EMPTY_STATE = {
      current: null, groups: [], failures: [], status: 'idle', pending: null, error: null,
    }

    const providerMeta = (id) => (LIMBS_META.providers && LIMBS_META.providers[id]) || {}
    const modelMeta = (providerId, modelId) =>
      (LIMBS_META.models && LIMBS_META.models[providerId + '/' + modelId]) || {}

    /** Localized provider caption; the account route has its own dictionary entry. */
    function providerName(group) {
      return group.id === 'deepseek-account' ? t('accountProvider') : group.name
    }

    function markLabel(providerId, group) {
      const meta = providerMeta(providerId)
      const mark = meta.mark
      if (typeof mark === 'string' && mark !== '') return mark.slice(0, 2)
      const source = (group && group.name) || providerId || '?'
      return source.slice(0, 1)
    }

    function statusOf(providerId, modelId) {
      const raw = modelMeta(providerId, modelId).status
      return raw === 'idle' || raw === 'warn' || raw === 'busy' ? raw : 'unknown'
    }

    function statusTitle(status) {
      return status === 'idle' ? t('statusIdle')
        : status === 'warn' ? t('statusWarn')
          : status === 'busy' ? t('statusBusy')
            : t('statusUnknown')
    }

    // ── Open Settings → Models ──────────────────────────────────────────────
    // No public client service opens the settings panel at a section: the shell
    // hands `openSettings(sectionId)` only to its `settings.launcher` occupant
    // (replacing it would shadow the account row), and the `settings.open`
    // keyboard command is dispatched from native input only on Windows/macOS
    // desktop. This drives the shell's own published markers instead and
    // silently does nothing if they disappear upstream.
    //
    // Two launcher layouts exist, so both are handled:
    //   A. the settings trigger is its own button — `aria-haspopup="dialog"`
    //      with a localized 设置 / Settings label (the fallback launcher);
    //   B. 设置 is a row inside the account menu — `aria-haspopup="menu"`
    //      labelled 账号菜单 / Account menu (the launcher this build ships,
    //      because the account row occupies `settings.launcher`).
    const SETTINGS_NAV_TEXT = LOCALE === 'zh' ? ['模型'] : ['Models']
    const SETTINGS_ITEM_TEXT = LOCALE === 'zh' ? ['设置'] : ['Settings']
    const ACCOUNT_MENU_LABEL = LOCALE === 'zh' ? '账号菜单' : 'Account menu'

    function clickModelsNavCell(panel) {
      const cells = panel.querySelectorAll('nav button')
      for (const cell of cells) {
        const label = String(cell.textContent || '').replace(/\s+/g, '')
        if (SETTINGS_NAV_TEXT.some((want) => label === want || label.startsWith(want))) {
          cell.click()
          return true
        }
      }
      return false
    }

    function settingsTrigger() {
      const labelled = (button) => button.getAttribute('aria-label') || ''
      const dialogButton = Array.from(document.querySelectorAll('button[aria-haspopup="dialog"]'))
        .find((button) => {
          const label = labelled(button)
          return label.indexOf('设置') >= 0 || /settings/i.test(label)
        })
      if (dialogButton !== undefined) return dialogButton
      return Array.from(document.querySelectorAll('button[aria-haspopup="menu"]'))
        .find((button) => labelled(button).indexOf(ACCOUNT_MENU_LABEL) >= 0)
    }

    /** True when `label` is the wanted row text, allowing a trailing shortcut hint. */
    function labelIsRow(label, want) {
      if (label === want) return true
      if (!label.startsWith(want)) return false
      // Only a shortcut hint may follow ("设置Ctrl+,", "Settings ⌘,"). Anything
      // longer means we matched a container, not the row.
      const rest = label.slice(want.length)
      return rest.length <= 2 || /^[A-Za-z0-9+⌘,，、\s]{1,10}$/.test(rest)
    }

    /** The 设置 row of an open account menu; the menu renders in a portal. */
    function clickSettingsMenuItem() {
      // Interactive elements only: a container <div> whose text starts with the
      // row text would otherwise be clicked instead of the row itself.
      const picker = document.querySelector('.limbs-menu')
      const candidates = Array.from(document.querySelectorAll(
        'button, [role="menuitem"], [role="button"], a',
      ))
      for (const row of candidates) {
        const label = String(row.textContent || '').replace(/\s+/g, '')
        if (!SETTINGS_ITEM_TEXT.some((want) => labelIsRow(label, want))) continue
        if (picker !== null && picker.contains(row)) continue
        if (row.getClientRects().length === 0 && row.offsetParent === null) continue
        row.click()
        return true
      }
      return false
    }

    function openModelsSettings() {
      try {
        const panel = document.querySelector('[data-shortcut-modal="settings"]')
        if (panel !== null && clickModelsNavCell(panel)) return
        const trigger = settingsTrigger()
        if (trigger === undefined) return
        trigger.click()

        // Poll instead of assuming one tick: layout B needs a second click for
        // the menu row, then the panel mounts asynchronously.
        let tries = 0
        let openedMenu = false
        const timer = window.setInterval(() => {
          tries += 1
          if (tries > 40) {
            window.clearInterval(timer)
            return
          }
          const next = document.querySelector('[data-shortcut-modal="settings"]')
          if (next !== null) {
            if (clickModelsNavCell(next)) window.clearInterval(timer)
            return
          }
          if (!openedMenu && clickSettingsMenuItem()) openedMenu = true
        }, 50)
      } catch { /* never break the picker over this */ }
    }

    /** Case-insensitive substring match over model name, provider name and description. */
    function matches(group, model, query) {
      if (query === '') return true
      const haystack = [
        model.name, model.id, model.description || '', group.name, group.id,
      ].join(' ').toLowerCase()
      return haystack.includes(query)
    }

    function selectionOf(group, model, current) {
      const sameRoute = current !== null
        && current.provider === group.id
        && current.model === model.id
      const effort = sameRoute
        ? current.reasoningEffort
        : model.reasoning && model.reasoning.defaultEffort
      return {
        provider: group.id,
        model: model.id,
        ...(effort === undefined ? {} : { reasoningEffort: effort }),
      }
    }

    // ── Component ───────────────────────────────────────────────────────────
    function LimbsModelSeat(props) {
      const { locked, available, directory, load, select } = props

      const state = useSyncExternalStore(
        useCallback((fn) => (directory === null ? () => {} : directory.subscribe(fn)), [directory]),
        useCallback(() => (directory === null ? EMPTY_STATE : directory.getSnapshot()), [directory]),
        useCallback(() => EMPTY_STATE, []),
      )

      const [open, setOpen] = useState(false)
      const [query, setQuery] = useState('')
      const [activeProvider, setActiveProvider] = useState(null)
      const [highlight, setHighlight] = useState(0)
      const [notice, setNotice] = useState(null)
      // User-resized menu height, remembered in localStorage (null = natural height).
      const [menuHeight, setMenuHeight] = useState(() => {
        try {
          const saved = Number(localStorage.getItem('dsh-limbs.menuHeight'))
          return Number.isFinite(saved) && saved >= 260 && saved <= 1600 ? Math.round(saved) : null
        } catch { return null }
      })

      const rootRef = useRef(null)
      const triggerRef = useRef(null)
      const searchRef = useRef(null)
      const menuRef = useRef(null)
      const rowRefs = useRef({})
      // Set on open so the current model is highlighted as soon as its row exists,
      // and cleared as soon as the user narrows or re-tabs the list.
      const pickCurrentRef = useRef(false)

      const groups = state.groups || EMPTY_STATE.groups
      const failures = state.failures || EMPTY_STATE.failures
      const busy = state.status === 'selecting' || state.pending !== null

      const currentChoice = useMemo(() => {
        const current = state.current
        if (current === null) return null
        for (const group of groups) {
          if (group.id !== current.provider) continue
          for (const model of group.models) {
            if (model.id === current.model) return { group, model }
          }
        }
        return null
      }, [groups, state.current])

      // 模块二只读这一条能力记录：当前模型是否声明了最高推理档。
      // 独立键、失败静默，不改变座位本身的选择流程。
      useEffect(() => {
        if (currentChoice === null) return
        try {
          const efforts = currentChoice.model.reasoning && Array.isArray(currentChoice.model.reasoning.efforts)
            ? currentChoice.model.reasoning.efforts
            : []
          localStorage.setItem(MM_LAST_MODEL_KEY, JSON.stringify({
            name: currentChoice.model.name,
            provider: currentChoice.group.id,
            model: currentChoice.model.id,
            maxSupported: efforts.some((level) => level.id === 'max'),
            updatedAt: Date.now(),
          }))
        } catch { /* 隐私模式或存储已满：不影响选择器 */ }
      }, [currentChoice])

      const reasoning = currentChoice === null ? undefined : currentChoice.model.reasoning
      const effectiveEffort = state.current === null
        ? undefined
        : state.current.reasoningEffort ?? (reasoning && reasoning.defaultEffort)
      const effortLabel = reasoning === undefined
        ? (state.retainedEffort || undefined)
        : effectiveEffort === undefined
          ? t('providerDefault')
          : (reasoning.efforts.find((level) => level.id === effectiveEffort) || {}).name || String(effectiveEffort)

      const effortChoices = useMemo(() => {
        if (reasoning === undefined) return []
        const rows = []
        if (reasoning.defaultEffort === undefined) {
          rows.push({ key: 'provider-default', effort: undefined, label: t('providerDefault') })
        }
        for (const level of reasoning.efforts) {
          rows.push({ key: level.id, effort: level.id, label: level.name })
        }
        return rows
      }, [reasoning])

      const normalizedQuery = query.trim().toLowerCase()
      const searching = normalizedQuery !== ''

      /** Right-pane rows: flat when searching, grouped under the active provider otherwise. */
      const rows = useMemo(() => {
        const out = []
        if (searching) {
          for (const group of groups) {
            for (const model of group.models) {
              if (matches(group, model, normalizedQuery)) out.push({ group, model })
            }
          }
          return out
        }
        const tabId = activeProvider !== null && groups.some((group) => group.id === activeProvider)
          ? activeProvider
          : null
        for (const group of groups) {
          if (tabId !== null && group.id !== tabId) continue
          for (const model of group.models) out.push({ group, model })
        }
        return out
      }, [groups, searching, normalizedQuery, activeProvider])

      const tabs = useMemo(() => {
        const total = groups.reduce((sum, group) => sum + group.models.length, 0)
        return [{ id: null, name: t('allProviders'), count: total }].concat(
          groups.map((group) => ({ id: group.id, name: providerName(group), count: group.models.length })),
        )
      }, [groups])

      const activeTabId = activeProvider !== null && groups.some((group) => group.id === activeProvider)
        ? activeProvider
        : null

      // Keep the highlight inside the visible rows.
      useEffect(() => {
        if (rows.length === 0) {
          if (highlight !== 0) setHighlight(0)
          return
        }
        if (highlight > rows.length - 1) setHighlight(rows.length - 1)
      }, [rows.length, highlight])

      // When the menu opens, land the highlight on the current model once its
      // row is part of the list (the directory may still be loading).
      useEffect(() => {
        if (!open || !pickCurrentRef.current || rows.length === 0) return
        const current = state.current
        pickCurrentRef.current = false
        if (current === null) return
        const index = rows.findIndex((row) => row.group.id === current.provider && row.model.id === current.model)
        if (index >= 0) setHighlight(index)
      }, [open, rows, state.current])

      // Close on an outside pointer press.
      useEffect(() => {
        if (!open) return undefined
        const onDown = (event) => {
          if (rootRef.current !== null && rootRef.current.contains(event.target)) return
          setOpen(false)
        }
        document.addEventListener('mousedown', onDown)
        return () => { document.removeEventListener('mousedown', onDown) }
      }, [open])

      const close = useCallback((restoreFocus) => {
        setOpen(false)
        setNotice(null)
        setQuery('')
        setActiveProvider(null)
        if (restoreFocus && triggerRef.current !== null) triggerRef.current.focus()
      }, [])

      // Drag the top edge to grow/shrink the menu; the final height is remembered.
      const onResizeStart = useCallback((event) => {
        if (event.button !== 0) return
        event.preventDefault()
        const startY = event.clientY
        const startHeight = menuRef.current !== null ? menuRef.current.offsetHeight : 360
        const clampHeight = (value) => Math.max(260, Math.min(Math.round(value), window.innerHeight - 120))
        const onMove = (moveEvent) => { setMenuHeight(clampHeight(startHeight + (startY - moveEvent.clientY))) }
        const onUp = () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          setMenuHeight((final) => {
            try { localStorage.setItem('dsh-limbs.menuHeight', String(final)) } catch { /* private mode */ }
            return final
          })
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
      }, [])

      const reload = useCallback(() => {
        setNotice(null)
        if (typeof load === 'function') load()
      }, [load])

      const show = useCallback(() => {
        setNotice(null)
        setQuery('')
        setHighlight(0)
        pickCurrentRef.current = true
        setOpen(true)
        reload()
      }, [reload])

      /** Submit one selection; resolves with whether the Host accepted it. */
      const choose = useCallback((group, model) => {
        if (typeof select !== 'function') return
        const sameRoute = state.current !== null
          && state.current.provider === group.id
          && state.current.model === model.id
        if (sameRoute) {
          close(true)
          return
        }
        setNotice(null)
        const selection = selectionOf(group, model, state.current)
        Promise.resolve(select(selection)).then((result) => {
          const accepted = result === true
            || result === undefined
            || (result !== null && typeof result === 'object' && result.ok === true)
          if (accepted) { close(true); return }
          const message = directory === null ? null : directory.getSnapshot().error
          setNotice(message ? t('failed') + '：' + message : t('failed'))
        }, () => { setNotice(t('failed')) })
      }, [select, state.current, directory, close])

      const chooseEffort = useCallback((effort) => {
        if (typeof select !== 'function' || state.current === null) return
        if ((state.current.reasoningEffort ?? (reasoning && reasoning.defaultEffort)) === effort) {
          close(true)
          return
        }
        setNotice(null)
        const selection = {
          provider: state.current.provider,
          model: state.current.model,
          ...(effort === undefined ? {} : { reasoningEffort: effort }),
        }
        Promise.resolve(select(selection)).then((result) => {
          const accepted = result === true
            || result === undefined
            || (result !== null && typeof result === 'object' && result.ok === true)
          if (accepted) { close(true); return }
          const message = directory === null ? null : directory.getSnapshot().error
          setNotice(message ? t('failed') + '：' + message : t('failed'))
        }, () => { setNotice(t('failed')) })
      }, [select, state.current, reasoning, directory, close])

      // Keep the highlighted row in view while navigating with the keyboard.
      useEffect(() => {
        if (!open) return
        const node = rowRefs.current[highlight]
        if (node && typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ block: 'nearest' })
        }
      }, [highlight, open])

      const move = useCallback((delta) => {
        setHighlight((index) => {
          if (rows.length === 0) return 0
          const next = (index + delta + rows.length) % rows.length
          return next
        })
      }, [rows.length])

      const acceptHighlighted = useCallback(() => {
        const row = rows[highlight]
        if (row === undefined) return
        choose(row.group, row.model)
      }, [rows, highlight, choose])

      const onKeyDown = useCallback((event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          close(true)
          return
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          move(1)
          return
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          move(-1)
          return
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          if (rows.length === 0) return
          event.preventDefault()
          acceptHighlighted()
        }
      }, [close, move, rows.length, acceptHighlighted])

      if (!available || directory === null || directory === undefined) return null

      const modelLabel = currentChoice === null ? t('triggerEmpty') : currentChoice.model.name
      const triggerLabel = effortLabel === undefined ? modelLabel : modelLabel + ' · ' + effortLabel
      const failuresCount = failures.length
      const modelCount = groups.reduce((sum, group) => sum + group.models.length, 0)

      const renderRow = (group, model) => {
        const index = rows.findIndex((row) => row.group.id === group.id && row.model.id === model.id)
        const selected = state.current !== null
          && state.current.provider === group.id
          && state.current.model === model.id
        const status = statusOf(group.id, model.id)
        const meta = modelMeta(group.id, model.id)
        const discount = metaText(meta.discount)
        const multiplier = metaText(meta.multiplier)
        const showProvider = searching
        return h('button', {
          key: group.id + '/' + model.id,
          ref: (node) => { rowRefs.current[index] = node },
          type: 'button',
          role: 'menuitemradio',
          'aria-checked': selected,
          className: 'limbs-row'
            + (selected ? ' limbs-rowSelected' : '')
            + (index === highlight ? ' limbs-rowActive' : ''),
          'data-provider-id': group.id,
          'data-model-id': model.id,
          title: model.name + (multiplier ? ' · ' + multiplier : ''),
          disabled: busy,
          tabIndex: -1,
          onMouseEnter: () => { if (index >= 0) setHighlight(index) },
          onClick: () => { choose(group, model) },
        },
          h('span', {
            className: 'limbs-dot limbs-dot-' + status,
            title: statusTitle(status),
            'aria-label': statusTitle(status),
          }),
          h('span', { className: 'limbs-mark', 'aria-hidden': true }, markLabel(group.id, group)),
          h('span', { className: 'limbs-nameCell' },
            h('span', { className: 'limbs-name' }, model.name),
            discount !== undefined ? h('span', { className: 'limbs-discount' }, discount) : null,
            showProvider ? h('span', { className: 'limbs-subName' }, providerName(group)) : null,
          ),
          multiplier !== undefined ? h('span', { className: 'limbs-multiplier' }, multiplier) : null,
          h('span', { className: 'limbs-check', 'aria-hidden': true }, selected ? '✓' : ''),
        )
      }

      const groupedRows = searching
        ? []
        : groups
          .filter((group) => activeTabId === null || group.id === activeTabId)
          .map((group) => ({
            group,
            models: group.models,
          }))

      return h('div', {
        ref: rootRef,
        className: 'limbs-root',
        onKeyDown: open ? onKeyDown : undefined,
      },
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: 'limbs-trigger',
          title: triggerLabel,
          'aria-label': modelLabel,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          disabled: locked,
          onClick: () => { if (open) close(true); else show() },
        },
          h('span', { className: 'limbs-triggerMark', 'aria-hidden': true },
            h('span', { className: 'limbs-mark' }, markLabel(
              currentChoice === null ? '' : currentChoice.group.id,
              currentChoice === null ? null : currentChoice.group,
            ))),
          h('span', { className: 'limbs-triggerLabel' }, modelLabel),
          effortLabel !== undefined ? h('span', { className: 'limbs-triggerEffort' }, effortLabel) : null,
          busy
            ? h('span', { className: 'limbs-busy', 'aria-hidden': true })
            : h('span', { className: 'limbs-chevron' + (open ? ' limbs-chevronOpen' : ''), 'aria-hidden': true }, '▾'),
        ),

        open && h('div', {
          ref: menuRef,
          className: 'limbs-menu',
          role: 'menu',
          'aria-label': t('models'),
          'aria-busy': state.status === 'loading' || busy,
          onMouseDown: (event) => { event.preventDefault() },
          style: menuHeight !== null ? { height: menuHeight + 'px' } : undefined,
        },
          h('div', { className: 'limbs-resize', 'aria-hidden': true, onPointerDown: onResizeStart }),

          state.status === 'loading'
            ? h('div', { className: 'limbs-state' }, t('loading'))
            : null,
          state.error !== null && notice === null
            ? h('div', { className: 'limbs-error' },
              h('span', null, t('loadFailed') + '：' + String(state.error)),
              h('button', { type: 'button', className: 'limbs-retry', onClick: reload }, t('retry')),
            )
            : null,
          notice !== null
            ? h('div', { className: 'limbs-error' }, h('span', null, notice))
            : null,
          failures.map((failure) => h('div', { className: 'limbs-warning', key: failure.id },
            h('span', null, (failure.id === 'deepseek-account' ? t('accountProvider') : failure.name)
              + ' ' + t('groupFailed') + '：' + failure.message),
            h('button', { type: 'button', className: 'limbs-retry', onClick: reload }, t('retry')),
          )),

          h('div', { className: 'limbs-body' },
            h('div', { className: 'limbs-providers', role: 'tablist', 'aria-label': t('providers') },
              tabs.map((tab) => h('button', {
                key: tab.id === null ? '__all__' : tab.id,
                type: 'button',
                role: 'tab',
                'aria-selected': !searching && activeTabId === tab.id,
                className: 'limbs-provider' + (!searching && activeTabId === tab.id ? ' limbs-providerActive' : ''),
                onClick: () => {
                  pickCurrentRef.current = false
                  setQuery('')
                  setActiveProvider(tab.id)
                  setHighlight(0)
                },
              },
                h('span', { className: 'limbs-providerName' }, tab.name),
                h('span', { className: 'limbs-providerCount' }, String(tab.count)),
              )),
            ),

            h('div', {
              className: 'limbs-list',
              role: 'group',
              'aria-label': t('models'),
            },
              searching
                ? (rows.length === 0
                  ? h('div', { className: 'limbs-state' }, t('noMatch'))
                  : rows.map((row) => renderRow(row.group, row.model)))
                : (groupedRows.length === 0
                  ? h('div', { className: 'limbs-state' }, state.status === 'ready' ? t('noModels') : '')
                  : groupedRows.map((entry) => h(Fragment, { key: entry.group.id },
                    activeTabId === null
                      ? h('div', { className: 'limbs-groupLabel' }, providerName(entry.group))
                      : null,
                    entry.models.length === 0
                      ? h('div', { className: 'limbs-state' }, t('providerEmpty'))
                      : entry.models.map((model) => renderRow(entry.group, model)),
                  ))),
            ),
          ),

          reasoning !== undefined && effortChoices.length > 0 && !searching
            ? h('div', { className: 'limbs-effort' },
              h('span', { className: 'limbs-effortLabel' }, t('effort')),
              effortChoices.map((level) => h('button', {
                key: level.key,
                type: 'button',
                className: 'limbs-effortBtn' + (effectiveEffort === level.effort ? ' limbs-effortOn' : ''),
                onClick: () => { chooseEffort(level.effort) },
              }, level.label)),
            )
            : null,

          h('div', { className: 'limbs-footer' },
            h('span', { className: 'limbs-counts' },
              groups.length + ' ' + t('footerProviders') + ' · '
              + modelCount + ' ' + t('footerModels')
              + (failuresCount > 0 ? ' · ' + failuresCount + ' ' + t('footerFailures') : '')),
            h('button', {
              type: 'button',
              className: 'limbs-footerBtn',
              title: t('configHint'),
              onClick: () => { close(false); openModelsSettings() },
            }, t('config')),
            h('button', {
              type: 'button',
              className: 'limbs-footerBtn',
              onClick: reload,
            }, t('refresh')),
            h('span', { className: 'limbs-hint' }, t('keyHint')),
          ),

          h('div', { className: 'limbs-searchRow' },
            h('input', {
              ref: searchRef,
              type: 'text',
              role: 'searchbox',
              className: 'limbs-search',
              placeholder: t('search'),
              'aria-label': t('search'),
              value: query,
              onMouseDown: (event) => { event.stopPropagation() },
              onChange: (event) => {
                pickCurrentRef.current = false
                setQuery(event.target.value)
                setHighlight(0)
              },
            }),
            query !== ''
              ? h('button', {
                type: 'button',
                className: 'limbs-clear',
                'aria-label': t('clear'),
                onClick: () => {
                  pickCurrentRef.current = false
                  setQuery('')
                  setHighlight(0)
                  if (searchRef.current) searchRef.current.focus()
                },
              }, '✕')
              : null,
          ),
        ),
      )
    }

    // ── Settings store (Host Config of the `dsh-limbs` entry) ───────────────
    // The three values are declared once in `lib/host.js` (LIMBS_CONFIG_SPEC)
    // and persisted in this profile's `cordis.patch.yml` under the `dsh-limbs`
    // entry. The Client reads and writes them through the shipped
    // `ctx.configForms` service — it keeps no copy of its own.
    //
    // The old `localStorage['dsh-limbs:settings']` is DROPPED on purpose: there
    // are no real users yet, so a migration would be work invented for nobody.
    const LIMBS_SETTINGS_ENTRY = 'dsh-limbs'
    const LIMBS_SETTINGS_DEFAULTS = { effort: 'provider-default', costWarn: true }

    /**
     * 取官方 `ConfigForm`（**本插件条目**的那一份），不是 `configForms` 服务本身。
     * 服务缺席、或该条目没被 Host 提供时返回 null。
     */
    function limbsConfigForms(ctx) {
      if (ctx === undefined || ctx === null || typeof ctx.get !== 'function') return null
      try {
        const forms = ctx.get('configForms')
        if (forms === null || forms === undefined || typeof forms.get !== 'function') return null
        const form = forms.get(LIMBS_SETTINGS_ENTRY)
        return form !== null && form !== undefined && typeof form.getSnapshot === 'function'
          && typeof form.subscribe === 'function' && typeof form.set === 'function'
          ? form
          : null
      } catch { return null }
    }

    /**
     * 把 Host 传来的设置节收敛成可信结构：字段缺失或取值不认识都退回默认。
     * 枚举与 `lib/model-management/levels.js` 同表（离线测试逐项比对）。
     *
     * @param {unknown} section
     * @returns {{effort:string, costWarn:boolean}}
     */
    function limbsNormalizeSettings(section) {
      const source = section !== null && typeof section === 'object' ? section : {}
      const effortIds = MM_FALLBACK_LEVELS.reasoning.map((level) => level.id)
      return {
        effort: effortIds.includes(source.effort) ? source.effort : LIMBS_SETTINGS_DEFAULTS.effort,
        costWarn: source.costWarn !== false,
      }
    }

    /** A档位的中文/英文短名（与档位表同一份，别另造一张）。 */
    function levelLabel(table, id) {
      const level = table.find((item) => item.id === id)
      return level === undefined ? String(id) : level.label
    }

    /**
     * 设置页的数据源：官方 `ConfigForm` 的只读快照 + 一次乐观写入。
     * `form` 为 null 时（profile 没挂 configForms）页面只读、并说明原因。
     *
     * @param {object|null} form
     * @returns {{read:() => object, write: (field: string, value: unknown) => Promise<boolean>, subscribe: (fn: () => void) => () => void}}
     */
    function createLimbsSettingsStore(form) {
      let optimistic = null
      // `useSyncExternalStore` 拿 `read` 当 getSnapshot：数据没变时必须返回
      // **同一个引用**，否则 React 判为「一直在变」→ 无限重渲染
      // （`Maximum update depth exceeded`，整个设置分区白屏）。快照按字段
      // 比对后复用，只有真变了才换新对象。
      let cached = null
      const listeners = new Set()
      const emit = () => {
        for (const listener of Array.from(listeners)) {
          try { listener() } catch (error) { console.error('[dsh-limbs] settings listener failed', error) }
        }
      }
      const subscribe = (listener) => {
        listeners.add(listener)
        const offForm = form === null ? () => {} : form.subscribe(emit)
        return () => {
          listeners.delete(listener)
          if (listeners.size === 0) offForm()
        }
      }
      const read = () => {
        const snapshot = form === null ? null : form.getSnapshot()
        const value = limbsNormalizeSettings(snapshot === null || snapshot === undefined ? null : snapshot.value)
        const settings = optimistic === null ? value : { ...value, ...optimistic }
        const status = form === null ? 'unavailable' : (snapshot.status || 'loading')
        const writable = form !== null && snapshot.writable === true
        if (cached !== null
          && cached.status === status
          && cached.writable === writable
          && cached.settings.effort === settings.effort
          && cached.settings.costWarn === settings.costWarn) return cached
        cached = { settings, status, writable }
        return cached
      }
      const write = (field, value) => {
        if (form === null || !(form.getSnapshot().writable === true)) return Promise.resolve(false)
        optimistic = { ...(optimistic === null ? {} : optimistic), [field]: value }
        emit()
        return Promise.resolve(form.set(field, value))
          .then((accepted) => {
            optimistic = null
            emit()
            return accepted === true
          })
          .catch(() => {
            optimistic = null
            emit()
            return false
          })
      }
      return { read, write, subscribe }
    }

    // ── Settings section (`settings.section`) ───────────────────────────────
    function SettingsRow(props) {
      return h('div', { className: 'limbs-row2' },
        h('div', { className: 'limbs-rowText' },
          h('span', { className: 'limbs-rowLabel' }, props.label),
          props.hint === undefined ? null : h('span', { className: 'limbs-rowHint' }, props.hint),
        ),
        props.children,
      )
    }

    /** Hand-written switch: `role="switch"` with `aria-checked`, per the host's own control. */
    function LimbsSwitch(props) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': props.checked ? 'true' : 'false',
        'aria-label': props.label,
        className: 'limbs-switch',
        onClick: () => props.onChange(!props.checked),
      }, h('span', { className: 'limbs-switchKnob' }))
    }

    /**
     * Settings page. Reads the live Host Config through the store above; the
     * note line only appears when the surface cannot read or write it, so a
     * healthy page carries no apology text.
     *
     * @param {{store: object}} props
     */
    function LimbsSettingsSection(props) {
      const store = props.store
      const [notice, setNotice] = useState(null)
      const snapshot = useSyncExternalStore(store.subscribe, store.read, store.read)
      const settings = snapshot.settings
      const blockedNote = snapshot.status === 'unavailable'
        ? t('settingsHostMissing')
        : (snapshot.status === 'ready' && !snapshot.writable ? t('settingsReadOnly') : null)
      const save = (field, value) => {
        setNotice(null)
        void store.write(field, value).then((accepted) => {
          setNotice(accepted ? t('settingsSaved') : t('settingsFailed'))
        })
      }
      return h('div', { className: 'limbs-page' },
        h('h2', { className: 'limbs-pageTitle' }, t('settingsNav')),
        blockedNote === null ? null : h('p', { className: 'limbs-pageNote' }, blockedNote),
        snapshot.status === 'loading' ? h('p', { className: 'limbs-pageNote' }, t('settingsLoading')) : null,
        notice === null ? null : h('p', { className: 'limbs-pageNote' }, notice),
        h('div', { className: 'limbs-group' },
          h(SettingsRow, { label: t('settingsEffort'), hint: t('settingsEffortHint') },
            h('select', {
              className: 'limbs-select',
              'aria-label': t('settingsEffort'),
              value: settings.effort,
              disabled: !snapshot.writable,
              onChange: (event) => save('effort', event.target.value),
            }, MM_FALLBACK_LEVELS.reasoning.map((level) =>
              h('option', { key: level.id, value: level.id }, levelLabel(MM_FALLBACK_LEVELS.reasoning, level.id))))),
          h(SettingsRow, { label: t('settingsWarn'), hint: t('settingsWarnHint') },
            h(LimbsSwitch, {
              checked: settings.costWarn,
              label: t('settingsWarn'),
              onChange: (next) => save('costWarn', next),
            })),
        ),
      )
    }

    /** 组装设置页：把官方 ConfigForm 解析出来，解析不到就交给只读版本。 */
    function makeLimbsSettingsSection(ctx) {
      const store = createLimbsSettingsStore(limbsConfigForms(ctx))
      return (props) => h(LimbsSettingsSection, { ...props, store })
    }

    // ════════════════════════════════════════════════════════════════════
    // 模块二 · 档位化交互与模型管理
    // ════════════════════════════════════════════════════════════════════
    //
    // 模块边界：
    //   - 这里只新增一个 settings.section（id limbs-model）与一条 Host 保存接口；
    //     模块一的模型座位、模块三的设置页/复盘面板都不改行为；
    //   - 模块一对本模块的唯一贡献是打开选择器时记住最近模型的 reasoning 能力，
    //     用于判断“最高档”是否可用；写的是独立 localStorage 键，失败静默。

    /** 模块二文案：全中文，品牌名与 K/M 单位除外。 */
    const MM = {
      nav: '模型管理',
      title: '模型管理',
      intro: '推理挡位在输入框的模型选择器底部切换；这里只读展示当前模型。',
      currentModel: '当前模型',
      modelUnknown: '尚未选择模型',
      modelHint: '模型仍在输入框的模型选择器里切换；恢复默认不会改变当前模型。',
      reasoning: '推理挡位',
      offStatus: '推理已关闭',
      providerDefaultDetail: '服务商默认：使用服务商提供的默认强度',
      saving: '正在保存…',
      saved: '已保存',
      savedRemote: '已保存 · 服务端已同步',
      savedLocal: '已保存到本机',
      saveError: '保存失败，已恢复原设置',
      conflict: '设置已在其他设备更新，已同步最新设置',
      fallback: '当前档位不可用，已回退到默认档',
      migrated: '已迁移旧设置',
      reset: '恢复默认',
      resetTitle: '恢复默认设置？',
      resetBody: '只会恢复“推理挡位”，当前模型不会改变。',
      cancel: '取消',
      confirmReset: '确认恢复',
      resetDone: '已恢复默认设置',
      synced: '服务端已同步',
      localOnly: '仅本机保存',
      toastClose: '关闭提示',
      modelReadonly: '只读',
      syncFailed: '服务端读取失败，已使用本机设置',
    }

    /** Host 不可用时的内置档位；与 lib/model-management/levels.js 保持一致。 */
    const MM_FALLBACK_LEVELS = {
      version: 2,
      showMax: true,
      defaults: { reasoning: 'provider-default' },
      reasoning: [
        { id: 'off', label: '关闭', shortLabel: '关闭', description: '不启用推理，回答更快、更省。', fullDescription: '关闭：完全关闭推理，只做快速回答。' },
        { id: 'provider-default', label: '服务商默认', shortLabel: '默认', description: '跟随服务商给出的默认强度。', fullDescription: '服务商默认：使用服务商提供的默认强度。', isDefault: true },
        { id: 'low', label: '低', shortLabel: '低', description: '轻量思考，适合日常问答。' },
        { id: 'medium', label: '中', shortLabel: '中', description: '平衡速度与质量，适合多数任务。' },
        { id: 'high', label: '高', shortLabel: '高', description: '更充分的推理，适合复杂问题。' },
        { id: 'max', label: '最高', shortLabel: '最高', description: '最强推理，耗时与花费更高。' },
      ],
    }

    const MM_CACHE_KEY = 'dsh-limbs:model-settings:v2'
    const MM_LEGACY_KEY = 'dsh-limbs:settings'
    const MM_MIGRATION_LOG_KEY = 'dsh-limbs:model-migration-log'
    const MM_LAST_MODEL_KEY = 'dsh-limbs:last-model'
    const MM_LEVEL_CONFIG_KEY = 'dsh-limbs:level-config'

    function mmReadJson(key) {
      try {
        const raw = localStorage.getItem(key)
        return raw === null ? null : JSON.parse(raw)
      } catch { return null }
    }

    function mmWriteJson(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* 隐私模式 */ }
    }

    /** 最高档展示开关：默认展示；关闭后轨道上不再出现“最高”。 */
    function mmShowMax() {
      const raw = mmReadJson(MM_LEVEL_CONFIG_KEY)
      return raw === null || raw === undefined || raw.showMax !== false
    }

    /** 模块一写入的最近模型能力；没有就按“不支持最高档”处理，宁可置灰不撒谎。 */
    function mmLastModel() {
      const raw = mmReadJson(MM_LAST_MODEL_KEY)
      if (raw === null || typeof raw !== 'object') return null
      return {
        name: typeof raw.name === 'string' ? raw.name : '',
        maxSupported: raw.maxSupported === true,
      }
    }

    function mmLevelEnabled(level) {
      return level !== undefined && level !== null && typeof level.disabledReason !== 'string'
    }

    function mmDefaultLevel(levels) {
      if (!Array.isArray(levels) || levels.length === 0) return undefined
      return levels.find((level) => level.isDefault === true) || levels[0]
    }

    /** 校验 Host/内置档位表；结构不对就回退内置表，避免一个坏响应拖垮页面。 */
    function mmNormalizeLevels(raw) {
      if (raw === null || typeof raw !== 'object') return null
      const reasoning = Array.isArray(raw.reasoning) ? raw.reasoning : null
      if (reasoning === null || reasoning.length === 0) return null
      const valid = (level) => level !== null && typeof level === 'object'
        && typeof level.id === 'string' && typeof level.label === 'string' && typeof level.shortLabel === 'string'
      if (!reasoning.every(valid)) return null
      return {
        version: Number(raw.version) || 2,
        showMax: raw.showMax !== false,
        defaults: raw.defaults !== null && typeof raw.defaults === 'object'
          ? raw.defaults
          : MM_FALLBACK_LEVELS.defaults,
        reasoning,
      }
    }

    /** 组装当前可用的档位：隐藏最高档 / 置灰最高档。 */
    function mmBuildLevels(rawLevels, options = {}) {
      const base = mmNormalizeLevels(rawLevels) || MM_FALLBACK_LEVELS
      const showMax = options.showMax === undefined ? mmShowMax() : options.showMax !== false
      const lastModel = options.lastModel === undefined ? mmLastModel() : options.lastModel
      const maxSupported = options.maxSupported === undefined
        ? Boolean(lastModel && lastModel.maxSupported)
        : options.maxSupported === true
      const reasoning = base.reasoning
        .filter((level) => level.id !== 'max' || showMax)
        .map((level) => (level.id === 'max' && !maxSupported
          ? { ...level, disabledReason: '当前服务商不支持最高档' }
          : { ...level }))
      return { ...base, reasoning, showMax }
    }

    // ── 旧配置映射（与 levels.js 同表；测试会逐条比对）────────────────────
    function mmMapLegacyReasoning(value) {
      if (value === undefined || value === null) return 'provider-default'
      const key = String(value).trim().toLowerCase()
      if (key === '') return 'provider-default'
      if (['off', 'none', 'no', 'false', '0', '关闭', '不启用'].includes(key)) return 'off'
      if (['default', 'provider-default', 'providerdefault', 'provider_default', 'auto', 'inherit', 'inherited', '服务商默认', '默认'].includes(key)) return 'provider-default'
      if (['low', 'min', 'minimal', '低'].includes(key)) return 'low'
      if (['medium', 'mid', 'normal', 'balanced', '中'].includes(key)) return 'medium'
      if (['high', '高'].includes(key)) return 'high'
      if (['max', 'maximum', 'highest', 'xhigh', '最高'].includes(key)) return 'max'
      return null
    }

    function mmMigrateSettings(raw) {
      const source = raw !== null && typeof raw === 'object' ? raw : {}
      const changes = []
      let fellBack = false
      const rawReasoning = source.reasoning ?? source.effort ?? source.reasoningEffort ?? source.reasoningLevel
      let reasoning = mmMapLegacyReasoning(rawReasoning)
      if (reasoning === null) {
        reasoning = MM_FALLBACK_LEVELS.defaults.reasoning
        fellBack = true
        changes.push({ field: 'reasoning', from: rawReasoning, to: reasoning, reason: '无法识别旧推理档位，已回退服务商默认' })
      } else if (rawReasoning !== undefined && rawReasoning !== null) {
        const legacyField = source.reasoning === undefined
        if (legacyField || String(rawReasoning) !== reasoning) {
          changes.push({ field: 'reasoning', from: rawReasoning, to: reasoning, reason: legacyField ? '旧推理字段已迁移' : '旧推理档位已迁移' })
        }
      }
      return {
        settings: {
          reasoning,
          ...(Number.isFinite(Number(source.updatedAt)) && Number(source.updatedAt) > 0
            ? { updatedAt: Number(source.updatedAt) }
            : {}),
        },
        changes,
        fellBack,
      }
    }

    /** 当前设置收敛到可用档位；返回回退说明，调用方负责 Toast。 */
    function mmNormalizeSettings(settings, levels) {
      const source = settings !== null && typeof settings === 'object' ? settings : {}
      const enabled = (list) => (Array.isArray(list) ? list.filter(mmLevelEnabled) : [])
      const reasoningLevels = enabled(levels.reasoning)
      const reasoningIds = new Set(reasoningLevels.map((level) => level.id))
      const changes = []
      let reasoning = source.reasoning
      if (!reasoningIds.has(reasoning)) {
        const next = mmDefaultLevel(reasoningLevels)
        reasoning = next === undefined ? MM_FALLBACK_LEVELS.defaults.reasoning : next.id
        changes.push({ field: 'reasoning', from: source.reasoning, to: reasoning, reason: '当前推理档位不可用，已回退可用默认档' })
      }
      return { settings: { ...source, reasoning }, changes }
    }

    function mmReasoningSummary(settings, levels) {
      const level = (levels.reasoning || []).find((item) => item.id === settings.reasoning)
      if (settings.reasoning === 'off') return { text: '已关闭', detail: '推理已关闭', kind: 'off' }
      if (settings.reasoning === 'provider-default') {
        return { text: '服务商默认', detail: MM.providerDefaultDetail, kind: 'default' }
      }
      return {
        text: level === undefined ? '未知' : level.label,
        detail: level === undefined ? '当前推理档位未知' : level.description,
        kind: 'level',
      }
    }

    function mmSettingsEqual(left, right) {
      return left !== null && right !== null && left !== undefined && right !== undefined
        && left.reasoning === right.reasoning
    }

    // ── 本地缓存 / 迁移日志 ──────────────────────────────────────────────
    function mmReadLocal() {
      const cached = mmReadJson(MM_CACHE_KEY)
      if (cached !== null && typeof cached === 'object' && typeof cached.reasoning === 'string') {
        return { settings: cached, changes: [] }
      }
      const legacy = mmReadJson(MM_LEGACY_KEY)
      if (legacy === null || typeof legacy !== 'object') return { settings: null, changes: [] }
      const migrated = mmMigrateSettings(legacy)
      mmWriteJson(MM_CACHE_KEY, migrated.settings)
      if (migrated.changes.length > 0) {
        const previous = mmReadJson(MM_MIGRATION_LOG_KEY)
        const rows = Array.isArray(previous) ? previous.slice(-19) : []
        rows.push({ at: new Date().toISOString(), changes: migrated.changes })
        mmWriteJson(MM_MIGRATION_LOG_KEY, rows)
        try { console.info('[dsh-limbs] 旧档位配置已迁移', migrated.changes) } catch { /* ignore */ }
      }
      return { settings: migrated.settings, changes: migrated.changes }
    }

    // ── Host 保存接口客户端 ──────────────────────────────────────────────
    function mmBridge() {
      try {
        const bridge = globalThis.__DSH_LIMBS_BRIDGE__
        if (bridge !== null && typeof bridge === 'object'
          && typeof bridge.token === 'string' && typeof bridge.path === 'string') return bridge
      } catch { /* 无 bridge */ }
      return null
    }

    async function mmBridgeRequest(bridge, fetchImpl, method, body) {
      const response = await fetchImpl(bridge.path, {
        method,
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'x-limbs-token': bridge.token,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      let data = {}
      try { data = await response.json() } catch { data = {} }
      if (response.status === 409) return { conflict: true, ...data }
      if (!response.ok) {
        const message = typeof data.message === 'string' ? data.message : '服务端保存失败'
        const error = new Error(message)
        error.code = typeof data.code === 'string' ? data.code : 'save'
        throw error
      }
      return data
    }

    /**
     * 档位设置仓库：本地缓存 + 乐观更新 + 失败回滚 + 最新时间优先。
     * 单独导出（__test）以便离线测试注入假 bridge。
     */
    function createModelSettingsStore(ctx, options = {}) {
      const now = typeof options.now === 'function' ? options.now : () => Date.now()
      const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null)
      const bridge = options.bridge === undefined ? mmBridge() : options.bridge
      let canBridge = bridge !== null && bridge !== undefined && typeof fetchImpl === 'function'
      const initialLocal = options.localSettings === undefined ? mmReadLocal() : { settings: options.localSettings, changes: [] }
      const baseLevels = mmBuildLevels(options.levels, {
        showMax: options.showMax,
        maxSupported: options.maxSupported,
        lastModel: options.lastModel,
      })
      const initialRaw = initialLocal.settings === null
        ? { ...MM_FALLBACK_LEVELS.defaults, updatedAt: 0 }
        : { ...initialLocal.settings }
      const initialNormalized = mmNormalizeSettings(initialRaw, baseLevels)

      let levels = baseLevels
      let state = {
        settings: initialNormalized.settings,
        lastSaved: initialNormalized.settings,
        levels,
        status: 'ready',
        syncing: false,
        bridge: canBridge,
        account: canBridge ? 'current' : 'local',
        revision: 0,
        modelName: options.modelName === undefined ? ((mmLastModel() || {}).name || '') : options.modelName,
        toast: initialNormalized.changes.length > 0
          ? { kind: 'info', text: MM.fallback }
          : (initialLocal.changes.length > 0 ? { kind: 'info', text: MM.migrated } : null),
      }
      const listeners = new Set()
      let disposed = false
      let started = false
      let timer = null
      let chain = Promise.resolve()

      const emit = () => {
        for (const listener of Array.from(listeners)) {
          try { listener() } catch (error) { console.error('[dsh-limbs] 档位监听器失败', error) }
        }
      }
      const setState = (patch) => {
        state = { ...state, ...patch }
        emit()
      }
      const cache = (settings) => { mmWriteJson(MM_CACHE_KEY, settings) }

      const normalize = (settings) => mmNormalizeSettings(settings, levels)

      const adopt = (remote, toastText) => {
        if (remote !== null && remote !== undefined && remote.levels !== undefined) {
          const next = mmNormalizeLevels(remote.levels)
          if (next !== null) {
            levels = mmBuildLevels(next, {
              showMax: options.showMax,
              maxSupported: options.maxSupported,
              lastModel: options.lastModel,
            })
          }
        }
        const normalized = normalize(remote !== null && typeof remote === 'object' && remote.settings !== undefined ? remote.settings : remote)
        const nextSettings = normalized.settings
        cache(nextSettings)
        const toast = toastText !== undefined && toastText !== null
          ? { kind: 'info', text: toastText }
          : (normalized.changes.length > 0 ? { kind: 'info', text: MM.fallback } : state.toast)
        state = {
          ...state,
          settings: nextSettings,
          lastSaved: nextSettings,
          levels,
          status: 'ready',
          syncing: false,
          revision: remote !== null && typeof remote === 'object' && Number.isFinite(Number(remote.revision))
            ? Number(remote.revision)
            : state.revision,
          toast,
        }
        emit()
      }

      const save = (next, saveOptions = {}) => {
        const previousSaved = state.lastSaved
        const optimistic = { ...next, updatedAt: now() }
        setState({ settings: optimistic, status: 'saving' })
        if (!canBridge) {
          cache(optimistic)
          state = {
            ...state,
            settings: optimistic,
            lastSaved: optimistic,
            status: 'ready',
            toast: saveOptions.silent === true ? state.toast : null,
          }
          emit()
          return Promise.resolve({ ok: true })
        }
        return mmBridgeRequest(bridge, fetchImpl, 'PUT', {
          settings: optimistic,
          baseRevision: state.revision,
        }).then((result) => {
          if (result.conflict === true) {
            const remote = result
            const remoteUpdatedAt = Number(remote.settings && remote.settings.updatedAt) || 0
            if (remoteUpdatedAt > optimistic.updatedAt) {
              adopt(remote, MM.conflict)
              return { ok: true, conflict: true }
            }
            return mmBridgeRequest(bridge, fetchImpl, 'PUT', {
              settings: { ...optimistic, updatedAt: Math.max(optimistic.updatedAt, now()) },
              baseRevision: remote.revision,
            }).then((retried) => {
              if (retried.conflict === true) {
                adopt(retried, MM.conflict)
                return { ok: true, conflict: true }
              }
              adopt(retried)
              return { ok: true }
            })
          }
          adopt(result)
          return { ok: true }
        }, () => {
          state = {
            ...state,
            settings: previousSaved,
            status: 'error',
            toast: { kind: 'error', text: MM.saveError },
          }
          emit()
          return { ok: false }
        })
      }

      const change = (patch) => {
        const next = { ...state.settings, ...patch }
        if (mmSettingsEqual(next, state.settings)) return Promise.resolve({ ok: true, unchanged: true })
        // 乐观更新必须在调用栈内完成：组件下一帧就能看到新档位，
        // 保存失败再由 save() 回滚到 lastSaved。
        setState({ settings: { ...next, updatedAt: now() }, status: 'saving' })
        const run = () => save(next)
        chain = chain.then(run, run)
        return chain
      }

      const start = () => {
        if (disposed || started) return Promise.resolve()
        started = true
        if (!canBridge) return Promise.resolve()
        setState({ syncing: true })
        return mmBridgeRequest(bridge, fetchImpl, 'GET').then((remote) => {
          if (remote === null || typeof remote !== 'object' || remote.settings === undefined) {
            setState({ syncing: false })
            return
          }
          const remoteSettings = remote.settings
          const remoteUpdatedAt = Number(remoteSettings.updatedAt) || 0
          const localUpdatedAt = Number(state.settings.updatedAt) || 0
          // 首次升级：Host 还没有这条账号记录（updatedAt 0），而本机已有迁移
          // 出来的非默认设置。此时本机才是用户的选择，先推上去，不能被服务端
          // 的默认值覆盖。
          if (remoteUpdatedAt === 0
            && !mmSettingsEqual(state.settings, MM_FALLBACK_LEVELS.defaults)) {
            return save(state.settings, { silent: true })
          }
          if (remoteUpdatedAt > localUpdatedAt) {
            const hadLocal = state.settings !== null && localUpdatedAt > 0
            adopt(remote, hadLocal && !mmSettingsEqual(state.settings, remoteSettings) ? MM.conflict : null)
            return
          }
          if (localUpdatedAt > remoteUpdatedAt) {
            // 本机缓存更新：推上去；失败时按普通保存回滚。
            return save(state.settings, { silent: true })
          }
          adopt(remote)
        }, () => {
          // 读取失败就本机模式，避免每次改档位都撞同一个不可用接口。
          canBridge = false
          state = {
            ...state,
            syncing: false,
            bridge: false,
            account: 'local',
            toast: { kind: 'error', text: MM.syncFailed },
          }
          emit()
        })
      }

      const refresh = () => {
        if (disposed || !canBridge || state.status === 'saving') return Promise.resolve()
        return mmBridgeRequest(bridge, fetchImpl, 'GET').then((remote) => {
          if (remote === null || typeof remote !== 'object' || remote.settings === undefined) return
          const remoteUpdatedAt = Number(remote.settings.updatedAt) || 0
          const savedUpdatedAt = Number(state.lastSaved && state.lastSaved.updatedAt) || 0
          if (remoteUpdatedAt > savedUpdatedAt) {
            adopt(remote, !mmSettingsEqual(state.lastSaved, remote.settings) ? MM.conflict : null)
          }
        }, () => { /* 轮询失败不打扰用户 */ })
      }

      const restoreDefaults = () => change({
        ...MM_FALLBACK_LEVELS.defaults,
      }).then((result) => {
        if (result !== null && result !== undefined && result.ok === true) {
          setState({ toast: { kind: 'success', text: MM.resetDone } })
        }
        return result
      })

      const notify = (text, kind = 'info') => {
        setState({ toast: { kind, text } })
      }
      const dismissToast = () => { setState({ toast: null }) }
      const subscribe = (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      }
      const getSnapshot = () => state
      const dispose = () => {
        disposed = true
        if (timer !== null) clearInterval(timer)
        timer = null
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          try { window.removeEventListener('focus', refresh) } catch { /* ignore */ }
        }
        listeners.clear()
      }

      if (canBridge) {
        timer = setInterval(refresh, 30_000)
        if (timer !== null && typeof timer.unref === 'function') timer.unref()
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          try { window.addEventListener('focus', refresh) } catch { /* ignore */ }
        }
      }

      return {
        getSnapshot,
        subscribe,
        start,
        refresh,
        change,
        restoreDefaults,
        notify,
        dismissToast,
        dispose,
      }
    }

    // ── 图标（16×16、1.6 线宽、currentColor；模块二统一使用）────────────
    const MM_ICON_PATHS = {
      model: ['M5 3.5h6v9H5z', 'M8 1.5V3.5', 'M8 12.5v2', 'M3.5 5.5h1.5', 'M11 5.5h1.5', 'M3.5 10.5h1.5', 'M11 10.5h1.5'],
      reasoning: ['M3 12.5V7', 'M8 12.5V4', 'M13 12.5V9'],
      context: ['M2.5 4.5h11', 'M2.5 8h11', 'M2.5 11.5h7'],
      check: ['M3.5 8.5l3 3 6-7'],
      warn: ['M8 2.2l6 11H2z', 'M8 6.2v4', 'M8 12h.01'],
      reset: ['M3 8a5 5 0 1 0 1.5-3.5', 'M3 3.5v3h3'],
      close: ['M4 4l8 8', 'M12 4l-8 8'],
    }

    function MmIcon(props) {
      const paths = MM_ICON_PATHS[props.name] || MM_ICON_PATHS.model
      return h('svg', {
        className: 'mm-icon' + (props.className === undefined ? '' : ' ' + props.className),
        viewBox: '0 0 16 16',
        width: 16,
        height: 16,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
      }, paths.map((d, index) => h('path', { key: index, d })))
    }

    function MmSection(props) {
      return h('section', { className: 'mm-section' },
        h('div', { className: 'mm-sectionHead' },
          h(MmIcon, { name: props.icon }),
          h('div', { className: 'mm-sectionText' },
            h('h3', { className: 'mm-sectionTitle' }, props.title),
            props.hint === undefined ? null : h('p', { className: 'mm-sectionHint' }, props.hint),
          ),
        ),
        props.children,
      )
    }

    /** 二次确认：恢复默认只影响推理档位模块。 */
    function MmConfirm(props) {
      const confirmRef = useRef(null)
      useEffect(() => {
        if (typeof confirmRef.current?.focus === 'function') confirmRef.current.focus()
        const onKey = (event) => {
          if (event.key === 'Escape' && typeof props.onCancel === 'function') props.onCancel()
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('keydown', onKey)
          return () => document.removeEventListener('keydown', onKey)
        }
        return undefined
      }, [props.onCancel])
      return h('div', {
        className: 'mm-overlay',
        onMouseDown: (event) => { if (event.target === event.currentTarget) props.onCancel() },
      },
        h('div', {
          className: 'mm-dialog',
          role: 'alertdialog',
          'aria-modal': 'true',
          'aria-labelledby': 'mm-dialog-title',
          onMouseDown: (event) => event.stopPropagation(),
        },
          h('h3', { id: 'mm-dialog-title', className: 'mm-dialogTitle' }, MM.resetTitle),
          h('p', { className: 'mm-dialogBody' }, MM.resetBody),
          h('div', { className: 'mm-dialogActions' },
            h('button', { type: 'button', className: 'mm-dialogCancel', onClick: props.onCancel }, MM.cancel),
            h('button', { ref: confirmRef, type: 'button', className: 'mm-dialogConfirm', onClick: props.onConfirm }, MM.confirmReset),
          ),
        ),
      )
    }

    function MmToast(props) {
      const toast = props.toast
      const icon = toast.kind === 'error' ? 'warn' : toast.kind === 'success' ? 'check' : 'check'
      return h('div', {
        className: 'mm-toast mm-toast' + (toast.kind === 'error' ? 'Error' : toast.kind === 'success' ? 'Success' : 'Info'),
        role: 'status',
        'aria-live': 'polite',
      },
        h(MmIcon, { name: icon }),
        h('span', { className: 'mm-toastText' }, toast.text),
        h('button', {
          type: 'button',
          className: 'mm-toastClose',
          'aria-label': MM.toastClose,
          onClick: props.onClose,
        }, '×'),
      )
    }

    /** 模块二页面组件；由 apply 注入 ctx（用于读最近模型与保存接口）。 */
    function makeModelManagementSection(ctx) {
      return function LimbsModelManagement() {
        const storeRef = useRef(null)
        if (storeRef.current === null) storeRef.current = createModelSettingsStore(ctx)
        const store = storeRef.current
        const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
        const [confirming, setConfirming] = useState(false)

        useEffect(() => {
          store.start()
          return () => store.dispose()
        }, [store])

        useEffect(() => {
          if (state.toast === null) return undefined
          const timer = setTimeout(() => store.dismissToast(), 4200)
          return () => clearTimeout(timer)
        }, [state.toast, store])

        const settings = state.settings
        const levels = state.levels
        const reasoning = mmReasoningSummary(settings, levels)
        const statusClass = state.status === 'saving' ? ' mm-statusSaving' : state.status === 'error' ? ' mm-statusError' : ''
        const statusText = state.status === 'saving'
          ? MM.saving
          : state.status === 'error'
            ? MM.saveError
            : state.bridge
              ? MM.savedRemote
              : MM.savedLocal

        return h('div', { className: 'mm-page' },
          h('header', { className: 'mm-head' },
            h('h2', { className: 'mm-title' }, MM.title),
            h('p', { className: 'mm-intro' }, MM.intro),
          ),

          h('section', { className: 'mm-hero', 'aria-label': MM.currentModel },
            h('div', { className: 'mm-heroTop' },
              h('span', { className: 'mm-eyebrow' }, MM.currentModel),
              h('span', { className: 'mm-sync' }, state.bridge ? MM.synced : MM.localOnly),
            ),
            h('p', { className: 'mm-heroModel' }, state.modelName === '' ? MM.modelUnknown : state.modelName),
            h('div', { className: 'mm-chips' },
              h('span', { className: 'mm-chip' + (reasoning.kind === 'off' ? ' mm-chipOff' : '') },
                reasoning.kind === 'off' ? MM.offStatus : '推理 · ' + reasoning.text),
            ),
          ),

          h(MmSection, { icon: 'model', title: MM.currentModel, hint: MM.modelHint },
            h('div', { className: 'mm-row' },
              h(MmIcon, { name: 'model' }),
              h('div', { className: 'mm-rowText' },
                h('span', { className: 'mm-rowLabel' }, MM.currentModel),
                h('span', { className: 'mm-rowValue' }, state.modelName === '' ? MM.modelUnknown : state.modelName),
              ),
              h('span', { className: 'mm-sync' }, MM.modelReadonly),
            ),
          ),

          h('footer', { className: 'mm-footer' },
            h('div', {
              className: 'mm-status' + statusClass,
              role: 'status',
              'aria-live': 'polite',
            },
              h('span', { className: 'mm-statusDot', 'aria-hidden': true }),
              h('span', null, statusText),
            ),
            h('button', {
              type: 'button',
              className: 'mm-reset',
              onClick: () => setConfirming(true),
            }, MM.reset),
          ),

          confirming
            ? h(MmConfirm, {
              onCancel: () => setConfirming(false),
              onConfirm: () => { setConfirming(false); void store.restoreDefaults() },
            })
            : null,
          state.toast === null
            ? null
            : h(MmToast, { toast: state.toast, onClose: () => store.dismissToast() }),
        )
      }
    }

    // ── Review panel (`sidebar.right.pane.tab`) ─────────────────────────────
    // The tab type's identity; the keyed body and title register under it.
    const LIMBS_REVIEW_ID = 'dsh-limbs'
    const LIMBS_REVIEW_KIND = 'limbs-review'
    /**
     * 人类入口 = 模块三自己的 `/limbs-review` 命令。命令 handler 里调的就是
     * `lib/host.js` 的 `reviewConversation()`（与工具
     * `analyze_conversation_efficiency` 同一条实现）。面板不自己算报告，只跑
     * 这条命令、画它返回的 Markdown —— 一个操作一处实现，三条入口不会漂移。
     */
    const LIMBS_REVIEW_COMMAND = '/limbs-review'

    // ── 模块八 · 项目管理（右侧栏 tab）────────────────────────────────────
    // 与模块三的复盘 tab 各占一个 tab 类型（`id` 唯一、`kind` 不同），
    // 所以两者可以在右栏同时存在、互不顶替。
    const M8_PROJECTS_ID = 'dsh-limbs-projects'
    const M8_PROJECTS_KIND = 'limbs-projects'

    // ── Markdown（极小子集：先转义，再套结构）──────────────────────────────
    // 报告是模型侧工具链生成的文本，里面会出现工具参数原文（路径、命令、甚至
    // 用户内容），所以**整篇先转义成 HTML 实体**，再在转义后的文本上识别结构。
    // 任何内容都进不了裸 HTML —— 这是不引第三方库换来的唯一正确做法。
    //
    // 支持的块：标题 / 代码块 / 表格 / 有序无序列表（两级）/ 引用 / 分隔线；
    // 支持的行内：粗体 / 斜体 / 行内代码。刻意不做完整解析器：链接、图片、
    // 嵌套表格都不认，够画这份报告就行。

    /** HTML 实体转义。顺序必须先 `&`，否则后面的 `&lt;` 会被二次转义。 */
    function escapeHtml(text) {
      return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
    }

    // 行内代码先摘出来占位，免得里面的 `*` `_` 被当成强调标记。
    const INLINE_OPEN = '\u0000'
    const INLINE_CLOSE = '\u0001'

    /** 行内标记：输入是**已转义**的文本，输出是安全的 HTML 片段。 */
    function renderInline(escaped) {
      const codes = []
      let text = escaped.replace(/\u0000/gu, '').replace(/\u0001/gu, '')
      text = text.replace(/`([^`\n]+)`/g, (_match, inner) => {
        codes.push(inner)
        return INLINE_OPEN + String(codes.length - 1) + INLINE_CLOSE
      })
      text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      // 斜体只在词边界上认，避免把 `top_n` 这类标识符吃掉一半。
      text = text.replace(/(?<![A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_])/g, '<em>$1</em>')
      text = text.replace(new RegExp(INLINE_OPEN + '(\\d+)' + INLINE_CLOSE, 'g'), (_match, index) =>
        '<code>' + codes[Number(index)] + '</code>')
      return text
    }

    /** `1.` / `-` / `*` 打头的列表行；返回缩进量、序号与正文。 */
    function parseListLine(line) {
      const match = /^(\s*)(?:([-*])|(\d+)\.)\s+(.*)$/.exec(line)
      if (match === null) return null
      return {
        indent: match[1].length >= 2 ? 1 : 0,
        ordered: match[3] !== undefined,
        text: match[4],
      }
    }

    /** 表格分隔行，如 `| --- | :--: |`。 */
    function isTableDivider(line) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('|')) return false
      const cells = trimmed.replace(/^\||\|$/g, '').split('|')
      return cells.length > 0 && cells.every((cell) => /^\s*:?-{3,}:?\s*$/.test(cell))
    }

    function tableCells(line) {
      // 账表单元格里的 `|` 会被渲染成 `\|`（见 lib/render.js 的 cell()）。
      // 拆格必须认转义，否则面板里一行的标题稍带竖线就会整行错位。
      const body = line.trim().replace(/^\|/, '').replace(/\|$/, '')
      const cells = []
      let current = ''
      for (let i = 0; i < body.length; i += 1) {
        const ch = body[i]
        if (ch === '\\' && body[i + 1] === '|') { current += '|'; i += 1; continue }
        if (ch === '|') { cells.push(current.trim()); current = ''; continue }
        current += ch
      }
      cells.push(current.trim())
      return cells
    }

    /**
     * Markdown → HTML 字符串（已转义）。块级状态机，逐行往下走。
     *
     * @param {string} markdown
     * @returns {string} 安全 HTML
     */
    function renderMarkdown(markdown) {
      const escaped = escapeHtml(markdown)
      const lines = escaped.split(/\r?\n/)
      const out = []
      let index = 0
      while (index < lines.length) {
        const line = lines[index]

        if (line.trim() === '') { index += 1; continue }

        // 代码块
        if (line.trim().startsWith('```')) {
          index += 1
          const body = []
          while (index < lines.length && !lines[index].trim().startsWith('```')) {
            body.push(lines[index])
            index += 1
          }
          index += 1
          out.push('<pre><code>' + body.join('\n') + '</code></pre>')
          continue
        }

        // 分隔线（`---` 或 `***`，单独一行）
        if (/^(\s*)(---|\*\*\*|\*\s\*\s\*)\s*$/.test(line)) {
          out.push('<hr>')
          index += 1
          continue
        }

        // 标题
        const heading = /^(#{1,5})\s+(.*)$/.exec(line.trim())
        if (heading !== null) {
          const level = heading[1].length
          out.push('<h' + level + '>' + renderInline(heading[2]) + '</h' + level + '>')
          index += 1
          continue
        }

        // 表格：表头行 + 分隔行
        if (line.trim().startsWith('|') && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
          const head = tableCells(line)
          index += 2
          const rows = []
          while (index < lines.length && lines[index].trim().startsWith('|')) {
            rows.push(tableCells(lines[index]))
            index += 1
          }
          out.push('<table><thead><tr>'
            + head.map((cell) => '<th>' + renderInline(cell) + '</th>').join('')
            + '</tr></thead><tbody>'
            + rows.map((row) => '<tr>'
              + row.map((cell) => '<td>' + renderInline(cell) + '</td>').join('')
              + '</tr>').join('')
            + '</tbody></table>')
          continue
        }

        // 引用：连续的 `>` 行
        if (line.trim().startsWith('&gt;')) {
          const body = []
          while (index < lines.length && lines[index].trim().startsWith('&gt;')) {
            body.push(lines[index].trim().replace(/^&gt;\s*/u, ''))
            index += 1
          }
          out.push('<blockquote>' + renderInline(body.join(' ')) + '</blockquote>')
          continue
        }

        // 列表：缩进两级，续行并进上一条
        if (parseListLine(line) !== null) {
          let level = -1
          let tag = ''
          const items = []
          while (index < lines.length) {
            const item = parseListLine(lines[index])
            if (item === null) break
            if (item.indent !== level || !tag.startsWith(item.ordered ? 'ol' : 'ul')) {
              if (level !== -1) items.push('</' + tag + '>')
              level = item.indent
              tag = item.ordered ? 'ol' : 'ul'
              items.push('<' + tag + '>')
            }
            items.push('<li>' + renderInline(item.text) + '</li>')
            index += 1
          }
          if (level !== -1) items.push('</' + tag + '>')
          out.push(items.join(''))
          continue
        }

        // 段落：连续的非空行并成一段
        const paragraph = []
        while (index < lines.length
          && lines[index].trim() !== ''
          && !lines[index].trim().startsWith('```')
          && !lines[index].trim().startsWith('|')
          && !lines[index].trim().startsWith('&gt;')
          && !/^(\s*)(---|\*\*\*)\s*$/.test(lines[index])
          && /^(#{1,5})\s+/.exec(lines[index].trim()) === null
          && parseListLine(lines[index]) === null) {
          paragraph.push(lines[index].trim())
          index += 1
        }
        out.push('<p>' + renderInline(paragraph.join(' ')) + '</p>')
      }
      return out.join('')
    }

    /**
     * 面板的属性面：会话目录与「跑一次复盘」，由 `inject(sessionId)` 提供。
     *
     * ⚠️ `ctx.modelDirectories.directoryFor(sessionId)` 返回的是
     * `{ store, load(), select() }`（模块一的座位就读这一份），订阅与快照在
     * `.store` 上 —— 不是目录对象本身。这里把两半拆开给面板，别让面板猜。
     *
     * ⚠️⚠️ **服务必须在每次 table 时现取，不能在注册时取一次存进闭包**。
     * 2026-11-27 真机上「读不到模型目录」的根因就是这个：`limbsReviewFace(ctx)`
     * 在**槽位注册那一刻**执行，而 `modelDirectories` 由
     * `@deepseek-ai/dsh-client-ui-model-selection` 的
     * `ModelDirectoryResolver extends Service` 在自己的 fiber 里 provide；
     * `ctx.get(name)` 默认 `strict = true`（要求提供方 fiber 已 active）。
     * 注册早于它激活 → 闭包里钉死一个 `undefined`，之后**永远**是 undefined，
     * 而同一份服务的另一处（composer 座位的 `inject: (sessionId) => …`）
     * 是惰性读的，所以座位能列模型、面板却读不到 —— 同机两处行为不一致，
     * 正是「一处惰性、一处提前」的指纹。
     *
     * 所以：`models` 在**每次注入时**取。取不到就如实降级（面板显示
     * 「读不到模型目录」），不抛错。
     */
    function limbsReviewFace(ctx) {
      const readModels = () => {
        if (ctx === undefined || ctx === null || typeof ctx.get !== 'function') return null
        try {
          const service = ctx.get('modelDirectories')
          return service !== null && service !== undefined && typeof service.directoryFor === 'function'
            ? service
            : null
        } catch { return null }
      }
      return (sessionId) => {
        const models = readModels()
        let directory = null
        if (models !== null) {
          try { directory = models.directoryFor(sessionId) } catch { directory = null }
        }
        if (directory !== null && (directory.store === undefined || directory.store === null)) directory = null
        return {
          sessionId,
          store: directory === null ? null : directory.store,
          select: directory === null ? null : (selection) => directory.select(selection),
          load: directory === null ? null : () => directory.load(),
          runReview: () => limbsReviewRequest(ctx, sessionId),
          // B2：打开面板先读落盘的那份。读不到只降级（返回 found:false），不抛错
          // —— 「没有报告」是正常空态，不该被画成一次失败。
          readSaved: () => limbsSavedReportRequest(sessionId),
        }
      }
    }

    /** 复盘报告桥接的兜底路由（页面全局缺席时用它换令牌，见 `lib/review-store.js`）。 */
    const LIMBS_REVIEW_BRIDGE = '/limbs/review-bridge'

    /** 页面全局里的报告桥接信息（index 注入给了就有；没给返回 null）。 */
    function limbsReviewBridge() {
      try {
        const bridge = globalThis.__DSH_LIMBS_REVIEW__
        if (bridge !== null && typeof bridge === 'object'
          && typeof bridge.token === 'string'
          && typeof bridge.reportPath === 'string') return bridge
      } catch { /* 无 bridge */ }
      return null
    }

    /**
     * 读回某个会话已落盘的报告（B2）。
     *
     * 判据：**读不到一律降级成「没有报告」**，绝不抛给面板 —— 报告读不回来
     * 只是少一段便利，不该让整个面板显示成红色失败。真正的失败原因只进
     * console，用于排查。
     *
     * @param {string} sessionId
     * @returns {Promise<{found: boolean, markdown: string|null, generatedAt: number|null}>}
     */
    function limbsSavedReportRequest(sessionId) {
      const empty = { found: false, markdown: null, generatedAt: null }
      const fetchImpl = typeof fetch === 'function' ? fetch : null
      if (fetchImpl === null) return Promise.resolve(empty)
      if (typeof sessionId !== 'string' || sessionId === '') return Promise.resolve(empty)

      const withToken = (token, reportPath) => Promise.resolve(fetchImpl(
        reportPath + '?session=' + encodeURIComponent(sessionId),
        { method: 'GET', credentials: 'same-origin', headers: { 'x-limbs-token': token, accept: 'application/json' } },
      ))
        .then((response) => (response.ok ? response.json() : null))

      return Promise.resolve()
        .then(async () => {
          const injected = limbsReviewBridge()
          if (injected !== null) {
            const data = await withToken(injected.token, injected.reportPath)
            if (data !== null) return data
          }
          // 全局缺席（桌面端不渲染 Host 的 index）→ 先换令牌再来一次。
          const response = await fetchImpl(LIMBS_REVIEW_BRIDGE, {
            method: 'GET', credentials: 'same-origin', headers: { accept: 'application/json' },
          })
          if (!response.ok) return null
          const bridge = await response.json()
          if (bridge === null || typeof bridge.token !== 'string'
            || typeof bridge.reportPath !== 'string') return null
          return withToken(bridge.token, bridge.reportPath)
        })
        .then((data) => {
          if (data === null || data === undefined || data.found !== true) return empty
          return {
            found: true,
            markdown: typeof data.markdown === 'string' ? data.markdown : '',
            generatedAt: Number.isFinite(Number(data.generatedAt)) ? Number(data.generatedAt) : null,
          }
        })
        .catch((error) => {
          console.error('[dsh-limbs] 读回复盘报告失败', error)
          return empty
        })
    }

    /** 生成时间的可读形态（`生成于 2026-11-26 23:05`）；拿不到就返回空串。 */
    function reviewWhenText(generatedAt) {
      const value = Number(generatedAt)
      if (!Number.isFinite(value) || value <= 0) return ''
      try {
        return new Date(value).toLocaleString('zh-CN', { hour12: false })
      } catch {
        return ''
      }
    }

    /** 取客户端 Remote 的 commands 命名空间（官方人类命令通道）。 */
    function limbsRemoteCommands(ctx) {
      if (ctx === undefined || ctx === null || typeof ctx.get !== 'function') return null
      try {
        const direct = ctx.get('remote.commands')
        if (direct !== null && direct !== undefined && typeof direct.execute === 'function') return direct
      } catch { /* 服务不在或未就绪 */ }
      try {
        const remote = ctx.get('remote')
        if (remote !== null && remote !== undefined && remote.commands !== undefined
          && typeof remote.commands.execute === 'function') return remote.commands
      } catch { /* 同上 */ }
      return null
    }

    /**
     * 通过官方命令通道跑一次 `/limbs-review`，返回报告的 Markdown。
     * 失败一律抛带可读原因的 Error（面板只负责显示）。
     *
     * @param {object} ctx
     * @param {string} sessionId
     * @returns {Promise<string>}
     */
    function limbsReviewRequest(ctx, sessionId) {
      const commands = limbsRemoteCommands(ctx)
      if (commands === null) return Promise.reject(new Error('Host 的命令通道未挂载（remote.commands 缺席）'))
      if (typeof sessionId !== 'string' || sessionId === '') {
        return Promise.reject(new Error('没有会话标识，无法复盘'))
      }
      return Promise.resolve(commands.execute(sessionId, LIMBS_REVIEW_COMMAND, []))
        .then((response) => {
          if (response === null || response === undefined || response.ok !== true) {
            const error = response !== null && response !== undefined ? response.error : undefined
            throw new Error(error !== null && error !== undefined && typeof error.message === 'string'
              ? error.message
              : '复盘命令没有被接受')
          }
          const execution = response.value
          if (execution === null || execution === undefined) throw new Error('复盘命令未注册或语法不合法')
          const result = execution.result !== null && execution.result !== undefined ? execution.result : {}
          const text = typeof result.text === 'string' ? result.text : ''
          if (result.kind !== 'success') throw new Error(text !== '' ? text : '复盘失败')
          return text
        })
    }

    /** 模型下拉的选项：真目录，按提供商分组；目录缺席时给一条说明。 */
    function reviewModelOptions(snapshot) {
      const groups = snapshot !== null && snapshot !== undefined && Array.isArray(snapshot.groups)
        ? snapshot.groups
        : []
      const current = snapshot !== null && snapshot !== undefined ? snapshot.current : null
      const value = current === null || current === undefined
        ? null
        : current.provider + '/' + current.model
      return { groups, current, value }
    }

    function LimbsReviewPanel(props) {
      // `store` 是 modelDirectories 的快照/订阅面；`select` 是同一目录的写入面。
      const store = props.store === undefined ? null : props.store
      const selectFn = props.select === undefined ? null : props.select
      const runReview = props.runReview
      // B2：打开面板先读磁盘上那份。face 里没有 `readSaved` 时一律当空态。
      const readSaved = props.readSaved
      // 面板是**按会话**注入的；切会话时同一份组件实例可能被复用，
      // 所以「读盘」必须认会话 id，不能只认「读过一次」。
      const sessionId = props.sessionId === undefined ? '' : String(props.sessionId)
      const state = useSyncExternalStore(
        useCallback((listener) => (store === null ? () => {} : store.subscribe(listener)), [store]),
        useCallback(() => (store === null ? EMPTY_STATE : store.getSnapshot()), [store]),
        useCallback(() => EMPTY_STATE, []),
      )
      const { groups, value } = reviewModelOptions(state)
      const [report, setReport] = useState(null)
      const [notice, setNotice] = useState(null)
      const [running, setRunning] = useState(false)
      // 报告来自磁盘时的 mtime；`null` = 本会话还没落过盘（或刚生成还没写回）。
      const [generatedAt, setGeneratedAt] = useState(null)
      // 落盘失败/被拒的原因（只读权限档、写盘失败）。有值就显示成一条黄色提示，
      // 报告本身照常显示 —— 存不下不等于看不到。
      const [storageOff, setStorageOff] = useState(null)
      // 已经为哪个会话读过盘（`null` = 还没读）。切会话时据此重新读一次。
      // ⚠️ 初值必须是 `null` 而不是 `''`：没有 sessionId 的面也得读一次，
      // 用 `''` 当初值会让「空会话 id」与「还没读」撞成同一个值，第一次就读不到盘。
      const loadedFor = useRef(null)

      useEffect(() => {
        if (loadedFor.current === sessionId) return
        loadedFor.current = sessionId
        // 换会话 = 换报告：先清干净，别把上一个会话的报告留在屏幕上。
        setReport(null)
        setGeneratedAt(null)
        setStorageOff(null)
        if (typeof readSaved !== 'function') return
        void Promise.resolve()
          .then(() => readSaved())
          .then((saved) => {
            if (saved === null || saved === undefined || saved.found !== true) return
            setReport(String(saved.markdown ?? ''))
            setGeneratedAt(saved.generatedAt ?? null)
          })
          .catch((error) => {
            console.error('[dsh-limbs] 复盘报告读回失败', error)
          })
      }, [sessionId, readSaved])

      const chooseModel = (choice) => {
        if (selectFn === null) return
        for (const group of groups) {
          for (const model of group.models) {
            if (group.id + '/' + model.id !== choice) continue
            setNotice(null)
            void Promise.resolve(selectFn(selectionOf(group, model, state.current)))
              .then((ok) => { if (ok === false) setNotice(t('failed')) })
              .catch(() => { setNotice(t('failed')) })
            return
          }
        }
      }

      const startReview = () => {
        if (running) return
        setRunning(true)
        setNotice(null)
        setStorageOff(null)
        void Promise.resolve()
          .then(() => (typeof runReview === 'function' ? runReview() : Promise.reject(new Error('面板没拿到复盘入口'))))
          .then((markdown) => {
            setReport(String(markdown ?? ''))
            setRunning(false)
            // 命令回包保持**纯 Markdown**（人在对话里看到的仍是那份报告，一字没多）。
            // 落盘结果不塞进回包，而是回头再读一次盘来确认 —— 读到 = 存上了，
            // 读不到 = 没存上（只读权限档 / 写盘失败），两者都如实告诉用户。
            setGeneratedAt(null)
            if (typeof readSaved !== 'function') return
            return Promise.resolve()
              .then(() => readSaved())
              .then((saved) => {
                if (saved !== null && saved !== undefined && saved.found === true) {
                  setGeneratedAt(saved.generatedAt ?? null)
                  return
                }
                setStorageOff(t('reviewStorageOff') + t('reviewStorageReason'))
              })
              .catch((error) => {
                // 读回本身失败 = 无法确认落盘，按「没存上」如实提示，不装作成功。
                console.error('[dsh-limbs] 复盘落盘结果核对失败', error)
                setStorageOff(t('reviewStorageOff') + t('reviewStorageReason'))
              })
          })
          .catch((error) => {
            setRunning(false)
            setNotice(t('reviewFailed') + (error instanceof Error ? error.message : String(error)))
          })
      }

      const reportHtml = report === null ? null : renderMarkdown(report)
      const whenText = reviewWhenText(generatedAt)

      const modelOptions = []
      if (store === null) {
        modelOptions.push(h('option', { key: 'none', value: '' }, t('reviewNoModels')))
      } else if (groups.length === 0) {
        // 目录拿到了但一条模型都没有 —— 和「服务没挂上」是两件事，别混成一句话。
        modelOptions.push(h('option', { key: 'none', value: '' }, t('reviewNoModelsEmpty')))
      } else {
        if (value === null) modelOptions.push(h('option', { key: 'none', value: '' }, t('triggerEmpty')))
        for (const group of groups) {
          modelOptions.push(h('optgroup', { key: group.id, label: providerName(group) },
            group.models.map((model) => h('option', {
              key: group.id + '/' + model.id,
              value: group.id + '/' + model.id,
            }, model.name))))
        }
      }

      return h('div', { className: 'limbs-panel' },
        h('div', { className: 'limbs-panelHead' },
          h('span', { className: 'limbs-panelLabel' }, t('reviewQuickModel')),
          h('div', { className: 'limbs-panelSelectRow' },
            h('select', {
              className: 'limbs-select',
              'aria-label': t('reviewQuickModel'),
              title: t('reviewQuickModelHint'),
              value: value === null ? '' : value,
              disabled: store === null || groups.length === 0,
              onChange: (event) => chooseModel(event.target.value),
            }, modelOptions),
          ),
        ),
        h('button', {
          type: 'button',
          className: 'limbs-run',
          disabled: running,
          onClick: startReview,
        }, running ? t('reviewRunning') : (reportHtml === null ? t('reviewRun') : t('reviewRerun'))),
        notice === null ? null : h('p', { className: 'limbs-runNotice' }, notice),
        storageOff === null ? null : h('p', { className: 'limbs-storageNotice' }, storageOff),
        h('div', { className: 'limbs-report' },
          h('div', { className: 'limbs-reportHead' },
            h('span', { className: 'limbs-reportTitle' }, t('reviewReport')),
            whenText === '' ? null : h('span', { className: 'limbs-reportWhen' }, `${t('reviewGeneratedAt')} ${whenText}`),
          ),
          reportHtml === null
            ? h('p', { className: 'limbs-reportEmpty' }, t('reviewEmpty'))
            : h('div', { className: 'limbs-md', dangerouslySetInnerHTML: { __html: reportHtml } }),
        ),
      )
    }

    function LimbsReviewTitle() {
      return h('span', null, t('reviewNav'))
    }

    /** Session-header entry that opens the panel; the panel itself is a tab type. */
    function LimbsReviewHeaderButton(props) {
      const openReview = props.openReview
      return h('button', {
        type: 'button',
        className: 'limbs-headerBtn',
        title: t('reviewGuideDesc'),
        onClick: () => {
          if (typeof openReview === 'function') openReview()
        },
      }, h('span', null, t('reviewEntry')))
    }

    /** 模块八的 tab 标题（chip 文案）。与模块三的复盘 chip 并排出现。 */
    function M8ProjectsTitle() {
      return h('span', null, M8.nav)
    }

    /** 会话标题行的「项目」入口；与「复盘」同一排（order 28 / 29）。 */
    function LimbsProjectsHeaderButton(props) {
      const openProjects = props.openProjects
      return h('button', {
        type: 'button',
        className: 'limbs-headerBtn',
        title: M8.guideDesc,
        onClick: () => {
          if (typeof openProjects === 'function') openProjects()
        },
      }, h('span', null, M8.nav))
    }

    // ════════════════════════════════════════════════════════════════════
    // ════════════════════════════════════════════════════════════════════
    // 模块八 · 项目管理（UI 层）
    // ════════════════════════════════════════════════════════════════════
    //
    // 设计稿：`Docs/design/project-panel/panel.html`（**样式以它为准**）
    //        `Docs/design/project-panel/结构说明.md`（§7 实现要点）
    //
    // 三条硬约束（照设计稿执行，不自由发挥）：
    //   ① 样式照 panel.html，类名前缀 `m8p-`，独立 style 块，**不动 `.limbs-*`**
    //      （模块一/二/三/七的样式一个字都不改）；
    //   ② 活字段接真数据；**没有自检记录就显示「未跑过」，绝不默认 pass**；
    //   ③ 接口只照 §7 清单：文件地图 / 单文件正文（已实现）+
    //      lastCheck / lastUsedAt（第 2 段）。不新造字段与路由。
    //
    // 数据全部来自 Host 的两条窄接口（`lib/handoff-config.js`），Client 不直接读写
    // 文件；令牌由 Host 启动时随机生成，经 index 注入到
    // `window.__DSH_LIMBS_HANDOFF__`（与模块二的 `__DSH_LIMBS_BRIDGE__` 分开）。
    //
    // 为什么 UI 在本文件而不是另开一个运行时文件：DSH 的客户端模块系统一个包只认
    // `exports["./client"]` 一个 bundle，浏览器侧 require 不支持相对路径。

    const M8 = {
      nav: '项目',
      title: '项目管理',
      guideDesc: '在右侧栏打开项目管理（一级页 + 单项目页）',
      // ── 一级页（§8.1）────────────────────────────────────────────────
      workspaces: '个工作区',
      newProject: '新建项目',
      // Q21（2026-12-04）：接策划 —— 插件这一半只给一段可复制的提示词。
      intake: '接策划',
      intakeHint: '把「先拆解再动手」这段话丢给对话，附带你的策划文档',
      intakeTitle: '接策划 · 把这段话连同策划一起发给对话',
      intakeBody: '现在没有任何项目会被平白改动：这段文字要你自己发。拆解的细活由 proj-intake 技能 + 模型读你的策划完成，插件不替你拆。',
      intakeCopy: '复制这段话',
      intakeCopied: '已复制 —— 粘到对话里，再附上策划正文或文件路径',
      intakeCopyFailed: '复制失败，请手动选中复制',
      intakeClose: '关闭',
      // 这段话是**给模型看的**，不是给用户看的说明。所以写成可以直接粘的指令，
      // 并且点明技能名 —— 模型接了这句才知道该加载 proj-intake。
      intakePrompt: [
        '请先加载技能 `proj-intake`，然后按它的流程处理我接下来给的策划。',
        '',
        '硬要求（别跳过）：',
        '1. **先拆解，不先动手** —— 不要在我确认之前建文件或写代码。',
        '2. 拆解产物**落成文件**，不是只在对话里说一遍：',
        '   - 现状 → `PROJECT_STATUS.md`',
        '   - 任务 → `PROJECT_PROGRESS.md` 的账表（一行一任务，每条都要有可执行的验收判据）',
        '   - 过程 → `Docs/devlog/`，**现在不写**，等真做完再说「任务收尾」才写',
        '3. 策划里没写但必须有的参数，列成待拍板问我，不要自己填个值就当定了。',
        '4. 拆完把两份文档摊给我看，等我说行；我说行之后再开始第一条任务。',
        '',
        '下面是策划：',
        '',
        '（在这里贴策划正文，或给文件路径）',
      ].join('\n'),
      openExisting: '登记新工作区',
      // 「登记新工作区」：纯官方 API（选目录 → **确认** → 登记 → 刷新列表），不写任何文件。
      openExistingHint: '选一个本机目录，确认后登记成 DSH 工作区；不写任何文件，也不要求先有 PROJECT_PROGRESS.md。',
      openExistingDone: '已登记工作区',
      // 选完目录后的确认层：登记是一次绑定写入，不能「选完就算数」（2026-12-01 真机踩到）。
      openExistingConfirmTitle: '登记新工作区',
      openExistingConfirmGo: '登记',
      openExistingConfirmCancel: '取消',
      openExistingConfirmHint: '只登记这个目录，不写任何文件；侧栏的工作区列表和项目页会一起更新。',
      openExistingTarget: '要登记的目录',
      openExistingListed: '这个目录已经是工作区了，确认后只会跳到它，不会重复登记。',
      registeringLabel: '正在登记…',
      // ── 新建项目（第 4 段）──────────────────────────────────────────
      createTitle: '新建项目',
      createHint: '选一个**空目录或还不存在**的路径，写入最小可收尾的项目骨架',
      createPick: '选择目标目录',
      createConfirmTitle: '新建项目',
      createConfirmGo: '建',
      createConfirmCancel: '取消',
      createConfirmLoading: '正在预检…',
      createWillWrite: '会写入这些文件',
      createSkippedTitle: '这些已经存在，会跳过（不覆盖）',
      createForeignBefore: '目录里原本有 ',
      createForeignAfter: ' 项与模板无关的内容，一处都不会碰',
      createNoFiles: '（预检还没回来）',
      createDone: '项目已建好',
      createFailed: '新建项目失败',
      createPreflightFailed: '这个目录不能建项目',
      // 「登记新工作区」在本宿主做不了时的两条原因（不许只灰不说）。
      noPicker: '这个宿主没有目录选择器（桌面能力缺席），换桌面版 DSH 再试',
      noWorkspaceApi: '拿不到工作区登记接口（Host 的 workspace Remote 缺席）',
      pickFailed: '目录选择失败',
      registerFailed: '登记工作区失败',
      sortFoot: '按最近使用排序',
      registryFoot: '来自工作区登记',
      searchPlaceholder: '搜索项目…',
      ledgerCount: '账表',
      ledgerRowsSuffix: '条',
      notClosedYet: '还没收尾',
      latestCloseout: '最近收尾',
      managed: '受管',
      unmanaged: '非受管',
      // ── 一级页分区与卡上动作（2026-12-08 项目主拍板）───────────────
      defaultWorkspace: '默认工作区',
      projectNamePlaceholder: '给项目起个名字',
      nameSaved: '项目名已保存',
      nameFailed: '项目名没保存上',
      manage: '管理',
      unmanage: '取消管理',
      deleteProject: '真删除',
      manageRestoreTitle: '恢复管理',
      manageRestoreBody: '这个项目里已经有插件所需的文件，恢复管理不会写任何项目文件，只在本插件里重新记为受管。',
      unmanageTitle: '取消管理',
      unmanageBody: '取消管理只在本插件里降级：项目会落到「非受管」区，项目文件一个不删，随时可以再点「管理」回来。',
      deleteTitle: '真删除工作区',
      deleteBody: '会把这个目录从 DSH 的工作区登记表移除。目录、文件、会话记录都不删；侧栏里会看不到它，要加回来得重新登记。',
      deleteDone: '已从工作区登记表移除',
      manageDone: '已恢复管理',
      unmanageDone: '已取消管理',
      manageConfirmGo: '恢复管理',
      unmanageConfirmGo: '取消管理',
      deleteConfirmGo: '真删除',
      // 空态 ①：一个项目都没有
      emptyProjectsTitle: '还没有任何工作区',
      emptyProjectsBody: '新建项目会拷贝最小可收尾的模板（账表 + .dsh/handoff.yaml + Docs/devlog/）并自动进它的二级页；已有目录就用「登记新工作区」。',
      // ── 二级页头部（§2 ①）──────────────────────────────────────────
      backToProjects: '项目管理',
      refresh: '刷新文件地图',
      refreshHint: '重新读取磁盘',
      more: '更多操作',
      switchProject: '切换项目',
      copyPath: '复制路径',
      revealPath: '在资源管理器显示',
      previewCloseout: '预览收尾（dry-run）',
      removeFromList: '从列表移除',
      statusNoTrail: '没有任务账与收尾落点',
      checkPass: '自检通过',
      checkFail: '自检失败',
      checkUnknown: '自检未跑过',
      checkedAt: '核对',
      // ── ② 文件地图（§3）─────────────────────────────────────────────
      // Q20（2026-12-04）：① 更名「项目规则」，② 现状层、③ 任务层与它同构；
      // 三层都改成「层头 + 文件行合成一条」。
      layerRules: '项目规则',
      layerRulesDesc: '项目指令与插件规则，模型每次开工必读',
      layerRulesChip: '必读',
      layerStatus: '项目现状',
      layerStatusDesc: '项目现在是什么',
      layerTasks: '项目任务',
      layerTasksDesc: '做到哪一步',
      layerDevlog: '过程层',
      layerDevlogDesc: '一个任务一份记录',
      layerKnowledge: '知识层',
      layerKnowledgeDesc: '设计 / 决策 / 踩坑',
      missing: '缺失',
      viewAll: '查看全部',
      backToRecent: '返回最近 10',
      copies: '份',
      recentSuffix: '列最近 10',
      dirSuffix: '目录',
      // ── ③ 动作区（§4）──────────────────────────────────────────────
      closeout: '收尾',
      closeoutCommit: '收尾并提交',
      closeoutHint: '收尾＝算 id → 写 devlog → 追账行 → 跑自检；提交＝再加 commit（不 push）。都要本轮口令。',
      runCheck: '跑自检',
      openDir: '打开项目目录',
      lastCloseout: '上次收尾',
      // 第 2 段：动作区的三种禁用原因（都要写清楚，不许只灰不说）
      runLockedLine: 'Agent 正在跑任务 · 收尾已锁定',
      runLockedHint: '这一轮结束会自动解锁 —— 现在收尾会和正在写的账行打架',
      noLanding: '收尾没有落点',
      writeOffLine: '真写关 · 收尾前先去配置打开真写',
      writeOffHint: '真写关 · 收尾前先去配置打开真写',
      noTokenLine: '缺口令 · 要先喊一次「任务收尾」',
      noTokenHint: '界面上不发放口令：在对话里说「任务收尾」，或自己敲 /limbs-handoff-token，之后这里才能点。',
      // 3-a：缺口令时表单可以打开（可以看、可以填），只有提交被锁。
      // 这句显示在**表单顶部**，打开就能看见 —— 不能等填完才说。
      noTokenFormLine: '当前没有令牌 · 可以先填；要提交请在对话里说「任务收尾」',
      // 动作区在缺口令时的引导句：说清「能点开看」，别让人觉得整块都不能用。
      noTokenActsHint: '没有令牌也能点开「收尾」看表单、先填；要真提交请在对话里说「任务收尾」。',
      missingLabel: '缺',
      addEitherUnlocks: '建好任一份就解锁',
      lockedReason: '非受管项目：缺 PROJECT_PROGRESS.md 与 .dsh/handoff.yaml，收尾没有落点',
      stage1Lock: '第 2 段已接线：这一栏现在走模块七的四道闸',
      // ── 动作区 E：主区宽页（无会话绑定，Q19）───────────────────────
      // 宽页拿不到 sessionId，收尾令牌按会话记账 → 改成「去对话里收尾」。
      sessionlessLine: '主区宽页 · 收尾要回到对话里做',
      sessionlessHint: '收尾令牌按会话记账；这里的按钮会把你送回会话并打开项目管理，在那里收尾。看 / 编辑 / 配置在本页都能用。',
      goToSession: '去对话里收尾',
      // ── ④ 配置区（§2 ④）───────────────────────────────────────────
      config: '配置',
      overrideCount: '项目覆盖',
      items: '项',
      hotInject: '热注入',
      write: '真写',
      ledgerRecent: '账表滑窗',
      checkCommand: '自检命令',
      inheritDefault: '继承默认',
      ownOverride: '项目覆盖',
      autoChip: '自动',
      hierGlobal: '全局默认',
      hierProject: '项目覆盖',
      covers: '覆盖',
      inherits: '继承',
      // ⚠️ 这句话必须准确（2026-12-05 审计修）。`inject` 只管**热层四段**
      // （任务账 / 待拍板 / 状态快照 / 上次交接），它**管不到**两样东西：
      //   ① `AGENTS.md` 由 DSH 原生注入，与本插件无关；
      //   ② `.dsh/limbs-rules.md`（插件规则）有自己独立的判据，不受这个开关影响。
      // 旧文案写「关掉后模型看不到 AGENTS.md」，会让人以为关掉就等于禁掉契约。
      hotInjectHint: '开工时把任务账、待拍板、状态快照注入上下文。只管这段热层：'
        + 'AGENTS.md 由 DSH 原生注入，插件规则（.dsh/limbs-rules.md）也不受它影响。',
      writeHint: '开着才会真的写 devlog 与账行；关掉则「收尾」禁用，只能去 ⋯ 里预览。',
      ledgerRecentHint: '项目页只载入最近 N 条任务行。调大看得更全，首次载入更慢。',
      checkCommandHint: '收尾后自动跑这一条。留空 = 自动探测 check-docs.ps1。',
      autoDetect: '自动探测',
      on: '开',
      off: '关',
      saving: '正在保存…',
      saved: '已保存',
      saveFailed: '保存失败',
      // ── 空态 ②③（§8.2）───────────────────────────────────────────
      emptyLedgerTitle: '这个项目还没有任务账',
      emptyLedgerBody: '收尾一次才会产生第一行账。',
      initLedger: '拷模板初始化',
      // Q12：空态 ② 的按钮走 `seed`（只补第一行账），说的必须与做的一致 ——
      // 不许让人以为「会补齐整套骨架」。
      initLedgerHint: '账表为空时收尾写不进去：补上第一行账，收尾链路就能用了。只插一行，不改原有正文。',
      seedDone: '已补上第一行账',
      unmanagedTitle: '这不是受管项目',
      unmanagedBody: '缺 PROJECT_PROGRESS.md 和 .dsh/handoff.yaml',
      unmanagedBody2: '补上任一份就能收尾。',
      initProject: '一键初始化',
      pickFiles: '手动选择文件',
      // Q12：两个按钮都是「补缺不覆盖」，区别只在「补哪几个」。
      initProjectHint: '补齐模板里缺的文件（补缺不覆盖）；写入前先列清单。',
      pickFilesHint: '自己勾要补哪几个文件；一个都不勾就什么都不写。',
      initNote: '初始化只补缺失的文件，不覆盖已有内容；写入前先列清单。',
      pickFilesTitle: '手动选择文件 · 勾要补的那几个',
      pickFilesPicked: '已勾',
      // 两句话分开：目录里的东西决定了哪句是真的，不许一边倒地都说「已有就跳过」。
      pickFilesSomeExist: '其中已存在的会跳过，不覆盖',
      pickFilesAllNew: '这些文件都还没有，会新建',
      pickNone: '一个都没勾 —— 不会写任何文件。',
      // 四个入口共用一条写盘路由，但**确认层的标题必须各说各的**（Q12）。
      createModalTitle: '新建项目 · 确认要写的文件',
      initModalTitle: '一键初始化 · 确认要补的文件',
      pickModalTitle: '手动选择文件 · 勾要补的那几个',
      seedModalTitle: '补第一行账 · 确认',
      seedGo: '补上',
      /**
       * 确认层标题按入口分派（Q12）。
       *
       * 四个入口共用一条写盘路由与同一个确认层组件，唯一的差别就是**这句标题** ——
       * 拿「新建项目」去描述一次「一键初始化」会让人以为要重造项目；反过来拿
       * 「初始化」去描述新建，又会弱化「这是凭空写出一个项目」这件事。
       */
      modalTitleOf(via) {
        if (via === 'init') return this.initModalTitle
        if (via === 'pick') return this.pickModalTitle
        if (via === 'seed') return this.seedModalTitle
        return this.createModalTitle
      },
      // ── ⑤ 知识层目录（§8.3）───────────────────────────────────────
      docsCap: '上限 12',
      docsFoot: '按 mtime 倒序 · 只列最近 12 份',
      docsBack: '文件地图',
      // ── 三层来源（C 段）────────────────────────────────────────────
      codeDefault: '代码默认',
      globalLayer: '全局',
      projectLayer: '项目覆盖',
      globalConfig: '全局默认',
      globalConfigHint: '全机生效：改它会影响所有没有项目覆盖的项目。落点 <DSH_HOME>/dsh-limbs/defaults.yaml。',
      globalConfigNote: '全局层的 write / inject 不会绕过模块七的四道闸 —— 真写仍要求项目里 write: true。',
      globalSaved: '已保存到全局默认',
      // ── 收尾并提交的确认清单（第 3 段）────────────────────────────
      confirmTitle: '收尾并提交 · 确认要提交的文件',
      confirmFiles: '将提交',
      confirmNoList: '还没拿到文件清单：先点一次刷新，让 Host 算出这次会写哪些文件。',
      confirmNoPush: '只做 git add + commit，**不 push**；提交后随时可以 git reset 回退。',
      confirmGo: '确认提交',
      confirmCancel: '取消',
      checkNotWired: '「跑自检」暂时只由收尾链路自动触发（那份结果写进账行/devlog），单独手动跑要另开一段。',
      // ── 收尾表单（分级：标题 + 结论必填，四段可选）──────────────────
      formTitle: '收尾 · 填这一次的任务',
      // 表单顶部那句小字：说清「这里只填最小集，完整四段去对话里让 agent 写」。
      formNote: '要完整四段，请在对话里说「任务收尾」让 agent 写；这里只收最小集。',
      formTaskTitle: '标题',
      formTaskTitleHint: '必填 · ≤ 15 字 · 会进账行与 devlog 文件名',
      formConclusion: '结论',
      formConclusionHint: '必填 · ≤ 20 字 · 账行那一列',
      formSections: '四段（可选）',
      formSectionsHint: '留空就写一句「本份由界面收尾生成，正文未填」——不写「（待填）」。',
      formGoal: 'goal · 这一轮想做什么',
      formFacts: 'confirmed_facts · 确认了什么',
      formExcluded: 'excluded_paths · 排除/没做什么',
      formTodos: 'todos · 留给下次',
      formStatus: '状态',
      formNext: 'next（留空写 —）',
      formEmptySections: '（未填）',
      // 四段全空时写进 devlog 的那一句（parseDevlogSections 与 check_docs 都认它是正文）。
      formSectionsPlaceholder: '本份由界面收尾生成，正文未填。',
      formSubmit: '下一步：看清单',
      formCancel: '取消',
      formRequired: '标题和结论都得填（结论没有就写「无」）。',
      formTooLong: '标题 ≤15 字、结论 ≤20 字；现在标题 {t} 字、结论 {c} 字。',
      // 两个收尾按钮都先弹表单（第 2 段的分级方案 A 改良版）。
      formOpenHint: '先填标题与结论，再决定收尾还是收尾并提交',
      // ── 过程层全量（第 2 段）───────────────────────────────────────
      allDevlogsTitle: '全部 devlog',
      allDevlogsNote: '只列文件名与 stat，正文点了才读',
      // ── [看] 预览 ─────────────────────────────────────────────────
      viewerBack: '返回',
      viewerLoading: '正在读取…',
      viewerFailed: '读不到这份文件',
      openInSystem: '打开',
      // Q16（2026-12-04）：行内「打开」改叫「编辑」。
      // **只改名，不改行为** —— 点开仍是系统默认程序，插件不新增面板内写盘能力。
      // 理由：项目主原话「打开看了有问题编辑」，他要的是流程顺，
      // 不是要一个内嵌编辑器；而内嵌编辑器要配一条写盘路由，那是另一个量级的改动。
      editInSystem: '编辑',
      openFailed: '拉起默认程序失败',
      openNoDesktop: '这个宿主不支持在系统里打开文件（Host 桌面能力缺席）',
      // ── 接口降级 / 失败话术（按 code 分档，指向正确那条闸）────────
      noBridge: 'Host 接口没挂上（webServer 未激活或插件未启用），项目管理暂时读不到数据。',
      noBridgeHint: '先看 <DSH_HOME>/dsh-limbs/host-status.json 里的 bridges 字段：pending/skipped = 路由没注册，需要重启 DSH；mounted = 路由在，问题在令牌或同源。',
      requestFailed: '请求失败',
      loading: '正在读取…',
      nothing: '—',
      notWorkspace: '未登记工作区（按项目形态放行）',
      reasonForbidden: '令牌失效（Host 换了新一轮令牌，页面还拿着旧的）。重新点一次或刷新页面即可；这不是路径问题。',
      reasonCrossOrigin: '跨站来源被拒 —— 请求不是从这个 DSH 页面发出的。',
      reasonMissing: '路径问题：这个路径不存在，或不是一个目录。',
      reasonUnregistered: '路径问题：这个目录既不是已登记的 DSH 工作区，也没有 PROJECT_PROGRESS.md / .dsh/handoff.yaml。',
      reasonPath: '路径问题：path 必须是绝对路径，且不能含 ..。',
      reasonMethod: '这个接口只支持读取（GET），别的方法会被拒。',
      routeMissing: '这条接口没注册：Host 还在跑旧代码，**重启 DSH** 后再试（不是目录的问题）。',
    }

    /**
     * 把 Host 的 `code` 翻成**指向正确那条闸**的一句话。
     *
     * Host 侧两条接口的失败码（`lib/handoff-config.js`）：
     *   `forbidden` → 令牌闸；`cross-origin` → 同源闸；
     *   `path` / `missing` / `unregistered` → 路径准入闸；`method` → 方法闸。
     */
    function m8FailureText(code, serverMessage) {
      const table = {
        forbidden: M8.reasonForbidden,
        'cross-origin': M8.reasonCrossOrigin,
        missing: M8.reasonMissing,
        unregistered: M8.reasonUnregistered,
        path: M8.reasonPath,
        method: M8.reasonMethod,
      }
      const reason = table[code]
      if (typeof reason === 'string') return `${reason}（${code}）`
      if (typeof serverMessage === 'string' && serverMessage !== '') return `${serverMessage}（${code}）`
      return `${M8.requestFailed}（${code}）`
    }

    // ── 图标（路径取设计稿 panel.html 的 symbol 原样）────────────────────
    const M8P_ICONS = {
      'chevron-left': () => h('path', {
        d: 'M10 3 5 8l5 5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }),
      'chevron-down': () => h('path', {
        d: 'M3.5 6 8 10.5 12.5 6', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }),
      'chevron-right': () => h('path', {
        d: 'M6 3.5 10.5 8 6 12.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }),
      refresh: () => h('g', null,
        h('path', {
          d: 'M13 7.6a5 5 0 1 1-1.5-3.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4,
          'stroke-linecap': 'round',
        }),
        h('path', {
          d: 'M13.2 2.4v3.4H9.8', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        })),
      dots: () => h('g', { fill: 'currentColor' },
        h('circle', { cx: 3.2, cy: 8, r: 1.15 }),
        h('circle', { cx: 8, cy: 8, r: 1.15 }),
        h('circle', { cx: 12.8, cy: 8, r: 1.15 })),
      check: () => h('path', {
        d: 'M3 8.4 6.3 11.7 13 4.6', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }),
      'check-square': () => h('g', null,
        h('rect', {
          x: 2.4, y: 2.4, width: 11.2, height: 11.2, rx: 1.6, fill: 'none',
          stroke: 'currentColor', 'stroke-width': 1.2,
        }),
        h('path', {
          d: 'M5 8.2 7.2 10.4 11 5.8', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        })),
      x: () => h('path', {
        d: 'M4 4l8 8M12 4l-8 8', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8,
        'stroke-linecap': 'round',
      }),
      plus: () => h('path', {
        d: 'M8 3.2v9.6M3.2 8h9.6', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7,
        'stroke-linecap': 'round',
      }),
      lock: () => h('g', null,
        h('rect', {
          x: 3.6, y: 7, width: 8.8, height: 6.2, rx: 1.2, fill: 'none',
          stroke: 'currentColor', 'stroke-width': 1.3,
        }),
        h('path', {
          d: 'M5.8 7V5.4a2.2 2.2 0 0 1 4.4 0V7', fill: 'none', stroke: 'currentColor',
          'stroke-width': 1.3, 'stroke-linecap': 'round',
        })),
      info: () => h('g', null,
        h('circle', {
          cx: 8, cy: 8, r: 5.7, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3,
        }),
        h('path', { d: 'M8 7.2v3.6', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round' }),
        h('circle', { cx: 8, cy: 5.1, r: 0.85, fill: 'currentColor' })),
      alert: () => h('g', null,
        h('path', {
          d: 'M8 2.4 14 13H2z', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3,
          'stroke-linejoin': 'round',
        }),
        h('path', { d: 'M8 6.2v3.3', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }),
        h('circle', { cx: 8, cy: 11.2, r: 0.8, fill: 'currentColor' })),
      play: () => h('path', {
        d: 'M5 3.4 12.4 8 5 12.6z', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3,
        'stroke-linejoin': 'round',
      }),
      folder: () => h('path', {
        d: 'M2 4.6h4.1l1.3 1.7H14v5.4a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.7z',
        fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3, 'stroke-linejoin': 'round',
      }),
      sliders: () => h('g', { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3, 'stroke-linecap': 'round' },
        h('path', { d: 'M2.4 5h11.2M2.4 11h11.2' }),
        h('circle', { cx: 6, cy: 5, r: 1.4, fill: 'var(--bg-deep)' }),
        h('circle', { cx: 10.4, cy: 11, r: 1.4, fill: 'var(--bg-deep)' })),
      copy: () => h('g', null,
        h('rect', {
          x: 5.4, y: 5.4, width: 7.2, height: 7.2, rx: 1.2, fill: 'none',
          stroke: 'currentColor', 'stroke-width': 1.2,
        }),
        h('path', {
          d: 'M3.4 10.2V4.4a1 1 0 0 1 1-1h5.8', fill: 'none', stroke: 'currentColor',
          'stroke-width': 1.2, 'stroke-linecap': 'round',
        })),
    }

    /** `m8pIcon('folder', 12)` → 与设计稿 symbol 同形状的 svg 节点。 */
    function m8pIcon(name, size) {
      const draw = M8P_ICONS[name]
      const px = typeof size === 'number' ? size : 12
      return h('svg', {
        className: 'i', width: px, height: px, viewBox: '0 0 16 16', 'aria-hidden': 'true',
      }, draw === undefined ? null : draw())
    }

    // ── 纯函数（测试直接打这些，不靠渲染猜）─────────────────────────────
    /** 字节 → 设计稿的「KB」列数字（一位小数）。空值不编数字。 */
    function m8pKb(size) {
      if (size === null || size === undefined) return null
      const value = Number(size)
      if (!Number.isFinite(value) || value < 0) return null
      return (value / 1024).toFixed(1)
    }

    /** 尺寸轨道条的比例：满格 = `full` KB，最小留一点可见。 */
    function m8pBarValue(size, full) {
      const kb = Number(m8pKb(size))
      const span = Number(full)
      if (!Number.isFinite(kb) || !Number.isFinite(span) || span <= 0) return '0.070'
      return Math.max(0.07, Math.min(1, kb / span)).toFixed(3)
    }

    /** 毫秒时间戳 → `MM-DD`（设计稿固定 5 字符，不写「3 天前」）。 */
    function m8pDate(value) {
      const ms = Number(value)
      if (!Number.isFinite(ms) || ms <= 0) return M8.nothing
      const date = new Date(ms)
      const pad = (n) => String(n).padStart(2, '0')
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    }

    /** 毫秒时间戳 → `MM-DD HH:MM`（「上次收尾」用）。 */
    function m8pWhen(value) {
      const ms = Number(value)
      if (!Number.isFinite(ms) || ms <= 0) return M8.nothing
      const date = new Date(ms)
      const pad = (n) => String(n).padStart(2, '0')
      return `${m8pDate(ms)} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    /** `t-20261127-07` → `11-27`（卡片上的「最近收尾」，不是新字段）。 */
    function m8pIdDate(id) {
      const match = /^t-(\d{4})(\d{2})(\d{2})-/.exec(String(id ?? ''))
      return match === null ? null : `${match[2]}-${match[3]}`
    }

    /**
     * 核对日期 `2026-11-28` → `11-28`（设计稿层头只写 MM-DD）。
     * 已经不带年份的原样返回。
     */
    function m8pShortDate(value) {
      const text = String(value ?? '').trim()
      const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
      if (full !== null) return `${full[2]}-${full[3]}`
      return text
    }

    /**
     * 一级页排序：`lastUsedAt` 倒序，没有记录的回落到工作区 `updatedAt`，再没有就保持原序。
     *
     * 设计稿 §8.1 要求「按最近使用排序」；§7.2 说 `lastUsedAt` 是本地记录，
     * `workspace.updatedAt` **只能兜底，不能代替「打开项目页」**。
     *
     * @param {Array<object>} list Host 给的摘要列表（顺序为登记顺序）
     * @param {Record<string, number>} lastUsed 本地记录：root → 毫秒
     * @param {(root: string) => number} updatedAtOf 工作区 updatedAt（缺席返回 0）
     * @returns {Array<object>}
     */
    function m8pSortProjects(list, lastUsed, updatedAtOf) {
      const rows = Array.isArray(list) ? list.slice() : []
      const used = lastUsed !== null && typeof lastUsed === 'object' ? lastUsed : {}
      const stamp = (item) => {
        const byUse = Number(used[item.root])
        if (Number.isFinite(byUse) && byUse > 0) return byUse
        const byWorkspace = typeof updatedAtOf === 'function' ? Number(updatedAtOf(item.root)) : 0
        return Number.isFinite(byWorkspace) ? byWorkspace : 0
      }
      // Host 的顺序是稳定序：时间相同时保持原序（`sort` 在 V8 上已稳定，这里显式带下标）。
      return rows
        .map((item, index) => ({ item, index, stamp: stamp(item) }))
        .sort((left, right) => (right.stamp - left.stamp) || (left.index - right.index))
        .map((entry) => entry.item)
    }

    /**
     * 受管判据（一级页与二级页共用）。
     *
     * 原来只写成 `registered !== false && (hasProgress !== false || configExists === true)`
     * （卡片里现算）；2026-12-08 加了第三项：**面板里的「取消管理」标记**
     * （`ignored: true`）。它只住插件登记簿，不改项目文件 —— 文件还在，但本插件
     * 不再把它当受管项目显示，可逆。
     *
     * @param {object} item 一级页列表项
     * @returns {boolean}
     */
    function m8pIsManaged(item) {
      const row = item ?? {}
      return row.registered !== false
        && (row.hasProgress !== false || row.configExists === true)
        && row.ignored !== true
    }

    /**
     * 一级页分区（2026-12-08 项目主拍板）：受管 / 非受管 / 默认工作区。
     *
     * 默认工作区**优先于一切**判据（DSH 自带，不给「管理」也不给「真删除」）；
     * 其余按受管判据分两组。保持 Host 给的顺序（它已经按最近使用排过序）。
     *
     * @param {Array<object>} list
     * @returns {{managed: Array<object>, unmanaged: Array<object>, defaults: Array<object>}}
     */
    function m8pPartitionProjects(list) {
      const rows = Array.isArray(list) ? list : []
      const managed = []
      const unmanaged = []
      const defaults = []
      for (const item of rows) {
        if (item?.isDefault === true) defaults.push(item)
        else if (m8pIsManaged(item)) managed.push(item)
        else unmanaged.push(item)
      }
      return { managed, unmanaged, defaults }
    }

    /** 一级页的「项目」左栏图标；宿主会把 `{ size, active }` 注入进来。 */
    function LimbsProjectsIcon(props) {
      const size = props !== null && props !== undefined && typeof props.size === 'number' ? props.size : 16
      // 选中态由宿主的 .panelRow.panelActive 负责，这里只画字形。
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true',
        style: { display: 'block', color: 'currentColor' },
      },
      h('path', {
        d: 'M2.5 4.5a1 1 0 0 1 1-1h3l1.2 1.4h4.8a1 1 0 0 1 1 1v6.6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z',
        fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2, 'stroke-linejoin': 'round',
      }))
    }

    /** 模块八的令牌引导路由（页面全局缺席时用它换令牌，见 Host 侧的注释）。 */
    const M8_BRIDGE_ROUTE = '/limbs/handoff-bridge'

    /** 模块八的 Host 接口信息（index 注入给了就有；没给返回 null，由 store 去换）。 */
    function m8Bridge() {
      try {
        const bridge = globalThis.__DSH_LIMBS_HANDOFF__
        if (bridge !== null && typeof bridge === 'object'
          && typeof bridge.token === 'string'
          && typeof bridge.configPath === 'string'
          && typeof bridge.projectPath === 'string') {
          // 第 3 段：index 注入可能来自旧 Host（没有 closeoutPath / sessionId），
          // 缺了补默认值，免得页面因为少一个字段就当整份桥接不可用。
          return {
            ...bridge,
            closeoutPath: typeof bridge.closeoutPath === 'string'
              ? bridge.closeoutPath
              : '/limbs/handoff-closeout',
            // 第 4 段：新建项目。旧 Host 没这条路由 —— 缺了就补默认名，
            // 真要调时 Host 侧会 404，界面照实报错，不会静默假成功。
            createPath: typeof bridge.createPath === 'string' ? bridge.createPath : '/limbs/handoff-create',
            sessionId: typeof bridge.sessionId === 'string' ? bridge.sessionId : '',
          }
        }
      } catch { /* 无 bridge */ }
      return null
    }

    /**
     * 「最近使用」的本地记录（§7.2 `lastUsedAt`）。
     *
     * 只记「打开过项目页」这个动作，存在 localStorage（插件状态，不进工程文件）。
     * 读坏了就当没有 —— 排序退化到工作区 `updatedAt`，不报错。
     */
    const M8_LAST_USED_KEY = 'dsh-limbs:last-used'

    function m8ReadLastUsed() {
      try {
        const raw = globalThis.localStorage?.getItem(M8_LAST_USED_KEY)
        if (typeof raw !== 'string' || raw === '') return {}
        const parsed = JSON.parse(raw)
        return parsed !== null && typeof parsed === 'object' ? parsed : {}
      } catch {
        return {}
      }
    }

    function m8WriteLastUsed(map) {
      try {
        globalThis.localStorage?.setItem(M8_LAST_USED_KEY, JSON.stringify(map))
      } catch { /* 隐私模式 / 配额满：只影响排序 */ }
    }

    /**
     * 模块八的数据仓库：列表 / 详情 / 保存 / 取正文。
     *
     * 单独导出（`__test`）以便离线测试注入假 bridge 与假 fetch；组件只读快照。
     */
    function createProjectsStore(options = {}) {
      const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null)
      const injected = options.bridge === undefined ? m8Bridge() : options.bridge
      const hasFetch = typeof fetchImpl === 'function'
      const lastUsedOf = typeof options.updatedAtOf === 'function' ? options.updatedAtOf : null
      let bridge = injected !== null && injected !== undefined ? injected : null
      // 页面自己挂在哪个会话（session 作用域的槽位会给 `props.sessionId`）。
      // 它只是**定位**：Host 会拿 live 会话列表验一遍，令牌仍只由「项目主喊口令」发。
      let sessionHint = typeof options.sessionId === 'string' ? options.sessionId : ''
      let lastUsed = options.lastUsed !== undefined && options.lastUsed !== null
        ? { ...options.lastUsed }
        : m8ReadLastUsed()

      let state = {
        phase: hasFetch ? 'idle' : 'offline',
        list: [],
        defaults: null,
        fallback: null,
        error: null,
        selected: null,
        detail: null,
        fileMap: null,
        fileView: null,
        devlogAll: null,
        closeoutPre: null,
        closeoutResult: null,
        closing: false,
        globalConfig: null,
        effectiveConfig: null,
        effectiveSources: null,
        globalLayer: null,
        savingGlobal: false,
        notice: null,
        saving: false,
        toast: null,
        loaded: false,
        // 列表请求在飞（防止工作区通知叠着读）。
        loading: false,
        // 「登记新工作区」选目录进行中（按钮防重复点击；不改按钮文案，避免闪）。
        opening: false,
        // 选完目录、等用户点「登记」的那一项：`{ path }` 或 null。
        pendingWorkspace: null,
        // 「取消管理 / 恢复管理」的确认层：`{ root, title, action }` 或 null。
        pendingManage: null,
        // 非受管卡「真删除」的确认层：`{ root, title, workspaceId }` 或 null。
        pendingDelete: null,
        // 真删除请求在飞（确认层按钮的 busy）。
        deleting: false,
        // 正在登记（确认层按钮的 busy）。
        registering: false,
        // 「新建项目」的确认层：`{ path, loading, ok, files, reason }` 或 null。
        pendingCreate: null,
        // 正在建（确认层按钮的 busy）。
        creating: false,
        lastUsed,
      }
      const listeners = new Set()
      const emit = () => {
        for (const listener of Array.from(listeners)) {
          try { listener() } catch (error) { console.error('[dsh-limbs] 项目监听器失败', error) }
        }
      }
      const setState = (patch) => { state = { ...state, ...patch }; emit() }

      /** 按 `lastUsedAt`（缺则工作区 `updatedAt`）排序；两个都没有就保持 Host 原序。 */
      const sorted = (list) => m8pSortProjects(list, lastUsed, lastUsedOf)

      // ── 工作区变化 → 自动重读列表（2026-12-01 项目主报的「删除后必须手动刷新」）──
      // `lastWorkspacePaths` 存的是上一次看到的路径集合（排序后拼串）。
      let lastWorkspacePaths = null
      // 通知里要调 `loadList`，而它定义在下面那个返回对象上；用一个可替换的引用
      // 避免「对象字面量还没构造完就被通知」（订阅可能在挂上的瞬间就触发一次）。
      let loadListRef = async () => {}

      /** 记一次「打开了这个项目」（§7.2 lastUsedAt）。 */
      const touch = (root) => {
        const key = String(root ?? '')
        if (key === '') return
        lastUsed = { ...lastUsed, [key]: Date.now() }
        m8WriteLastUsed(lastUsed)
      }

      /**
       * 向 Host 换一次桥接信息（令牌 + 两条路由名），并把它记成当前桥接。
       */
      async function fetchBridge() {
        if (!hasFetch) throw Object.assign(new Error(M8.noBridge), { code: 'offline' })
        // 顺手把「我挂在哪个会话」告诉 Host：它验一遍 live 列表，再决定回不回这个 id。
        const hinted = sessionHint !== ''
          ? M8_BRIDGE_ROUTE + '?session=' + encodeURIComponent(sessionHint)
          : M8_BRIDGE_ROUTE
        let response
        try {
          response = await fetchImpl(hinted, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
        } catch (cause) {
          throw Object.assign(new Error(
            `${M8.noBridge}（桥接请求失败：${cause instanceof Error ? cause.message : String(cause)}）`),
          { code: 'offline' })
        }
        let data = {}
        try { data = await response.json() } catch { data = {} }
        if (!response.ok || typeof data.token !== 'string'
          || typeof data.configPath !== 'string' || typeof data.projectPath !== 'string') {
          throw Object.assign(new Error(
            `${M8.noBridge}（桥接返回 HTTP ${response.status}${typeof data.code === 'string' ? ' / ' + data.code : ''}）`),
          { code: 'offline' })
        }
        bridge = {
          token: data.token,
          configPath: data.configPath,
          projectPath: data.projectPath,
          closeoutPath: typeof data.closeoutPath === 'string' ? data.closeoutPath : '/limbs/handoff-closeout',
          createPath: typeof data.createPath === 'string' ? data.createPath : '/limbs/handoff-create',
          // 收尾请求要带它：令牌按会话记账（见 closeoutPath 的注释）。
          sessionId: typeof data.sessionId === 'string' ? data.sessionId : '',
        }
        return bridge
      }

      async function ensureBridge() {
        // ⚠️ index 注入的那份桥接是 Host 启动时生成的**静态** payload，里面没有
        // `sessionId`（会话是页面级才知道的）。所以只要「我知道自己在哪个会话、
        // 而手上这份桥接没有 sessionId」，就必须问一次 `/limbs/handoff-bridge`
        // 把它换回带 session 的版本 —— 否则收尾请求永远不带 `?session=`，
        // 令牌按会话记账就永远对不上（2026-11-29 真机踩到：按钮一直「缺口令」）。
        if (bridge !== null) {
          const missingSession = sessionHint !== ''
            && (typeof bridge.sessionId !== 'string' || bridge.sessionId === '')
          if (!missingSession) return bridge
        }
        return fetchBridge()
      }

      /**
       * 发一次请求；**令牌失配时换一次令牌再重试一次**（只对 403 forbidden 动手）。
       */
      async function request(pathFor, init) {
        const send = async (target) => {
          const response = await fetchImpl(pathFor(target), {
            credentials: 'same-origin',
            ...init,
            headers: {
              'content-type': 'application/json',
              'x-limbs-token': target.token,
            },
          })
          let data = {}
          try { data = await response.json() } catch { data = {} }
          return { response, data }
        }

        let current = await ensureBridge()
        let attempt = await send(current)
        const failure = typeof attempt.data?.code === 'string' ? attempt.data.code : null
        if (attempt.response.ok === false && failure === 'forbidden') {
          const stale = current.token
          let renewed = null
          try { renewed = await fetchBridge() } catch { renewed = null }
          if (renewed !== null && renewed.token !== stale) {
            current = renewed
            attempt = await send(current)
          }
        }
        if (attempt.response.ok === false) {
          const code = typeof attempt.data?.code === 'string' ? attempt.data.code : 'request'
          // ⚠️ 404 且没有业务码 = **这条路由根本没注册**（Host 还是旧代码）。
          // 2026-12-01 真机就撞上：改了 `lib/host.js` 但没重启 DSH，
          // 新路由不存在，界面只显示「请求失败（request）」，看起来像路径问题。
          // 这种错必须直说「重启」，别让人去查目录。
          if (attempt.response.status === 404 && attempt.data?.code === undefined) {
            const missing = new Error(M8.routeMissing)
            missing.code = 'route-missing'
            missing.status = 404
            throw missing
          }
          const error = new Error(m8FailureText(code, attempt.data?.message))
          error.code = code
          error.status = attempt.response.status
          throw error
        }
        return attempt.data
      }

      const listPath = (target) => target.configPath
      const detailPath = (root) => (target) => target.projectPath + '?path=' + encodeURIComponent(root)
      const filePath = (root, relPath) => (target) => target.projectPath
        + '?path=' + encodeURIComponent(root) + '&file=' + encodeURIComponent(relPath)
      const allDevlogsPath = (root) => (target) => target.projectPath
        + '?path=' + encodeURIComponent(root) + '&devlogs=all'
      // 收尾接口要带 `?session=`：令牌是**按会话记账**的，不带就一律「缺口令」。
      // session 从桥接拿（Host 认过的那个），拿不到就不带 —— 此时按钮会显示缺口令，
      // **不会**因为页面想收尾就凭空多出一张令牌（D0-1 边界不变）。
      const closeoutPath = (root, title) => (target) => {
        const base = target.closeoutPath ?? '/limbs/handoff-closeout'
        const session = typeof target.sessionId === 'string' && target.sessionId !== ''
          ? '&session=' + encodeURIComponent(target.sessionId)
          : ''
        // 标题决定「预览清单里那个 devlog 文件名」。只在**用户已经填了标题**时带，
        // 否则 Host 会写死「待填标题」—— 那正是表单还没填时的正常形态。
        const wanted = typeof title === 'string' && title.trim() !== ''
          ? '&title=' + encodeURIComponent(title.trim())
          : ''
        return base + '?path=' + encodeURIComponent(root) + session + wanted
      }
      const globalPath = (target) => target.configPath + '?global=1'
      // 新建 / 初始化：预检（GET ?path=）与真写（POST）同一条路由。
      // `mode` 上 URL 只对 GET（预检）有意义 —— Host 的 POST 只认请求体，
      // 免得出现「预检按 seed 走、真建按 create 写全套」。
      const createPath = (root, mode) => (target) => {
        const base = target.createPath ?? '/limbs/handoff-create'
        const seed = mode === 'seed' ? '&mode=seed' : ''
        return base + '?path=' + encodeURIComponent(root) + seed
      }

      /** 把一次 PUT/GET 的响应合并进 list 里对应那一项（保持顺序）。 */
      const mergeListItem = (data) => {
        const root = typeof data?.path === 'string' ? data.path : null
        if (root === null) return state.list
        return state.list.map((item) => (item.root === root
          ? { ...item, config: data.config ?? item.config, configExists: data.configExists ?? item.configExists }
          : item))
      }

      const store = {
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
        getSnapshot() { return state },
        get canBridge() { return bridge !== null },
        /**
         * 挂到官方工作区状态源上，**工作区增减时自动重读列表**。
         *
         * 这就是「删除工作区后项目页不刷新」的修法：不再只靠进页面读一次，
         * 而是跟官方那条 `workspace/follow` 订阅走。幂等 —— 重复调只保留一个。
         *
         * 判据用**路径集合**而不是数量：换掉一个、增删同时发生也能认出来。
         *
         * @param {{subscribe: Function, getSnapshot: Function}|null} source
         * @returns {() => void} 取消订阅
         */
        watchWorkspaces(source) {
          if (source === null || source === undefined) return () => {}
          const pathsOf = () => {
            let snapshot
            try { snapshot = source.getSnapshot() } catch { return null }
            const items = Array.isArray(snapshot?.items) ? snapshot.items : []
            return items
              .map((item) => String(item?.path ?? ''))
              .filter((path) => path !== '')
              .sort()
              .join('\n')
          }
          // 先记下当下的集合：第一次通知拿它比，避免「刚挂上就白读一次」。
          lastWorkspacePaths = pathsOf()
          const stop = source.subscribe(() => {
            const next = pathsOf()
            if (next === null || next === lastWorkspacePaths) return
            lastWorkspacePaths = next
            // 正在读就不叠加：下一个通知会再来一次。
            if (state.loading === true) return
            void loadListRef()
          })
          return typeof stop === 'function' ? stop : () => {}
        },
        /**
         * 告诉 store「本页挂在哪个会话」。
         *
         * 换来的是：桥接会带 `?session=` 让 Host 验一遍、收尾请求能带上 session。
         * **换不来令牌** —— 没有口令的会话照样是「缺口令」，这条边界在 Host 那边守。
         */
        setSessionHint(id) {
          const next = typeof id === 'string' ? id : ''
          if (next === sessionHint) return
          sessionHint = next
          // 之前换到的那份桥接里可能带着旧 session，清掉让它重新问一次。
          if (bridge !== null) bridge = null
        },
        async loadList() {
          if (!hasFetch) { setState({ phase: 'offline' }); return state }
          if (state.loading === true) return state
          setState({ loading: true, phase: state.loaded ? 'ready' : 'loading', error: null })
          try {
            const data = await request(listPath, { method: 'GET' })
            const nextList = sorted(Array.isArray(data.projects) ? data.projects : [])
            // 工作区被删掉时，如果当前正停在被删项目的二级页，退回一级页 ——
            // 否则会停在「一个已经不存在的项目」上，点什么都报路径错。
            const vanished = state.selected !== null
              && !nextList.some((item) => item.root === state.selected)
            setState({
              phase: 'ready',
              loading: false,
              list: nextList,
              ...(vanished
                ? { selected: null, detail: null, fileMap: null, fileView: null, devlogAll: null }
                : {}),
              defaults: data.defaults ?? null,
              fallback: data.fallback ?? null,
              error: null,
              loaded: true,
            })
          } catch (error) {
            setState({
              loading: false,
              phase: 'error',
              error: error instanceof Error ? error.message : String(error),
              loaded: true,
            })
          }
          return state
        },
        async openProject(root) {
          touch(root)
          setState({
            selected: root, detail: null, fileMap: null, fileView: null, devlogAll: null,
            notice: null, phase: 'loading', error: null, lastUsed,
          })
          try {
            const data = await request(detailPath(root), { method: 'GET' })
            setState({
              phase: 'ready',
              selected: root,
              detail: data.detail ?? null,
              fileMap: data.fileMap ?? null,
              defaults: data.defaults ?? state.defaults,
              detailConfig: data.config ?? null,
              detailSources: data.configSources ?? {},
              detailWarnings: data.configWarnings ?? [],
              // C 段：三层合并后的生效值与逐项来源（代码默认 / 全局 / 项目覆盖）。
              effectiveConfig: data.effective?.effective ?? null,
              effectiveSources: data.effective?.sources ?? null,
              globalLayer: data.effective ?? data.global ?? null,
              list: mergeListItem(data),
              error: null,
            })
            // 收尾预检（只读）：有没有口令、会写哪几个文件。拿不到不影响页面，
            // 只是两个收尾按钮保持置灰并显示原因。
            void store.preflightCloseout(root)
          } catch (error) {
            setState({ phase: 'error', selected: root, error: error instanceof Error ? error.message : String(error) })
          }
          return state
        },
        /**
         * 「登记新工作区」：选目录 → **确认** → 登记 → 刷新列表。
         *
         * 全程**不写任何文件**：`directoryPicker.pick` 只选路径，`workspace.create`
         * 是 Host 侧登记（已登记就 `created: false`）—— 所以它不需要收尾令牌，
         * 也不受「只写 `.dsh/handoff.yaml`」那条红线约束（那条管的是写账本）。
         *
         * 三种结果都写进 `notice`，且**取消不算错误**（不弹红字）。
         *
         * @param {object} ctx Host 的 Client ctx（取 `remote.directoryPicker` / `remote.workspace`）
         */
        /**
         * 「登记新工作区」第一步：弹选择器，把选中的路径**放进确认态**，不登记。
         *
         * ⚠️ 为什么要有确认态（2026-12-01 真机）：原来选完目录就直接 `workspace.create`，
         * 项目主的原话是「我没点加入就自动加入了」—— 一次点击干了两件事，而且不可撤。
         * 登记是一次绑定写入，必须让人看清楚「要登记哪个目录」再点确认。
         *
         * 只读：`directoryPicker.pick` 只选路径，不建目录、不登记。
         *
         * @param {object} ctx Host 的 Client ctx
         */
        async openExisting(ctx) {
          if (state.opening === true) return state
          setState({ opening: true, notice: null, pendingWorkspace: null })
          const ability = m8OpenExistingAbility(ctx)
          if (!ability.ok) {
            setState({ opening: false, notice: { kind: 'error', text: ability.reason } })
            return state
          }
          const picked = await m8PickDirectory(ctx)
          if (!picked.ok) {
            setState({ opening: false, notice: { kind: 'error', text: String(picked.reason ?? M8.pickFailed) } })
            return state
          }
          if (typeof picked.path !== 'string' || picked.path === '') {
            // 用户取消了：不是错误，把状态还回去就行。
            setState({ opening: false })
            return state
          }
          // 只为确认层服务：不登记、不写盘，等用户点「登记」。
          setState({ opening: false, pendingWorkspace: { path: picked.path } })
          return state
        },
        /** 确认层：放弃这次登记（等价于「我选错了」）。 */
        cancelPendingWorkspace() { setState({ pendingWorkspace: null }) },
        /**
         * 「登记新工作区」第二步：用户点了确认才登记，然后重读列表。
         *
         * 上下文从 `pendingWorkspace` 取（不信任调用方传的路径）；没有待确认项就直接返回，
         * 免得「同一个登记被执行两次」。
         *
         * @param {object} ctx
         */
        async confirmPendingWorkspace(ctx) {
          const pending = state.pendingWorkspace
          const path = typeof pending?.path === 'string' ? pending.path : ''
          if (path === '' || state.registering === true) return state
          setState({ registering: true, notice: null })
          const registered = await m8RegisterWorkspace(ctx, path)
          if (!registered.ok) {
            setState({
              registering: false,
              notice: { kind: 'error', text: String(registered.reason ?? M8.registerFailed) },
            })
            return state
          }
          setState({
            registering: false,
            pendingWorkspace: null,
            notice: {
              kind: 'ok',
              text: registered.created === true
                ? `${M8.openExistingDone}：${registered.path}`
                : `这个目录已经是工作区了：${registered.path}`,
            },
          })
          await store.loadList()
          return state
        },
        /**
         * 过程层全量清单（第 2 段）：只列文件名 + `stat`，正文点了才拉。
         *
         * 结果放在 `devlogAll`，页面用它在预览层里滚动展示；失败也落进快照
         * （`devlogAll.files=[]` + 可读原因），不弹全局红字。
         */
        async loadAllDevlogs(root) {
          setState({ devlogAll: { loading: true, files: [], total: 0, dir: 'Docs/devlog' } })
          try {
            const data = await request(allDevlogsPath(root), { method: 'GET' })
            const listed = data.devlogList ?? {}
            setState({
              devlogAll: {
                loading: false,
                dir: typeof listed.dir === 'string' ? listed.dir : 'Docs/devlog',
                total: Number(listed.total) || 0,
                files: Array.isArray(listed.files) ? listed.files : [],
              },
            })
          } catch (error) {
            setState({
              devlogAll: {
                loading: false,
                dir: 'Docs/devlog',
                total: 0,
                files: [],
                reason: error instanceof Error ? error.message : String(error),
              },
            })
          }
          return state
        },
        closeAllDevlogs() { setState({ devlogAll: null }) },
        /**
         * 「新建项目 / 初始化」第一步：预检目标目录能不能建，把**会写哪几个文件**摊给确认层。
         *
         * 只读：GET 预检不写盘。真写在 `createProjectNow()`。
         *
         * `mode`（Q12 三个按钮共用这一条）：
         *   · `create` —— 补缺不覆盖，写全套或勾选的那几个；
         *   · `seed` —— 账表为空时补第一行账（纯追加）。
         *
         * `via` 只决定**确认层长什么样**（`new` 新建 / `init` 一键初始化 /
         * `pick` 手动勾选 / `seed` 补账行），不进请求，也不影响写盘语义。
         *
         * @param {string} root 目标绝对路径
         * @param {{mode?: string, via?: string}} [options]
         */
        async preflightCreate(root, options = {}) {
          const mode = options.mode === 'seed' ? 'seed' : 'create'
          // 没给就按 mode 猜：seed 一定是补账行，create 默认是「新建项目」。
          const via = typeof options.via === 'string' && options.via !== ''
            ? options.via
            : (mode === 'seed' ? 'seed' : 'new')
          setState({
            pendingCreate: {
              path: String(root ?? ''), mode, via, loading: true, ok: false, files: [], reason: '',
            },
          })
          try {
            const data = await request(createPath(root, mode), { method: 'GET' })
            setState({
              pendingCreate: {
                path: String(data.root ?? root ?? ''),
                mode,
                via,
                loading: false,
                ok: data.ok === true,
                files: Array.isArray(data.files) ? data.files : [],
                // 已存在会被跳过的（不覆盖）与目录里原本就有的无关内容，都要摊开。
                skipped: Array.isArray(data.skipped) ? data.skipped : [],
                // 「手动选择文件」的勾选清单：模板里**有**的那几个（Host 给）。
                selectable: Array.isArray(data.selectable) ? data.selectable : [],
                partial: data.partial === true,
                foreign: Number(data.foreign) || 0,
                checkNote: typeof data.checkNote === 'string' ? data.checkNote : '',
                reason: '',
              },
            })
          } catch (error) {
            setState({
              pendingCreate: {
                path: String(root ?? ''),
                mode,
                via,
                loading: false,
                ok: false,
                files: [],
                reason: error instanceof Error ? error.message : String(error),
              },
            })
          }
          return state
        },
        /** 关掉「新建项目」的确认层（不建）。 */
        cancelCreate() { setState({ pendingCreate: null }) },
        /**
         * 「新建项目 / 初始化」第二步：用户确认后才真写，写成功后重读列表并打开新项目。
         *
         * ⚠️ 三个按钮共用这一条，但**后果不同**：
         *   · `create`（一级页新建 / 非受管一键初始化）→ 建完要登记成工作区；
         *   · `seed`（账表空态拷模板初始化）→ 项目**早就在列表里**，只补一行账，
         *     不登记、不跳页，原地刷新二级页。
         *
         * @param {object} ctx
         * @param {{files?: string[]}} [options] 「手动选择文件」勾中的子集
         */
        async createProjectNow(ctx, options = {}) {
          const pending = state.pendingCreate
          const root = typeof pending?.path === 'string' ? pending.path : ''
          if (root === '' || pending?.ok !== true || state.creating === true) return state
          const mode = pending.mode === 'seed' ? 'seed' : 'create'
          const files = mode === 'create' && Array.isArray(options.files)
            ? options.files
            : undefined
          setState({ creating: true, notice: null })
          try {
            const data = await request(createPath(root, mode), {
              method: 'POST',
              body: JSON.stringify(files === undefined ? { path: root, mode } : { path: root, mode, files }),
            })
            if (data.created !== true) {
              setState({
                creating: false,
                notice: {
                  kind: 'error',
                  text: String(data.reason ?? '新建项目被拒绝'),
                },
                // 确认层留着：可以换个目录重试，或取消。
              })
              return state
            }
            setState({
              creating: false,
              pendingCreate: null,
              notice: {
                kind: 'ok',
                text: `${mode === 'seed' ? M8.seedDone : M8.createDone}：${data.root}`
                  + `${typeof data.checkNote === 'string' ? '（' + data.checkNote + '）' : ''}`,
              },
            })
            if (mode === 'seed') {
              // 账表空态：项目已在列表里，只把这一页重读一遍（账表就有第一行了）。
              // ⚠️ notice 必须在 openProject **之后**再写一次：它内部会清 notice
              // （换页时不该留着上一页的提示），先写会被它抹掉 —— 实测踩到。
              const seededNotice = {
                kind: 'ok',
                text: `${M8.seedDone}：${data.root}`
                  + `${typeof data.checkNote === 'string' ? '（' + data.checkNote + '）' : ''}`,
              }
              await store.openProject(root)
              setState({ notice: seededNotice })
              return state
            }
            // ⚠️ 建完必须**登记成工作区**，否则列表里根本不会出现它
            // （项目列表的数据源就是工作区登记，不是磁盘扫描）。
            const registered = await m8RegisterWorkspace(ctx, String(data.root ?? ''))
            if (!registered.ok) {
              setState({
                notice: {
                  kind: 'error',
                  text: `${M8.createDone}：${data.root}，但${M8.registerFailed}`
                    + `（${String(registered.reason ?? '')}）—— 用「登记新工作区」补一次。`,
                },
              })
              await store.loadList()
              return state
            }
            // 「一键管理」走同一套初始化确认层；补完文件要把「取消管理」标记也清掉，
            // 否则文件齐了却仍显示在非受管区（2026-12-08 分区上线后的口径）。
            if (mode === 'create' && pending.via === 'init') {
              const wasIgnored = state.list.some((item) => item.root === data.root && item.ignored === true)
              if (wasIgnored) await store.setManagedValue(String(data.root ?? ''), true)
            }
            await store.loadList()
            // 建完直接进这个项目的二级页 —— 空壳项目第一眼该看到的是它自己。
            if (typeof data.root === 'string' && data.root !== '') await store.openProject(data.root)
          } catch (error) {
            setState({
              creating: false,
              notice: {
                kind: 'error',
                text: `${M8.createFailed}：${error instanceof Error ? error.message : String(error)}`,
              },
            })
          }
          return state
        },
        /**
         * 「新建项目」第一步：**选目标目录** → 预检 → 把「会写哪几个文件」摊给确认层。
         *
         * 选目录复用同一个官方选择器（它自带「新建文件夹」）；选完**不写任何东西**，
         * 只做只读预检。真写在 `createProjectNow()`。
         *
         * @param {object} ctx
         */
        async beginCreate(ctx) {
          if (state.opening === true || state.creating === true) return state
          setState({ opening: true, notice: null, pendingCreate: null })
          if (m8OpenExistingAbility(ctx).ok !== true) {
            // 选择器或登记接口缺席 —— 新建同样走不了（要选目录）。
            setState({ opening: false, notice: { kind: 'error', text: M8.noPicker } })
            return state
          }
          const picked = await m8PickDirectory(ctx)
          if (!picked.ok) {
            setState({ opening: false, notice: { kind: 'error', text: String(picked.reason ?? M8.pickFailed) } })
            return state
          }
          if (typeof picked.path !== 'string' || picked.path === '') {
            setState({ opening: false })
            return state
          }
          setState({ opening: false })
          return store.preflightCreate(picked.path)
        },
        /**
         * 空态 ②（账表为空）的「拷模板初始化」：在**已知的 root** 上补第一行账。
         *
         * 为什么要单开一条而不是复用 `beginCreate`：`beginCreate` 要弹系统目录
         * 选择器（它是「新建一个项目」），而这里项目**已经在眼前**了，再让人选一遍
         * 目录既多余又容易选错。
         *
         * 走 `mode: 'seed'`：只往账表里补一行账，别的文件一个不碰；
         * 已经有账行时 Host 会拒（`ledger-exists`），那就说明这按钮本不该出现。
         *
         * @param {string} root
         */
        async preflightSeed(root) {
          if (state.opening === true || state.creating === true) return state
          if (typeof root !== 'string' || root === '') return state
          return store.preflightCreate(root, { mode: 'seed', via: 'seed' })
        },
        /**
         * 空态 ③（非受管）的「一键初始化」：在**已知的 root** 上补齐模板骨架。
         *
         * 与一级页「新建项目」走同一条 `create` 通道（补缺不覆盖），区别只有：
         * 不弹目录选择器、不登记工作区（它早在列表里）。
         *
         * @param {string} root
         */
        async preflightInit(root) {
          if (state.opening === true || state.creating === true) return state
          if (typeof root !== 'string' || root === '') return state
          return store.preflightCreate(root, { mode: 'create', via: 'init' })
        },
        /**
         * 保存项目显示名（插件登记簿，不碰项目文件、不改工作区标题）。
         *
         * 只有受管项目的卡片会渲染这个输入框；Host 侧不额外拒绝非受管
         * （接口本身窄，写的是登记簿，不是项目）。
         */
        async saveProjectName(root, name) {
          const path = String(root ?? '')
          if (path === '') return state
          try {
            const data = await request(
              (target) => target.configPath + '?project=name',
              { method: 'PUT', body: JSON.stringify({ path, name: String(name ?? '') }) },
            )
            const displayName = typeof data?.displayName === 'string' ? data.displayName : null
            setState({
              list: state.list.map((item) => (item.root === path ? { ...item, displayName } : item)),
              notice: { kind: 'ok', text: M8.nameSaved },
            })
          } catch (error) {
            setState({
              notice: {
                kind: 'error',
                text: `${M8.nameFailed}：${m8FailureText(error?.code, error instanceof Error ? error.message : String(error))}`,
              },
            })
          }
          return state
        },
        /** 受管卡「取消管理」：先开确认层（只在本插件降级，文件不删）。 */
        requestUnmanage(item) {
          setState({
            pendingManage: {
              root: String(item?.root ?? ''),
              title: String(item?.title ?? item?.root ?? ''),
              action: 'unmanage',
            },
          })
        },
        /**
         * 非受管卡「管理」：文件已在 → 确认恢复标记；还没文件 → 走「一键初始化」确认层。
         *
         * 为什么分两路：`取消管理` 只是标记，项目文件没删；再点「管理」不该重新
         * 写一遍模板（确认层会显示「全部已跳过」，反而让人以为要动文件）。
         */
        requestManage(item) {
          const root = String(item?.root ?? '')
          if (root === '') return
          if (item?.hasProgress === true || item?.configExists === true) {
            setState({
              pendingManage: {
                root,
                title: String(item?.title ?? item?.root ?? ''),
                action: 'manage',
              },
            })
          } else {
            void store.preflightInit(root)
          }
        },
        cancelPendingManage() { setState({ pendingManage: null }) },
        /** 确认「取消管理 / 恢复管理」：只写插件登记簿。 */
        async confirmManage(ctx) {
          const pending = state.pendingManage
          const root = typeof pending?.root === 'string' ? pending.root : ''
          if (root === '') return state
          const managed = pending.action !== 'unmanage'
          await store.setManagedValue(root, managed)
          setState({ pendingManage: null })
          return state
        },
        /**
         * 写「管理」标记：`false` = 取消管理（落到非受管区），`true` = 恢复。
         *
         * 只写 `<DSH_HOME>/dsh-limbs/project-registry.json`，项目文件一个不碰。
         */
        async setManagedValue(root, managed) {
          const path = String(root ?? '')
          if (path === '') return state
          try {
            const data = await request(
              (target) => target.configPath + '?project=manage',
              { method: 'PUT', body: JSON.stringify({ path, managed: managed === true }) },
            )
            setState({
              list: state.list.map((item) => (item.root === path
                ? { ...item, ignored: data?.managed !== true }
                : item)),
              notice: {
                kind: 'ok',
                text: data?.managed === true ? M8.manageDone : M8.unmanageDone,
              },
            })
          } catch (error) {
            setState({
              notice: {
                kind: 'error',
                text: m8FailureText(error?.code, error instanceof Error ? error.message : String(error)),
              },
            })
          }
          return state
        },
        /** 非受管卡「真删除」：先开确认层（只移除工作区登记，不删目录 / 文件 / 会话）。 */
        requestDelete(item) {
          const id = typeof item?.workspaceId === 'string' ? item.workspaceId : ''
          if (id === '') return
          setState({
            pendingDelete: {
              root: String(item?.root ?? ''),
              title: String(item?.title ?? item?.root ?? ''),
              workspaceId: id,
            },
          })
        },
        cancelPendingDelete() { setState({ pendingDelete: null }) },
        /**
         * 确认真删除：走官方 Remote 的 `workspace.delete`。
         *
         * ⚠️ 它只删「工作区登记」，不删目录 / 文件 / 会话（Workspace registry 的既有语义）。
         * 这里不走 Host 路由，因为这是 DSH 自己的工作区登记接口，客户端本来就有。
         */
        async confirmDelete(ctx) {
          const pending = state.pendingDelete
          const workspaceId = typeof pending?.workspaceId === 'string' ? pending.workspaceId : ''
          if (workspaceId === '' || state.deleting === true) return state
          const remote = limbsRemoteNamespace(ctx, 'workspace', 'delete')
          if (remote === null) {
            setState({ notice: { kind: 'error', text: M8.noWorkspaceApi } })
            return state
          }
          setState({ deleting: true, notice: null })
          try {
            const result = await remote.delete({ workspaceId })
            if (result === null || result === undefined || result.ok !== true) {
              throw new Error(result?.error?.message ?? 'Host 没有接受这次删除')
            }
            setState({
              deleting: false,
              pendingDelete: null,
              notice: { kind: 'ok', text: M8.deleteDone },
            })
            await store.loadList()
          } catch (error) {
            setState({
              deleting: false,
              notice: {
                kind: 'error',
                text: `真删除失败：${error instanceof Error ? error.message : String(error)}`,
              },
            })
          }
          return state
        },
        /**
         * 空态 ③ 的「手动选择文件」：同一次预检，但确认层换成**勾选清单**。
         *
         * 预检结果与「一键初始化」完全一样（同一份模板、同一份补缺判据），
         * 差别只在界面让人自己挑 —— 所以这里不需要第二条 Host 路由。
         *
         * @param {string} root
         */
        async preflightPickFiles(root) {
          if (state.opening === true || state.creating === true) return state
          if (typeof root !== 'string' || root === '') return state
          return store.preflightCreate(root, { mode: 'create', via: 'pick' })
        },
        /**
         * 收尾预检：能不能收、会写哪几个文件、有没有可用口令。
         *
         * **只读** —— 只读令牌文件与目录列表，不写任何东西。界面拿它决定两个
         * 按钮点不点得亮、确认清单里写什么。
         *
         * `title` 决定预览清单里那个 devlog 文件名。用户填完标题点「收尾并提交」时
         * 应当带上它，否则清单会显示「待填标题.md」—— 那是个假文件名
         * （2026-12-05 审计修）。
         *
         * @param {string} root
         * @param {{title?: string}} [options]
         */
        async preflightCloseout(root, options = {}) {
          const title = typeof options.title === 'string' ? options.title : ''
          try {
            const data = await request(closeoutPath(root, title), { method: 'GET' })
            setState({ closeoutPre: data })
          } catch (error) {
            setState({
              closeoutPre: {
                ok: false,
                code: error?.code ?? 'request',
                reason: error instanceof Error ? error.message : String(error),
              },
            })
          }
          return state
        },
        /**
         * 执行收尾（真写；`commit:true` 时再 git add + commit）。
         *
         * 走 Host 的 `/limbs/handoff-closeout`，那边调的是模块七的 `commitHandoff`
         * —— 四道闸一步不少。这里**不**复制任何闸门逻辑。
         */
        async closeout(root, entry, options = {}) {
          setState({ closing: true, closeoutResult: null, notice: null })
          try {
            const data = await request(closeoutPath(root), {
              method: 'POST',
              body: JSON.stringify({
                path: root,
                entry,
                commit: options.commit === true,
                message: options.message,
              }),
            })
            const wrote = data.wrote === true
            setState({
              closing: false,
              closeoutResult: data,
              notice: wrote
                ? (data.committed === true
                  ? { kind: 'ok', text: `已收尾并提交：${data.id ?? ''} ${data.commitHash ?? ''}`.trim() }
                  : { kind: 'ok', text: `已收尾：${data.id ?? ''}`.trim() })
                : { kind: 'error', text: String(data.reason ?? '收尾被拒绝') },
            })
            // 落盘后重读一次，页面上的账表 / devlog 立刻是新的。
            if (wrote) await store.openProject(root)
          } catch (error) {
            setState({
              closing: false,
              notice: { kind: 'error', text: error instanceof Error ? error.message : String(error) },
            })
          }
          return state
        },
        /** C 段：全局默认层（`<DSH_HOME>/dsh-limbs/defaults.yaml`）。 */
        async loadGlobal() {
          try {
            const data = await request(globalPath, { method: 'GET' })
            setState({ globalConfig: data })
          } catch (error) {
            setState({
              globalConfig: {
                ok: false,
                reason: error instanceof Error ? error.message : String(error),
              },
            })
          }
          return state
        },
        async saveGlobal(patch) {
          setState({ savingGlobal: true, toast: null })
          try {
            const data = await request(globalPath, {
              method: 'PUT',
              body: JSON.stringify({ config: patch }),
            })
            setState({
              savingGlobal: false,
              globalConfig: data,
              toast: { kind: 'ok', text: M8.globalSaved },
            })
            return state
          } catch (error) {
            setState({
              savingGlobal: false,
              toast: {
                kind: 'error',
                text: `${M8.saveFailed}：${error instanceof Error ? error.message : String(error)}`,
              },
            })
            return state
          }
        },
        backToList() {
          setState({
            selected: null, detail: null, fileMap: null, fileView: null, devlogAll: null,
            notice: null, phase: 'ready', error: null,
          })
        },
        async saveConfig(root, patch) {
          setState({ saving: true, toast: null })
          try {
            const data = await request(listPath, {
              method: 'PUT',
              body: JSON.stringify({ path: root, config: patch }),
            })
            // ⚠️ 二级页渲染读的是 `effectiveConfig ?? detailConfig`（见
            // `LimbsProjectDetailPage` 里 `config` 的那一行）。`effectiveConfig` 在
            // `openProject` 时就已经是**非 null**，所以 `??` 永远取它 —— 只更新
            // `detailConfig` 的话界面一动不动，用户点开关 → 提示「已保存」→ 开关弹回去。
            // 2026-12-05 审计实测：保存 write:true 后 `effectiveConfig.write` 仍是 false。
            //
            // 修法：把这次保存的键按 Host 回的 sources 重算进 effective，
            // 让「生效值 + 逐项来源」与刚写下去的一致。Host 的 PUT 响应**不带**
            // `effective`（那是 GET 才有的三层合并结果），所以在客户端本地合并。
            const savedSources = data.sources !== null && typeof data.sources === 'object'
              ? data.sources
              : null
            const patchKeys = Object.keys(patch ?? {})
            const nextEffective = state.effectiveConfig !== null
              && state.effectiveConfig !== undefined
              && data.config !== null
              && data.config !== undefined
              ? {
                ...state.effectiveConfig,
                ...Object.fromEntries(patchKeys
                  .filter((key) => key in data.config)
                  .map((key) => [key, data.config[key]])),
              }
              : state.effectiveConfig
            const nextEffectiveSources = state.effectiveSources !== null
              && state.effectiveSources !== undefined
              && savedSources !== null
              ? {
                ...state.effectiveSources,
                ...Object.fromEntries(patchKeys
                  .filter((key) => typeof savedSources[key] === 'string')
                  .map((key) => [key, savedSources[key]])),
              }
              : state.effectiveSources
            setState({
              saving: false,
              list: mergeListItem(data),
              config: data.config ?? state.config,
              detailConfig: data.config ?? state.detailConfig,
              detailSources: data.sources ?? state.detailSources,
              detailWarnings: data.warnings ?? [],
              effectiveConfig: nextEffective,
              effectiveSources: nextEffectiveSources,
              toast: { kind: 'ok', text: M8.saved },
            })
            return state
          } catch (error) {
            setState({
              saving: false,
              toast: {
                kind: 'error',
                text: `${M8.saveFailed}：${error instanceof Error ? error.message : String(error)}`,
              },
            })
            return state
          }
        },
        /**
         * 读一份文件地图里的文件正文（**只读**）。
         *
         * 失败也落进快照（`fileView.found=false` + 可读原因），页面照常显示那一行
         * —— 不弹全局错误，免得点一份文件就把整页变成红字。
         */
        async openFile(root, relPath) {
          setState({ fileView: { found: false, path: relPath, name: relPath, loading: true, reason: '' } })
          try {
            const data = await request(filePath(root, relPath), { method: 'GET' })
            setState({ fileView: { loading: false, ...(data.file ?? { found: false, path: relPath }) } })
          } catch (error) {
            setState({
              fileView: {
                found: false,
                loading: false,
                path: relPath,
                name: relPath,
                reason: error instanceof Error ? error.message : String(error),
              },
            })
          }
          return state
        },
        closeFile() { setState({ fileView: null }) },
        /** 面板内的小提示（打开失败之类），不污染配置区的 toast。 */
        notice(text, kind = 'error') { setState({ notice: text === null ? null : { kind, text } }) },
        dismissToast() { setState({ toast: null }) },
        /** 测试与「重新读取」用：返回当前排序后的列表（不写状态）。 */
        sortedList() { return sorted(state.list) },
      }
      // 订阅回调要能调 `loadList`，但对象字面量里没法自引用 —— 在这里补上。
      loadListRef = async () => { await store.loadList() }
      return store
    }

    // ── [看] 与「打开」用到的两个小工具 ────────────────────────────────

    /**
     * 取客户端 Remote 的 `session` 命名空间（官方 Session 通道）。
     *
     * 「在系统里打开」走的就是它的 `openWorkspacePath`：Host 侧先经合成文件系统校验
     * 路径，再交给桌面的默认程序。插件**不自己起进程**、也不拿绝对路径去猜。
     * 每次现取：注册时取一次会把 undefined 钉死（2026-11-27 的坑）。
     */
    function limbsRemoteSession(ctx) {
      if (ctx === undefined || ctx === null) return null
      const usable = (candidate) => candidate !== null && candidate !== undefined
        && typeof candidate.openWorkspacePath === 'function'
      // 生成命名空间是挂在 Context 上的属性（`ctx.remote.<namespace>`），
      // 不是 Cordis Service —— 所以先按属性读，再退回 `ctx.get`。
      try {
        const remote = ctx.remote
        if (remote !== null && remote !== undefined && usable(remote.session)) return remote.session
      } catch { /* 命名空间还没生成 */ }
      if (typeof ctx.get !== 'function') return null
      try {
        const direct = ctx.get('remote.session')
        if (usable(direct)) return direct
      } catch { /* 服务不在或未就绪 */ }
      try {
        const remote = ctx.get('remote')
        if (remote !== null && remote !== undefined && usable(remote.session)) return remote.session
      } catch { /* 同上 */ }
      return null
    }

    /**
     * 取官方 Remote 的某个命名空间（`ctx.remote.<name>`）。
     *
     * 生成命名空间是挂在 Context 上的属性，**不是 Cordis Service** —— 所以先按属性读，
     * 再退回 `ctx.get('remote.<name>')`。每次现取：注册时取一次会把 undefined 钉死
     * （与 `limbsRemoteSession` 同一个坑，2026-11-27 踩过）。
     *
     * @param {object} ctx
     * @param {string} name 命名空间名（`session` / `directoryPicker` / `workspace`）
     * @param {string} method 用它判定「这个宿主有没有这个能力」
     * @returns {object|null}
     */
    function limbsRemoteNamespace(ctx, name, method) {
      if (ctx === undefined || ctx === null) return null
      const usable = (candidate) => candidate !== null && candidate !== undefined
        && typeof candidate[method] === 'function'
      try {
        const remote = ctx.remote
        if (remote !== null && remote !== undefined && usable(remote[name])) return remote[name]
      } catch { /* 命名空间还没生成 */ }
      if (typeof ctx.get !== 'function') return null
      try {
        const direct = ctx.get('remote.' + name)
        if (usable(direct)) return direct
      } catch { /* 服务不在或未就绪 */ }
      try {
        const remote = ctx.get('remote')
        if (remote !== null && remote !== undefined && usable(remote[name])) return remote[name]
      } catch { /* 同上 */ }
      return null
    }

    /**
     * 这个路径是不是已经在项目列表里（确认层用它换一句话，但仍要人点确认）。
     *
     * 判据与 Host 侧 `resolveProjectPath` 的 `samePath` 同一口径：尾部分隔符 /
     * 大小写不构成差异（Windows）。
     *
     * @param {Array} list 项目列表
     * @param {string} path 选中的绝对路径
     * @returns {boolean}
     */
    function m8WorkspaceListed(list, path) {
      const norm = (value) => String(value ?? '').replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()
      const target = norm(path)
      if (target === '') return false
      return (Array.isArray(list) ? list : []).some((item) => norm(item?.root) === target)
    }

    /**
     * 「登记新工作区」的**能力探测**：这个宿主能不能选目录 + 登记工作区。
     *
     * 纯探测，不弹窗、不写任何东西 —— 界面拿它决定按钮亮不亮、悬停写什么原因。
     * 两条能力缺一条都算不可用，且**分开说清缺哪条**（不许只灰不说）。
     *
     * @param {object} ctx
     * @returns {{ok: true} | {ok: false, code: string, reason: string}}
     */
    function m8OpenExistingAbility(ctx) {
      if (limbsRemoteNamespace(ctx, 'directoryPicker', 'pick') === null) {
        return { ok: false, code: 'no-picker', reason: M8.noPicker }
      }
      if (limbsRemoteNamespace(ctx, 'workspace', 'create') === null) {
        return { ok: false, code: 'no-workspace-api', reason: M8.noWorkspaceApi }
      }
      return { ok: true }
    }

    /**
     * 弹系统目录选择器。**只读**：不建目录、不登记，纯选路径。
     *
     * 三种结果分开报，别揉成一个「失败」：
     *   `{ ok: true, path: null }`  用户取消（不是错误，界面不该红字）
     *   `{ ok: true, path: '…' }`   选到了
     *   `{ ok: false, reason }`     宿主没能力 / 选择器自己报错
     *
     * @param {object} ctx
     * @returns {Promise<{ok: boolean, path?: string|null, reason?: string}>}
     */
    async function m8PickDirectory(ctx) {
      const picker = limbsRemoteNamespace(ctx, 'directoryPicker', 'pick')
      if (picker === null) return { ok: false, reason: M8.noPicker }
      try {
        // 不传 signal：这里没有「取消上一次」的语义，浏览器侧的取消由用户点系统窗口完成。
        const result = await picker.pick()
        if (result === null || result === undefined) return { ok: false, reason: M8.noPicker }
        if (result.ok !== true) {
          const failure = result.error
          const code = failure !== null && failure !== undefined && typeof failure.code === 'string'
            ? failure.code
            : 'unknown'
          // 用户按 Esc / 关窗口：Host 回 `gateway/cancelled`，这不算失败。
          if (code === 'gateway/cancelled') return { ok: true, path: null }
          return {
            ok: false,
            reason: `${M8.pickFailed}：${failure !== null && failure !== undefined
              && typeof failure.message === 'string' ? failure.message : code}`,
          }
        }
        const path = result.value
        if (typeof path !== 'string' || path === '') return { ok: true, path: null }
        return { ok: true, path }
      } catch (error) {
        return {
          ok: false,
          reason: `${M8.pickFailed}：${error instanceof Error ? error.message : String(error)}`,
        }
      }
    }

    /**
     * 把一个**已存在**的目录登记成 DSH 工作区（`workspace/create` 是幂等的：
     * 已登记就返回 `created: false`）。
     *
     * ⚠️ 这条路径**不写任何文件**：登记是 Host 侧存储，不碰目录内容。所以它不需要
     * 收尾令牌，也不受 `.dsh/handoff.yaml` 那条写盘红线约束（那条红线管的是模块七
     * 的写账本，不是工作区登记）。
     *
     * @param {object} ctx
     * @param {string} path
     * @returns {Promise<{ok: boolean, created?: boolean, path?: string, reason?: string}>}
     */
    async function m8RegisterWorkspace(ctx, path) {
      const workspace = limbsRemoteNamespace(ctx, 'workspace', 'create')
      if (workspace === null) return { ok: false, reason: M8.noWorkspaceApi }
      try {
        const result = await workspace.create({ path })
        if (result === null || result === undefined || result.ok !== true) {
          const failure = result?.error
          return {
            ok: false,
            reason: `${M8.registerFailed}：${failure !== null && failure !== undefined
              && typeof failure.message === 'string' ? failure.message : 'Host 没有接受这次登记'}`,
          }
        }
        const value = result.value ?? {}
        const registered = typeof value.workspace?.path === 'string' ? value.workspace.path : path
        return { ok: true, created: value.created === true, path: registered }
      } catch (error) {
        return {
          ok: false,
          reason: `${M8.registerFailed}：${error instanceof Error ? error.message : String(error)}`,
        }
      }
    }

    /**
     * 取官方的**工作区状态源**（`ctx.workspaces.list`：`getSnapshot` + `subscribe`）。
     *
     * 为什么需要它：面板的项目列表原先**只在进页面时读一次**（`loadList`），
     * 于是「侧栏删了工作区 / 在别处加了工作区」之后，项目页要手动刷新才跟上 ——
     * 这就是 2026-12-01 项目主报的「删除工作区，项目这边必须刷新才行」。
     *
     * 为什么不轮询：官方那个 model 本身就是 `subscribe` + `getSnapshot` 的订阅源
     * （`ClientWorkspaceModel`，喂它的是 `workspace/follow` 流），我们只要挂上去，
     * 节点变化时它会主动通知。**这不是我们新造的同步机制，是接已有的那条**。
     *
     * 拿不到就返回 null（老宿主 / 纯 TUI），调用方退回「只在进页面读一次」。
     *
     * @param {object} ctx
     * @returns {{subscribe: (listener: () => void) => () => void}|null}
     */
    function m8WorkspaceSource(ctx) {
      if (ctx === undefined || ctx === null || typeof ctx.get !== 'function') return null
      const usable = (candidate) => candidate !== null && candidate !== undefined
        && typeof candidate.getSnapshot === 'function'
        && typeof candidate.subscribe === 'function'
      try {
        const service = ctx.get('workspaces')
        if (service !== null && service !== undefined && usable(service.list)) return service.list
      } catch { /* 服务还没激活 */ }
      try {
        // `strict = false`：插件没声明注入时不因「提供方 fiber 未 active」而拿不到。
        const service = ctx.get('workspaces', false)
        if (service !== null && service !== undefined && usable(service.list)) return service.list
      } catch { /* 同上 */ }
      return null
    }

    /**
     * 用系统默认程序打开一个项目文件。
     *
     * @returns {Promise<{ok: boolean, reason?: string}>} 失败一律给可读原因，不抛
     */
    async function limbsOpenInSystem(ctx, absolutePath) {
      const session = limbsRemoteSession(ctx)
      if (session === null) return { ok: false, reason: M8.openNoDesktop }
      try {
        const result = await session.openWorkspacePath({ path: absolutePath })
        if (result !== null && result !== undefined && result.ok === true) return { ok: true }
        const failure = result !== null && result !== undefined ? result.error : undefined
        return {
          ok: false,
          reason: `${M8.openFailed}：${failure !== null && failure !== undefined
            && typeof failure.message === 'string'
            ? failure.message
            : 'Host 没有接受这次打开请求'}`,
        }
      } catch (error) {
        return {
          ok: false,
          reason: `${M8.openFailed}：${error instanceof Error ? error.message : String(error)}`,
        }
      }
    }

    /** 复制一段文字到剪贴板（路径用）。拿不到剪贴板就当失败，不静默。 */
    async function m8CopyText(text) {
      const value = String(text ?? '')
      if (value === '') return false
      try {
        if (globalThis.navigator?.clipboard?.writeText !== undefined) {
          await globalThis.navigator.clipboard.writeText(value)
          return true
        }
      } catch { /* 落到下面的兜底 */ }
      try {
        const area = document.createElement('textarea')
        area.value = value
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
        area.remove()
        return ok === true
      } catch {
        return false
      }
    }

    // ── 模块八 · 视图（设计稿 §2 四块结构）──────────────────────────────

    /** 自检状态（§4.1）：**只有三种**，没有记录就是「未跑过」，绝不默认 pass。 */
    function M8CheckStatus(props) {
      const check = props.check
      if (check === null || check === undefined) {
        return h('span', { className: 'check check--unknown', title: M8.checkUnknown },
          h('span', { className: 'ring' }), M8.checkUnknown)
      }
      const pass = check.pass === true
      return h('span', {
        className: 'check ' + (pass ? 'check--pass' : 'check--fail'),
        title: pass ? M8.checkPass : M8.checkFail,
      },
      h('span', { className: 'i' }, pass ? m8pIcon('check', 10) : m8pIcon('x', 10)),
      pass ? M8.checkPass : M8.checkFail,
      // 时间来自记录本身（§4.1），不是 devlog 的 mtime。
      h('i', null, m8pWhen(check.at)))
    }

    /** `t-20261127-07` → 最后一条有冷存档的账行 id（§5.1「最近收尾」）。 */    function m8pLatestArchive(rows) {
      const list = Array.isArray(rows) ? rows : []
      let latest = null
      for (const row of list) {
        const archive = String(row?.archive ?? '')
        if (archive !== '' && archive !== '—' && /^t-\d{8}-\d{2}$/.test(row?.id ?? '')) latest = row.id
      }
      return latest
    }

    /** ① 项目头（§2 ①）。 */
    function M8Head(props) {
      const item = props.item
      const name = String(props.name ?? item?.title ?? '')
      const managed = item?.registered !== false && (item?.hasProgress === true || item?.configExists === true)
      const ledger = props.ledger
      const latest = props.latest
      const unmanagedHint = props.statusText ?? null
      return h('header', { className: 'phead' },
        h('div', { className: 'prow' },
          h('button', {
            type: 'button', className: 'back',
            onClick: () => props.onBack(),
            title: M8.backToProjects,
          }, m8pIcon('chevron-left', 10), ' ', M8.backToProjects),
          h('div', { className: 'ptools' },
            h('span', { className: 'managed' + (managed ? '' : ' managed--off') },
              h('i'), managed ? M8.managed : M8.unmanaged),
            h('button', {
              type: 'button', className: 'ibtn', title: M8.refreshHint, 'aria-label': M8.refresh,
              disabled: props.refreshing === true,
              onClick: () => props.onRefresh(),
            }, m8pIcon('refresh', 13)),
            h('button', {
              type: 'button', className: 'ibtn', title: M8.more, 'aria-label': M8.more,
              onClick: () => props.onMenu(!props.menuOpen),
            }, m8pIcon('dots', 13)),
            props.menuOpen === true
              ? h('div', { className: 'menu', role: 'menu' },
                h('button', {
                  type: 'button', className: 'mi', role: 'menuitem',
                  onClick: () => { props.onMenu(false); props.onCopyPath() },
                }, m8pIcon('copy', 11), M8.copyPath),
                h('button', {
                  type: 'button', className: 'mi', role: 'menuitem',
                  disabled: props.openable === false,
                  onClick: () => { props.onMenu(false); props.onReveal() },
                }, m8pIcon('folder', 11), M8.revealPath))
              : null)
          ),
        h('div', { className: 'ptitle' },
          h('h1', { title: name }, name),
          h('button', {
            type: 'button', className: 'sw', title: M8.switchProject, 'aria-label': M8.switchProject,
            onClick: () => props.onSwitchProject(),
          }, m8pIcon('chevron-down', 11))),
        h('button', {
          type: 'button', className: 'path', title: String(props.root ?? ''),
          onClick: () => props.onCopyPath(),
        }, m8pIcon('folder', 11), h('span', null, String(props.root ?? ''))),
        h('p', { className: 'status' },
          unmanagedHint !== null
            ? h('span', { className: 'mut' }, h('span', { className: 'sdot sdot--warn' }), unmanagedHint)
            : [
              h('span', { key: 'dot', className: 'sdot' }),
              h('span', { key: 'ledger' }, M8.ledgerCount, ' ',
                h('span', { className: 'b' }, String(ledger)),
                ledger === null ? '' : ' ' + M8.ledgerRowsSuffix),
              h('span', { key: 'sep1', className: 'sep' }, '·'),
              latest === null || latest === undefined
                ? h('span', { key: 'latest', className: 'mut' }, M8.notClosedYet)
                : h('span', { key: 'latest' }, M8.latestCloseout, ' ',
                  h('span', { className: 'b mono', style: { fontWeight: 500 } }, String(latest))),
              h('span', { key: 'sep2', className: 'sep' }, '·'),
              h(M8CheckStatus, { key: 'check', check: props.check }),
            ]),
      )
    }

    /** 层头（①–⑤）：编号 + 层名 + 一句「这层管什么」+ 右侧元信息。**不可点**（§2 ②）。 */
    function M8LayerHead(props) {
      return h('div', { className: 'lhead' },
        h('span', { className: 'lidx' }, props.index),
        h('span', { className: 'lname' }, props.name),
        h('span', { className: 'ldesc' }, props.desc),
        props.chip === true
          ? h('span', { className: 'lmeta lmeta--chip' }, props.meta)
          : h('span', { className: 'lmeta' }, props.meta))
    }

    /**
     * ①②③ 的合并行（Q20，2026-12-04）：**层头与文件行是同一条**。
     *
     * 为什么合并：原来「规则层」这个标题在上一行、`AGENTS.md` 这个文件在下一行，
     * 读的人得自己把两行拼起来才知道「规则层就是这个文件」。三层各占 72px，
     * 一屏光这三层就吃掉 216px；合并后每层 44px，省下来的正是过程层能多显示的条数。
     *
     * **单击 = 看，双击 = 编辑**（Q20 / 2026-12-04 真机修）。
     *
     * ⚠️ 为什么单击要延迟 250ms：`click` 与 `dblclick` 是同一条事件流上的，
     * 浏览器一定会先发两次 `click` 再发 `dblclick`。早先的写法是「文件名那个 span
     * 自己挂 onClick 去调 view()」—— 于是双击文件名时**第一下就跳进了预览层**，
     * 整个 `M8Map` 被卸载，第二下没有落点，双击**永远**打不开。只有双击落在
     * 文件名以外的区域（层名、尺寸、空白）才碰巧成立，表现就是「几率能打开」
     * （2026-12-04 项目主真机报告）。
     *
     * 现在只有**行**处理点击：内层不再有独立 onClick，靠一个 250ms 计时器区分
     * 单击与双击。计时器存在 ref 里，卸载时清掉 —— 否则切页之后那个 timeout
     * 还会去调已经不存在的手件。
     *
     * @param {object} props
     * @param {string} props.index ①②③
     * @param {string} props.name 层名（项目规则 / 项目现状 / 项目任务）
     * @param {string} props.desc 灰色一句说明
     * @param {object|null} props.file 文件 stat（`exists:false` 时画「缺失」）
     * @param {string} props.meta 右侧元信息（核对日期 / 账表条数）
     * @param {boolean} [props.chip] 是否把 meta 画成徽标
     */
    function M8MergedRow(props) {
      const file = props.file ?? {}
      const exists = file.exists !== false && file.name !== undefined
      const kb = exists ? m8pKb(file.size) : null
      const isNew = props.newest === true && exists
      const missingText = `${String(file.name ?? '')} · ${M8.missing}`
      const view = () => { if (exists && props.busy !== true) props.onView(file) }
      const edit = () => { if (exists && props.openable !== false) props.onOpenInSystem(file) }
      // 单击 / 双击的区分计时器。`null` = 当前没有待判定的单击。
      const clickTimer = useRef(null)
      // 卸载时清掉待触发的单击 —— 否则它会在切页之后调 `props.onView`，
      // 把一个已经不在屏幕上的面板的 state 改掉。
      useEffect(() => () => {
        if (clickTimer.current !== null) {
          clearTimeout(clickTimer.current)
          clickTimer.current = null
        }
      }, [])
      const armSingle = () => {
        if (clickTimer.current !== null) clearTimeout(clickTimer.current)
        clickTimer.current = setTimeout(() => {
          clickTimer.current = null
          view()
        }, 250)
      }
      const onRowClick = (event) => {
        // 「看 / 编辑」两颗按钮自己处理点击，别让整行再判一次。
        if (event?.target?.closest?.('.lk') !== null && event?.target?.closest?.('.lk') !== undefined) return
        if (clickTimer.current !== null) {
          // 第二下到了 = 是双击。撤掉待触发的单击，改走编辑。
          clearTimeout(clickTimer.current)
          clickTimer.current = null
          edit()
          return
        }
        armSingle()
      }
      return h('div', {
        className: 'mrow' + (exists ? '' : ' mrow--missing'),
        onClick: onRowClick,
        title: exists
          ? `${String(file.path ?? '')}\n单击看 · 双击编辑`
          : `${String(file.name ?? '')} 缺失`,
      },
      h('div', { className: 'mhead' },
        h('span', { className: 'lidx' }, props.index),
        h('span', { className: 'lname' }, props.name),
        h('span', { className: 'mdesc' }, props.desc),
        // 元信息徽标（「必读」）跟在层名后，与原来层头的位置一致
        props.chip === true
          ? h('span', { className: 'lmeta lmeta--chip' }, props.meta)
          : null,
        // 文件名贴在同一行里，中间一条淡分隔线。
        // ⚠️ 这里**不许**再挂独立的 onClick —— 那正是双击失效的根因（见上）。
        h('span', { className: 'mfile' },
          h('span', { className: 'ftick' }),
          h('span', {
            className: 'mname',
            title: String(file.path ?? ''),
          }, exists ? String(file.name ?? '') : missingText)),
        // 非徽标的元信息（核对日期 / 账表条数）贴在文件名右侧
        props.chip === true ? null : h('span', { className: 'mmeta' }, props.meta)),
      h('span', { className: 'fsize' },
        kb === null
          ? M8.nothing
          : [
            h('span', { key: 'bar', className: 'bar', style: { '--v': m8pBarValue(file.size, 16), width: '28px' } }),
            h('b', { key: 'n' }, kb),
            h('u', { key: 'u' }, 'KB'),
          ]),
      h('span', { className: 'fdate' + (isNew ? ' is-new' : '') },
        exists ? m8pDate(file.modifiedAt) : M8.nothing),
      h('span', { className: 'fbtns' },
        h('button', {
          type: 'button', className: 'lk', title: '在面板内预览',
          disabled: !exists || props.busy === true,
          // ⚠️ 事件可能是 undefined（离线测试直接调 onClick()），
          // 所以不能写 `event.stopPropagation()` 裸调。
          onClick: (event) => { event?.stopPropagation?.(); view() },
        }, '看'),
        h('button', {
          type: 'button', className: 'lk', title: '用系统默认程序编辑',
          disabled: !exists || props.openable === false,
          onClick: (event) => { event?.stopPropagation?.(); edit() },
        }, M8.editInSystem)))
    }

    /** ①②③ 的单文件行：名称 · 尺寸（轨道条 + KB）· 日期 · 看 / 编辑。 */
    function M8FileRow(props) {
      const file = props.file ?? {}
      const exists = file.exists !== false
      const kb = m8pKb(file.size)
      const isNew = props.newest === true && exists
      return h('div', { className: 'frow' },
        h('div', { className: 'fname' },
          h('span', { className: 'ftick' }),
          h('span', { className: 'mono', title: String(file.path ?? '') },
            exists ? String(file.name ?? '') : `${String(file.name ?? '')} · ${M8.missing}`)),
        h('span', { className: 'fsize' },
          kb === null
            ? M8.nothing
            : [
              h('span', { key: 'bar', className: 'bar', style: { '--v': m8pBarValue(file.size, 16), width: '28px' } }),
              h('b', { key: 'n' }, kb),
              h('u', { key: 'u' }, 'KB'),
            ]),
        h('span', { className: 'fdate' + (isNew ? ' is-new' : '') }, exists ? m8pDate(file.modifiedAt) : M8.nothing),
        h('span', { className: 'fbtns' },
          h('button', {
            type: 'button', className: 'lk', title: '在面板内预览',
            disabled: !exists || props.busy === true,
            onClick: () => props.onView(file),
          }, '看'),
          h('button', {
            type: 'button', className: 'lk', title: '用系统默认程序打开',
            disabled: !exists || props.openable === false,
            onClick: () => props.onOpenInSystem(file),
          }, M8.openInSystem)),
      )
    }

    /** ④ 过程层的一行流水：id · 标题 · 尺寸 · 日期 · 看。整行也可点（§2 ②）。 */
    function M8LogRow(props) {
      const file = props.file ?? {}
      const kb = m8pKb(file.size)
      const id = String(props.id ?? '')
      const title = String(props.title ?? '')
      return h('div', { className: 'log', role: 'listitem' },
        h('span', { className: 'lid' }, id),
        h('span', { className: 'ltitle', title: id + (title === '' ? '' : '_' + title) }, title),
        h('span', { className: 'lsz' },
          kb === null
            ? M8.nothing
            : [
              h('span', { key: 'bar', className: 'bar', style: { '--v': m8pBarValue(file.size, 16), width: '18px' } }),
              h('span', { key: 'n' }, kb),
            ]),
        h('span', { className: 'ldate' }, m8pDate(file.modifiedAt)),
        h('button', {
          type: 'button', className: 'lk', title: '在面板内预览',
          disabled: props.busy === true || file.path === undefined,
          onClick: () => props.onView(file.path === undefined ? null : file),
        }, '看'))
    }

    /** ⑤ 知识层的目录入口行：目录 · 份数 + 最新 · ›（§2 ②）。 */
    function M8DocRow(props) {
      const dir = props.dir ?? {}
      const files = Array.isArray(dir.files) ? dir.files : []
      const latest = files.reduce((acc, file) => Math.max(acc, Number(file?.modifiedAt) || 0), 0)
      return h('button', {
        type: 'button', className: 'docrow',
        onClick: () => props.onOpenDir(String(dir.dir ?? '')),
      },
      h('span', { className: 'fico' }, m8pIcon('folder', 12)),
      h('span', { className: 'dp' }, String(dir.dir ?? '') + '/'),
      h('span', { className: 'dmeta' },
        String(Number(dir.total) || 0), ' ', M8.copies,
        latest > 0 ? ` · 最新 ${m8pDate(latest)}` : ''),
      h('span', { className: 'chev' }, m8pIcon('chevron-right', 11)))
    }

    /** ② 层内的账表空态（§8.2 ②）。 */
    function M8LedgerEmpty(props) {
      // Q12：这颗按钮现在真接线了 —— 走 `seed` 只补第一行账。
      // 置灰只剩一种理由：宿主不给接口（无桌面能力 / 桥接缺席），且要写明原因。
      const blocked = props.disabled === true
      return h('div', { className: 'leblock' },
        h('p', { className: 'le-t' }, M8.emptyLedgerTitle),
        h('p', { className: 'le-d' }, M8.emptyLedgerBody),
        h('button', {
          type: 'button', className: 'le-btn', disabled: blocked,
          title: blocked ? String(props.disabledReason ?? M8.stage1Lock) : M8.initLedgerHint,
          onClick: () => { if (!blocked && typeof props.onInit === 'function') props.onInit() },
        }, M8.initLedger))
    }

    /**
     * ② 文件地图（§3）：五层，靠「底色亮度阶梯 + 3px 脊 + 行密度 + 元信息 + 动作」区分。
     * 顺序固定 ①规则 → ②现状 → ③任务 → ④过程 → ⑤知识（§6：没有改）。
     */
    function M8Map(props) {
      const layers = Array.isArray(props.map?.layers) ? props.map.layers : []
      const layerOf = (id) => layers.find((layer) => layer.id === id) ?? { files: [] }
      // ①规则层可能有两份（优先级：`.dsh/limbs-rules.md` → `AGENTS.md`）。
      // 第一份仍然用**合并行**（层头与文件同一行，Q20 的形态不变），
      // 其余接在下面用普通文件行 —— 这样「优先级高的排第一」一眼可见，
      // 又不会把①层撑成两块独立的层头（2026-12-05 审计修）。
      const ruleFiles = (Array.isArray(layerOf('rules').files) ? layerOf('rules').files : [])
        .filter((file) => file !== null && file !== undefined)
      const rules = ruleFiles[0] ?? null
      const extraRules = ruleFiles.slice(1)
      const status = layerOf('status').files?.[0] ?? null
      const tasks = layerOf('tasks').files?.[0] ?? null
      const devlogLayer = layerOf('devlog')
      const knowledgeLayer = layerOf('knowledge')
      const docs = Array.isArray(knowledgeLayer.dirs) ? knowledgeLayer.dirs : []
      const devlogs = Array.isArray(devlogLayer.files) ? devlogLayer.files : []
      const devlogTotal = Number(devlogLayer.total) || devlogs.length
      // 最新的一天：按日期字符串比大小（`11-28` > `11-27`）。
      const newest = [rules, status, tasks]
        .filter((file) => file !== null && file.exists !== false)
        .map((file) => m8pDate(file.modifiedAt))
        .sort()
        .pop()
      const rowProps = {
        busy: props.busy === true,
        openable: props.openable,
        onView: props.onView,
        onOpenInSystem: props.onOpenInSystem,
      }
      const ledgerCount = props.ledgerCount
      // ①②③ 三层同构：都用合并行（层头与文件行是同一条，Q20）。
      const merged = (extra) => h(M8MergedRow, { ...rowProps, ...extra })
      return h('section', { className: 'map', 'aria-label': '文件地图：五层' },
        h('div', { className: 'layer l1' },
          merged({
            key: 'rules', index: '①', name: M8.layerRules, desc: M8.layerRulesDesc,
            meta: M8.layerRulesChip, chip: true,
            file: rules, newest: m8pDate(rules?.modifiedAt) === newest,
          }),
          // ①层其余的规则文件（Q17 之后通常是一份 `.dsh/limbs-rules.md`，
          // 它**优先于** `AGENTS.md`，所以排在第一行）。
          extraRules.map((file) => h(M8FileRow, {
            key: 'rule-extra-' + String(file.path ?? ''),
            file,
            newest: m8pDate(file.modifiedAt) === newest,
            ...rowProps,
          }))),
        h('div', { className: 'layer l2' },
          merged({
            key: 'status', index: '②', name: M8.layerStatus, desc: M8.layerStatusDesc,
            // 设计稿写「核对 11-28」：Host 给的是 `2026-11-28`，这里裁成 MM-DD。
            meta: props.statusCheckedAt ? `${M8.checkedAt} ${m8pShortDate(props.statusCheckedAt)}` : M8.nothing,
            file: status, newest: m8pDate(status?.modifiedAt) === newest,
          })),
        h('div', { className: 'layer l3' },
          merged({
            key: 'tasks', index: '③', name: M8.layerTasks, desc: M8.layerTasksDesc,
            meta: `${ledgerCount} ${M8.ledgerRowsSuffix} · 滑窗 ${props.windowSize}`,
            file: tasks, newest: m8pDate(tasks?.modifiedAt) === newest,
          })),
        h('div', { className: 'layer l4' },
          h(M8LayerHead, {
            index: '④', name: M8.layerDevlog, desc: M8.layerDevlogDesc,
            meta: `${devlogTotal} ${M8.copies} · ${M8.recentSuffix}`,
          }),
          ledgerCount === 0
            ? h(M8LedgerEmpty, {
              disabled: props.seedable !== true,
              disabledReason: props.seedBlockedReason,
              onInit: props.onSeedLedger,
            })
            : [
              h('div', { key: 'logs', className: 'logs', role: 'list' },
                devlogs.map((file) => h(M8LogRow, {
                  key: file.path,
                  id: String(file.name ?? '').replace(/^t-(\d{8})-(\d{2})_.*$/, 't-$1-$2'),
                  title: String(file.summary ?? '').replace(/^t-\d{8}-\d{2}\s*·\s*/, ''),
                  file,
                  ...rowProps,
                }))),
              devlogTotal > devlogs.length
                ? h('button', {
                  key: 'more', type: 'button', className: 'more',
                  onClick: () => props.onExpandDevlogs(),
                }, M8.viewAll, ' ', h('span', { className: 'n' }, `${devlogTotal} ${M8.copies}`),
                m8pIcon('chevron-right', 11))
                : null,
            ]),
        h('div', { className: 'layer l5' },
          h(M8LayerHead, {
            index: '⑤', name: M8.layerKnowledge, desc: M8.layerKnowledgeDesc,
            meta: `${Number(knowledgeLayer.total) || 0} ${M8.copies} · ${docs.length} ${M8.dirSuffix}`,
          }),
          docs.map((dir) => h(M8DocRow, { key: dir.dir, dir, onOpenDir: props.onOpenDir }))),
      )
    }

    // ── 忙闲：把「当前会话在不在跑」读出来 ──────────────────────────────────
    //
    // 槽位契约（`sidebar.right.pane.tab`，scope='session'）保证每个条目都拿到两个
    // **订阅式**选择器 hook —— 它们由 `bindSnapshotSelector` 绑到
    // `useSyncExternalStore` 上，数据源是会话对象自己的通知器（`api-session/status`
    // 远程事件 → `Session.handleRunning` → markDirty），**没有任何轮询**：
    //   · `useSession(sel)`       → 本会话的 `SessionSnapshot`，含 `running`
    //   · `useSessionStatus(sel)` → 全局 `Map<SessionId, { running }>` 兜底
    //
    // 三级降级（宁可漏锁一次，不能让人永远点不了收尾）：
    //   1. 两个 hook 都在 → 任一说 running 即为 busy；
    //   2. 缺一个 → 用另一个；
    //   3. 都没有 / 抛错 / 给不出布尔值 → 返回 null，调用方按「空闲」处理。
    //
    // ⚠️ 两个 hook **无条件调用**（React 的 hook 顺序不能随环境变），拿不到时换成
    // 一个空实现；分支只看返回值，不看调用次数。
    const m8NoSessionHook = () => null

    function m8SessionRunning(props) {
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
      const useSession = typeof props.useSession === 'function' ? props.useSession : m8NoSessionHook
      const useSessionStatus = typeof props.useSessionStatus === 'function'
        ? props.useSessionStatus
        : m8NoSessionHook
      // 任意一边先「不知道」再让另一边说话：null 表示这一路读不到。
      let own = null
      let fleet = null
      try {
        own = useSession((snapshot) => {
          if (snapshot === null || snapshot === undefined) return null
          return snapshot.running === true ? true : snapshot.running === false ? false : null
        })
      } catch (error) {
        console.error('[dsh-limbs] session running read failed', error)
        own = null
      }
      try {
        fleet = useSessionStatus((statuses) => {
          if (sessionId === '') return null
          if (statuses === null || statuses === undefined || typeof statuses.get !== 'function') return null
          const entry = statuses.get(sessionId)
          if (entry === null || entry === undefined) return null
          return entry.running === true ? true : entry.running === false ? false : null
        })
      } catch (error) {
        console.error('[dsh-limbs] session status read failed', error)
        fleet = null
      }
      if (own === true || fleet === true) return true
      if (own === false || fleet === false) return false
      return null
    }

    /** ③ 动作区（§4 A 空闲 / B 跑任务 / C 非受管 / D 真写关 / E 无会话宽页）。 */
    function M8Acts(props) {
      const state = props.state ?? 'idle'
      const locked = state === 'unmanaged'
      const running = state === 'running'
      const writeOff = props.write === false
      const noToken = props.tokenReady !== true
      // E（Q19，2026-12-04）：主区宽页**没有会话绑定**（`main` 槽位除
      // `conversation` 外不绑会话），而收尾令牌按会话记账 —— 所以这里
      // 拿不到令牌，也不该硬发。收尾按钮改成「去对话里收尾」：
      // 点一下回会话并打开右栏 tab，真正的收尾在那边做。
      //
      // ⚠️ 不选「宽页也发请求、令牌记 default」：那等于放宽「按会话隔离」
      // 这条闸，交叉污染的窗口一开就关不上。宁可多一次点击。
      const sessionless = props.sessionless === true
      // 两个收尾都要「受管 + 不忙 + 真写开 + 有口令」。少一样就置灰，并把原因写在
      // 状态条与按钮 title 上 —— 不做「点了没反应」的按钮。
      //
      // 3-a（2026-11-30 项目主拍板）：缺口令**不再是「按钮全灰」**。
      //   · 缺口令时「收尾」可点 → 只打开表单（可以看、可以填）；
      //   · 「收尾并提交」仍置灰（它一条龙提交，没有可预演的中间态）。
      //   其余三种原因（非受管 / 忙 / 真写关）仍然两个都灰 —— 那三种连表单都没意义。
      const blockHard = locked || running || writeOff || props.busy === true
      const closeoutOff = blockHard && !sessionless
      const closeoutCommitOff = sessionless || blockHard || noToken
      const stateLine = sessionless
        ? h('div', { className: 'state state--info' }, m8pIcon('info', 11), M8.sessionlessLine)
        : running
          ? h('div', { className: 'state' }, h('span', { className: 'pulse' }), M8.runLockedLine)
          : locked
            ? h('div', { className: 'state state--warn' }, m8pIcon('alert', 11),
              `${M8.unmanaged} · ${M8.noLanding}`)
            : writeOff
              ? h('div', { className: 'state state--warn' }, m8pIcon('alert', 11), M8.writeOffLine)
              : noToken
                ? h('div', { className: 'state state--warn' }, m8pIcon('lock', 11), M8.noTokenLine)
                : null
      const hint = sessionless
        ? M8.sessionlessHint
        : running
          ? M8.runLockedHint
          : locked
            ? [h('span', { key: 'h' }, M8.missingLabel, ' ',
              h('code', null, 'PROJECT_PROGRESS.md'), ' / ', h('code', null, '.dsh/handoff.yaml'),
              '；', M8.addEitherUnlocks)]
            : writeOff
              ? M8.writeOffHint
              : noToken
                // 3-a：缺口令时「收尾」还能点开表单预览，所以这句改成引导而不是拦阻。
                ? M8.noTokenActsHint
                : M8.closeoutHint
      // `offReason` 只描述**硬阻塞**（非受管 / 忙 / 真写关）——缺口令不在此列，
      // 因为「收尾」按钮在缺口令时是可点的（3-a）。「收尾并提交」另算自己的原因。
      const offReason = running
        ? M8.runLockedHint
        : locked
          ? M8.lockedReason
          : writeOff
            ? M8.writeOffHint
            : undefined
      return h('section', {
        className: 'acts' + (locked ? ' acts--locked' : ''),
        'aria-label': locked ? '动作区（非受管）' : '动作区',
      },
      stateLine,
      h('div', { className: 'arow' },
        h('button', {
          type: 'button', className: 'btn btn--primary' + (sessionless ? ' btn--ghost' : ''),
          disabled: closeoutOff,
          title: sessionless
            ? M8.sessionlessHint
            : (closeoutOff ? offReason : undefined),
          onClick: () => {
            if (sessionless) { props.onGoToSession?.(); return }
            if (!closeoutOff) props.onCloseout()
          },
        }, sessionless ? m8pIcon('chevron-right', 11) : (closeoutOff && (locked || running) ? m8pIcon('lock', 11) : null),
        sessionless ? M8.goToSession : M8.closeout),
        h('button', {
          type: 'button', className: 'btn btn--secondary',
          disabled: closeoutCommitOff,
          // 「收尾并提交」在缺口令时也要说清为什么灰 —— 它的原因是口令，不是 closeoutOff
          // 那三种。两者分开算，title 才不会张冠李戴。
          title: closeoutCommitOff ? (blockHard ? offReason : M8.noTokenHint) : undefined,
          onClick: () => { if (!closeoutCommitOff) props.onCloseoutCommit() },
        }, M8.closeoutCommit)),
      h('p', { className: 'hint' }, m8pIcon('info', 11), h('span', null, hint)),
      h('div', { className: 'asec' },
        h('button', {
          type: 'button', className: 'tbtn',
          // 设计稿 §4 状态 B：Agent 跑任务时「自检 / 打开目录」仍然可用。
          disabled: locked,
          onClick: () => { if (!locked) props.onRunCheck() },
        }, m8pIcon('play', 10), M8.runCheck),
        h('button', {
          type: 'button', className: 'tbtn',
          disabled: locked || props.openable === false,
          onClick: () => { if (!locked && props.openable !== false) props.onOpenDir() },
        }, m8pIcon('folder', 10), M8.openDir),
        props.lastCloseout
          ? h('span', { className: 'lastcheck' }, `${M8.lastCloseout} ${props.lastCloseout}`)
          : null),
      )
    }

    /**
     * 全局默认层（C 段）：`<DSH_HOME>/dsh-limbs/defaults.yaml`。
     *
     * 与项目级共用同一套控件与同一套校验；区别只在**影响面**——这里是全机生效，
     * 所以多一句「全机生效」的说明，外加一句边界：全局层的 write 不绕过模块七的闸。
     */
    function M8GlobalConfig(props) {
      const config = props.config ?? {}
      const saving = props.saving === true
      // 自检命令与项目级同一个语义：草稿留在本地，blur / Enter 才落盘。
      const committed = typeof config.checkCommand === 'string' ? config.checkCommand : ''
      const [draft, setDraft] = useState(committed)
      const seenRef = useRef(committed)
      if (seenRef.current !== committed) {
        seenRef.current = committed
        setDraft(committed)
      }
      const commitDraft = () => {
        const next = String(draft ?? '').trim()
        if (next === seenRef.current) return
        props.onSave({ checkCommand: next })
      }
      const row = (key, label, hint, control) => h('div', { className: 'crow', key },
        h('div', null,
          h('div', { className: 'clabel' }, label),
          h('p', { className: 'chint' }, hint)),
        h('div', { className: 'cctl' }, control))
      return h('section', { className: 'cfg', 'aria-label': '全局默认配置' },
        h('div', { className: 'hier' },
          h('span', { className: 'cur' }, M8.globalConfig),
          h('span', { className: 'cnt mono' }, String(props.path ?? M8.nothing))),
        h('p', { className: 'chint' }, M8.globalConfigHint),
        h('p', { className: 'chint' }, M8.globalConfigNote),
        row('inject', M8.hotInject, M8.hotInjectHint,
          h('button', {
            type: 'button', className: 'switch', role: 'switch',
            'aria-checked': config.inject !== false ? 'true' : 'false',
            'aria-label': `${M8.globalConfig} ${M8.hotInject}`,
            disabled: saving,
            onClick: () => props.onSave({ inject: config.inject === false }),
          })),
        row('write', M8.write, M8.writeHint,
          h('button', {
            type: 'button', className: 'switch switch--warn', role: 'switch',
            'aria-checked': config.write === true ? 'true' : 'false',
            'aria-label': `${M8.globalConfig} ${M8.write}`,
            disabled: saving,
            onClick: () => props.onSave({ write: config.write !== true }),
          })),
        row('ledgerRecent', M8.ledgerRecent, M8.ledgerRecentHint,
          h('select', {
            className: 'sel',
            'aria-label': `${M8.globalConfig} ${M8.ledgerRecent}`,
            disabled: saving,
            value: String(config.ledgerRecent ?? 10),
            onChange: (event) => props.onSave({ ledgerRecent: Number(event.target.value) }),
          }, [3, 5, 10, 15, 20, 30].map((value) =>
            h('option', { key: value, value: String(value) }, String(value))))),
        row('checkCommand', M8.checkCommand, M8.checkCommandHint,
          h('input', {
            className: 'fieldIn',
            type: 'text',
            spellCheck: false,
            'aria-label': `${M8.globalConfig} ${M8.checkCommand}`,
            placeholder: M8.autoDetect,
            disabled: saving,
            value: draft,
            onChange: (event) => setDraft(event.target.value),
            onBlur: commitDraft,
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                commitDraft()
                if (typeof event.preventDefault === 'function') event.preventDefault()
              }
            },
          })),
        props.error
          ? h('p', { className: 'notice' }, String(props.error))
          : null)
    }

    /** 配置区收起态 + 全局入口（一级页用）。 */
    function M8CfgBar(props) {
      const config = props.config ?? {}
      const sources = props.sources ?? {}
      const overrides = ['inject', 'write', 'ledgerRecent', 'checkCommand']
        .filter((key) => sources[key] === 'project').length
      const onOff = (value) => (value === true ? M8.on : M8.off)
      const summary = [
        `${M8.hotInject} ${onOff(config.inject !== false)}`,
        `${M8.write} ${onOff(config.write === true)}`,
        `${M8.ledgerRecent.replace(/^账表/, '')} ${config.ledgerRecent ?? M8.nothing}`,
      ].join(' · ')
      return h('button', {
        type: 'button', className: 'cfgbar', 'aria-expanded': props.open === true ? 'true' : 'false',
        onClick: () => props.onToggle(!props.open),
      },
      m8pIcon('sliders', 12),
      h('span', { className: 'nm' }, M8.config),
      h('span', { className: 'src' }, h('i'), `${M8.overrideCount} ${overrides} ${M8.items}`),
      h('span', { className: 'sum' }, summary),
      h('span', { className: 'chev' }, m8pIcon('chevron-down', 11)))
    }

    /** 配置区展开（§2 ④）：四行，名称旁标来源，真写用琥珀色。 */
    function M8CfgOpen(props) {
      const config = props.config ?? {}
      const sources = props.sources ?? {}
      const items = ['inject', 'write', 'ledgerRecent', 'checkCommand']
      const overrides = items.filter((key) => sources[key] === 'project').length
      // C 段：来源三档（代码默认 / 全局 / 项目覆盖），不再是两档。
      const sourceLabel = (key) => (sources[key] === 'project'
        ? M8.projectLayer
        : sources[key] === 'global' ? M8.globalLayer : M8.codeDefault)
      const chip = (key) => h('span', {
        className: 'chip' + (sources[key] === 'project' ? ' is-own' : ''),
      }, sourceLabel(key))
      const row = (key, label, hint, control) => h('div', { className: 'crow', key },
        h('div', null,
          h('div', { className: 'clabel' }, label, ' ', chip(key)),
          h('p', { className: 'chint' }, hint)),
        h('div', { className: 'cctl' }, control))
      return h('section', { className: 'cfg', 'aria-label': '配置区（项目覆盖）' },
        h('div', { className: 'hier' },
          h('span', null, M8.hierGlobal), m8pIcon('chevron-right', 9),
          h('span', { className: 'cur' }, M8.hierProject),
          h('span', { className: 'cnt' },
            `${M8.covers} ${overrides} · ${M8.inherits} ${items.length - overrides}`)),
        row('inject', M8.hotInject, M8.hotInjectHint,
          h('button', {
            type: 'button', className: 'switch', role: 'switch',
            'aria-checked': config.inject !== false ? 'true' : 'false',
            'aria-label': M8.hotInject,
            disabled: props.saving === true,
            onClick: () => props.onSave({ inject: config.inject === false }),
          })),
        row('write', M8.write, M8.writeHint,
          h('button', {
            type: 'button', className: 'switch switch--warn', role: 'switch',
            'aria-checked': config.write === true ? 'true' : 'false',
            'aria-label': M8.write,
            disabled: props.saving === true,
            onClick: () => props.onSave({ write: config.write !== true }),
          })),
        row('ledgerRecent', M8.ledgerRecent, M8.ledgerRecentHint,
          h('select', {
            className: 'sel',
            'aria-label': M8.ledgerRecent,
            disabled: props.saving === true,
            value: String(config.ledgerRecent ?? 10),
            onChange: (event) => props.onSave({ ledgerRecent: Number(event.target.value) }),
          }, [3, 5, 10, 15, 20, 30].map((value) =>
            h('option', { key: value, value: String(value) }, String(value))))),
        row('checkCommand', M8.checkCommand, M8.checkCommandHint,
          h('input', {
            className: 'fieldIn',
            type: 'text',
            spellCheck: false,
            'aria-label': M8.checkCommand,
            placeholder: M8.autoDetect,
            disabled: props.saving === true,
            value: props.checkDraft,
            onChange: (event) => props.onCheckDraft(event.target.value),
            onBlur: () => props.onCommitCheck(),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                props.onCommitCheck()
                if (typeof event.preventDefault === 'function') event.preventDefault()
              }
            },
          })),
        props.toast
          ? h('p', {
            className: 'notice' + (props.toast.kind === 'ok' ? ' notice--ok' : ''),
          }, props.toast.text)
          : null,
      )
    }

    /**
     * 过程层全量列表（第 2 段）：「查看全部 26 份」点开的预览层。
     *
     * 数据来自 `&devlogs=all`（只列文件名 + stat），**不预读任何正文**：
     * 每一行的「看」才去拉那一个文件。列表在预览层里滚动，不做分页。
     */
    function M8AllDevlogs(props) {
      const list = props.list ?? null
      const files = Array.isArray(list?.files) ? list.files : []
      const loading = list === null || list.loading === true
      return h('section', { className: 'viewer', 'aria-label': '全部 devlog' },
        h('div', { className: 'vhead' },
          h('button', { type: 'button', className: 'back', onClick: () => props.onBack() },
            m8pIcon('chevron-left', 10), ' ', M8.viewerBack),
          h('span', { className: 'vt' }, M8.allDevlogsTitle),
          h('span', { className: 'vm' },
            `${loading ? M8.nothing : files.length} ${M8.copies} · ${M8.allDevlogsNote}`)),
        loading
          ? h('p', { className: 'vempty' }, M8.viewerLoading)
          : list.reason !== undefined && list.reason !== null && files.length === 0
            ? h('p', { className: 'vempty' }, `${M8.viewerFailed}：${String(list.reason)}`)
            : files.length === 0
              ? h('p', { className: 'vempty' }, M8.devlogsEmpty)
              : h('div', { className: 'doclist' },
                files.map((file) => {
                  const kb = m8pKb(file.size)
                  const id = String(file.name ?? '').replace(/^t-(\d{8})-(\d{2})_.*$/, 't-$1-$2')
                  const title = String(file.name ?? '').replace(/^t-\d{8}-\d{2}_?/, '').replace(/\.md$/, '')
                  return h('div', { className: 'drow', key: file.path },
                    h('span', { className: 'dname', title: String(file.path ?? '') },
                      `${id} ${title}`),
                    h('span', { className: 'dsize' },
                      kb === null
                        ? M8.nothing
                        : [h('span', { key: 'b', className: 'bar', style: { '--v': m8pBarValue(file.size, 16), width: '18px' } }),
                          h('span', { key: 'n' }, kb)]),
                    h('span', { className: 'ddate' }, m8pDate(file.modifiedAt)),
                    h('span', { className: 'dacts' },
                      h('button', {
                        type: 'button', className: 'lk',
                        disabled: props.busy === true,
                        onClick: () => props.onView(file),
                      }, '看')))
                })))
    }

    /**
     * 写模板的确认层（第 4 段；Q12 之后被四个入口共用）。
     *
     * 三条必须摊开的事：**目标路径**、**会写哪几个文件**、**这个模板不带自检脚本**。
     * 最后一条是按已拍板 Q4 的降级条款如实告知 —— 不许让「建好了」看起来像「自检过了」。
     *
     * `via`（`new` / `init` / `seed`）只换标题与按钮动词：
     * 「新建项目」写的是凭空造出来的东西，「初始化」补的是已有项目缺的那几个，
     * 「补第一行账」只插一行 —— 三件事用同一个动词会让人以为后果一样。
     */
    function M8CreateConfirm(props) {
      const pending = props.pending ?? {}
      const via = typeof pending.via === 'string' ? pending.via : 'new'
      const files = Array.isArray(pending.files) ? pending.files : []
      const skipped = Array.isArray(pending.skipped) ? pending.skipped : []
      const foreign = Number(pending.foreign) || 0
      const loading = pending.loading === true
      const refused = loading !== true && pending.ok !== true
      const title = M8.modalTitleOf(via)
      return h('section', { className: 'acts', 'aria-label': title },
        h('div', { className: 'state' }, m8pIcon(via === 'seed' ? 'check-square' : 'plus', 11), title),
        h('p', { className: 'hint' }, h('span', null, M8.openExistingTarget)),
        h('p', { className: 'le-d mono regpath', title: String(pending.path ?? '') },
          String(pending.path ?? '')),
        loading ? h('p', { className: 'hint' }, h('span', null, M8.createConfirmLoading)) : null,
        refused
          ? h('p', { className: 'hint' }, m8pIcon('alert', 11),
            h('span', null, `${M8.createPreflightFailed}：${String(pending.reason ?? '')}`))
          : null,
        loading || refused ? null : [
          // 目录里原本就有别的东西：如实报数，并说清「一个都不碰」。
          foreign > 0
            ? h('p', { className: 'hint' }, m8pIcon('info', 11),
              h('span', null, `${M8.createForeignBefore}${foreign}${M8.createForeignAfter}`))
            : null,
          h('p', { className: 'hint' }, h('span', null, `${M8.createWillWrite}（${files.length} 项）`)),
          h('div', { className: 'leblock' },
            files.length === 0
              ? h('p', { className: 'le-d' }, M8.createNoFiles)
              : files.map((file) => h('p', { key: file.path, className: 'le-d mono' },
                // 追加（账表已有正文）要标得跟新建不一样，否则看不出「这个文件本来就在」。
                `${file.kind === 'dir' ? '▸ ' : file.kind === 'append' ? '~ ' : '+ '}${file.path}`))),
          // 已存在 → 跳过（不覆盖）。这是「容错」的另一半，必须让人看见。
          skipped.length > 0
            ? h('div', { className: 'leblock' },
              h('p', { className: 'le-t' }, `${M8.createSkippedTitle}（${skipped.length} 项）`),
              skipped.map((file) => h('p', { key: file.path, className: 'le-d mono' },
                `= ${file.path}`)))
            : null,
          pending.checkNote ? h('p', { className: 'hint' }, m8pIcon('info', 11),
            h('span', null, String(pending.checkNote))) : null,
        ],
        h('div', { className: 'arow' },
          h('button', {
            type: 'button', className: 'btn btn--primary',
            disabled: props.busy === true || loading || refused,
            onClick: () => props.onConfirm(),
          }, props.busy === true ? M8.createConfirmLoading : (via === 'seed' ? M8.seedGo : M8.createConfirmGo)),
          h('button', {
            type: 'button', className: 'btn btn--secondary',
            disabled: props.busy === true,
            onClick: () => props.onCancel(),
          }, M8.createConfirmCancel)))
    }

    /**
     * 「手动选择文件」的勾选层（Q12，2026-12-03 项目主拍板「勾选清单」口径）。
     *
     * 与 `M8CreateConfirm` 的差别只有一处：**哪些文件要写由人勾**。
     * 清单来源是 Host 的 `selectable`（模板里**真有**的那几个，不是界面自己编的），
     * 所以模板变了这层不用改。一个都不勾 = 什么都不写（按钮置灰并写明），
     * 不做「不勾就当全选」——那会让人以为取消勾选是白点。
     */
    function M8PickFiles(props) {
      const pending = props.pending ?? {}
      const candidates = Array.isArray(pending.selectable) ? pending.selectable : []
      const skippedSet = new Set((Array.isArray(pending.skipped) ? pending.skipped : [])
        .map((file) => file.path))
      const chosen = new Set(Array.isArray(props.chosen) ? props.chosen : [])
      const loading = pending.loading === true
      const refused = loading !== true && pending.ok !== true
      const toggle = (path) => { if (typeof props.onToggle === 'function') props.onToggle(path) }
      return h('section', { className: 'acts', 'aria-label': M8.pickFilesTitle },
        h('div', { className: 'state' }, m8pIcon('check-square', 11), M8.pickFilesTitle),
        h('p', { className: 'hint' }, h('span', null, M8.openExistingTarget)),
        h('p', { className: 'le-d mono regpath', title: String(pending.path ?? '') },
          String(pending.path ?? '')),
        loading ? h('p', { className: 'hint' }, h('span', null, M8.createConfirmLoading)) : null,
        refused
          ? h('p', { className: 'hint' }, m8pIcon('alert', 11),
            h('span', null, `${M8.createPreflightFailed}：${String(pending.reason ?? '')}`))
          : null,
        loading || refused ? null : [
          // ⚠️ 「已有就跳过」这句只在**真有**已存在文件时才写（2026-12-03 真机目视到）：
          // 无条件拼上去，会让一个全新的空目录也显示「已有就跳过」，那是假话。
          h('p', { className: 'hint' }, h('span', null,
            skippedSet.size > 0
              ? `${M8.pickFilesPicked} ${chosen.size} 项 · ${M8.pickFilesSomeExist}`
              : `${M8.pickFilesPicked} ${chosen.size} 项 · ${M8.pickFilesAllNew}`)),
          h('div', { className: 'leblock' },
            candidates.length === 0
              ? h('p', { className: 'le-d' }, M8.createNoFiles)
              : candidates.map((path) => h('label', {
                key: path,
                className: 'le-d mono',
                // 勾选行本身就是说明：已有 → 标「已有」并且仍然可勾（勾了也只是跳过，
                // 不勾就完全不提它），让人自己决定清单长什么样。
                title: skippedSet.has(path) ? M8.createSkippedTitle : path,
              },
              h('input', {
                type: 'checkbox',
                checked: chosen.has(path),
                onChange: () => toggle(path),
              }),
              `  ${path}${skippedSet.has(path) ? `（${M8.createSkippedTitle}）` : ''}`))),
          chosen.size === 0
            ? h('p', { className: 'hint' }, m8pIcon('info', 11), h('span', null, M8.pickNone))
            : null,
        ],
        h('div', { className: 'arow' },
          h('button', {
            type: 'button', className: 'btn btn--primary',
            // 一个都没勾就不给按：按下去也不该写盘，与其静默空跑不如置灰写明。
            disabled: props.busy === true || loading || refused || chosen.size === 0,
            onClick: () => props.onConfirm(),
          }, props.busy === true ? M8.createConfirmLoading : M8.createConfirmGo),
          h('button', {
            type: 'button', className: 'btn btn--secondary',
            disabled: props.busy === true,
            onClick: () => props.onCancel(),
          }, M8.createConfirmCancel)))
    }

    /**
     * 「登记新工作区」的确认层（2026-12-01 项目主拍板：加确认 + 改文案）。
     *
     * 为什么单独一层而不是直接登记：选目录只是「挑了个目标」，登记是**绑定写入**，
     * 一次点击干两件事且不可撤 —— 项目主真机上就撞到「我没点加入就自动加入了」。
     * 所以这里把路径**原样**摊开，让人看清楚再点「登记」。
     */
    function M8RegisterConfirm(props) {
      const path = String(props.path ?? '')
      return h('section', { className: 'acts', 'aria-label': M8.openExistingConfirmTitle },
        h('div', { className: 'state' }, m8pIcon('folder', 11), M8.openExistingConfirmTitle),
        h('p', { className: 'hint' }, h('span', null, M8.openExistingTarget)),
        h('p', { className: 'le-d mono regpath', title: path }, path),
        props.listed === true
          ? h('p', { className: 'hint' }, m8pIcon('info', 11), h('span', null, M8.openExistingListed))
          : null,
        h('p', { className: 'hint' }, m8pIcon('info', 11), h('span', null, M8.openExistingConfirmHint)),
        h('div', { className: 'arow' },
          h('button', {
            type: 'button', className: 'btn btn--primary',
            disabled: props.busy === true,
            onClick: () => props.onConfirm(),
          }, props.busy === true ? M8.registeringLabel : M8.openExistingConfirmGo),
          h('button', {
            type: 'button', className: 'btn btn--secondary',
            disabled: props.busy === true,
            onClick: () => props.onCancel(),
          }, M8.openExistingConfirmCancel)))
    }

    /**
     * 「收尾并提交」的确认清单（第 3 段）。
     *
     * 需求原话：「必须先弹确认：列出将要提交的文件清单 + 条数」。清单来自 Host 的
     * 预检（`previewCloseoutFiles`：只算 id、不写盘），这里只负责画出来 + 明确说
     * **不 push**。
     */
    function M8ConfirmCommit(props) {
      const preview = props.preview ?? {}
      const files = Array.isArray(preview.files) ? preview.files : []
      return h('section', { className: 'acts', 'aria-label': '确认提交清单' },
        h('div', { className: 'state state--warn' }, m8pIcon('alert', 11), M8.confirmTitle),
        files.length === 0
          ? h('p', { className: 'hint' }, h('span', null, M8.confirmNoList))
          : h('div', { className: 'leblock' },
            h('p', { className: 'le-t' }, `${M8.confirmFiles} ${files.length} ${M8.items}`),
            files.map((file) => h('p', { key: file.path, className: 'le-d mono' },
              `${file.kind === 'new' ? '+ ' : '~ '}${file.path}`))),
        h('p', { className: 'hint' },
          m8pIcon('info', 11), h('span', null, M8.confirmNoPush)),
        h('div', { className: 'arow' },
          h('button', {
            type: 'button', className: 'btn btn--primary',
            disabled: props.busy === true,
            onClick: () => props.onConfirm(),
          }, M8.confirmGo),
          h('button', {
            type: 'button', className: 'btn btn--secondary',
            onClick: () => props.onCancel(),
          }, M8.confirmCancel)))
    }

    /**
     * 面板内的覆盖层（modal）。
     *
     * ⚠️ 为什么要有它：表单原先直接插在页面流里，结果动作区的「收尾 / 收尾并提交」
     * 和表单自己的同名按钮**同时可见**，看起来像两排重复按钮（2026-11-29 真机目视）。
     * 光靠「表单打开时不渲染动作区」还不够 —— 地图、配置条仍然露在下面，视觉上
     * 分不清哪块才是当前该操作的。所以：
     *   · 这一层铺满 `.m8p-root`（`position:absolute; inset:0`）；
     *   · 半透明背板挡住底下的内容；
     *   · 面板内部自己滚（`overflow:auto`），保证 560px 高窗口下按钮也能滚到。
     *
     * 不引 portal、不挂在 document.body 上：这个面板本来就是右栏里的一个子树，
     * 覆盖它自己那一块就够；挂到 body 会盖住整个 DSH 界面，也会丢主题变量。
     */
    function M8Modal(props) {
      return h('div', { className: 'm8modal', role: 'dialog', 'aria-modal': 'true' },
        h('div', { className: 'm8modal-backdrop', onClick: () => props.onBackdrop?.() }),
        h('div', { className: 'm8modal-panel' },
          h('div', { className: 'm8modal-head' },
            h('span', { className: 'cur' }, props.title ?? ''),
            h('button', {
              type: 'button', className: 'm8modal-x', 'aria-label': '关闭',
              onClick: () => props.onClose?.(),
            }, '×')),
          h('div', { className: 'm8modal-body' }, props.children)))
    }

    /** 「取消管理 / 恢复管理」确认层（2026-12-08）：只写插件登记簿，不动项目文件。 */
    function M8ManageConfirm(props) {
      const action = props.pending?.action === 'unmanage' ? 'unmanage' : 'manage'
      const title = action === 'unmanage' ? M8.unmanageTitle : M8.manageRestoreTitle
      const body = action === 'unmanage' ? M8.unmanageBody : M8.manageRestoreBody
      return h('section', { className: 'acts', 'aria-label': title },
        h('div', { className: 'state' }, m8pIcon('folder', 11), title),
        h('p', { className: 'le-d mono regpath', title: String(props.pending?.root ?? '') },
          String(props.pending?.title ?? props.pending?.root ?? '')),
        h('p', { className: 'hint' }, m8pIcon('info', 11), h('span', null, body)),
        h('div', { className: 'arow' },
          h('button', {
            type: 'button', className: 'btn btn--primary',
            disabled: props.busy === true,
            onClick: () => props.onConfirm(),
          }, action === 'unmanage' ? M8.unmanageConfirmGo : M8.manageConfirmGo),
          h('button', {
            type: 'button', className: 'btn btn--secondary',
            onClick: () => props.onCancel(),
          }, M8.createConfirmCancel)))
    }

    /** 「真删除」确认层（2026-12-08）：移除工作区登记，不删目录 / 文件 / 会话。 */
    function M8DeleteConfirm(props) {
      return h('section', { className: 'acts', 'aria-label': M8.deleteTitle },
        h('div', { className: 'state state--warn' }, m8pIcon('alert', 11), M8.deleteTitle),
        h('p', { className: 'le-d mono regpath', title: String(props.pending?.root ?? '') },
          String(props.pending?.title ?? props.pending?.root ?? '')),
        h('p', { className: 'hint' }, m8pIcon('info', 11), h('span', null, M8.deleteBody)),
        h('div', { className: 'arow' },
          h('button', {
            type: 'button', className: 'btn btn--primary',
            disabled: props.busy === true,
            onClick: () => props.onConfirm(),
          }, props.busy === true ? M8.registeringLabel : M8.deleteConfirmGo),
          h('button', {
            type: 'button', className: 'btn btn--secondary',
            onClick: () => props.onCancel(),
          }, M8.createConfirmCancel)))
    }

    /**
     * 接策划弹层（Q21，2026-12-04）：给一段**可复制**的提示词，不替项目主发消息。
     *
     * 为什么不做成「点一下自动开拆」：那等于插件替项目主向模型下指令，而拆解质量
     * 取决于他当时想看什么、想改哪条。给一段能改的提示词，比替他按下回车更有用。
     *
     * 复制按钮失败时要明说（`intakeCopyFailed`），不许静默什么都不发生 ——
     * 剪贴板在 file:// 或权限受限时真会失败。
     */
    function M8Intake(props) {
      const [copied, setCopied] = useState(null) // null | 'ok' | 'fail'
      const prompt = String(props.prompt ?? '')
      const copy = () => {
        Promise.resolve(m8CopyText(prompt)).then(
          (ok) => setCopied(ok === true ? 'ok' : 'fail'),
          () => setCopied('fail'),
        )
      }
      return h(M8Modal, {
        title: M8.intakeTitle,
        onClose: () => props.onClose?.(),
        onBackdrop: () => props.onClose?.(),
      },
      h('div', { className: 'intake' },
        h('p', { className: 'intake-note' }, M8.intakeBody),
        h('pre', { className: 'intake-pre' }, prompt),
        copied === 'ok' ? h('p', { className: 'intake-ok' }, M8.intakeCopied) : null,
        copied === 'fail' ? h('p', { className: 'intake-fail' }, M8.intakeCopyFailed) : null,
        h('div', { className: 'intake-acts' },
          h('button', {
            type: 'button', className: 'btn btn--primary newbtn',
            onClick: copy,
          }, M8.intakeCopy),
          h('button', {
            type: 'button', className: 'newbtn newbtn--ghost',
            onClick: () => props.onClose?.(),
          }, M8.intakeClose))))
    }

    /**
     * 窗口回到前台时重取一次收尾预检（3-b，2026-11-30 项目主拍板）。
     *
     * 为什么需要：令牌是「在对话里说一句口令」发出来的，而这时候项目页可能**已经
     * 开着**。预检只在 `openProject` 时取一次，所以按钮不会自己变亮 —— 用户必须
     * 回一级页再点进来。昨晚就是这么白等了一轮。
     *
     * 三条约束（项目主原话）：
     *   · **不做轮询** —— 轮询哪怕没人看也在打接口；
     *   · **只在页面可见时打一次** —— `visibilityState === 'hidden'` 直接跳过；
     *   · **卸载时必须移除监听** —— 所以返回一个 disposer，由调用方在 effect 清理里调。
     *
     * 单独抽成纯函数是为了能被离线断言直接打：用一个假的 `target` 计数即可，
     * 不必真的挂到浏览器 window 上。
     *
     * @param {{addEventListener?: Function, removeEventListener?: Function}} target 通常是 window
     * @param {() => void} refetch
     * @param {{visibility?: () => string}} [options] 可见性来源（默认读 target.document）
     * @returns {() => void} 移除监听（幂等）
     */
    function m8FocusRefetch(target, refetch, options = {}) {
      const canAdd = target !== null && target !== undefined
        && typeof target.addEventListener === 'function'
        && typeof target.removeEventListener === 'function'
      if (!canAdd || typeof refetch !== 'function') return () => {}
      const readVisibility = typeof options.visibility === 'function'
        ? options.visibility
        : () => {
          try {
            const doc = target.document ?? globalThis.document
            return typeof doc?.visibilityState === 'string' ? doc.visibilityState : 'visible'
          } catch { return 'visible' }
        }
      let done = false
      const onFocus = () => {
        if (done) return
        // 只在页面真的可见时打一次接口；后台标签页聚焦事件不该触发请求。
        if (readVisibility() === 'hidden') return
        try { refetch() } catch { /* 预检失败不影响页面 */ }
      }
      try { target.addEventListener('focus', onFocus) } catch { return () => {} }
      return () => {
        if (done) return
        done = true
        try { target.removeEventListener('focus', onFocus) } catch { /* 已卸载 */ }
      }
    }

    /**
     * 收尾表单的**纯逻辑**：把六个输入框收敛成一条账行 entry。
     *
     * 单独抽出来（而不是留在组件里）有两个原因：
     *   ① 校验规则要能被离线测试直接打，不靠渲染猜；
     *   ② 「四段留空写哪句」是个会被改的决策 —— 放在一处，改的时候不会漏。
     *
     * 规则（第 2 段的分级方案）：
     *   · 标题 ≤15 字、结论 ≤20 字，都必填（与 `validateLedgerEntry` 同一口径）；
     *   · 四段**全空** → 四段都写「本份由界面收尾生成，正文未填。」；
     *   · 只填了一部分 → 空的那几段写 `（未填）`，让「有人填过、这段没填」看得出来。
     *
     * ⚠️ 刻意**不写**「（待填）」：那是 `renderDevlog` 的兜底文案，意思是「本该有人填
     * 却漏了」。界面收尾时四段空着是**正常状态**（界面本来就不收四段），用同一句话会
     * 把「正常」显示成「失误」—— 2026-11-29 的 `t-20261129-02` 就是这么误导的。
     *
     * @param {{title?: string, conclusion?: string, next?: string, status?: string,
     *          goal?: string, confirmed_facts?: string, excluded_paths?: string, todos?: string}} fields
     * @returns {{ok: boolean, entry: object|null, error: string|null}}
     */
    function m8CloseoutEntry(fields) {
      const read = (key) => (typeof fields?.[key] === 'string' ? fields[key].trim() : '')
      const title = read('title')
      const conclusion = read('conclusion')
      if (title === '' || conclusion === '') {
        return { ok: false, entry: null, error: M8.formRequired }
      }
      if (title.length > 15 || conclusion.length > 20) {
        return {
          ok: false,
          entry: null,
          error: M8.formTooLong.replace('{t}', String(title.length)).replace('{c}', String(conclusion.length)),
        }
      }
      const sections = {
        goal: read('goal'),
        confirmed_facts: read('confirmed_facts'),
        excluded_paths: read('excluded_paths'),
        todos: read('todos'),
      }
      const keys = ['goal', 'confirmed_facts', 'excluded_paths', 'todos']
      const allEmpty = keys.every((key) => sections[key] === '')
      for (const key of keys) {
        if (sections[key] !== '') continue
        sections[key] = allEmpty ? M8.formSectionsPlaceholder : M8.formEmptySections
      }
      return {
        ok: true,
        error: null,
        entry: {
          title,
          conclusion,
          // `status` 只允许账本四值；给别的值就让 validateLedgerEntry 去拒，不在这里偷偷改。
          status: typeof fields?.status === 'string' && fields.status !== '' ? fields.status : 'done',
          next: read('next') === '' ? '—' : read('next'),
          sections,
        },
      }
    }

    /**
     * 收尾表单（分级方案 A 的改良版）。
     *
     * 分三档：
     *   · **必填** 标题（≤15 字）+ 结论（≤20 字）—— 这两个进账行，空着账本就不能看；
     *   · **可选** 四段正文 —— 留空时写「本份由界面收尾生成，正文未填」，
     *     **不写「（待填）」**（那看起来像「有人忘了填」，而不是「这就是全部」）;
     *   · 顶部一句小字：要完整四段，去对话里说「任务收尾」让 agent 写。
     *
     * 为什么 UI 也能写：设计稿的动作区只有两个按钮，没有表单；但「点一下收尾」如果
     * 只能产出空壳，那条账行等于污染账本（2026-11-29 `t-20261129-02` 就是这么来的）。
     * 所以加这一层最小输入，而不是让界面假装自己能写完整 devlog。
     */
    function M8CloseoutForm(props) {
      const [title, setTitle] = useState('')
      const [conclusion, setConclusion] = useState('')
      const [goal, setGoal] = useState('')
      const [facts, setFacts] = useState('')
      const [excluded, setExcluded] = useState('')
      const [todos, setTodos] = useState('')
      const [error, setError] = useState(null)

      const submit = (commit) => {
        const made = m8CloseoutEntry({
          title,
          conclusion,
          goal,
          confirmed_facts: facts,
          excluded_paths: excluded,
          todos,
        })
        if (made.ok !== true) { setError(made.error); return }
        setError(null)
        props.onSubmit(made.entry, commit)
      }

      // 缺口令时**表单能填、提交按钮锁**（项目主 2026-11-30 拍板：「可以看，不能交」）。
      // 只有 `tokenReady === false` 才锁；`undefined`（老调用方 / 测试没传）按「不锁」处理，
      // 免得把一个未传的 prop 误判成缺口令。
      const submitOff = props.tokenReady === false

      const field = (key, label, value, onChange, rows, hint) => h('div', { className: 'crow', key },
        h('div', null,
          h('div', { className: 'clabel' }, label),
          hint ? h('p', { className: 'chint' }, hint) : null),
        h('div', { className: 'cctl' },
          rows === 1
            ? h('input', {
              className: 'fieldIn', type: 'text', spellCheck: false,
              'aria-label': label, value,
              onChange: (event) => onChange(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') { if (typeof event.preventDefault === 'function') event.preventDefault() }
              },
            })
            : h('textarea', {
              className: 'fieldIn', rows, spellCheck: false,
              'aria-label': label, value,
              onChange: (event) => onChange(event.target.value),
            })))

      return h('div', { className: 'cfg cfgform' },
        h('div', { className: 'hier' },
          h('span', { className: 'cur' }, M8.formTitle)),
        // 缺口令时**也要能看表单**（项目主 2026-11-30 拍板：可以看，不能交）。
        // ⚠️ 这条提示必须在**打开表单时就在顶部**，不能等填完 6 个框点提交才说 ——
        //    填完才被告知「缺口令」比不让点更挫败。所以它读的是 props.tokenReady，
        //    而不是提交失败后的返回值。
        props.tokenReady === false
          ? h('div', { className: 'state state--warn formwarn' },
            m8pIcon('lock', 11), M8.noTokenFormLine)
          : null,
        // 那句小字**单独一行**：塞进 `.hier` 的右侧（`.cnt`）在 560px 下会折成两行
        // 并被裁掉半边（2026-11-29 真机目视到的）。它是要人读的，不是装饰。
        h('p', { className: 'chint formnote' }, M8.formNote),
        field('title', M8.formTaskTitle, title, setTitle, 1, M8.formTaskTitleHint),
        field('conclusion', M8.formConclusion, conclusion, setConclusion, 1, M8.formConclusionHint),
        h('p', { className: 'chint' }, `${M8.formSections} · ${M8.formSectionsHint}`),
        field('goal', M8.formGoal, goal, setGoal, 2),
        field('facts', M8.formFacts, facts, setFacts, 2),
        field('excluded', M8.formExcluded, excluded, setExcluded, 2),
        field('todos', M8.formTodos, todos, setTodos, 2),
        error !== null ? h('p', { className: 'notice' }, error) : null,
        h('div', { className: 'arow' },
          // 缺口令时这两个按钮置灰并写明原因；**表单本身仍然可以填**（草稿不落盘，
          // 提交那一下才会被闸①拦住，所以先填不浪费）。
          h('button', {
            type: 'button', className: 'btn btn--primary',
            disabled: submitOff,
            title: submitOff ? M8.noTokenHint : undefined,
            onClick: () => { if (!submitOff) submit(false) },
          }, M8.closeout),
          h('button', {
            type: 'button', className: 'btn btn--secondary',
            disabled: submitOff,
            title: submitOff ? M8.noTokenHint : undefined,
            onClick: () => { if (!submitOff) submit(true) },
          }, M8.closeoutCommit),
          h('button', {
            type: 'button', className: 'btn btn--secondary',
            onClick: () => props.onCancel(),
          }, M8.formCancel)))
    }

    /** [看] 的面板内预览（不跳页）。 */
    function M8Viewer(props) {
      const file = props.file ?? null
      const body = file === null || file.loading === true
        ? h('p', { className: 'vempty' }, M8.viewerLoading)
        : file.found !== true
          ? h('p', { className: 'vempty' }, `${M8.viewerFailed}：${String(file.reason ?? M8.requestFailed)}`)
          : h('div', {
            className: 'vbody',
            // 渲染器整篇先转义再套结构（与模块三复盘报告同一函数），
            // 注入的 HTML 只可能是它自己产出的标签。
            dangerouslySetInnerHTML: { __html: renderMarkdown(file.text ?? '') },
          })
      return h('section', { className: 'viewer', 'aria-label': '文件预览' },
        h('div', { className: 'vhead' },
          h('button', { type: 'button', className: 'back', onClick: () => props.onBack() },
            m8pIcon('chevron-left', 10), ' ', M8.viewerBack),
          h('span', { className: 'vt', title: String(file?.path ?? '') }, String(file?.path ?? '')),
          // Q16：预览页头部也要有「编辑」—— 「打开看了有问题编辑」这个流程
          // 在预览层就断了的话，人还得退回去再找那一行，白绕一圈。
          h('button', {
            type: 'button', className: 'lk',
            title: '用系统默认程序编辑',
            disabled: file === null || file?.found !== true || typeof props.onEdit !== 'function',
            onClick: () => { if (typeof props.onEdit === 'function') props.onEdit(file) },
          }, M8.editInSystem),
          h('span', { className: 'vm' }, file?.size ? m8pKb(file.size) + ' KB' : '')),
        body)
    }

    /** ⑤ 知识层目录页（§8.3）：各最近 12 份。 */
    function M8DocsPage(props) {
      const dir = props.dir ?? {}
      const files = Array.isArray(dir.files) ? dir.files : []
      return h('div', null,
        h('div', { className: 'dochead' },
          h('button', { type: 'button', className: 'back', onClick: () => props.onBack() },
            m8pIcon('chevron-left', 10), ' ', M8.docsBack),
          h('span', { className: 'dt' }, `${String(dir.dir ?? '')}/`),
          h('span', { className: 'dm' }, `${Number(dir.total) || 0} ${M8.copies} · ${M8.docsCap}`)),
        h('div', { className: 'doclist' },
          files.map((file) => {
            const kb = m8pKb(file.size)
            return h('div', { className: 'drow', key: file.path },
              h('span', { className: 'dname', title: String(file.path ?? '') }, String(file.name ?? '')),
              h('span', { className: 'dsize' },
                kb === null
                  ? M8.nothing
                  : [
                    h('span', { key: 'b', className: 'bar', style: { '--v': m8pBarValue(file.size, 20), width: '18px' } }),
                    h('span', { key: 'n' }, kb),
                  ]),
              h('span', { className: 'ddate' }, m8pDate(file.modifiedAt)),
              h('span', { className: 'dacts' },
                h('button', {
                  type: 'button', className: 'lk',
                  disabled: file.exists === false || props.busy === true,
                  onClick: () => props.onView(file),
                }, '看'),
                h('button', {
                  type: 'button', className: 'lk',
                  disabled: file.exists === false || props.openable === false,
                  onClick: () => props.onOpenInSystem(file),
                }, M8.openInSystem)))
          })),
        h('p', { className: 'dfoot' }, M8.docsFoot))
    }

    /** 一级页的一张卡（整卡是 button，§8.1）。 */
    /**
     * 一级页的一张卡（2026-12-08 项目主拍板：卡上带「起名框 / 管理 / 取消管理 / 真删除」）。
     *
     * ⚠️ 整卡是 div 而不是 button：受管项目卡上有输入框（项目名），把 input 嵌进
     * button 既不合法、点击也会顺带触发「打开项目」。所以改成 div + 显式判
     * `target.closest('input, button')`：点输入框/按钮不冒泡成打开，点其余区域照常打开。
     */
    function M8ProjectCard(props) {
      const item = props.item ?? {}
      const ledger = Number(item.ledgerRows) || 0
      const latest = m8pIdDate(item.latestArchiveId)
      const managed = m8pIsManaged(item)
      const isDefault = item.isDefault === true
      const displayName = typeof item.displayName === 'string' ? item.displayName : ''
      const [draft, setDraft] = useState(displayName)
      // 重读列表 / 别处改名后把草稿同步回来，别把旧名字留在卡上。
      useEffect(() => { setDraft(displayName) }, [displayName, item.root])

      const commit = () => {
        const next = draft.trim()
        if (next === displayName) return
        if (typeof props.onRename === 'function') props.onRename(item.root, next)
      }
      const open = (event) => {
        const target = event?.target
        if (target !== null && target !== undefined && typeof target.closest === 'function'
          && target.closest('input, button') !== null) return
        if (typeof props.onOpen === 'function') props.onOpen(item)
      }
      const badgeText = isDefault ? M8.defaultWorkspace : (managed ? M8.managed : M8.unmanaged)
      return h('div', {
        className: 'pcard' + (isDefault ? ' pcard--default' : ''),
        role: 'button',
        tabIndex: 0,
        title: String(item.root ?? ''),
        // 屏读器与 UI 自动化靠它认出「这是哪个项目」，而不是一串拼接文本。
        'aria-label': `打开项目 ${String(item.title || item.root || '')} ${String(item.root ?? '')}`,
        onClick: open,
        onKeyDown: (event) => {
          if (event.key === 'Enter' && event.target === event.currentTarget
            && typeof props.onOpen === 'function') props.onOpen(item)
        },
      },
      h('span', { className: 'pc-head' },
        h('span', { className: 'pc-name', title: String(item.title || item.root || '') },
          String(item.title || item.root || '')),
        // 起名框只给受管项目（2026-12-08 项目主定：非受管项目不用做）。
        managed && typeof props.onRename === 'function'
          ? h('input', {
            className: 'pc-rename',
            type: 'text',
            maxLength: 40,
            placeholder: M8.projectNamePlaceholder,
            value: draft,
            'aria-label': '项目名',
            title: M8.projectNamePlaceholder,
            onClick: (event) => event.stopPropagation(),
            onInput: (event) => setDraft(event.target.value),
            onKeyDown: (event) => {
              event.stopPropagation()
              if (event.key === 'Enter') event.currentTarget.blur()
              if (event.key === 'Escape') { setDraft(displayName); event.currentTarget.blur() }
            },
            onBlur: commit,
          })
          : null),
      h('span', { className: 'pc-path' }, String(item.root ?? '')),
      h('span', { className: 'pc-rule' }),
      h('span', { className: 'pc-bottom' },
        h('span', { className: 'pc-stats' },
          M8.ledgerCount, ' ', h('b', null, String(ledger)), ' ', M8.ledgerRowsSuffix, ' · ',
          latest === null ? M8.notClosedYet : [M8.latestCloseout, ' ', h('b', { key: 'd' }, latest)]),
        h('span', {
          className: 'badge ' + (isDefault ? 'badge--default' : managed ? 'badge--on' : 'badge--off'),
        }, badgeText)),
      managed
        ? h('span', { className: 'pc-actions' },
          h('button', {
            type: 'button', className: 'pact',
            onClick: (event) => { event.stopPropagation(); props.onUnmanage?.(item) },
          }, M8.unmanage))
        : isDefault
          ? null
          : h('span', { className: 'pc-actions' },
            h('button', {
              type: 'button', className: 'pact pact--primary',
              onClick: (event) => { event.stopPropagation(); props.onManage?.(item) },
            }, M8.manage),
            h('button', {
              type: 'button', className: 'pact pact--danger',
              disabled: typeof item.workspaceId !== 'string' || item.workspaceId === '',
              title: M8.deleteBody,
              onClick: (event) => { event.stopPropagation(); props.onDelete?.(item) },
            }, M8.deleteProject)))
    }

    /** 一级页（§8.1）：断点 460 / 640 由 CSS container query 负责。 */
    function M8ProjectsPage(props) {
      const list = Array.isArray(props.list) ? props.list : []
      const phase = props.phase
      const empty = list.length === 0 && phase !== 'loading' && phase !== 'idle'
      // 「登记新工作区」：有动作才可点；没有动作时**同样置灰**并写明原因
      // （原来这条只写了 `if` 兜底、按钮看起来能点、点了没反应，比置灰更糟）。
      const canOpenExisting = props.onOpenExisting !== undefined
      // 2026-12-08 分区：上=受管，下=非受管（默认工作区也放在下面一组，
      // 但卡片自己标「默认工作区」且不给管理/删除按钮）。
      const groups = m8pPartitionProjects(list)
      const unmanagedRows = [...groups.defaults, ...groups.unmanaged]
      const card = (item) => h(M8ProjectCard, {
        key: item.root,
        item,
        onOpen: props.onOpen,
        onRename: props.onRename,
        onManage: props.onManage,
        onUnmanage: props.onUnmanage,
        onDelete: props.onDelete,
      })
      return h('div', null,
        h('header', { className: 'projhead' },
          h('div', null,
            h('h1', null, M8.title),
            h('p', { className: 'projsub' }, `${list.length} ${M8.workspaces}`)),
          list.length > 0
            // 头部并排两个入口：主「+ 新建项目」（本轮置灰）、次「登记新工作区」（已接）。
            // 列表非空时**只有这里**有「登记新工作区」—— 空态 ① 由主按钮接管，
            // 两个位置不同时出现同一个动作（§8.1 的「一屏只有一个主操作」不变）。
            ? h('div', { className: 'projacts' },
              h('button', {
                type: 'button', className: 'newbtn newbtn--ghost',
                disabled: canOpenExisting === false,
                title: props.openExistingHint ?? M8.noPicker,
                onClick: () => { if (canOpenExisting) props.onOpenExisting() },
              }, m8pIcon('folder', 11), M8.openExisting),
              // Q21：接策划 = 技能 + 入口各一半。插件这一半只给**一段可复制的提示词**，
              // 不发消息、不拆解 —— 拆解归 `proj-intake` 技能 + 模型读策划。
              // ⚠️ 为什么不做成「点一下就自动开拆」：那等于插件替项目主向模型下指令，
              // 而拆解的质量取决于项目主当时想看什么、改哪条。给一段能改的提示词，
              // 比替他按下回车更有用。
              h('button', {
                type: 'button', className: 'newbtn newbtn--ghost',
                title: M8.intakeHint,
                onClick: () => { props.onIntake?.() },
              }, m8pIcon('info', 11), M8.intake),
              h('button', {
                type: 'button', className: 'btn btn--primary newbtn',
                disabled: props.onCreate === undefined,
                title: props.createHint,
                onClick: () => { if (props.onCreate !== undefined) props.onCreate() },
              }, m8pIcon('plus', 11), M8.newProject))
            : null),
        empty
          ? h('div', { className: 'empty' },
            h('span', { className: 'eicon' }, m8pIcon('folder', 24)),
            h('h2', null, M8.emptyProjectsTitle),
            h('p', { className: 'ep' }, M8.emptyProjectsBody),
            h('div', { className: 'eacts' },
              h('button', {
                type: 'button', className: 'btn btn--primary ebtn',
                disabled: props.onCreate === undefined,
                title: props.createHint,
                onClick: () => { if (props.onCreate !== undefined) props.onCreate() },
              }, m8pIcon('plus', 12), M8.newProject),
              h('button', {
                type: 'button', className: 'elink',
                // 可点与否只看动作在不在（无能力时 Host 侧根本没这条 API）；
                // 置灰时**同样**给原因，不留「看着能点、点了没反应」。
                disabled: canOpenExisting === false,
                title: canOpenExisting ? props.openExistingHint : (props.openExistingHint ?? M8.noPicker),
                onClick: () => { if (canOpenExisting) props.onOpenExisting() },
              }, M8.openExisting)))
          : h('div', { className: 'pgrid-wrap' },
            groups.managed.length > 0
              ? h('section', { className: 'psect' },
                h('h2', { className: 'psect-h' }, `${M8.managed}（${groups.managed.length}）`),
                h('div', { className: 'pgrid' }, groups.managed.map(card)))
              : null,
            unmanagedRows.length > 0
              ? h('section', { className: 'psect' },
                h('h2', { className: 'psect-h' }, `${M8.unmanaged}（${unmanagedRows.length}）`),
                h('div', { className: 'pgrid' }, unmanagedRows.map(card)))
              : null),
        props.error !== null && props.error !== undefined
          ? h('p', { className: 'notice' }, String(props.error))
          : null,
        // C 段：一级页给一个「全局默认」入口（可改）。展开后是四个开关，
        // 与项目级同一套控件、同一套校验；说明里点明它是全机生效。
        h('div', { className: 'pglobal' },
          h('button', {
            type: 'button', className: 'cfgbar',
            'aria-expanded': props.globalOpen === true ? 'true' : 'false',
            onClick: () => props.onToggleGlobal(),
          },
          m8pIcon('sliders', 12),
          h('span', { className: 'nm' }, M8.globalConfig),
          h('span', { className: 'sum mono' }, String(props.globalPath ?? M8.nothing)),
          h('span', { className: 'chev' }, m8pIcon('chevron-down', 11))),
          props.globalOpen === true
            ? h(M8GlobalConfig, {
              config: props.globalConfig ?? {},
              path: props.globalPath,
              saving: props.savingGlobal === true,
              error: props.globalError,
              onSave: props.onSaveGlobal,
            })
            : null),
        h('div', { className: 'pfoot' }, h('span', null, M8.sortFoot), h('span', null, M8.registryFoot)))
    }

    /** 空态 ③（非受管）：**整页接管**，正常动作区不出现（§8.2）。 */
    function M8UnmanagedPage(props) {
      const missingProgress = props.hasProgress !== true
      const missingConfig = props.configExists !== true
      const missing = []
      if (missingProgress) missing.push('PROJECT_PROGRESS.md')
      if (missingConfig) missing.push('.dsh/handoff.yaml')
      // Q12：两个按钮现在都真接线；置灰只剩「宿主不给接口」这一种理由，且要说清。
      const blocked = props.blocked === true
      const blockedReason = String(props.blockedReason ?? M8.stage1Lock)
      return h('div', { className: 'empty' },
        h('span', { className: 'eicon', style: { color: 'var(--warn)' } }, m8pIcon('alert', 22)),
        h('h2', null, M8.unmanagedTitle),
        h('p', { className: 'ep' },
          missing.length === 0 ? M8.unmanagedBody : ['缺 ', h('code', null, missing.join(' 和 '))],
          h('br'),
          M8.unmanagedBody2),
        h('div', { className: 'eacts' },
          h('button', {
            type: 'button', className: 'btn btn--primary ebtn',
            disabled: blocked, title: blocked ? blockedReason : M8.initProjectHint,
            onClick: () => { if (!blocked && typeof props.onInit === 'function') props.onInit() },
          }, M8.initProject),
          h('button', {
            type: 'button', className: 'ebtn ebtn--line',
            disabled: blocked, title: blocked ? blockedReason : M8.pickFilesHint,
            onClick: () => { if (!blocked && typeof props.onPickFiles === 'function') props.onPickFiles() },
          }, M8.pickFiles)),
        h('p', { className: 'efine' }, M8.initNote))
    }

    // ── 模块八 · 两个页面（把 store 快照接到上面那堆视图件）─────────────

    /**
     * 一级页（项目列表，§8.1）。
     *
     * 排序：`lastUsedAt`（本地记录「打开过项目页」）→ 工作区 `updatedAt` 兜底 → 原序。
     * 断点 460 / 640 交给 CSS container query，React 侧不测宽度。
     */
    function LimbsProjectsPanel(props) {
      const store = props.store
      const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
      const [globalOpen, setGlobalOpen] = useState(false)
      // 接策划弹层（Q21）：一级页头部的「接策划」按钮开关。
      const [intakeOpen, setIntakeOpen] = useState(false)
      // 槽位是 session 作用域：把「我挂在哪个会话」交给 store，收尾请求才带得上它。
      // 只是定位用 —— 令牌仍只由「项目主喊口令」发（D0-1 边界不变）。
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
      useEffect(() => {
        if (typeof store.setSessionHint === 'function') store.setSessionHint(sessionId)
      }, [sessionId, store])

      useEffect(() => {
        if (state.loaded === false && state.phase === 'idle') void store.loadList()
      }, [state.loaded, state.phase, store])
      // 订阅官方工作区状态：侧栏删了 / 别处加了工作区，这里**自动跟上**，不用手动刷新。
      // 拿不到订阅源（老宿主 / 纯 TUI）就退回「只在进页面读一次」的老行为。
      useEffect(() => {
        if (typeof store.watchWorkspaces !== 'function') return undefined
        const source = m8WorkspaceSource(props.pluginCtx)
        if (source === null) return undefined
        return store.watchWorkspaces(source)
      }, [store, props.pluginCtx])
      useEffect(() => {
        // C 段：一级页要能显示「全局默认现在是什么」，进页面读一次。
        if (state.globalConfig === null || state.globalConfig === undefined) void store.loadGlobal()
      }, [state.globalConfig, store])

      // 忙闲必须在**这一层**读：一级页与二级页是同一个组件的两个分支，
      // 只有把 hook 放在分支之前，切页时 hook 顺序才不变（React 的硬约束）。
      // 读不到 = null = 按空闲处理（漏锁一次，好过永远点不了）。
      const sessionRunning = m8SessionRunning(props)

      // 「手动选择文件」勾中的路径 —— 必须在**面板这一层**：写模板的确认层
      // 一级页/二级页都要渲染，勾选状态也得跟着同一份，否则切页就丢。
      const [pickedFiles, setPickedFiles] = useState([])

      /**
       * 写模板 / 补账行的确认层。**一级页与二级页都调它**。
       *
       * ⚠️ 为什么抽成函数并且两页都挂（2026-12-03 真机踩到）：四个入口里
       * 「一键初始化」「手动选择文件」「补第一行账」**三个都在二级页**，
       * 而二级页是 `state.selected !== null` 时**提前 return** 的另一条分支 ——
       * 只在那一页后面挂 modal，等于三个按钮点了永远没反应（预检成功、弹窗不出现）。
       */
      const buildCreateModal = () => {
        const pending = state.pendingCreate
        const target = typeof pending?.path === 'string' ? pending.path : ''
        if (target === '') return null
        const via = typeof pending?.via === 'string' ? pending.via : 'new'
        return h(M8Modal, {
          key: 'create-project',
          title: M8.modalTitleOf(via),
          onClose: () => store.cancelCreate(),
          onBackdrop: () => store.cancelCreate(),
        }, via === 'pick'
          ? h(M8PickFiles, {
            pending,
            chosen: pickedFiles,
            busy: state.creating === true,
            onToggle: (path) => {
              setPickedFiles((current) => (current.includes(path)
                ? current.filter((item) => item !== path)
                : [...current, path]))
            },
            onCancel: () => store.cancelCreate(),
            // 勾选清单里「一个都没勾」时按钮本来就置灰，这里再兜一层：
            // 空数组传给 Host 会被当成「全套」，那是反的。
            onConfirm: () => {
              if (pickedFiles.length === 0) return
              void store.createProjectNow(props.pluginCtx, { files: pickedFiles })
            },
          })
          : h(M8CreateConfirm, {
            pending,
            busy: state.creating === true,
            onCancel: () => store.cancelCreate(),
            onConfirm: () => { void store.createProjectNow(props.pluginCtx) },
          }))
      }

      // 二级页：同一个组件里切视图（设计稿明确「不跳页」）。
      if (state.selected !== null) {
        return h(LimbsProjectDetailPage, {
          ...props,
          state,
          sessionRunning,
          buildCreateModal,
          pickedFiles,
          setPickedFiles,
        })
      }

      const globalRead = state.globalConfig ?? {}
      // 「登记新工作区」：选目录 → **确认层** → 登记 → 刷新列表，全程不写盘。
      // 能力在渲染时现探测，不缓存 —— 宿主能力缺席时要能给出**为什么灰**。
      const ability = m8OpenExistingAbility(props.pluginCtx)
      const openExisting = ability.ok
        ? () => { void store.openExisting(props.pluginCtx) }
        : undefined
      // 「新建项目」：选目录 → 预检（会写哪几个文件）→ 确认 → 真写 → 进二级页。
      const create = ability.ok
        ? () => { void store.beginCreate(props.pluginCtx) }
        : undefined
      const pending = state.pendingWorkspace
      const pendingPath = typeof pending?.path === 'string' ? pending.path : ''
      return h('div', { className: 'm8p-root' },
        state.phase === 'offline'
          ? h('p', { className: 'notice' }, M8.noBridge)
          : null,
        state.phase === 'offline'
          ? h('p', { className: 'notice' }, M8.noBridgeHint)
          : null,
        state.notice !== null && state.notice !== undefined
          ? h('p', { className: 'notice' + (state.notice.kind === 'ok' ? ' notice--ok' : '') },
            String(state.notice.text ?? state.notice))
          : null,
        // Q21 接策划弹层：一级页头部「接策划」打开，给一段可复制的提示词。
        intakeOpen
          ? h(M8Intake, {
            key: 'intake',
            prompt: M8.intakePrompt,
            onClose: () => setIntakeOpen(false),
          })
          : null,
        // 确认层铺在面板上，底下内容被盖住 —— 与收尾表单同一个 modal 口径，
        // 不引 portal（挂 body 会盖住整个 DSH 界面并丢主题变量）。
        pendingPath !== ''
          ? h(M8Modal, {
            key: 'register-workspace',
            title: M8.openExistingConfirmTitle,
            onClose: () => store.cancelPendingWorkspace(),
            onBackdrop: () => store.cancelPendingWorkspace(),
          }, h(M8RegisterConfirm, {
            path: pendingPath,
            listed: m8WorkspaceListed(state.list, pendingPath),
            busy: state.registering === true,
            onCancel: () => store.cancelPendingWorkspace(),
            onConfirm: () => { void store.confirmPendingWorkspace(props.pluginCtx) },
          }))
          : null,
        // 写模板的确认层：**先摊开会写哪几个文件**，点确认才落盘。
        // ⚠️ 这一页与二级页共用 `buildCreateModal()` —— 四个入口里三个在二级页触发，
        // 只在二级页挂会「什么都弹不出来」（2026-12-03 真机踩到）。
        buildCreateModal(),
        // 「取消管理 / 恢复管理」与「真删除」的确认层（2026-12-08）。
        // 管理动作只写插件登记簿；真删除只移除 DSH 工作区登记 —— 都要先确认。
        state.pendingManage !== null && state.pendingManage !== undefined
          ? h(M8Modal, {
            key: 'manage-project',
            title: state.pendingManage.action === 'unmanage' ? M8.unmanageTitle : M8.manageRestoreTitle,
            onClose: () => store.cancelPendingManage(),
            onBackdrop: () => store.cancelPendingManage(),
          }, h(M8ManageConfirm, {
            pending: state.pendingManage,
            busy: false,
            onCancel: () => store.cancelPendingManage(),
            onConfirm: () => { void store.confirmManage(props.pluginCtx) },
          }))
          : null,
        state.pendingDelete !== null && state.pendingDelete !== undefined
          ? h(M8Modal, {
            key: 'delete-project',
            title: M8.deleteTitle,
            onClose: () => store.cancelPendingDelete(),
            onBackdrop: () => store.cancelPendingDelete(),
          }, h(M8DeleteConfirm, {
            pending: state.pendingDelete,
            busy: state.deleting === true,
            onCancel: () => store.cancelPendingDelete(),
            onConfirm: () => { void store.confirmDelete(props.pluginCtx) },
          }))
          : null,
        h(M8ProjectsPage, {
          list: state.list,
          phase: state.phase,
          error: state.error,
          onOpen: (item) => { void store.openProject(item.root) },
          // 受管卡：项目名（插件登记簿）；非受管卡：管理 / 真删除；受管卡：取消管理。
          onRename: (root, name) => { void store.saveProjectName(root, name) },
          onManage: (item) => { store.requestManage(item) },
          onUnmanage: (item) => { store.requestUnmanage(item) },
          onDelete: (item) => { store.requestDelete(item) },
          // Q21：接策划 —— 只打开一段可复制的提示词，不发消息、不拆解。
          onIntake: () => setIntakeOpen(true),
          // 两个入口本轮都真接上；能力缺席时置灰并写明缺哪条。
          onCreate: create,
          onOpenExisting: openExisting,
          createHint: ability.ok ? M8.createHint : ability.reason,
          openExistingHint: ability.ok ? M8.openExistingHint : ability.reason,
          // C 段：全局默认（可改）
          globalOpen,
          onToggleGlobal: () => setGlobalOpen((open) => !open),
          globalConfig: globalRead.config ?? null,
          globalPath: globalRead.path ?? null,
          globalError: globalRead.ok === false ? String(globalRead.reason ?? '') : null,
          savingGlobal: state.savingGlobal === true,
          onSaveGlobal: (patch) => { void store.saveGlobal(patch) },
        }))
    }

    /**
     * 二级页（单项目，§2 四块结构）。
     *
     * 头部 + 五层文件地图 + 动作区 + 配置条；点 [看] 时地图区换成预览。
     * 三种空态：账表空 → ④ 位置换初始化块；非受管 → **整页接管**。
     *
     * ⚠️ 所有 hooks 必须在顶部无条件调用（早返回会让 hook 顺序随状态改变，React 会炸）。
     */
    function LimbsProjectDetailPage(props) {
      const store = props.store
      const state = props.state
      const [menuOpen, setMenuOpen] = useState(false)
      const [cfgOpen, setCfgOpen] = useState(false)
      const [notice, setNotice] = useState(null)
      const [docsDir, setDocsDir] = useState(null)
      const [confirm, setConfirm] = useState(null)
      // 收尾表单：`{ commit }` 表示这次点的是「收尾」还是「收尾并提交」。
      const [form, setForm] = useState(null)
      // 「手动选择文件」的勾选状态由外层面板持有（一级页/二级页共用同一份），
      // 这里只消费 `props.pickedFiles` / `props.setPickedFiles`。
      // 忙闲由外层 `LimbsProjectsPanel` 读（那里是唯一的 hook 位置：一级页 / 二级页
      // 是同一组件的两个分支，hook 必须落在分支之前）。这里只消费结果：
      // `true` = 在跑；`false` / `null` / 缺省 = 按空闲（降级规则，见 m8SessionRunning）。
      const sessionRunning = props.sessionRunning === true
      const effectiveCheck = typeof (state.detailConfig ?? state.config ?? {}).checkCommand === 'string'
        ? (state.detailConfig ?? state.config ?? {}).checkCommand
        : ''
      const [checkDraft, setCheckDraft] = useState(effectiveCheck)
      const committedRef = useRef(effectiveCheck)
      if (committedRef.current !== effectiveCheck) {
        committedRef.current = effectiveCheck
        setCheckDraft(effectiveCheck)
      }

      const item = (Array.isArray(state.list) ? state.list : [])
        .find((entry) => entry.root === state.selected) ?? null
      const detail = state.detail
      // C 段：配置区显示**三层合并后的生效值**与**逐项来源**
      // （代码默认 / 全局 / 项目覆盖）。保存仍然只写项目级补丁（Host 侧限死）。
      const config = state.effectiveConfig
        ?? state.detailConfig ?? state.config ?? {}
      const sources = state.effectiveSources ?? state.detailSources ?? {}
      const ledgerRows = Array.isArray(detail?.ledgerRows) ? detail.ledgerRows : []
      const hasProgress = detail?.hasProgress === true
      const configExists = item?.configExists === true
      const managed = hasProgress || configExists
      const remoteSession = limbsRemoteSession(props.pluginCtx)
      const openable = remoteSession !== null

      const root = String(state.selected ?? '')
      const openInSystem = async (file) => {
        const rel = String(file?.path ?? '')
        if (root === '' || rel === '') return
        const absolute = root.replace(/[\\/]+$/, '') + '\\' + rel.split('/').join('\\')
        setNotice(null)
        const result = await limbsOpenInSystem(props.pluginCtx, absolute)
        if (!result.ok) setNotice(result.reason ?? M8.openFailed)
      }
      const revealRoot = async () => {
        if (root === '') return
        setNotice(null)
        const result = await limbsOpenInSystem(props.pluginCtx, root)
        if (!result.ok) setNotice(result.reason ?? M8.openFailed)
      }
      const copyPath = async () => {
        const ok = await m8CopyText(root)
        setNotice(ok ? '路径已复制' : '复制失败（这个宿主不给剪贴板权限）')
      }

      // 3-b：窗口回到前台就重取一次预检 —— 令牌是对话里发出来的，页面可能一直开着。
      // 只在二级页挂载期间有效，卸载时移除监听（m8FocusRefetch 返回 disposer）。
      // 依赖里刻意只放 root/store：state 一变就重挂监听会白抖，而 refetch 读的是最新快照。
      useEffect(() => {
        if (root === '') return undefined
        const dispose = m8FocusRefetch(
          typeof window === 'undefined' ? null : window,
          () => { void store.preflightCloseout(root) },
        )
        return dispose
      }, [root, store])

      const devlogLayer = Array.isArray(state.fileMap?.layers)
        ? state.fileMap.layers.find((layer) => layer.id === 'devlog')        : null
      const devlogFirst = Array.isArray(devlogLayer?.files) ? devlogLayer.files[0] : null
      const knowledgeLayer = Array.isArray(state.fileMap?.layers)
        ? state.fileMap.layers.find((layer) => layer.id === 'knowledge')
        : null
      const docsOpen = docsDir === null || knowledgeLayer === null
        ? null
        : (Array.isArray(knowledgeLayer.dirs) ? knowledgeLayer.dirs : [])
          .find((dir) => String(dir.dir ?? '') === String(docsDir)) ?? null

      const head = h(M8Head, {
        item: { ...(item ?? {}), hasProgress, configExists, registered: item?.registered },
        name: item?.title || root.split(/[\\/]/).filter(Boolean).pop() || root,
        root,
        ledger: detail === null ? null : ledgerRows.length,
        latest: m8pLatestArchive(ledgerRows),
        // 自检：第 2 段仍没有 `lastCheck` 记录（那是下一段的事）→ 永远是「未跑过」。
        // §4.1 的硬约束：没有记录就**不许**默认 pass。
        check: null,
        statusCheckedAt: detail?.statusCheckedAt ?? null,
        menuOpen,
        onMenu: setMenuOpen,
        onBack: () => store.backToList(),
        onRefresh: () => { setNotice(null); void store.openProject(root) },
        onCopyPath: () => { void copyPath() },
        onReveal: () => { void revealRoot() },
        onSwitchProject: () => store.backToList(),
        refreshing: state.phase === 'loading',
        openable,
        statusText: managed ? null : M8.statusNoTrail,
      })

      const mapProps = {
        map: state.fileMap,
        ledgerCount: ledgerRows.length,
        windowSize: Number(config.ledgerRecent) || 10,
        statusCheckedAt: detail?.statusCheckedAt ?? null,
        busy: state.phase === 'loading',
        openable,
        onView: (file) => {
          if (file === null || file === undefined) return
          setDocsDir(null)
          void store.openFile(root, String(file.path ?? ''))
        },
        onOpenInSystem: (file) => { void openInSystem(file) },
        onOpenDir: (dir) => { setDocsDir(dir); store.closeFile() },
        onExpandDevlogs: () => {
          // 第 2 段：全量接口只列文件名 + stat，正文点了才拉；预览层里滚动。
          setDocsDir(null)
          store.closeFile()
          void store.loadAllDevlogs(root)
        },
        // Q12：账表为空时，④ 那格给「拷模板初始化」（走 seed，只补第一行账）。
        // 判据现取「宿主给不给接口」，不缓存 —— 缺了要能说出为什么灰。
        seedable: state.phase !== 'loading',
        seedBlockedReason: state.phase === 'loading' ? M8.loading : M8.noBridge,
        onSeedLedger: () => {
          setNotice(null)
          void store.preflightSeed(root)
        },
      }

      // 三态（§4）：非受管 > 在跑 > 空闲。**非受管优先**——那种项目连落点都没有，
      // 说「正在跑」是误导。`sessionRunning` 为 null/false 一律按空闲（降级规则）。
      const actsState = managed === false
        ? 'unmanaged'
        : sessionRunning === true ? 'running' : 'idle'

      const actions = h(M8Acts, {
        state: actsState,
        write: config.write === true,
        openable,
        // Q19：主区宽页没有会话绑定 → 收尾改成「去对话里收尾」。
        sessionless: props.sessionless === true,
        lastCloseout: devlogFirst === null || devlogFirst === undefined
          ? null
          : m8pWhen(devlogFirst.modifiedAt),
        // 第 2 段：两个收尾按钮已接模块七的四道闸。可点条件全由 Host 的预检说了算
        // （有没有口令 / 真写开没开 / 是不是受管），这里只负责把原因显示出来。
        tokenReady: state.closeoutPre?.token?.ok === true,
        busy: state.closing === true,
        onCloseout: () => {
          if (managed === false || state.closing === true) return
          // 忙时连表单都不开：动作区的按钮已置灰，这里再兜一层，
          // 免得别的路径（回车 / 旧引用）绕过按钮把表单叫出来。
          if (sessionRunning === true) return
          // 3-a：缺口令也能打开表单（可以看、可以填）；提交按钮在表单里锁着。
          // 其余硬阻塞（非受管 / 忙 / 真写关）已在动作区按钮上置灰，这里再兜一层。
          if (config.write !== true) return
          setForm({ commit: false })
        },
        onCloseoutCommit: () => {
          if (managed === false) return
          if (sessionRunning === true) return
          setForm({ commit: true })
        },
        onRunCheck: () => { setNotice(M8.checkNotWired) },
        onOpenDir: () => { void revealRoot() },
        // Q19：宽页里的「去对话里收尾」= 回会话 + 打开右栏的项目 tab。
        // 用官方 `layout.selectPanel(null)`（null = 显示当前会话）——
        // 不自己造导航，那条路的去重与聚焦语义都在宿主手里。
        // Q19：宽页里的「去对话里收尾」= 开右栏 tab + 回会话。
        //
        // ⚠️ **顺序是「先开右栏、后回会话」，反过来会丢动作**（2026-12-04 真机：
        // 项目主报告「需要点好几下才反应过来」）。原因：`selectPanel(null)` 一旦
        // 执行，主区立刻切回 Conversation，**本组件当场卸载**；后面那句 `openTab`
        // 排在卸载之后，落进一个已经被拆掉的面板里 —— 于是第一次点击只完成了
        // 「回会话」，「开右栏」那半截丢了，得再点一次才补上。
        //
        // 现在先 `openTab`（此时组件还活着、ctx 还拿得到），下一帧再 `selectPanel`。
        // 用 `setTimeout(0)` 而不是同帧连调，是为了让右栏先把 tab 挂上，
        // 免得切主区的重排把它的首次布局挤掉。
        onGoToSession: () => {
          // ⚠️ 这里用 `props.pluginCtx`，不是裸 `ctx` —— 本组件是面板，
          // `ctx` 只活在 `apply(ctx)` 那个闭包里，面板里拿不到。
          const pluginCtx = props.pluginCtx
          let opened = false
          try {
            const right = pluginCtx?.get?.('sidebarRight')
            if (right !== undefined && right !== null && typeof right.openTab === 'function') {
              right.openTab(M8_PROJECTS_KIND)
              opened = true
            }
          } catch (error) {
            console.error('[dsh-limbs] openTab(projects) failed', error)
          }
          const back = () => {
            try {
              const layout = pluginCtx?.get?.('layout')
              if (layout !== undefined && layout !== null && typeof layout.selectPanel === 'function') {
                layout.selectPanel(null)
              }
            } catch (error) {
              console.error('[dsh-limbs] selectPanel(null) failed', error)
            }
          }
          if (opened) setTimeout(back, 0)
          else back()
        },
      })

      const viewer = state.fileView
      const allDevlogs = state.devlogAll
      // 表单弹出时**不渲染动作区**：否则底下的「收尾 / 收尾并提交」和表单里的
      // 同名按钮会同时可见，看起来像两排重复按钮（2026-11-29 真机目视到的）。
      // 覆盖层只是第一层保险 —— 真正让它们不同时出现的是这一行条件。
      const showActions = form === null
      return h('div', { className: 'm8p-root' },
        head,
        notice !== null ? h('p', { className: 'notice' }, notice) : null,
        // 写模板 / 补账行的确认层（二级页的三个入口都靠它）。
        // ⚠️ 必须在这里也挂一次：二级页是 `state.selected !== null` 的提前 return 分支，
        // 只在一级页挂 = 这三个按钮点了永远不弹（2026-12-03 真机踩到）。
        // 外层没传时（离线测试直接渲染这一页）就不挂 —— 不抛错。
        typeof props.buildCreateModal === 'function' ? props.buildCreateModal() : null,
        // 收尾并提交：先弹文件清单确认（不 push）。
        confirm !== null
          ? h(M8ConfirmCommit, {
            preview: state.closeoutPre?.preview ?? null,
            busy: state.closing === true,
            onCancel: () => setConfirm(null),
            onConfirm: () => {
              const entry = confirm.entry
              setConfirm(null)
              void store.closeout(root, entry, { commit: true })
            },
          })
          : null,
        state.error !== null && state.error !== undefined
          ? h('p', { className: 'notice' }, String(state.error))
          : null,
        state.phase === 'loading' && state.fileMap === null
          ? h('p', { className: 'vempty' }, M8.loading)
          : null,
        // 非受管：**整页接管**（§8.2 ③）——正常动作区不出现。
        managed === false && detail !== null
          ? h(M8UnmanagedPage, {
            hasProgress,
            configExists,
            // Q12：两个按钮都真接上了，走同一条 `create`（补缺不覆盖）。
            // 置灰只剩「这一页现在拿不到 Host 接口」，且要写得出原因，不留空 title。
            blocked: state.phase === 'loading' || state.phase === 'offline',
            blockedReason: state.phase === 'loading' ? M8.loading : M8.noBridge,
            onInit: () => {
              setNotice(null)
              void store.preflightInit(root)
            },
            onPickFiles: () => {
              setNotice(null)
              // ⚠️ 必须走 `props.setPickedFiles`：勾选状态住在**外层面板**（一级页/二级页
              // 共用同一份）。二级页里没有这个变量 —— 裸写 `setPickedFiles(...)` 会抛
              // ReferenceError，表现就是「点下去毫无反应」（2026-12-03 真机踩到第二次）。
              if (typeof props.setPickedFiles === 'function') props.setPickedFiles([])
              void store.preflightPickFiles(root)
            },
          })
          : [
            docsOpen !== null
              ? h(M8DocsPage, {
                key: 'docs',
                dir: docsOpen,
                busy: state.phase === 'loading',
                openable,
                onView: (file) => { void store.openFile(root, String(file.path ?? '')) },
                onOpenInSystem: (file) => { void openInSystem(file) },
                onBack: () => setDocsDir(null),
              })
              : viewer !== null && viewer !== undefined
                ? h(M8Viewer, {
                  key: 'viewer',
                  file: viewer,
                  onBack: () => store.closeFile(),
                  // Q16：预览页头部的「编辑」与文件行里那颗是同一个动作。
                  onEdit: (file) => { void openInSystem(file) },
                })
                : allDevlogs !== null && allDevlogs !== undefined
                  ? h(M8AllDevlogs, {
                    key: 'all-devlogs',
                    list: allDevlogs,
                    busy: state.phase === 'loading',
                    onView: (file) => { void store.openFile(root, String(file.path ?? '')) },
                    onBack: () => store.closeAllDevlogs(),
                  })
                  : h(M8Map, { key: 'map', ...mapProps }),
            showActions ? actions : null,
            h(M8CfgBar, {
              config, sources, open: cfgOpen,
              onToggle: (next) => setCfgOpen(next),
            }),
            cfgOpen
              ? h(M8CfgOpen, {
                key: 'cfg',
                config, sources, saving: state.saving === true, toast: state.toast,
                checkDraft,
                onCheckDraft: setCheckDraft,
                onSave: (patch) => { void store.saveConfig(root, patch) },
                onCommitCheck: () => {
                  const next = String(checkDraft ?? '').trim()
                  if (next === committedRef.current) return
                  void store.saveConfig(root, { checkCommand: next })
                },
              })
              : null,
          ],
        // 收尾表单 = **覆盖层**（modal）：铺满整个面板，底下的地图/动作区被盖住，
        // 不再出现「表单按钮 + 动作区按钮」两排同名按钮。
        form !== null
          ? h(M8Modal, {
            key: 'closeout-form',
            title: M8.formTitle,
            onClose: () => setForm(null),
            onBackdrop: () => setForm(null),
          }, h(M8CloseoutForm, {
            busy: state.closing === true,
            // 3-a：把「有没有令牌」交给表单，让它在**顶部**就说清楚能不能提交。
            // 这里只传状态，不发令牌 —— 发放入口仍然只在模块七（D0-1）。
            tokenReady: state.closeoutPre?.token?.ok === true,
            onCancel: () => setForm(null),
            onSubmit: (entry, commit) => {
              setForm(null)
              if (commit === true) {
                // 「收尾并提交」：先出文件清单，用户点「确认」才 git add + commit（不 push）。
                setConfirm({ entry })
                // ⚠️ 必须带上用户刚填的标题重取一次预检：清单里那个 devlog 文件名
                // 是 `t-…_<标题摘要>.md`，不重取就还是打开表单时那个「待填标题.md」
                // —— 等于让人看着一个假文件名点确认（2026-12-05 审计修）。
                void store.preflightCloseout(root, { title: entry?.title ?? '' })
                return
              }
              void store.closeout(root, entry, { commit: false })
            },
          }))
          : null)
    }

    // ── Plugin body ─────────────────────────────────────────────────────────
    const inject = ['slots', 'sidebarRight', 'sidebarRightTabs']

    function apply(ctx) {
      const slots = ctx.get('slots')
      if (slots === undefined || slots === null) return

      // Style is installed and removed with this plugin's run: disabling the
      // row leaves no <style> behind.
      //
      // The stale-element sweep is load-bearing: a hot reload replaces the
      // module but NOT the <style> a previous run appended. Guarding on
      // "already present, skip" therefore pinned the page to the OLD stylesheet
      // for the whole session, which is exactly how three CSS fixes in a row
      // appeared not to work. Always remove first, always install the current
      // text.
      ctx.effect(() => {
        const CSS_ID = 'dsh-limbs-styles'
        const previous = document.getElementById(CSS_ID)
        if (previous !== null) previous.remove()
        const element = document.createElement('style')
        element.id = CSS_ID
        element.textContent = CSS
        document.head.appendChild(element)
        return () => {
          const installed = document.getElementById(CSS_ID)
          if (installed !== null) installed.remove()
        }
      }, 'dsh-limbs: styles')

      slots.inject('conversation.input.model', () => slots.register({
        name: 'conversation.input.model',
        // The stock occupant registers at 0; the slot core renders the LOWEST
        // priority, so -1 shadows it while its service and /model stay alive.
        priority: -1,
        registrant: 'dsh-limbs',
        // Children stay declared by the stock occupant; this seat only needs
        // the label/options slots to keep working for other plugins, and they
        // remain declared there while the stock plugin is mounted.
        inject: (sessionId) => {
          try {
            const models = ctx.get('modelDirectories')
            const sessions = ctx.get('sessions')
            if (models === undefined || models === null || typeof models.directoryFor !== 'function') {
              return { available: false, directory: null, load: () => {}, select: () => Promise.resolve(false) }
            }
            const directory = models.directoryFor(sessionId)
            const available = sessions !== undefined && sessions !== null
              && typeof sessions.subagentAddress === 'function'
              ? sessions.subagentAddress(sessionId) === undefined
              : true
            return {
              available,
              directory: directory.store,
              load: () => {
                if (!available) return
                Promise.resolve(directory.load()).catch(() => { /* surfaced on the store */ })
              },
              select: (selection) => available
                ? Promise.resolve(directory.select(selection)).then(
                  (result) => (result === undefined ? true : (result && result.ok !== false)),
                  () => false,
                )
                : Promise.resolve(false),
            }
          } catch (error) {
            console.error('[dsh-limbs] seat inject failed', error)
            return { available: false, directory: null, load: () => {}, select: () => Promise.resolve(false) }
          }
        },
      }, LimbsModelSeat))

      // ── Settings tab (`settings.section`) ─────────────────────────────────
      // A fresh id adds a page beside the shipped ones; reusing a shipped id
      // would replace that page instead. `limbs` collides with nothing.
      ctx.effect(() => slots.inject('settings.section', () => slots.register({
        name: 'settings.section',
        id: 'limbs',
        // Between plugins (15) and agent-presets (20): configuration pages stay
        // together, ahead of the roster-style ones.
        order: 18,
        // A thunk is re-read on every projection, so the nav follows the locale
        // of the next render without re-registering on every language change.
        label: () => t('settingsNav'),
      }, makeLimbsSettingsSection(ctx))), 'dsh-limbs: settings section')

      // ── 模块二 · 模型管理（设置分区）────────────────────────────────────
      // 新 id = 新格子：不顶掉官方的「模型」页，也不改模块三的「Limbs 配置」。
      // order 11 紧挨官方模型页（10），新手在设置里第一眼就能看到。
      ctx.effect(() => slots.inject('settings.section', () => slots.register({
        name: 'settings.section',
        id: 'limbs-model',
        order: 11,
        label: () => MM.nav,
      }, makeModelManagementSection(ctx))), 'dsh-limbs: model management section')

      // ── Review panel (right Sidebar tab type) ────────────────────────────
      // Stage one declares what the page type IS; stage two supplies the body
      // under the same `id`. The Sidebar persists a tab record, not the props
      // its opener passed, so both stages are static on purpose.
      const sidebarTabs = ctx.get('sidebarRightTabs')
      const sidebarRight = ctx.get('sidebarRight')
      if (sidebarTabs !== undefined && sidebarTabs !== null
        && typeof sidebarTabs.register === 'function') {
        ctx.effect(() => sidebarTabs.register({
          id: LIMBS_REVIEW_ID,
          kind: LIMBS_REVIEW_KIND,
          priority: 'extension',
          title: () => t('reviewNav'),
          // A page type: opened by kind, so it recognizes no resource address
          // and `patterns` stays unset.
          guide: [{
            id: LIMBS_REVIEW_KIND,
            order: 45,
            title: () => t('reviewNav'),
            description: () => t('reviewGuideDesc'),
          }],
        }), 'dsh-limbs: right-sidebar tab type')

        ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register({
          name: 'sidebar.right.pane.tab',
          key: LIMBS_REVIEW_ID,
          // `inject(sessionId)` is the seat's per-session face: the model
          // directory and the one action the panel performs.
          inject: limbsReviewFace(ctx),
        }, LimbsReviewPanel)), 'dsh-limbs: right-sidebar tab body')

        ctx.effect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: LIMBS_REVIEW_ID,
        }, LimbsReviewTitle)), 'dsh-limbs: right-sidebar tab title')

        // Open through the public navigation face; `openTab` throws for a kind
        // nothing registered, which the guard above already ruled out.
        const openReview = () => {
          try {
            if (sidebarRight !== undefined && sidebarRight !== null
              && typeof sidebarRight.openTab === 'function') {
              sidebarRight.openTab(LIMBS_REVIEW_KIND)
            }
          } catch (error) {
            console.error('[dsh-limbs] openTab failed', error)
          }
        }

        ctx.effect(() => slots.inject('conversation.session.header.utilities', () => slots.register({
          name: 'conversation.session.header.utilities',
          id: 'limbs-review',
          // Between the schedule catalog (-5) and dsh-unlag (29).
          order: 28,
          inject: () => ({ openReview }),
        }, LimbsReviewHeaderButton)), 'dsh-limbs: header entry')
      }

      // 模块八的样式块：与模块一/二/三的样式各自独立（独立 id、独立文本），
      // 热重载按踩坑录 #7「同 id 先 remove 再写」。
      ctx.effect(() => {
        const previous = document.getElementById(M8_STYLE_ID)
        if (previous !== null) previous.remove()
        const element = document.createElement('style')
        element.id = M8_STYLE_ID
        element.textContent = M8_CSS
        document.head.appendChild(element)
        return () => {
          const installed = document.getElementById(M8_STYLE_ID)
          if (installed !== null) installed.remove()
        }
      }, 'dsh-limbs: module 8 styles')

      // ── 模块八 · 项目管理（右侧栏 tab）──────────────────────────────────
      // 第 2 段：从 `main` 主区搬到右侧栏，与设计稿的 560 窄栏一比一。
      //
      // 槽位事实（cordis_inspect_query 实测）：
      //   `sidebar.right.pane.tab` 是 **keyed**（按 tab 类型的 id），当前已有
      //   16 个占位者（guide / documentpreview / files / browser / terminal /
      //   dsh-context / github-flow / plan / deliverables / dsh-limbs 复盘 …）。
      //   一个 keyed 槽位天然支持多 tab 同时存在 —— 每个类型一对「定义 + body」，
      //   面板按 tab 的 kind 把正文分发到对应 id。所以「复盘 + 项目」两个 tab
      //   可以并存，不需要任何额外许可。
      //
      // 入口：右侧栏引导页（guide）+ 会话标题行按钮（与模块三「复盘」同一位置），
      // 不占用左栏 `sidebar.panellist`，也不注册 `main` 面板。
      const projectsStore = createProjectsStore()
      const projectsOpen = () => {
        try {
          if (sidebarRight !== undefined && sidebarRight !== null
            && typeof sidebarRight.openTab === 'function') {
            sidebarRight.openTab(M8_PROJECTS_KIND)
          }
        } catch (error) {
          console.error('[dsh-limbs] openTab(projects) failed', error)
        }
      }

      if (sidebarTabs !== undefined && sidebarTabs !== null
        && typeof sidebarTabs.register === 'function') {
        ctx.effect(() => sidebarTabs.register({
          id: M8_PROJECTS_ID,
          kind: M8_PROJECTS_KIND,
          priority: 'extension',
          title: () => M8.nav,
          // 页面类型：按 kind 打开，不认资源地址，所以 `patterns` 不设。
          guide: [{
            id: M8_PROJECTS_KIND,
            order: 46,
            title: () => M8.nav,
            description: () => M8.guideDesc,
          }],
        }), 'dsh-limbs: projects tab type')

        ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register({
          name: 'sidebar.right.pane.tab',
          key: M8_PROJECTS_ID,
          // ⚠️ 这行是必需的，不是装饰：keyed 槽位的 `inject(sessionId)` 才是**每个会话
          // 一份**的 props 面。不给它，面板拿到的 `props.sessionId` 永远是 undefined，
          // 于是桥接请求不带 `?session=`、收尾请求也不带 —— 令牌按会话记账就永远对不上，
          // 按钮一直「缺口令」（2026-11-29 真机踩到，改完 ensureBridge 才发现还差这一处）。
          inject: (sessionId) => ({ sessionId: typeof sessionId === 'string' ? sessionId : '' }),
        }, props => h(LimbsProjectsPanel, { ...props, store: projectsStore, pluginCtx: ctx }))),
        'dsh-limbs: projects tab body')

        ctx.effect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: M8_PROJECTS_ID,
        }, M8ProjectsTitle)), 'dsh-limbs: projects tab title')

        ctx.effect(() => slots.inject('conversation.session.header.utilities', () => slots.register({
          name: 'conversation.session.header.utilities',
          id: 'limbs-projects-open',
          // 紧挨模块三的「复盘」（28）：两个入口属于同一套插件，排在一起。
          order: 29,
          inject: () => ({ openProjects: projectsOpen }),
        }, LimbsProjectsHeaderButton)), 'dsh-limbs: projects header entry')
      }

      // ── 模块八 · 左栏入口 + main 宽页（Q19，2026-12-04 拍板）──────────
      //
      // **为什么加回来**：`ff21678`（11-29 右栏改造）把左栏图标删了，理由是
      // 「从 main 主区搬到右侧栏」。但右侧栏**没有会话就没有停靠面**（官方
      // ui-sidebar-right 明确写「没有会话就没有按钮也没有面板」），于是「进一个
      // 对话才能进项目管理」。项目主原话：「不能直接进项目管理，之前在这里的按钮
      // 消失，希望加回来」。
      //
      // **两条路并存，不是二选一**：右栏 tab 原样保留（会话内看项目最顺手），
      // 左栏图标给一个不依赖会话的入口。同一个 store 实例，状态天然共享。
      //
      // ⚠️ 硬约束：`main` 是 keyed 槽位，官方定义写着「保留 key `conversation`
      // 承载会话；**其他 key 不绑会话**」—— 所以宽页拿不到 `sessionId`，
      // 而收尾令牌按会话记账。宽页里的收尾按钮因此改成「去对话里收尾」，
      // 见 `M8Acts` 的 `sessionless` 分支。**不给令牌开默认记账键的口子。**
      ctx.effect(() => slots.inject('sidebar.panellist', () => slots.register({
        name: 'sidebar.panellist',
        id: 'limbs-projects',
        // 排在 github（20）之后：插件入口都在后半段，别插到官方的
        // 「插件」「自动化任务」前面去。
        order: 30,
        label: () => M8.nav,
      }, LimbsProjectsIcon)), 'dsh-limbs: projects panel icon')

      ctx.effect(() => slots.inject('main', () => slots.register({
        name: 'main',
        key: 'limbs-projects',
      }, props => h(LimbsProjectsPanel, {
        ...props,
        store: projectsStore,
        pluginCtx: ctx,
        // 主区宽页：没会话绑定，收尾改成「去对话里收尾」。
        sessionless: true,
      }))), 'dsh-limbs: projects main panel')
    }

    return {
      inject,
      apply,
      // 离线测试入口：不暴露给运行时 UI，只挂一个纯对象供 .dev 测试读取。
      __test: {
        MM,
        MM_FALLBACK_LEVELS,
        mmBuildLevels,
        mmMigrateSettings,
        mmNormalizeSettings,
        mmReasoningSummary,
        // 模块三：设置页与复盘面板（供 .dev 离线断言直接调用）
        LIMBS_SETTINGS_ENTRY,
        LIMBS_SETTINGS_DEFAULTS,
        limbsNormalizeSettings,
        createLimbsSettingsStore,
        LimbsSettingsSection,
        makeLimbsSettingsSection,
        LIMBS_REVIEW_COMMAND,
        escapeHtml,
        renderInline,
        renderMarkdown,
        limbsReviewFace,
        limbsRemoteCommands,
        limbsSavedReportRequest,
        reviewWhenText,
        LimbsReviewPanel,
        LimbsReviewTitle,
        LimbsReviewHeaderButton,
        createModelSettingsStore,
        makeModelManagementSection,
        // 模块八：项目管理（供 .dev 离线断言直接调用，不暴露给运行时 UI）
        M8,
        M8_CSS,
        M8_STYLE_ID,
        M8RegisterConfirm,
        M8CreateConfirm,
        M8PickFiles,
        M8ManageConfirm,
        M8DeleteConfirm,
        m8WorkspaceListed,
        createProjectsStore,
        m8Bridge,
        m8FailureText,
        limbsRemoteSession,
        limbsRemoteNamespace,
        limbsOpenInSystem,
        m8OpenExistingAbility,
        m8PickDirectory,
        m8RegisterWorkspace,
        m8WorkspaceSource,
        m8CopyText,
        // 纯函数面（测试直接打，不靠渲染猜）
        m8pKb,
        m8pBarValue,
        m8pDate,
        m8pWhen,
        m8pIdDate,
        m8pShortDate,
        m8pSortProjects,
        m8pIsManaged,
        m8pPartitionProjects,
        m8pLatestArchive,
        m8ReadLastUsed,
        m8WriteLastUsed,
        M8_LAST_USED_KEY,
        // 第 2 段：右栏 tab 的身份（测试要断言「两个 tab 并存」）
        M8_PROJECTS_ID,
        M8_PROJECTS_KIND,
        // 视图件
        LimbsProjectsPanel,
        LimbsProjectsIcon,
        LimbsProjectDetailPage,
        M8Head,
        M8LayerHead,
        M8MergedRow,
        M8FileRow,
        M8LogRow,
        M8DocRow,
        M8Map,
        M8Acts,
        m8SessionRunning,
        M8Modal,
        m8FocusRefetch,
        M8CfgBar,
        M8CfgOpen,
        M8ConfirmCommit,
        M8CloseoutForm,
        m8CloseoutEntry,
        M8Viewer,
        M8DocsPage,
        M8ProjectCard,
        M8ProjectsPage,
        M8UnmanagedPage,
        M8LedgerEmpty,
        M8CheckStatus,
        // Q21：接策划弹层（测试要断言「只给提示词、不发消息」）
        M8Intake,
      },
    }
  },
})
