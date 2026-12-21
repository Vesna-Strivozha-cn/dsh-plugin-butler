/**
 * @file client.js
 * @role 独立插件「插件管家」的客户端界面：插件列表、分组管理、更新 / 重装 / 删除 / 启停、任务进度悬浮窗、界面风格与显示位置设置。
 * @exports apply / inject / Page / Home / PluginManagerPanel / SettingsPanel / Icon / Notice / __JobDock
 * @reads /dsh-plugin-butler/api/*；分组写操作优先调用插件市场的 /dsh-market/groups（同步市场内存状态），市场接口不可用时回退 /plugins/groups；其余读写只走本插件后端。
 * @writes 不直接写文件或配置；启停、更新、删除都通过后端完成。
 * @risk 客户端为单文件闭包，组件依赖定义顺序；修改后需做语法检查与渲染测试。样式变量统一为 --dpb-*，避免影响宿主与其他插件。
 */
window.__ModuleLoader__.load({
  id: "dsh-plugin-butler",
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" })

    const React = require("react")
    const { createElement: h, useCallback, useEffect, useMemo, useRef, useState } = React

    const API = "/dsh-plugin-butler/api"
    // 排查用：界面这一份代码的构建戳。界面上会显示出来，用来区分「看到的是不是新代码」。
    // 每次改完 client.js 手动改这个值；稳定后可以删。
    const BUILD_STAMP = "2026-12-21T20:09"
    // 配色改完立刻生效：设置页把新的一套（theme + uiStyle）推进来，Page 订阅后重挂 :root 变量，
    // 不必等下一次 /status，也不用刷新页面。value 为 null 时一切照旧取 status 里的那份。
    const liveTheme = { value: null, listeners: new Set() }
    // 换色不经过任何一次渲染：直接把变量写到 <style> 与 <html> 上。
    // 这样不管当前是哪块面板、哪个页面实例在显示，点完立刻变。
    const THEME_STYLE_ID = "dsh-plugin-butler-theme"
    const clearThemeVars = () => {
      if (typeof document === "undefined") return
      const node = document.getElementById(THEME_STYLE_ID)
      if (node && node.parentNode) node.parentNode.removeChild(node)
      const rootStyle = document.documentElement && document.documentElement.style
      if (!rootStyle) return
      for (const name of Array.from(rootStyle)) {
        if (name.indexOf("--dpb-") === 0) rootStyle.removeProperty(name)
      }
    }
    // 原生模式：把我们自己的令牌逐个指到宿主变量（名字取自 app.asar 里真实存在的那些）
    const HOST_VARS = {
      "--dpb-primary": "var(--dsw-alias-brand-primary)",
      "--dpb-primary-strong": "var(--dsw-alias-brand-primary)",
      "--dpb-primary-soft": "var(--dsw-alias-bg-layer-2)",
      "--dpb-on-primary": "var(--dsw-alias-label-primary-inverted, #ffffff)",
      "--dpb-accent": "var(--dsw-alias-brand-primary)",
      "--dpb-accent-strong": "var(--dsw-alias-brand-primary)",
      "--dpb-accent-soft": "var(--dsw-alias-bg-layer-2)",
      "--dpb-on-accent": "var(--dsw-alias-label-primary-inverted, #ffffff)",
      "--dpb-on-soft": "var(--dsw-alias-label-primary)",
      "--dpb-line": "var(--dsw-alias-border-l2)",
      "--dpb-line-strong": "var(--dsw-alias-border-l3)",
      "--dpb-hover": "var(--dsw-alias-interactive-bg-hover)",
      "--dpb-text": "var(--dsw-alias-label-primary)",
      "--dpb-muted": "var(--dsw-alias-label-tertiary)",
      "--dpb-card": "var(--dsw-alias-card-fill)",
      "--dpb-card-soft": "var(--dsw-alias-bg-layer-1)",
      "--dpb-page": "var(--dsw-alias-bg-base)",
      "--dpb-page-grad": "none",
      "--dpb-header": "var(--dsw-alias-bg-layer-1)",
      "--dpb-header-soft": "var(--dsw-alias-bg-layer-2)",
      "--dpb-shadow": "none",
      "--dpb-shadow-strong": "none",
      "--dpb-radius": "8px",
      "--dpb-focus": "0 0 0 2px var(--dsw-alias-brand-primary)",
    }
    const hostVarsFor = (theme) => (theme && theme.id === "native" ? HOST_VARS : null)
    // 经典（改版前）：不是「换个颜色」，而是把美化整套撤掉——卡片底透明、方角、无阴影、标题带消失，
    // 按钮退回宿主那种描边样式。这些值依然以 --dpb-* 的形式注入，代码里所有 var(--dpb-*) 才会一致地变朴素。
    const CLASSIC_VARS = {
      "--dpb-card": "transparent",
      "--dpb-card-soft": "transparent",
      "--dpb-hover": "transparent",
      "--dpb-shadow": "none",
      "--dpb-shadow-strong": "none",
      "--dpb-radius": "0px",
      "--dpb-page": "transparent",
      "--dpb-page-grad": "none",
      "--dpb-header": "transparent",
      "--dpb-header-soft": "transparent",
      "--dpb-primary": "var(--dsw-alias-bg-layer-2)",
      "--dpb-primary-strong": "var(--dsw-alias-label-primary)",
      "--dpb-primary-soft": "transparent",
      "--dpb-on-primary": "var(--dsw-alias-label-primary)",
      "--dpb-accent": "var(--dsw-alias-label-secondary)",
      "--dpb-accent-soft": "transparent",
      "--dpb-accent-strong": "var(--dsw-alias-label-secondary)",
      "--dpb-on-accent": "var(--dsw-alias-label-primary)",
      "--dpb-line": "var(--dsw-alias-border-l2)",
      "--dpb-line-strong": "var(--dsw-alias-border-l2)",
      "--dpb-text": "var(--dsw-alias-label-primary)",
      "--dpb-muted": "var(--dsw-alias-label-tertiary)",
      "--dpb-on-soft": "var(--dsw-alias-label-primary)",
    }
    // 预览器要用同一张表，别各写一份（主题令牌唯一来源）
    const applyThemeVars = (vars) => {
      if (typeof document === "undefined") return
      const entries = vars && typeof vars === "object" ? Object.entries(vars) : []
      if (!entries.length) { clearThemeVars(); return }
      let node = document.getElementById(THEME_STYLE_ID)
      if (!node) {
        node = document.createElement("style")
        node.id = THEME_STYLE_ID
        ;(document.head || document.documentElement).appendChild(node)
      }
      node.textContent = ":root{" + entries.map(([key, value]) => key + ":" + value).join(";") + "}"
      // 再写一份到 <html> 的行内样式：万一有界面处在 shadow root 里，行内继承也能拿到
      const rootStyle = document.documentElement && document.documentElement.style
      if (rootStyle) for (const [key, value] of entries) rootStyle.setProperty(key, value)
    }
    // 客户端自己算一份主题：正常的宿主会在 /settings 回包里带 theme，
    // 但老版本宿主不带——这时按同一套规则本地算，保证「点一下就变」不依赖宿主版本。
    const THEME_FALLBACK = { mist: ["#1B7BE8", "#16C2C8"], forest: ["#2E7D6B", "#E0A33E"], dusk: ["#6A5AE0", "#F2A0A8"] } // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
    const hexOk = (value) => /^#[0-9a-fA-F]{6}$/u.test(String(value || ""))
    const shade = (hex, target, weight) => {
      const num = Number.parseInt(String(hex).slice(1), 16)
      const to = target === "white" ? 255 : 0
      const channel = (part) => Math.round(part + (to - part) * weight)
      return "#" + [channel((num >> 16) & 255), channel((num >> 8) & 255), channel(num & 255)].map((v) => v.toString(16).padStart(2, "0")).join("")
    }
    const alphaOf = (hex, alpha) => {
      const num = Number.parseInt(String(hex).slice(1), 16)
      return "rgba(" + ((num >> 16) & 255) + "," + ((num >> 8) & 255) + "," + (num & 255) + "," + alpha + ")"
    }
    // 两个颜色按权重混：0 = 全 a，1 = 全 b（与 lib/theme.mjs 的 blend 一致）
    const blendHex = (a, b, weight) => {
      const pa = Number.parseInt(String(a).slice(1), 16)
      const pb = Number.parseInt(String(b).slice(1), 16)
      const mixOne = (va, vb, shift) => {
        const ca = (va >> shift) & 255
        const cb = (vb >> shift) & 255
        return Math.round(ca + (cb - ca) * weight)
      }
      return "#" + [16, 8, 0].map((shift) => mixOne(pa, pb, shift).toString(16).padStart(2, "0")).join("")
    }
    // 与 lib/theme.mjs 的 readableOn 同一套算法：底色亮就用黑字，暗就用白字。
    // 之前一律写死 #ffffff，遇到琥珀 / 樱粉 / 青这类浅色底就白字看不见。
    const readableOn = (hex) => {
      if (!hexOk(hex)) return "#ffffff" // lint-allow-color：前景色只有黑 / 白两种，不参与主题变量
      const channel = (offset) => {
        const value = Number.parseInt(String(hex).slice(offset, offset + 2), 16) / 255
        return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
      }
      const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
      // 0.35 是折中阈值，与 lib/theme.mjs 保持一致：深色底白字、浅色底黑字。
      return luminance > 0.35 ? "#1b1d21" : "#ffffff" // lint-allow-color：同上，按底色亮度二选一
    }
    const localThemeVars = (primary, accent, card) => {
      if (!hexOk(primary)) return {}
      // 卡片底色单独一项：填了就用它，并把页面底、渐变、边框、悬停、文字全部从卡片色派生，
      // 避免边缘还是白底、内部却是深色卡的不同步；留空维持白卡 + 主色淡底。
      const hasCard = hexOk(card)
      const cardColor = hasCard ? card : "#ffffff" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
      const onBase = readableOn(cardColor)
      const darkBase = onBase === "#ffffff" // lint-allow-color：按底色亮度二选一，前景色不参与主题变量
      const page = hasCard ? cardColor : shade(primary, "white", 0.94)
      const text = hasCard ? onBase : "#2a2e35" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
      const muted = hasCard ? blendHex(text, cardColor, 0.36) : "#77839a" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
      const line = hasCard ? blendHex(cardColor, onBase, darkBase ? 0.24 : 0.14) : shade(primary, "white", 0.8)
      const lineStrong = hasCard ? blendHex(cardColor, onBase, darkBase ? 0.36 : 0.24) : shade(primary, "white", 0.62)
      const hover = hasCard ? blendHex(cardColor, onBase, darkBase ? 0.10 : 0.06) : shade(primary, "white", 0.92)
      const accentColor = hexOk(accent) ? accent : primary
      return {
        "--dpb-primary": primary,
        "--dpb-primary-strong": shade(primary, "black", 0.18),
        "--dpb-primary-soft": hasCard ? blendHex(cardColor, primary, 0.16) : shade(primary, "white", 0.88),
        "--dpb-on-primary": readableOn(primary),
        "--dpb-accent": accentColor,
        "--dpb-accent-strong": shade(accentColor, "black", 0.62),
        "--dpb-accent-soft": hasCard ? blendHex(cardColor, accentColor, 0.16) : shade(accentColor, "white", 0.86),
        "--dpb-on-accent": readableOn(accentColor),
        "--dpb-on-soft": hasCard ? text : shade(primary, "black", 0.74),
        "--dpb-line": line,
        "--dpb-line-strong": lineStrong,
        "--dpb-hover": hover,
        "--dpb-text": text,
        "--dpb-muted": muted,
        "--dpb-card": cardColor, // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
        "--dpb-card-soft": hasCard ? blendHex(cardColor, primary, 0.06) : shade(primary, "white", 0.97),
        "--dpb-page": page,
        "--dpb-page-grad": hasCard
          ? "linear-gradient(180deg," + cardColor + " 0%," + cardColor + " 100%)"
          : "linear-gradient(180deg," + page + " 0%,#ffffff 78%)", // lint-allow-color：未设置卡片色时的白底兜底
        "--dpb-header": primary,
        "--dpb-header-soft": shade(primary, "white", 0.88),
        "--dpb-shadow": "0 2px 12px " + alphaOf(primary, 0.1),
        "--dpb-shadow-strong": "0 6px 22px " + alphaOf(primary, 0.16),
        "--dpb-radius": "10px",
        "--dpb-focus": "0 0 0 2px " + alphaOf(primary, 0.25),
      }
    }
    const localTheme = (cfg) => {
      const wanted = String((cfg && cfg.themeId) || "forest")
      if (wanted.startsWith("saved:")) {
        const list = Array.isArray(cfg && cfg.customThemes) ? cfg.customThemes : []
        const saved = list[Number(wanted.slice(6)) - 1]
        if (saved && hexOk(saved.primary)) {
          const accent = hexOk(saved.accent) ? saved.accent : saved.primary
          return { id: wanted, label: "自定义 " + wanted.slice(6), primary: saved.primary, accent, card: hexOk(saved.card) ? saved.card : "", vars: localThemeVars(saved.primary, accent, saved.card) }
        }
      }
      if (wanted === "custom") {
        const primary = hexOk(cfg && cfg.themePrimary) ? cfg.themePrimary : "#1B7BE8" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
        const accent = hexOk(cfg && cfg.themeAccent) ? cfg.themeAccent : "#16C2C8" // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
        return { id: "custom", label: "自定义", primary, accent, card: hexOk(cfg && cfg.themeCard) ? cfg.themeCard : "", vars: localThemeVars(primary, accent, cfg && cfg.themeCard) }
      }
      const pair = THEME_FALLBACK[wanted]
      if (!pair) return { id: "native", label: "跟 DSH 原生（黑 / 白）", primary: "", accent: "", vars: {} }
      return { id: wanted, label: wanted, primary: pair[0], accent: pair[1], card: hexOk(cfg && cfg.themeCard) ? cfg.themeCard : "", vars: localThemeVars(pair[0], pair[1], cfg && cfg.themeCard) }
    }
    const setLiveTheme = (next) => {
      if (!next || !next.theme) return
      liveTheme.value = { theme: next.theme, uiStyle: next.uiStyle === "classic" ? "classic" : "new" }
      const classic = liveTheme.value.uiStyle === "classic"
      applyThemeVars(classic ? null : (Object.keys(next.theme.vars || {}).length ? next.theme.vars : hostVarsFor(next.theme)))
      for (const fn of liveTheme.listeners) fn(liveTheme.value)
    }

    const box = {
      border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))",
      borderRadius: "var(--dpb-radius, 8px)",
      padding: "12px 14px",
      background: "var(--dpb-card, var(--dsw-alias-card-fill, transparent))",
      boxShadow: "var(--dpb-shadow, none)",
    }
    const hint = { color: "var(--dpb-muted, var(--dsw-alias-label-tertiary))", fontSize: "11.5px", lineHeight: "17px" }
    const cardSurface = "var(--dpb-card, var(--dsw-alias-card-fill, var(--dsw-alias-bg-layer-1, transparent)))"
    // 卡片底色由 --dpb-card 决定（主题下调成白/浅色），文字必须跟着走 --dpb-text；
    // 不指定的话会继承宿主 label-primary——暗色宿主里就是白字，落在白卡上等于看不见。
    const label = { fontSize: "13px", lineHeight: "19px", color: "var(--dpb-text, var(--dsw-alias-label-primary))" }
    const strong = { ...label, fontSize: "13px", fontWeight: 600, lineHeight: "20px" }
    const btn = { height: "28px", padding: "0 12px", fontSize: "12.5px", borderRadius: "6px", cursor: "pointer", border: "1px solid var(--dpb-line, var(--dsw-alias-border-l2))", background: "transparent", color: "var(--dpb-text, var(--dsw-alias-label-primary))" }
    const btnPrimary = { ...btn, background: "var(--dpb-primary, var(--dsw-alias-brand-primary, #3b6cf6))", borderColor: "transparent", color: "var(--dpb-on-primary, #fff)", fontWeight: 500 }
    const input = { height: "26px", padding: "0 8px", fontSize: "12.5px", borderRadius: "6px", border: "1px solid var(--dpb-line, var(--dsw-alias-border-l2))", background: "var(--dpb-card-soft, transparent)", color: "var(--dpb-text, var(--dsw-alias-label-primary))", boxSizing: "border-box" }
    const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "11.5px", lineHeight: "17px", color: "var(--dpb-text, var(--dsw-alias-label-primary))" }
    const row = { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }
    const chip = { fontSize: "11px", padding: "1px 6px", borderRadius: "999px", border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))", color: "var(--dpb-muted, var(--dsw-alias-label-secondary))", background: "var(--dpb-card-soft, transparent)" }
    const chipBtn = { ...chip, cursor: "pointer", background: "transparent", fontFamily: "inherit" }
    const chipOn = { ...chipBtn, color: "var(--dpb-accent-strong, var(--dpb-accent, #16C2C8))", borderColor: "var(--dpb-accent, #16C2C8)", background: "var(--dpb-accent-soft, transparent)", fontWeight: 600 }

    // 通用尺寸适配：不再按「设置页 / 侧边栏 / 插件页签」各写一套像素，外层容器多宽就按容器宽度重排。
    // 用 CSS container query 而不是媒体查询：同一个插件可以同时嵌在插件页签的窄栏、设置页的大栏和侧边栏里，
    // 只看视口宽度会把「窗口很宽、但所在栏很窄」的情况判错。所有面板共用 .dpb-root 这个容器。
    const ADAPTIVE_CSS = `
.dpb-root, .dpb-root *, .dpb-root *::before, .dpb-root *::after { box-sizing: border-box; }
.dpb-root { container-type: inline-size; width: 100%; max-width: 100%; min-width: 0; }
.dpb-root .dpb-col { min-width: 0; width: 100%; max-width: 100%; }
.dpb-root .dpb-panel { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.dpb-root .dpb-panel * { box-sizing: border-box; }
.dpb-root .dpb-tabs { min-width: 0; max-width: 100%; }
.dpb-root .dpb-tabs > * { flex-shrink: 0; max-width: 100%; }
.dpb-root .dpb-tabs > span { flex-shrink: 1; min-width: 0; overflow-wrap: anywhere; }
.dpb-root .dpb-tabs .dpb-env { flex: 0 1 auto; min-width: 0; overflow-wrap: anywhere; }
.dpb-root .dpb-tabs > button { white-space: nowrap; }
.dpb-root .dpb-manager-row { min-width: 0; }
.dpb-root .dpb-manager-main { min-width: 0; overflow-wrap: anywhere; }
.dpb-root .dpb-manager-actions { min-width: 0; }
.dpb-root .dpb-search { min-width: 0; }
.dpb-root .dpb-search > * { min-width: 0; max-width: 100%; }
.dpb-root .dpb-code { max-width: 100%; overflow-x: auto; }
@container (max-width: 760px) {
  .dpb-root .dpb-col { padding-left: 0 !important; padding-right: 0 !important; }
  .dpb-root .dpb-panel { padding: 10px !important; }
  .dpb-root .dpb-tabs { gap: 6px !important; }
  .dpb-root .dpb-tabs > * { order: 2; }
  .dpb-root .dpb-tabs .dpb-env { order: 10; flex: 1 0 100%; margin-left: 0 !important; }
  .dpb-root .dpb-search-plugin { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important; }
  .dpb-root .dpb-search-plugin > :last-child { grid-column: 1 / -1; text-align: left !important; }
  .dpb-root .dpb-manager-row { flex-wrap: wrap; }
  .dpb-root .dpb-manager-actions { justify-content: flex-start !important; max-width: 100% !important; flex: 1 1 100% !important; padding-left: 44px; }
  .dpb-root .dpb-settings-grid { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)) !important; }
}
@container (max-width: 520px) {
  .dpb-root .dpb-panel { padding: 8px !important; }
  .dpb-root .dpb-tabs > button { font-size: 11.5px !important; padding: 3px 8px !important; }
  .dpb-root .dpb-tabs > span { font-size: 11px !important; }
    .dpb-root .dpb-search-plugin { grid-template-columns: minmax(0, 1fr) !important; }
  .dpb-root .dpb-search-plugin > :last-child { grid-column: auto; }
  .dpb-root .dpb-manager-actions { padding-left: 0; }
  .dpb-root .dpb-settings-grid { grid-template-columns: minmax(0, 1fr) !important; }
}
`
    const AdaptiveStyle = () => h("style", { "data-dpb-adaptive": "1" }, ADAPTIVE_CSS)
    // 三处显示位（设置内 / 侧边栏 / 插件内页签）：各自独立开关，点一下立刻重挂载，不用重启。
    const PLACEMENT_KEYS = ["settings", "sidebar", "pluginsTab"]
    const placement = { value: { settings: true, sidebar: true, pluginsTab: false }, subs: new Set() }
    function normalizePlacement(raw) {
      const next = { settings: true, sidebar: true, pluginsTab: false }
      if (raw && typeof raw === "object") for (const key of PLACEMENT_KEYS) if (typeof raw[key] === "boolean") next[key] = raw[key]
      // 三处全关就等于把插件藏起来了，host 也拦；这里再兜一层
      if (!next.settings && !next.sidebar && !next.pluginsTab) next.sidebar = true
      return next
    }
    function setPlacement(raw) {
      const next = normalizePlacement(raw)
      const same = PLACEMENT_KEYS.every((key) => placement.value[key] === next[key])
      placement.value = next
      if (same) return
      for (const fn of [...placement.subs]) { try { fn(next) } catch (e) { /* 一个订阅出错不该拖垮别的 */ } }
    }
    function subscribePlacement(fn) {
      placement.subs.add(fn)
      return () => placement.subs.delete(fn)
    }
    const liveCfg = { value: null }
    function mergeLiveConfig(next) {
      if (!next || typeof next !== "object") return
      liveCfg.value = { ...(liveCfg.value || {}), ...next }
    }
    const clearSignal = { subs: new Set() }
    function fireClear() {
      for (const fn of [...clearSignal.subs]) { try { fn() } catch (e) { /* 一个订阅出错不该拖垮别的 */ } }
    }
    function subscribeClear(fn) {
      clearSignal.subs.add(fn)
      return () => clearSignal.subs.delete(fn)
    }

    async function api(pathname, body) {
      const init = body === undefined ? { headers: { Accept: "application/json" }, credentials: "same-origin" } : {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      }
      let res
      try {
        res = await fetch(API + pathname, init)
      } catch (e) {
        throw new Error("连不上 DSH 本体：" + (e && e.message ? e.message : e))
      }
      let data = null
      try { data = await res.json() } catch {
        // 宿主还跑着旧代码时，新接口会返回 404/405 且不是 JSON：把话说清楚，别只丢一句技术错误
        if (res.status === 404 || res.status === 405) {
          throw new Error("这个接口在当前运行的 DSH 里还没加载（HTTP " + res.status + "）：重启一次 DSH 后生效")
        }
        throw new Error("服务端返回了非 JSON（HTTP " + res.status + "）")
      }
      if (!res.ok) {
        // 统一在这里抛：上层只要 try/catch 就能把「为什么失败」显示出来，而不是静默卡住
        const message = (data && (data.error || data.message)) || ("HTTP " + res.status)
        const error = new Error(message)
        error.status = res.status
        error.data = data
        throw error
      }
      return data
    }

    // 服务端在「有 agent 正在运行」时会回 409；这里问一句，确认后带上标记重发。
    // 跟插件市场同一个规矩：不强行打断，先让人知道。所有会替换插件文件的操作共用这一份。
    const withAgentConfirm = async (run, what) => {
      try {
        return await run({})
      } catch (e) {
        const payload = (e && e.data) || null
        if (!e || e.status !== 409 || !payload || payload.agentsBusy !== true) throw e
        const list = (payload.runningAgents || []).join("、") || "有 agent"
        const yes = window.confirm("有 agent 正在运行（" + list + "）。\n" + what + "会替换插件文件，可能打断它。\n\n仍然继续？")
        if (!yes) throw new Error("已取消：等你确认了再" + what)
        return await run({ confirmAgentsRunning: true })
      }
    }
    const bytes = (n) => {
      const v = Number(n) || 0
      if (v < 1024) return v + " B"
      if (v < 1024 * 1024) return (v / 1024).toFixed(1) + " KB"
      return (v / 1024 / 1024).toFixed(2) + " MB"
    }
    const when = (iso) => {
      if (!iso) return "—"
      try { return new Date(iso).toLocaleString() } catch { return String(iso) }
    }

    function Switch(props) {
      return h("label", { title: props.title || undefined, style: { display: "inline-flex", gap: "6px", alignItems: "center", fontSize: "12.5px", cursor: props.disabled ? "not-allowed" : "pointer", opacity: props.disabled ? 0.45 : 1 } },
        h("input", { type: "checkbox", checked: !!props.checked, disabled: !!props.disabled, style: { accentColor: "var(--dpb-accent, var(--dsw-alias-brand-primary, #16C2C8))", width: "14px", height: "14px" }, onChange: (e) => props.onChange(e.target.checked) }),
        props.label)
    }

    // 一句话闪 5 秒：用于「点了也不给关」的开关。
    function useNag(ms = 5000) {
      const [text, setText] = useState("")
      const timer = useRef(null)
      const fire = useCallback((msg) => {
        setText(msg)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setText(""), ms)
      }, [ms])
      useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      return [text, fire]
    }

    function NagText(props) {
      if (!props.text) return null
      return h("div", { style: { color: "var(--dpb-danger, #ff6b6b)", fontSize: "12px", lineHeight: "18px" } }, props.text)
    }

    // 强制项：开关照常显示（让人知道这项存在），但点不动——点一次弹红字。
    function ForcedSwitch(props) {
      return h("label", {
        style: { display: "inline-flex", gap: "6px", alignItems: "center", fontSize: "12.5px", cursor: "not-allowed", opacity: 0.6 },
        title: "强制性检查，不能关",
        onClick: (e) => { e.preventDefault(); props.onNag() },
      },
        h("input", { type: "checkbox", checked: true, readOnly: true, disabled: true, style: { cursor: "not-allowed" } }),
        props.label)
    }

    function Tag(props) {
      return h("span", { style: { ...chip, color: props.color || chip.color, borderColor: props.color || "var(--dpb-line, var(--dsw-alias-border-l2))" } }, props.children)
    }

    function Notice(props) {
      // 没有任何内容就别画空卡片：以前 children 为空时会留一个空边框块
      const kids = Array.isArray(props.children) ? props.children : [props.children]
      const blank = !kids.some((kid) => kid !== null && kid !== undefined && kid !== false && kid !== "")
      if (blank) return null
      const closable = typeof props.onClose === "function"
      return h("div", {
        style: {
          ...box,
          borderColor: props.tone === "warn" ? "var(--dpb-warn, #ffb020)" : props.tone === "bad" ? "var(--dpb-danger, #ff6b6b)" : "var(--dpb-line, var(--dsw-alias-border-l2))",
          background: "var(--dpb-hover, var(--dsw-alias-bg-layer-2, transparent))",
          fontSize: "12px",
          lineHeight: "18px",
          display: "flex",
          alignItems: "flex-start",
          gap: "8px",
        },
      },
      h("div", { style: { flex: 1, minWidth: 0 } }, props.children),
      closable
        ? h("button", {
          type: "button",
          title: "关掉这条提示",
          "aria-label": "关掉这条提示",
          onClick: props.onClose,
          style: {
            border: "none",
            background: "transparent",
            color: "var(--dpb-muted, var(--dsw-alias-label-tertiary))",
            cursor: "pointer",
            fontSize: "14px",
            lineHeight: "16px",
            padding: "0 2px",
            flex: "none",
          },
        }, "✕")
        : null)
    }
    const JOB_KIND_LABEL = { install: "安装", reinstall: "重装", remove: "删除插件", update: "更新", toggle: "启用状态", check: "检查更新", sync: "刷新目录" }
    const JOB_STATUS_TEXT = { running: "进行中", paused: "等决定", acked: "已确认", done: "完成", failed: "失败", cancelled: "已取消" }

    function useJobs(intervalMs) {
      const [jobs, setJobs] = useState([])
      useEffect(() => {
        let alive = true
        let last = ""
        const load = async () => {
          try {
            const res = await fetch(API + "/jobs")
            if (!res.ok) return
            const data = await res.json()
            if (!alive || !data || !Array.isArray(data.jobs)) return
            // 只有内容真的变了才重渲染：900ms 一次轮询在空闲时不该把整个进度窗带着抖
            const next = JSON.stringify(data.jobs)
            if (next === last) return
            last = next
            setJobs(data.jobs)
          } catch { /* 轮询失败不该打断界面，下一次再试 */ }
        }
        load()
        const timer = setInterval(load, intervalMs || 900)
        // 回到页面时立刻补一次，不用等下一拍
        const onVisible = () => { if (typeof document === "undefined" || document.visibilityState !== "hidden") load() }
        if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("visibilitychange", onVisible)
        return () => {
          alive = false
          clearInterval(timer)
          if (typeof document !== "undefined" && document.removeEventListener) document.removeEventListener("visibilitychange", onVisible)
        }
      }, [intervalMs])
      return jobs
    }

    function ProgressBar(props) {
      const pct = Math.max(0, Math.min(100, Math.round(props.pct || 0)))
      // 自己画底色的地方（比如悬浮窗用附属色打底）可以传 track / tone 覆盖：默认还是主色→附属色的渐变
      const track = props.track || "rgba(127,163,245,.18)"
      const fill = props.tone || "linear-gradient(90deg, var(--dpb-primary, var(--dsw-alias-brand-primary, #7FA3F5)) 0%, var(--dpb-accent, #16C2C8) 100%)"
      return h("div", { style: { height: "6px", borderRadius: "99px", background: track, overflow: "hidden" } },
        h("div", { style: { width: pct + "%", height: "100%", borderRadius: "99px", transition: "width .25s ease", background: fill } }))
    }

    // 进度窗：可以拖，拖过的位置记在浏览器本地；没有任务时自动收起，只留一枚唤出按钮。
    const DOCK_POS_KEY = "dsh-plugin-butler:dock-pos"
    const LEGACY_DOCK_POS_KEY = "dsh-plugin-manager:dock-pos"
    // localStorage 里只存相对坐标（fx/fy，0~1），换窗口大小时按比例还原一次；
    // 界面上的位置一律用像素，并且不存任何「算出来的高度 / 要不要向上长」这类状态。
    function readDockPos() {
      try {
        const raw = typeof localStorage !== "undefined"
          ? (localStorage.getItem(DOCK_POS_KEY) || localStorage.getItem(LEGACY_DOCK_POS_KEY))
          : null
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== "object") return null
        if (Number.isFinite(Number(parsed.fx)) && Number.isFinite(Number(parsed.fy))) {
          return { fx: Math.max(0, Math.min(1, Number(parsed.fx))), fy: Math.max(0, Math.min(1, Number(parsed.fy))) }
        }
        // 老版本存的是像素：按当前视口折算成相对坐标，迁移一次就够了
        if (Number.isFinite(Number(parsed.x)) && Number.isFinite(Number(parsed.y))) {
          const vp = viewportSize()
          return { fx: Math.max(0, Math.min(1, Number(parsed.x) / vp.width)), fy: Math.max(0, Math.min(1, Number(parsed.y) / vp.height)) }
        }
        return null
      } catch { return null }
    }
    function writeDockPos(pos) {
      try {
        if (typeof localStorage === "undefined" || !pos) return
        const vp = viewportSize()
        localStorage.setItem(DOCK_POS_KEY, JSON.stringify({
          fx: Math.max(0, Math.min(1, Number(pos.x) / vp.width)),
          fy: Math.max(0, Math.min(1, Number(pos.y) / vp.height)),
        }))
      } catch { /* 存不了就算了，不影响本场使用 */ }
    }
    // 召回：把存在浏览器里的位置清掉，回到默认的右下角
    function clearDockPos() {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(DOCK_POS_KEY)
          localStorage.removeItem(LEGACY_DOCK_POS_KEY)
        }
      } catch { /* 清不掉也没关系，下一次拖动会覆盖 */ }
    }
    // DSH 顶栏 / 标签行大约占这么高：窗口别停在那上面，否则会盖住界面的按钮
    const DOCK_TOP_INSET = 56
    const DOCK_MARGIN = 12            // 离视口边缘至少留这么宽
    const DOCK_MIN_LEFT = 4
    const DOCK_W = 300               // 收起、展开同一个宽度，简单可预期
    const DOCK_OPEN_MAX_H = 420      // 展开时最高这么多，再多就在窗里滚动
    const DOCK_HEAD_H = 44           // 标题行的占位高度：夹边只按它算，展开多高由可用空间决定
    const clampNum = (value, min, max) => Math.max(min, Math.min(value, max))
    // 和布局有关的只有这一件事：把像素位置夹回可见区。
    // 没有「自动判定向上/向下」、也没有自动算高度——拖到哪就是哪，超出才夹回来，默认落右下角。
    function clampDockPos(pos, viewport, size) {
      const vw = Math.max(1, Number(viewport && viewport.width) || 0)
      const vh = Math.max(1, Number(viewport && viewport.height) || 0)
      const w = Math.max(1, Number(size && size.w) || DOCK_W)
      const h = Math.max(1, Number(size && size.h) || 44)
      const x = pos && Number.isFinite(Number(pos.x)) ? Number(pos.x) : vw - w - DOCK_MARGIN
      const y = pos && Number.isFinite(Number(pos.y)) ? Number(pos.y) : vh - h - DOCK_MARGIN
      return {
        x: Math.round(clampNum(x, DOCK_MIN_LEFT, Math.max(DOCK_MIN_LEFT, vw - w - DOCK_MIN_LEFT))),
        y: Math.round(clampNum(y, DOCK_TOP_INSET, Math.max(DOCK_TOP_INSET, vh - h - DOCK_MIN_LEFT))),
      }
    }
    // 存下来的相对坐标 -> 像素（窗口大小变了就按比例落回去）
    function dockFromFractions(saved, viewport) {
      if (!saved) return null
      const vw = Math.max(1, Number(viewport && viewport.width) || 0)
      const vh = Math.max(1, Number(viewport && viewport.height) || 0)
      return { x: clampNum(Number(saved.fx) || 0, 0, 1) * vw, y: clampNum(Number(saved.fy) || 0, 0, 1) * vh }
    }
    // 召回：标签行那个显眼按钮通过它把进度窗叫回默认位置
    const dockReset = { subs: new Set() }
    function requestDockReset() {
      for (const fn of Array.from(dockReset.subs)) { try { fn() } catch { /* 某个订阅坏了不该影响别的 */ } }
    }
    function subscribeDockReset(fn) {
      dockReset.subs.add(fn)
      return () => { dockReset.subs.delete(fn) }
    }
    function viewportSize() {
      const width = typeof window !== "undefined" && Number(window.innerWidth) ? Number(window.innerWidth) : 1280
      const height = typeof window !== "undefined" && Number(window.innerHeight) ? Number(window.innerHeight) : 800
      return { width, height }
    }
    // 悬浮窗里的等待计时：只显示秒数（如 220s），
    // 说明文字里服务端写的「（已等 N 秒）」剥掉，避免 300px 窄窗里被省略号裁掉看不全。
    function formatDockTime(totalSeconds) {
      const total = Math.max(0, Math.floor(Number(totalSeconds) || 0))
      return total + "s"
    }
    function stripDockWait(text) {
      return String(text || "")
        .replace(/\s*[（(]\s*已等\s*\d+\s*秒\s*[）)]/gu, "")
        .replace(/\s*已等\s*\d+\s*秒/gu, "")
        .replace(/\s{2,}/g, " ")
        .trim()
    }
    function dockJobSeconds(job, now) {
      if (!job) return 0
      // 计时独立于进度刷新：始终按任务开始时间与本地时钟每秒重算，
      // 不再优先读服务端 notes 里的「已等 N 秒」（那条只在进度/阶段变更时才更新，会跳秒、卡住）。
      const startRaw = job.startedAt || job.createdAt || ""
      const start = startRaw ? Date.parse(startRaw) : NaN
      const endRaw = job.finishedAt || ""
      const end = endRaw ? Date.parse(endRaw) : now
      if (Number.isFinite(start) && start > 0 && Number.isFinite(end) && end >= start) {
        return Math.max(0, Math.floor((end - start) / 1000))
      }
      return 0
    }

    // ===== [区块] 悬浮进度窗（拖动 / 召回 / 终止）：JobDock =====
    function JobDock(props) {
      const given = Array.isArray(props.jobs) ? props.jobs : []
      // 「清空进程」之后，就算服务端还残留一条，也在界面上立刻拿掉
      const [cleared, setCleared] = useState([])
      const jobs = given.filter((job) => !cleared.includes(job.id))
      useEffect(() => {
        setCleared((prev) => (prev.length === 0 ? prev : prev.filter((id) => given.some((job) => job.id === id))))
      }, [given])
      const [pos, setPos] = useState(() => dockFromFractions(readDockPos(), viewportSize()))
      const [pinned, setPinned] = useState(false)     // 手动唤出：没有任务时也显示
      const [hidden, setHidden] = useState(false)     // 手动收起：连进行中的也先藏起来
      const [open, setOpen] = useState(false)
      const [dockMsg, setDockMsg] = useState("")
      const dragRef = useRef(null)
      const boxRef = useRef(null)
      const headerRef = useRef(null)
      const pillRef = useRef(null)
      // 窗口大小变了要重算贴边位置，所以留一个 tick 触发重渲染
      const [, setViewportTick] = useState(0)
      // 标签行的「召回」把窗口叫回右下角默认位置
      useEffect(() => subscribeDockReset(() => {
        // 召回是「兜底入口」：任何一步出错都不能把整个面板带崩，所以逐条 try 住
        try { clearDockPos() } catch { /* 清不掉照样能显示 */ }
        setPos(null)
        setOpen(false)
        setHidden(false)
        setPinned(true)
      }), [])
      const running = jobs.filter((job) => job.status === "running")
      const pausedJobs = jobs.filter((job) => job.status === "paused")
      const liveCount = running.length + pausedJobs.length
      // 有进行中的任务时每秒重渲染一次，纯数字计时才会走；没有就不空转。
      const [, setDockClockTick] = useState(0)
      useEffect(() => {
        if (running.length === 0) return undefined
        const timer = setInterval(() => setDockClockTick((n) => n + 1), 1000)
        return () => clearInterval(timer)
      }, [running.length])
      const dockNow = Date.now()
      // 展开列表按「进行中 → 等决定 → 失败/取消 → 完成」排，新的排前面：活的任务不会被一屏历史记录埋掉
      const jobRank = (job) => ({ running: 0, paused: 1, failed: 2, cancelled: 3, acked: 4, done: 5 }[job.status] ?? 9)
      const jobStamp = (job) => Date.parse(job.finishedAt || job.startedAt || "") || 0
      const orderedJobs = jobs.slice().sort((a, b) => (jobRank(a) - jobRank(b)) || (jobStamp(b) - jobStamp(a)))
      const prevLive = useRef(liveCount)
      useEffect(() => {
        // 只在「刚才还有活的 → 现在都收尾了」这一刻自动收起，
        // 手动点开看历史记录时不会被立刻关掉。
        if (prevLive.current > 0 && liveCount === 0) {
          setOpen(false)
          setPinned(false)
        }
        prevLive.current = liveCount
      }, [liveCount])
      const visible = !hidden && (pinned || liveCount > 0)
      // 悬浮窗整块用「附属色」打底（原生/经典模式跟着宿主或退成中性色），字用 on-accent 保证可读
      const dockBg = "var(--dpb-accent, var(--dsw-alias-brand-primary, #16C2C8))"
      const dockLine = "var(--dpb-accent-strong, var(--dsw-alias-brand-primary, #0E8F93))"
      const dockInk = "var(--dpb-on-accent, #ffffff)"
      const dockSoft = { ...hint, color: dockInk, opacity: 0.88 }
      const dockChip = { ...chipBtn, color: dockInk, borderColor: "currentColor", background: "transparent" }
      const dockRule = { borderTop: "0.5px solid var(--dpb-on-accent, #ffffff)", opacity: 0.28 }

      // 有任务开跑就自己冒出来（之前手动收起的也一并放出来）
      useEffect(() => {
        if (liveCount > 0) { setHidden(false) }
      }, [liveCount])

      useEffect(() => {
        if (typeof window === "undefined" || typeof window.addEventListener !== "function") return undefined
        const onResize = () => setViewportTick((n) => n + 1)
        window.addEventListener("resize", onResize)
        return () => { window.removeEventListener("resize", onResize) }
      }, [])
      // 最小化的胶囊自己也是一个按钮，所以这一路要放行：不然 pointer 事件会被当成「按在按钮上」直接丢掉。
      const startDrag = (event, element, allowOnButton) => {
        if (!event || typeof event.clientX !== "number") return
        // 按在按钮上就别当拖动：否则指针捕获会把 click 抢走，按钮点不到，
        // 而且抬手时还会顺带把窗口展开/收起（就是「判定重叠」那个毛病）
        if (!allowOnButton && event.target && typeof event.target.closest === "function" && event.target.closest("button")) return
        const el = element || boxRef.current
        const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 }
        dragRef.current = {
          dx: event.clientX - rect.left,
          dy: event.clientY - rect.top,
          width: rect.width,
          height: rect.height,
          startX: rect.left,
          startY: rect.top,
          moved: false,
          last: null,
        }
        if (event.currentTarget && event.currentTarget.setPointerCapture && event.pointerId !== undefined) {
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 某些环境不支持捕获，照样能拖 */ }
        }
      }
      const moveDrag = (event) => {
        const drag = dragRef.current
        if (!drag || !event || typeof event.clientX !== "number") return
        const vp = viewportSize()
        // 就用指针位移 + 起手时的窗口尺寸，别在拖动过程中再引用任何会被自己改掉的布局值
        const size = { w: drag.width || DOCK_W, h: DOCK_HEAD_H }
        const next = clampDockPos({ x: event.clientX - drag.dx, y: event.clientY - drag.dy }, vp, size)
        if (Math.abs(next.x - drag.startX) > 3 || Math.abs(next.y - drag.startY) > 3) drag.moved = true
        drag.last = next
        setPos(next)
      }
      const endDrag = () => {
        const drag = dragRef.current
        if (!drag) return
        dragRef.current = null
        if (drag.moved) {
          if (drag.last) writeDockPos(drag.last)
          return
        }
        // 没拖动就是点了一下标题：展开 / 收起。
        // 不预算任何尺寸与位置：点一下只是开/关，位置永远由 pos + clampDockPos 决定，不会跳。
        setOpen(!open)
      }
      // 胶囊抬手：拖过就记住位置，没拖就是「打开」
      const endPillDrag = () => {
        const drag = dragRef.current
        if (!drag) return
        dragRef.current = null
        if (drag.moved) {
          if (drag.last) writeDockPos(drag.last)
          return
        }
        setPinned(true)
        setHidden(false)
      }

      if (!visible) {
        const vp = viewportSize()
        const pillW = 132
        const pillH = 42
        // 胶囊也用相对坐标现算：换窗口大小它跟着走
        const pillAt = clampDockPos(pos, vp, { w: pillW, h: pillH })
        const pillPos = { left: pillAt.x + "px", top: pillAt.y + "px" }
        const summonStyle = {
          position: "fixed",
          zIndex: 70,
          display: "flex",
          alignItems: "center",
          gap: "6px",
          padding: "7px 11px",
          borderRadius: "999px",
          border: "0.5px solid " + dockLine,
          background: dockBg,
          color: dockInk,
          boxShadow: "var(--dpb-shadow-strong, 0 6px 18px rgba(0,0,0,.28))",
          cursor: pos ? "grab" : "pointer",
          fontSize: "12px",
          touchAction: "none",
          userSelect: "none",
          ...pillPos,
        }
        // 胶囊上的数字只表示「还有几个在跑」。完成的任务不累计——那是历史，会让人误以为还在干活。
        const badge = running.length
        return h("button", {
          ref: pillRef,
          style: summonStyle,
          title: liveCount
            ? "打开插件管家进度窗（进行中 " + running.length + " 个" + (pausedJobs.length ? "、等决定 " + pausedJobs.length + " 个" : "") + "；按住可以拖到别处）"
            : "打开插件管家进度窗（按住可以拖到别处）",
          onPointerDown: (event) => startDrag(event, pillRef.current, true),
          onPointerMove: moveDrag,
          onPointerUp: endPillDrag,
          onPointerCancel: endPillDrag,
        },
          h("span", { style: { width: "7px", height: "7px", borderRadius: "99px", background: dockInk, opacity: running.length ? 1 : 0.45 } }),
          "进度",
          badge ? h("span", { style: { ...dockSoft, marginLeft: "0", fontVariantNumeric: "tabular-nums", fontWeight: 400 } }, String(badge)) : null,
          pausedJobs.length
            ? h("span", { style: { ...dockSoft, marginLeft: "0", fontVariantNumeric: "tabular-nums" }, title: "有任务停在风险确认点" }, "!" + pausedJobs.length)
            : null)
      }

      // 顶端那条只显示「正在跑的 / 停在风险点的」。已完成的不占顶端，
      // 否则会出现「没有进程却显示 完成 100%」——那和历史记录混在一起会误判。
      const current = running[0] || jobs.filter((job) => job.status === "paused")[0] || null
      const headText = current
        ? (running.length
          ? ((running.length > 1 ? running.length + " 个进行中 · " : "") + (stripDockWait(current.note) || "处理中"))
          : (pausedJobs.length > 1 ? pausedJobs.length + " 个等决定 · " : "") + (JOB_STATUS_TEXT[current.status] || "任务记录"))
        : (jobs.length ? "没有正在进行" : "还没有任务")
      const headPct = current ? Math.round(current.status === "done" ? 100 : (current.pct || 0)) : 0
      const headTimer = current && current.status === "running"
        ? formatDockTime(dockJobSeconds(current, dockNow))
        : ""
      const stop = async (id) => {
        try {
          await api("/jobs/cancel", { id })
          // 服务端收到终止就立刻把任务标成「已终止」；这里不再等下一轮进度慢慢刷
          setDockMsg("已终止")
        } catch { /* 已经结束就忽略 */ }
      }
      const ack = async (id) => {
        try { await api("/jobs/ack", { id }) } catch (error) { setDockMsg((error && error.message) || "确认失败") }
      }
      const dismiss = async (id) => {
        try {
          await api("/jobs/dismiss", { id })
          // 删掉一条也算收尾：安装页那条「完成 · 100%」的结论一起收掉
          setCleared((prev) => (prev.includes(id) ? prev : [...prev, id]))
          fireClear()
          if (liveCount === 0) {
            if (running.length === 0) { setOpen(false); setPinned(false) }
          }
        } catch (error) { setDockMsg((error && error.message) || "删除失败") }
      }
      const clearDone = async () => {
        // 只看「收尾」的：正在跑的和停在风险点等你决定的，一律留着、照常显示
        const targets = given.filter((job) => job.status !== "running" && job.status !== "paused")
        if (targets.length === 0) {
          setDockMsg("没有可清空的进程（正在跑的和停在风险点的会留着）")
          return
        }
        // 先摘行：服务端慢一点也能立刻看到效果，不用等下一轮轮询
        setCleared((prev) => [...new Set([...prev, ...targets.map((job) => job.id)])])
        fireClear()
        setDockMsg("已清 " + targets.length + " 条")
        if (liveCount === 0) {
          if (running.length === 0) { setOpen(false); setPinned(false) }
        }
        try {
          await api("/jobs/clear", {})
          return
        } catch (ignored) { /* 老宿主没有这条路由：退回逐条删 */ }
        let bad = 0
        for (const job of targets) {
          try { await api("/jobs/dismiss", { id: job.id }) } catch (error) { bad += 1 }
        }
        if (bad) setDockMsg("有 " + bad + " 条没删掉（可能还在跑），其余已清")
      }
      // 只要有一条不是「在跑」或「停在风险点」，就给清空入口（状态再怪也算收尾）
      const finished = jobs.filter((job) => job.status !== "running" && job.status !== "paused")

      // 一帧算完全部布局：位置、宽度、高度、向上还是向下，全部来自当前视口 + 量出来的尺寸。
      // 夹边永远只按「标题行 + 固定宽度」算，所以展开不会把窗口顶上去（高度自己缩，位置不动）
      const vp = viewportSize()
      const placed = clampDockPos(pos, vp, { w: DOCK_W, h: DOCK_HEAD_H })
      const dockPos = { left: placed.x + "px", top: placed.y + "px" }
      const openMaxH = Math.max(160, Math.min(DOCK_OPEN_MAX_H, vp.height - placed.y - DOCK_MARGIN))
      return h("div", {
        ref: boxRef,
        style: {
          position: "fixed",
          zIndex: 70,
          ...dockPos,
          width: DOCK_W + "px",
          maxHeight: open ? openMaxH + "px" : "none",
          overflow: "auto",
          boxSizing: "border-box",
          padding: "10px 12px",
          borderRadius: "var(--dpb-radius, 10px)",
          border: "0.5px solid " + dockLine,
          background: dockBg,
          color: dockInk,
          boxShadow: "var(--dpb-shadow-strong, 0 10px 30px rgba(0,0,0,.35))",
          display: "flex",
          flexDirection: "column",
          gap: "7px",
        },
      },
        h("div", {
          ref: headerRef,
          style: { display: "flex", alignItems: "center", gap: "8px", cursor: "grab", userSelect: "none", touchAction: "none" },
          title: "按住可以拖动；点一下展开或收起",
          onPointerDown: startDrag,
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
        },
          h("span", { style: { fontSize: "12px", color: dockInk, opacity: 0.9, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, headText),
          headTimer ? h("span", { style: { fontSize: "12px", fontVariantNumeric: "tabular-nums", color: dockInk, fontWeight: 500, marginLeft: "2ch", flexShrink: 0 }, title: "已经过时间（秒）" }, headTimer) : null,
          h("span", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 } },
            current ? h("span", { style: { fontSize: "12px", fontVariantNumeric: "tabular-nums", color: dockInk, fontWeight: 400 } }, headPct + "%") : null,
            running.length > 1 ? h("span", { style: { ...dockSoft, marginLeft: "0" } }, "+" + (running.length - 1)) : null,
            pausedJobs.length > 1 && running.length === 0 ? h("span", { style: { ...dockSoft, marginLeft: "0" } }, "+" + (pausedJobs.length - 1)) : null),
          finished.length > 0
            ? h("button", {
              type: "button",
              style: { ...dockChip, marginLeft: "2px", padding: "2px 8px", lineHeight: "18px", flexShrink: 0 },
              title: "清掉所有收尾与失败的进程（跑着的和停在风险点的留着）",
              onPointerDown: (event) => { if (event && event.stopPropagation) event.stopPropagation() },
              onClick: (event) => { if (event && event.stopPropagation) event.stopPropagation(); clearDone() },
            }, "清空进程")
            : null,
          h("button", {
            type: "button",
            style: { ...dockChip, marginLeft: "2px", padding: "2px 8px", lineHeight: "18px", flexShrink: 0 },
            title: "收起（有任务时还会再冒出来）",
            onPointerDown: (event) => { if (event && event.stopPropagation) event.stopPropagation() },
            onClick: (event) => { if (event && event.stopPropagation) event.stopPropagation(); setHidden(true); setPinned(false) },
          }, "收起")),
        current ? h(ProgressBar, {
          pct: headPct,
          track: "rgba(255,255,255,.3)",
          tone: current.status === "failed" ? "var(--dpb-danger, #ff6b6b)" : current.status === "cancelled" ? "rgba(255,255,255,.55)" : "var(--dpb-on-accent, #ffffff)",
        }) : null,
        open
          ? (jobs.length === 0
            ? h("div", { style: dockSoft }, "还没有插件管家任务。开始一个就会出现在这里。")
            : h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", marginTop: "2px" } },
              h("div", { style: { ...dockSoft, fontSize: "10.5px", display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" } },
                h("span", null, "共 " + jobs.length + " 条"),
                running.length ? h("span", null, "进行中 " + running.length) : null,
                pausedJobs.length ? h("span", null, "等决定 " + pausedJobs.length) : null,
                finished.length ? h("span", null, "已收尾 " + finished.length) : null,
                running.length + pausedJobs.length ? h("span", { style: { opacity: 0.85 } }, "按状态排序，新的在前") : null),
              orderedJobs.map((job) => h("div", { key: job.id, style: { display: "flex", flexDirection: "column", gap: "4px", paddingTop: "7px", borderTop: "0.5px solid rgba(255,255,255,.32)" } },
                h("div", { style: row },
                  h("span", { style: { ...label, fontSize: "12.5px", color: dockInk } }, job.label || JOB_KIND_LABEL[job.kind] || "任务"),
                  job.status === "running" ? h("span", { style: { ...dockSoft, marginLeft: "2ch", fontVariantNumeric: "tabular-nums", flexShrink: 0 } }, formatDockTime(dockJobSeconds(job, dockNow))) : null,
                  h("span", { style: { ...dockSoft, marginLeft: "auto", fontVariantNumeric: "tabular-nums" } }, (job.queued ? "排队中" : (JOB_STATUS_TEXT[job.status] || job.status)) + " · " + Math.round(job.pct || 0) + "%")),
                stripDockWait(job.note) ? h("div", { style: dockSoft }, stripDockWait(job.note)) : null,
                // 分步骤的任务（重装插件）把每一步摊开：只加显示，判定与清空逻辑不动
                job.steps && job.steps.length
                  ? h("div", { style: { display: "flex", flexDirection: "column", gap: "1px" } },
                    job.steps.map((step) => {
                      const mark = step.state === "done" ? "✓" : step.state === "running" ? "◐" : step.state === "failed" ? "✗" : step.state === "cancelled" ? "–" : "·"
                      const tone = step.state === "failed" ? "var(--dpb-danger, #ff9b9b)" : step.state === "done" ? dockInk : step.state === "running" ? dockInk : "rgba(255,255,255,.72)"
                      return h("div", { key: step.key || step.label, style: { ...hint, fontSize: "11px", color: tone } }, mark + " " + (step.label || "") + (step.note ? "：" + step.note : ""))
                    }))
                  : null,
                job.risk && job.status === "paused"
                  ? h("div", { style: { ...hint, color: "var(--dpb-danger, #ff9b9b)", display: "flex", flexDirection: "column", gap: "2px" } },
                    h("div", null, "检测到风险：高 " + (job.risk.high || 0) + " · 中 " + (job.risk.medium || 0) + " · 低 " + (job.risk.low || 0)),
                    h("div", { style: { fontSize: "10.5px" } }, job.risk.message || ""),
                    job.risk.groups && job.risk.groups.length
                      ? h("div", { style: { fontSize: "10.5px" } },
                        job.risk.groups.map((g) => (g.label || "") + "（高 " + ((g.counts && g.counts.high) || 0) + " / 中 " + ((g.counts && g.counts.medium) || 0) + "）").join("　"))
                      : null)
                  : null,
                job.status === "running" || job.status === "paused" ? h(ProgressBar, {
                  pct: job.pct,
                  track: "rgba(255,255,255,.3)",
                  tone: job.status === "failed" || job.status === "paused" ? "var(--dpb-danger, #ff6b6b)" : job.status === "cancelled" ? "rgba(255,255,255,.55)" : "var(--dpb-on-accent, #ffffff)",
                }) : null,
                h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
                  job.status === "running" ? h("button", { style: { ...dockChip }, onClick: () => stop(job.id) }, "终止") : null,
                  job.canAck
                    ? h("button", { style: { ...dockChip, fontWeight: 600, borderColor: "var(--dpb-danger, #ff6b6b)" }, title: "忽略风险，在同一个任务里接着跑完", onClick: () => ack(job.id) }, "我知道在干什么")
                    : null,
                  job.status !== "running" && job.status !== "paused"
                    ? h("button", { style: { ...dockChip, opacity: 0.85 }, title: "从列表里删掉这条记录", onClick: () => dismiss(job.id) }, job.status === "failed" ? "我已知晓" : "删除该进程")
                    : null,
                  job.error && job.status !== "paused" ? h("span", { style: { ...dockSoft, color: "var(--dpb-warn, #ffe08a)" } }, job.error) : null)))))
          : h("div", { style: { ...dockSoft, fontSize: "10.5px" } },
            (running.length ? running.length + " 个任务进行中 · " : "") + (pausedJobs.length && !running.length ? pausedJobs.length + " 个任务等你确认 · " : "") + "按住标题能拖动，点标题展开看详情、也能中途终止"),
        dockMsg
          ? h("div", { style: { ...dockSoft, fontSize: "10.5px", display: "flex", gap: "6px", alignItems: "center" } },
            dockMsg,
            h("button", { style: { ...dockChip, marginLeft: "auto" }, onClick: () => setDockMsg("") }, "知道了"))
          : null)
    }
    // ===== [区块] 插件管家：本机已装插件的列表 / 启用禁用 / 更新 / 重装 =====
    // 数据是「已装插件 + 插件市场那份状态」：装了市场就与市场同步（停用名单是同一份），
    // 没装市场也能开关（退回配置层的 disabled）。只在下一启动生效，不做热挂载。
    const managerUi = { value: { loaded: false, at: 0, tab: "all", query: "", data: null, collapsed: {} } }
    // 行首图标按插件名缓存：name -> dataUrl（null = 这个包里没有图，别再问第二次）
    const pluginIcons = { value: new Map() }
    const MANAGER_TABS = [
      { id: "all", label: "全部" },
      { id: "enabled", label: "启用" },
      { id: "disabled", label: "禁用" },
      { id: "update", label: "可更新" },
    ]

    function pluginInitial(item) {
      const text = String((item && (item.title || item.name)) || "?").trim()
      const char = text.slice(0, 1).toUpperCase()
      return /[A-Z0-9\u4e00-\u9fff]/u.test(char) ? char : "•"
    }

    // 更新提醒只提醒默认会受理更新的插件：已禁用、按路径安装的不弹提醒；
    // 它们仍留在「可更新」栏里可手动查看，只是不主动打扰。
    function updateReminderTargets(found, items) {
      const list = Array.isArray(found) ? found.filter(Boolean) : []
      const rows = new Map((Array.isArray(items) ? items : []).filter(Boolean).map((it) => [it.name, it]))
      const remind = []
      let silent = 0
      for (const it of list) {
        const row = rows.get(it.name)
        const enabled = row ? row.enabled !== false : it.enabled !== false
        const pathInstalled = row ? Boolean(row.installSpec) : false
        if (enabled && !pathInstalled) remind.push(it)
        else silent += 1
      }
      return { remind, silent, total: list.length }
    }

    function PluginManagerPanel(props) {
      const compact = props && props.compact === true
      const cached = managerUi.value
      // props.initialTab：给测试与深链用（默认回到上次那一栏）
      const [tab, setTab] = useState((props && props.initialTab) || cached.tab || "all")
      // 子包折叠：{ 父插件名: true } 表示这组子包收起不画
      const [subFold, setSubFold] = useState(() => ({ ...(cached.subFold || {}) }) )
      // 按组记录批量开关进度：不同组可以同时进行，不再用一个全局对象互斥
      const [bulk, setBulk] = useState({})
      const [checking, setChecking] = useState(false)
      useEffect(() => {
        // 检查更新只在「启动后自动跑一次」（服务端 8 秒后自己发起）或用户手点时发生。
        // 页面挂载时不再自己发请求——那会和启动那次撞成两个任务，悬浮窗与页面各显示一个进度。
        // 这里只做一件事：如果已经有一个「检查插件更新」在跑，接上它（让悬浮窗显示进度）。
        let alive = true
        fetch(API + "/jobs")
          .then((res) => res.json())
          .then((data) => {
            if (!alive) return
            const runningCheck = (data.jobs || []).find((job) => job && job.status === "running" && (job.kind === "update" || job.kind === "update-check"))
            if (runningCheck) {
              if (runningCheck.kind === "update-check") setCheckJobId(runningCheck.id || null)
              setWatching(true)
            }
          })
          .catch(() => {})
        return () => { alive = false }
      }, [])
      useEffect(() => { cached.subFold = { ...subFold } }, [subFold])
      // 切页签 / 从 DSH 的插件页或市场改了启停回来后，立刻重读一次，不等 8 秒轮询。
      useEffect(() => { try { load(true) } catch {} }, [tab])
      const [query, setQuery] = useState(cached.query || "")
      // props.snapshot 可以直接塞一份列表进来（测试 / 预渲染用）；平时走 /plugins
      const [data, setData] = useState(cached.data || (props && props.snapshot) || null)
      const [collapsed, setCollapsed] = useState(cached.collapsed || {})
      const [busy, setBusy] = useState("")
      // 按动作/插件名分别记「进行中」：禁用/启用、更新、重装互不排队；
      // 只有同一张卡片上的同一个动作在请求返回前重复点击会被拦住。
      const [pending, setPending] = useState(() => ({}))
      const markPending = (key, on) => setPending((prev) => {
        const next = { ...prev }
        if (on) next[key] = true
        else delete next[key]
        return next
      })
      const [error, setError] = useState("")
      const [msg, setMsg] = useState("")
      // 重装前的那次确认：{ item, mode: "latest"|"current", keepConfig }
      const [ask, setAsk] = useState(null)
      // 一键更新前的那次确认：{ names: [...] }
      const [askBulk, setAskBulk] = useState(null)
      // 点图标看大图：{ name, dataUrl }
      const [zoomIcon, setZoomIcon] = useState(null)
      const [icons, setIcons] = useState(() => new Map(pluginIcons.value))
      // 插件问题详情：{ loading, plugins:[{name,title,version,problems,...}], totals, notes }
      const [depInfo, setDepInfo] = useState(null)
      const [depBusy, setDepBusy] = useState("")
      const [depError, setDepError] = useState("")
      // 分组管理弹窗（与插件市场共用 .dsh-market/state.json 里的 groups/groupOrder）
      const [groupMgr, setGroupMgr] = useState(false)
      const [groupBusy, setGroupBusy] = useState("")
      const [groupErr, setGroupErr] = useState("")
      const [groupNotice, setGroupNotice] = useState("")
      const [newGroup, setNewGroup] = useState("")
      const [renaming, setRenaming] = useState("")
      const [renameText, setRenameText] = useState("")
      const [activeGroup, setActiveGroup] = useState("")
      const [addChoice, setAddChoice] = useState("")

      // 切页签会把面板整个卸载，列表和页签选择留在模块里，回来不用重拉
      useEffect(() => { managerUi.value = { ...managerUi.value, tab, query, data, collapsed } }, [tab, query, data, collapsed])

      const load = async (silent) => {
        if (!silent) setBusy("load")
        try {
          const next = await api("/plugins")
          setData(next)
          managerUi.value = { ...managerUi.value, data: next, at: Date.now(), loaded: true }
          return next
        } catch (e) {
          setError(String((e && e.message) || e))
          return null
        } finally {
          if (!silent) setBusy("")
        }
      }

      // 汇总每个有问题插件自己的问题（健康/兼容问题 + 缺失前置），供详情弹窗按插件展示
      const problemPluginsOf = (info, sourceData) => {
        const map = new Map()
        const itemByName = new Map()
        for (const item of (sourceData && Array.isArray(sourceData.items) ? sourceData.items : [])) itemByName.set(item.name, item)
        for (const item of itemByName.values()) {
          if (item.isDirect === false || item.enabled === false) continue
          const issues = (Array.isArray(item.issues) ? item.issues : []).filter(Boolean).map((issue) => ({
            kind: "health",
            code: issue.code || "",
            label: issue.label || issue.code || "插件问题",
            text: issue.message || "",
            severity: issue.severity || "error",
          }))
          if (issues.length > 0) map.set(item.name, { name: item.name, title: item.title || item.name, version: item.version || "", enabled: true, issues })
        }
        for (const plugin of (info && Array.isArray(info.plugins) ? info.plugins : [])) {
          const item = itemByName.get(plugin.name)
          if (item && item.enabled === false) continue
          const depIssues = (plugin.problems || []).map((problem) => {
            const isMismatch = problem.status === "version-mismatch"
              return {
                kind: "dep",
                code: isMismatch ? "peer-conflict" : "peer-missing",
                label: isMismatch ? "版本不足" : "缺少依赖",
                peer: problem.peer,
                range: problem.range || "",
                installedVersion: problem.installedVersion || "",
                text: problem.peer + " 需要 " + (problem.range || "任意版本")
                  + (isMismatch ? "（本机 " + (problem.installedVersion || "?") + "）" : "（本机未安装）"),
                severity: isMismatch ? "warn" : "error",
              }
          })
          if (depIssues.length === 0) continue
          const row = map.get(plugin.name) || {
            name: plugin.name,
            title: plugin.title || (item && item.title) || plugin.name,
            version: plugin.version || (item && item.version) || "",
            enabled: item ? item.enabled !== false : true,
            issues: [],
          }
          row.issues = [...depIssues, ...row.issues.filter((issue) => !(issue.kind === "health" && String(issue.code || "").startsWith("peer-")))]
          map.set(plugin.name, row)
        }
        return Array.from(map.values()).filter((plugin) => plugin.enabled !== false && plugin.issues.length > 0)
      }
      // 打开「查看详情」：按有问题插件展示该插件自己的问题
      const openDeps = async () => {
        setDepError("")
        setDepBusy("load")
        setDepInfo({ loading: true, plugins: [] })
        try {
          const res = await api("/plugins/dependencies", { plugins: [] })
          setDepInfo(res)
        } catch (e) {
          setDepInfo(null)
          setDepError(String((e && e.message) || e))
        } finally {
          setDepBusy("")
        }
      }
      // 立即禁用指定问题插件；closeAfter=true 时全部成功后关闭弹窗
      const disableProblemPlugins = async (names, closeAfter) => {
        const list = Array.from(new Set((names || []).filter(Boolean)))
        if (list.length === 0) return
        setDepBusy("disable")
        setDepError("")
        const failed = []
        for (const name of list) {
          try {
            const res = await api("/plugins/toggle", { name, enabled: false })
            if (res && res.ok === false) {
              const reason = (Array.isArray(res.errors) && res.errors.length ? res.errors.join("；") : (res.error || (Array.isArray(res.notes) ? res.notes.join("；") : ""))) || "失败"
              failed.push(name + "：" + reason)
            }
          } catch (e) {
            failed.push(name + "（" + String((e && e.message) || e) + "）")
          }
        }
        const latest = await load(true)
        let refreshed = null
        try {
          refreshed = await api("/plugins/dependencies", { plugins: [] })
          setDepInfo(refreshed)
        } catch (e) {
          setDepInfo((prev) => (prev ? { ...prev } : prev))
        }
        if (failed.length > 0) {
          setDepError("禁用失败：" + failed.join("；"))
        } else {
          setMsg("已禁用 " + list.length + " 个插件 · 重启 DSH 后生效")
          const remaining = problemPluginsOf(refreshed || depInfo, latest || data).length
          if (closeAfter || remaining === 0) {
            setDepInfo(null)
            setDepError("")
          }
        }
        setDepBusy("")
      }
      // 按勾选的问题插件与 peer 交给后端解析版本并安装；同一 peer 的多个范围由后端合并
      const fixDependencies = async (selections) => {
        const list = Array.isArray(selections)
          ? selections.filter((row) => row && row.plugin && row.peer).map((row) => ({ plugin: row.plugin, peer: row.peer }))
          : []
        if (list.length === 0) return
        setDepBusy("fix")
        setDepError("")
        try {
          const res = await api("/plugins/fix-dependencies", { selections: list })
          const failed = []
          for (const row of (Array.isArray(res && res.errors) ? res.errors : [])) {
            failed.push((row.peer || "") + "：" + (row.error || "依赖解析失败"))
          }
          for (const row of (Array.isArray(res && res.results) ? res.results : [])) {
            if (!row || row.ok === false) failed.push((row && (row.peer || row.spec)) ? (row.peer || row.spec) + "：" + (row.error || "安装未通过校验") : "安装未通过校验")
          }
          if (failed.length > 0) setDepError("依赖补齐未完全成功：" + failed.join("；"))
          if (res && res.summary) setMsg(res.summary + (!res.test && res.restartRequired ? " · 重启 DSH 后生效" : ""))
          const latest = await load(true)
          let refreshed = null
          try {
            refreshed = await api("/plugins/dependencies", { plugins: [] })
            setDepInfo(refreshed)
          } catch (e) {
            setDepInfo((prev) => (prev ? { ...prev } : prev))
          }
          const remaining = problemPluginsOf(refreshed || depInfo, latest || data).length
          const succeeded = Boolean(res && res.ok) && failed.length === 0
          if (succeeded && (res.test || remaining === 0)) {
            setDepInfo(null)
            setDepError("")
          }
        } catch (e) {
          setDepError("依赖补齐失败：" + String((e && e.message) || e))
        } finally {
          setDepBusy("")
        }
      }
      const depProblemPlugins = problemPluginsOf(depInfo, data)
      const depAllNames = depProblemPlugins.map((plugin) => plugin.name)
      const depDisableLabel = depAllNames.length > 1 ? "全部禁用" : "禁用"
      const depFixSelections = []
      for (const plugin of depProblemPlugins) {
        for (const issue of plugin.issues) {
          if (issue.kind === "dep" && issue.peer) depFixSelections.push({ plugin: plugin.name, peer: issue.peer })
        }
      }

      useEffect(() => {
        // 刚看过（20 秒内）就直接用缓存，避免每次切回来都打一次请求
        if (!managerUi.value.loaded || Date.now() - (managerUi.value.at || 0) > 20000) load()
      }, [])

      // 图标：先查缓存，再一个个问（每个插件最多问一次；宿主没这个接口时整批静默跳过）
      useEffect(() => {
        const list = data && Array.isArray(data.items) ? data.items : []
        if (!list.length) return undefined
        let alive = true
        ;(async () => {
          for (const item of list.slice(0, 200)) {
            if (pluginIcons.value.has(item.name)) continue
            if (!alive) return
            try {
              const res = await api("/plugins/icon?name=" + encodeURIComponent(item.name))
              pluginIcons.value.set(item.name, res && res.dataUrl ? res.dataUrl : null)
            } catch (e) {
              pluginIcons.value.set(item.name, null)
            }
          }
          if (alive) setIcons(new Map(pluginIcons.value))
        })()
        return () => { alive = false }
      }, [data])

      // 装 / 更新 / 重装都在后台任务里跑：跑完自动重读列表，
      // 否则「可更新」还是旧数字，非得手动点一下刷新才变——这就是「点完要刷新才更新按钮状态」的根源。
      const [watching, setWatching] = useState(false)
      const [checkJobId, setCheckJobId] = useState(null)
      useEffect(() => {
        if (!watching) return undefined
        let alive = true
        const timer = setInterval(async () => {
          try {
            const res = await fetch(API + "/jobs")
            if (!res.ok) return
            const body = await res.json()
            const list = body && Array.isArray(body.jobs) ? body.jobs : []
            const running = list.some((job) => job && job.status === "running" && ["install", "update", "update-check", "reinstall", "remove", "backup"].includes(job.kind))
            if (alive && !running) {
              // 任务刚结束：先按磁盘上的真实版本重读一次，再判断「哪些是真更新了、哪些还留在可更新里」
              setWatching(false)
              const done = list.filter((job) => job && job.kind === "update" && job.status === "done" && job.data).slice(-1)[0]
              const verified = done && Array.isArray(done.data.verifiedNames) ? done.data.verifiedNames : []
              const unverified = done && Array.isArray(done.data.unverifiedNames) ? done.data.unverifiedNames : []
              const failedNames = done && Array.isArray(done.data.results) ? done.data.results.filter((row) => row && row.ok === false).map((row) => row.name) : []
              // 新后端把“只读检查更新”放在独立的 update-check 任务里；有任务 id 时只认这一趟，不拿别的更新任务的通知冒充。
              const isOurCheck = (job) => checkJobId ? job.id === checkJobId : job.kind === "update"
              const checkDone = list.filter((job) => job && isOurCheck(job) && job.status === "done" && job.data && Array.isArray(job.data.updates)).slice(-1)[0]
              const checkStopped = list.filter((job) => job && isOurCheck(job) && job.status === "cancelled").slice(-1)[0]
              const checkFailed = list.filter((job) => job && isOurCheck(job) && job.kind === "update-check" && job.status === "failed").slice(-1)[0]
              // 先把「已核对更新」的那几行就地摘掉：不靠整表重读也能立刻看到结果。
              // 万一之后重读回来版本又对不上，下一轮刷新还会把它们放回「可更新」。
              if (verified.length) {
                const verifiedSet = new Set(verified)
                const installedOf = new Map((done && Array.isArray(done.data.results) ? done.data.results : []).map((row) => [row && row.name, row && row.installed]))
                setData((prev) => {
                  if (!prev || !Array.isArray(prev.items)) return prev
                  const items = prev.items.map((item) => (verifiedSet.has(item.name)
                    ? { ...item, hasUpdate: false, version: installedOf.get(item.name) || item.version }
                    : item))
                  const updatable = items.filter((item) => item.hasUpdate && !item.installSpec && item.enabled !== false).length
                  return { ...prev, items, counts: { ...(prev.counts || {}), updatable } }
                })
              }
              const fresh = await load(true)
              if (checkDone) {
                const found = checkDone.data.updates
                const autoCheck = checkDone.data.auto === true
                const target = updateReminderTargets(found, fresh && Array.isArray(fresh.items) ? fresh.items : (data && data.items))
                if (target.remind.length) {
                  const srcNote = checkDone.data.registry ? "（更新来源：插件市场目录 + npm registry）" : ""
                  const skipped = !autoCheck && target.silent ? "（另有 " + target.silent + " 个已禁用或按路径装的插件未提醒）" : ""
                  setMsg("查到 " + target.remind.length + " 个可更新：" + target.remind.slice(0, 4).map((it) => it.name + " → " + it.latestVersion).join("、") + (target.remind.length > 4 ? " 等" : "") + skipped + srcNote)
                  // 查到更新也只更新提示与栏上的数字，不自动跳到「可更新」栏，由用户自己决定什么时候看
                } else if (target.total > 0 && !autoCheck) {
                  setMsg("查完了：" + target.silent + " 个可更新项属于已禁用或按路径安装的插件")
                } else {
                  if (!(target.total > 0 && autoCheck)) setMsg("查完了，都是最新版")
                }
                setChecking(false)
              } else if (checkStopped && checking) {
                setMsg("检查更新已终止（目录没同步完，没动任何插件）")
                setChecking(false)
              } else if (checkFailed) {
                setMsg("检查更新失败：" + (checkFailed.error || checkFailed.note || "未知错误"))
                setChecking(false)
              }
              if (checkDone || checkStopped || checkFailed) setCheckJobId(null)
              if (verified.length || unverified.length || failedNames.length) {
                const bits = []
                if (verified.length) bits.push("已更新并核对 " + verified.length + " 个")
                if (unverified.length) bits.push(unverified.length + " 个版本没变、仍留在可更新里（" + unverified.slice(0, 3).join("、") + (unverified.length > 3 ? " 等" : "") + "）")
                if (failedNames.length) bits.push(failedNames.length + " 个失败（" + failedNames.slice(0, 3).join("、") + (failedNames.length > 3 ? " 等" : "") + "）")
                setMsg(bits.join(" · "))
              }
            }
          } catch { /* 轮询失败下次再试 */ }
        }, 1200)
        return () => { alive = false; clearInterval(timer) }
      }, [watching, checkJobId])

      // 刚进这个页面时如果已经在装 / 在更新，也要盯上，装完同样自动重读
      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const res = await fetch(API + "/jobs")
            if (!res.ok) return
            const body = await res.json()
            const list = body && Array.isArray(body.jobs) ? body.jobs : []
            const runningJob = list.find((job) => job && job.status === "running" && ["install", "update", "update-check", "reinstall", "remove", "backup"].includes(job.kind))
            if (alive && runningJob) {
              if (runningJob.kind === "update-check") setCheckJobId(runningJob.id || null)
              setWatching(true)
            }
          } catch { /* 读不到就算了，不影响列表 */ }
        })()
        return () => { alive = false }
      }, [])

      // 插件市场自己也能改启用状态（热挂载）：这里静默跟一次，别让两页对不上
      useEffect(() => {
        let alive = true
        const timer = setInterval(async () => {
          if (!alive) return
          if (props.status && props.status.testMode === true) return
          try {
            const body = await api("/plugins")
            if (alive && body && Array.isArray(body.items)) setData(body)
          } catch { /* 读不到就等下一轮 */ }
        }, 8000)
        return () => { alive = false; clearInterval(timer) }
      }, [])

      const toggle = async (item) => {
        const pendingKey = "toggle:" + item.name
        if (pending[pendingKey]) return
        markPending(pendingKey, true)
        setError("")
        setMsg("")
        const want = !item.enabled
        try {
          // 启停只走后端这一条路：先同步宿主插件管理（不兼容/受保护的会被拒绝），再写配置层与停用名单。
          // 不再先调插件市场的 /dsh-market/toggle，避免市场已经热挂载、后端却拒绝时两处状态对不上。
          const saved = await api("/plugins/toggle", { name: item.name, enabled: want })
          const notes = Array.isArray(saved.notes) && saved.notes.length ? "（" + saved.notes.join("；") + "）" : ""
          const hostNote = saved.hostSynced ? " · 已同步宿主插件状态" : ""
          const restartNote = saved.restartRequired ? " · 重启 DSH 后生效" : ""
          const healthNote = want && saved.health && Array.isArray(saved.health.issues) && saved.health.issues.length
            ? " · 检测到兼容问题：" + saved.health.issues.map((issue) => issue.label || issue.code || "未知问题").join("、")
            : ""
          setMsg(item.name + " 已" + (want ? "启用" : "停用") + hostNote + notes + restartNote + healthNote)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending(pendingKey, false)
        }
      }

      const removeItem = async (item) => {
        if (item.isDirect === false) {
          setError(item.name + " 是别的插件的子包，要删请删除父插件")
          return
        }
        const pendingKey = "remove:" + item.name
        if (pending[pendingKey]) return
        const yes = typeof window !== "undefined" && typeof window.confirm === "function"
          ? window.confirm("确定删除插件「" + (item.title || item.name) + "」？\n\n" + item.name + " 会从本机卸载并清理它的配置条目，重启 DSH 后生效。")
          : true
        if (!yes) return
        markPending(pendingKey, true)
        setError("")
        setMsg("")
        try {
          const res = await withAgentConfirm((extra) => api("/plugins/remove", { name: item.name, ...extra }), "删除插件")
          setMsg("已开始删除 " + item.name + "：进度在悬浮窗里，删完要重启 DSH 生效")
          if (res && res.job) setWatching(true)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending(pendingKey, false)
        }
      }

      const openAsk = (item, mode) => {
        // 按路径装的插件没有「最新版」可选，默认就是当前版本重装
        const hasLatest = Boolean(item.latestVersion) && !item.installSpec
        setAsk({
          item,
          // 默认：有新版就装新版，没新版就原版本再装一遍
          mode: item.installSpec ? "current" : mode || (hasLatest ? "latest" : "current"),
          keepConfig: true,
        })
      }

      const startBulk = async () => {
        if (!askBulk) return
        if (pending.bulk) return
        markPending("bulk", true)
        setError("")
        setMsg("")
        try {
          const res = await withAgentConfirm((extra) => api("/plugins/update-all", { names: askBulk.names, ...extra }), "批量更新")
          setMsg("已开始一键更新 " + ((res.names || []).length) + " 个插件：进度在悬浮窗里，装完要重启 DSH 生效")
          setAskBulk(null)
          if (res.job) setWatching(true)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending("bulk", false)
        }
      }

      // 单个插件的「更新」：和批量更新走同一条后端通道（不卸载、保留配置与启停状态），
      // 停用的插件也能单独更新，不会再落进「重装」弹窗。
      const startUpdateOne = async (item) => {
        const pendingKey = "update:" + item.name
        if (pending[pendingKey]) return
        markPending(pendingKey, true)
        setError("")
        setMsg("")
        try {
          const res = await withAgentConfirm((extra) => api("/plugins/update-all", { names: [item.name], ...extra }), "更新")
          setMsg("已开始更新 " + item.name + (item.latestVersion ? " → " + item.latestVersion : "") + "：进度在悬浮窗里，不卸载、保留配置与当前启停状态，装完重启 DSH 生效")
          if (res.job) setWatching(true)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending(pendingKey, false)
        }
      }

      // 分组级批量：同一组里的直接依赖一起开关，逐个走上面那条通道
      // 检查更新：可更新那一栏手动点，或页面第一次打开自动跑一次（不退出 DSH 也能发现新版本）
      const checkUpdates = async (manual) => {
        if (checking) return
        setChecking(true)
        setMsg("正在查插件市场目录和 npm registry 里的新版本…")
        try {
          const res = await api("/plugins/check-updates", { auto: !manual })
          if (res && res.job) {
            // 服务端把「同步市场目录」放后台跑了：结果等 /jobs 里这个任务结束再说话，别在这儿干等
            setCheckJobId(res.job.id || null)
            setWatching(true)
            setChecking(false)
            return
          }
          if (res && res.skipped) {
            // 自动那一趟被服务端挡下（这次启动已经同步过）就不用再说了，免得每次进页面都弹一句
            if (manual) setMsg("本次启动已经自动同步过目录了，之后不再自动查；要再查点「检查更新」")
            return
          }
          const found = Array.isArray(res.updates) ? res.updates : []
          const fresh = await load(true)
          const target = updateReminderTargets(found, fresh && Array.isArray(fresh.items) ? fresh.items : (data && data.items))
          if (target.remind.length) {
            const skipped = target.silent ? "（另有 " + target.silent + " 个已禁用或按路径装的插件未提醒）" : ""
            setMsg("查到 " + target.remind.length + " 个可更新：" + target.remind.slice(0, 4).map((it) => it.name + " → " + it.latestVersion).join("、") + (target.remind.length > 4 ? " 等" : "") + skipped + " · 到「可更新」那一栏查看")
          } else if (target.total > 0) {
            if (manual) setMsg("查完了：" + target.silent + " 个可更新项属于已禁用或按路径安装的插件")
          } else {
            setMsg(manual ? "查完了，都是最新版" : "已自动检查：都是最新版")
          }
        } catch (e) {
          setMsg("检查更新失败：" + String((e && e.message) || e))
        } finally {
          setChecking(false)
        }
      }

      const bulkGroup = async (group, enabled) => {
        const key = group || ""
        const pendingKey = "group:" + key
        if (pending[pendingKey]) return
        const targets = data.items.filter((item) => (item.group || "") === key && item.isDirect !== false && item.enabled !== enabled)
        if (!targets.length) {
          setMsg("「" + (group || "未分组") + "」里没有需要" + (enabled ? "启用" : "停用") + "的插件")
          return
        }
        markPending(pendingKey, true)
        setBulk((prev) => ({ ...prev, [key]: { group, enabled, total: targets.length, done: 0 } }))
        const failed = []
        try {
          for (const item of targets) {
            try {
              const saved = await api("/plugins/toggle", { name: item.name, enabled })
              if (saved && saved.ok === false) failed.push(item.name)
            } catch (e) {
              failed.push(item.name + "（" + String((e && e.message) || e) + "）")
            }
            setBulk((prev) => {
              const row = prev[key]
              return row ? { ...prev, [key]: { ...row, done: row.done + 1 } } : prev
            })
          }
          setMsg("「" + (group || "未分组") + "」已" + (enabled ? "启用" : "停用") + " " + (targets.length - failed.length) + " 个" + (failed.length ? "，失败 " + failed.length + " 个：" + failed.slice(0, 3).join("、") : "") + " · 重启 DSH 后全部生效")
          await load(true)
        } finally {
          markPending(pendingKey, false)
          setBulk((prev) => {
            const next = { ...prev }
            delete next[key]
            return next
          })
        }
      }

      // 分组写操作：市场在跑时优先走市场自己的 /dsh-market/groups（同步它内存里的
      // groups/groupOrder，不然下次市场写盘会把我们的修改覆盖掉）；市场没装或
      // 旧版没有这个接口（404/非 JSON）时，退回本插件自己的 /plugins/groups。
      const groupApi = async (payload) => {
        let marketRes = null
        try {
          marketRes = await fetch("/dsh-market/groups", {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          })
        } catch { marketRes = null }
        if (marketRes && marketRes.status !== 404 && marketRes.status !== 405) {
          const type = String(marketRes.headers.get("content-type") || "")
          if (type.includes("application/json")) {
            const body = await marketRes.json().catch(() => ({}))
            if (!marketRes.ok || body.ok === false) throw new Error(body.error || ("插件市场分组操作失败（" + marketRes.status + "）"))
            return body
          }
        }
        const body = await api("/plugins/groups", payload)
        if (body && body.ok === false) throw new Error(body.error || "分组操作失败")
        return body
      }

      const runGroupCmd = async (payload, okText) => {
        if (groupBusy) return false
        setGroupBusy(payload.action + ":" + (payload.name || ""))
        setGroupErr("")
        setGroupNotice("")
        try {
          await groupApi(payload)
          await load(true)
          setGroupNotice(okText || "分组已保存")
          if (payload.action === "rename") {
            setRenaming("")
            if (activeGroup === payload.name) setActiveGroup(payload.newName)
          }
          if (payload.action === "delete" && activeGroup === payload.name) setActiveGroup("")
          return true
        } catch (e) {
          setGroupErr(String((e && e.message) || e))
          return false
        } finally {
          setGroupBusy("")
        }
      }

      // 分组弹窗打开期间每 5 秒重读一次 /plugins，把插件市场那边的改动同步过来
      useEffect(() => {
        if (!groupMgr) return undefined
        const timer = setInterval(() => { load(true) }, 5000)
        return () => clearInterval(timer)
      }, [groupMgr])

      const startReinstall = async () => {
        if (!ask) return
        const item = ask.item
        // 按路径装的插件没有「市场版」这一说：重装就是重读那份目录
        const version = item.installSpec ? "" : ask.mode === "current" ? item.version : (item.latestVersion || item.version)
        const pendingKey = "reinstall:" + item.name
        if (pending[pendingKey]) return
        markPending(pendingKey, true)
        setError("")
        setMsg("")
        try {
          const res = await withAgentConfirm((extra) => api("/plugins/reinstall", { name: item.name, version: version || undefined, keepConfig: ask.keepConfig, ...extra }), "重装")
          const label = (res.job && res.job.label) || ("重装 " + item.name)
          setMsg("已开始" + label + "：进度在悬浮窗里，装完要重启 DSH 生效")
          setAsk(null)
          if (res.job) setWatching(true)
          await load(true)
        } catch (e) {
          setError(String((e && e.message) || e))
        } finally {
          markPending(pendingKey, false)
        }
      }

      const items = data && Array.isArray(data.items) ? data.items : []
      // 计数只算主插件：子包是父插件带来的依赖，算进去数字就对不上宿主/市场那边了。
      // 服务端已经这么算（counts.subPackages 单独报），这里再兜一次旧服务端：
      // 拿不到 counts 时按 items 里 isDirect === false 过滤后再算。
      const directItems = items.filter((item) => item.isDirect !== false)
      const counts = (data && data.counts) || {
        all: directItems.length,
        enabled: directItems.filter((item) => item.enabled).length,
        disabled: directItems.filter((item) => !item.enabled).length,
        updatable: directItems.filter((item) => item.hasUpdate).length,
        subPackages: items.length - directItems.length,
        problems: directItems.filter((item) => Array.isArray(item.issues) && item.issues.length > 0).length,
      }
      const tabCount = (id) => (id === "all" ? counts.all : id === "enabled" ? counts.enabled : id === "disabled" ? counts.disabled : counts.updatable)
      const keyword = query.trim().toLowerCase()
      const matches = (item) => !keyword || (item.name + " " + (item.title || "") + " " + (item.description || "") + " " + (item.group || "")).toLowerCase().includes(keyword)
      const byTab = (item) => (tab === "all" ? true : tab === "enabled" ? item.enabled : tab === "disabled" ? !item.enabled : item.hasUpdate)

      // 子包不单独进分组列表：只挂在父项下面那层可折叠区里。默认收起，点父项的「▸ 子包 N」才展开。
      // 父项自己没命中筛选、但名下有子包命中时，父项也留着当壳，否则在「可更新 / 停用」栏里就看不到它们。
      // 折叠状态存 session 级缓存，切页签回来还保持。
      const childrenOf = (name) => items.filter((item) => item.transitiveOf === name)
      const childShown = (item) => byTab(item) && matches(item)
      const parentShown = (item) => !item.transitiveOf && ((byTab(item) && matches(item)) || childrenOf(item.name).some(childShown))
      const ordered = items.filter(parentShown).sort((a, b) => (a.hasUpdate === b.hasUpdate ? String(a.name).localeCompare(String(b.name)) : a.hasUpdate ? -1 : 1))
      // 一键更新只动「可更新 + 启用中 + 不是按路径装」的：停用的插件不该被批量改。
      // 另外再兜一次「可更新栏里看得见的那些行」：万一某台机器上的字段和计数不同步
      // （比如缓存里的 data 是旧结构），只要行在栏里，按钮就该在，不能凭空消失。
      const eligible = (item) => Boolean(item.hasUpdate) && item.enabled !== false && !item.installSpec
      const byName = new Map()
      for (const item of items.filter(eligible)) byName.set(item.name, item)
      if (tab === "update") {
        for (const item of ordered.filter(eligible)) if (!byName.has(item.name)) byName.set(item.name, item)
      }
      const bulkReady = [...byName.values()]
      const bulkSkipped = items.filter((item) => item.hasUpdate && (item.enabled === false || Boolean(item.installSpec)))
      // 兜第三层：进「可更新」栏时如果服务端说有可更新、我们手上的行却全都不合格，
      // 说明手上这份 data 是旧的（缓存或上一次请求的中间态），重读一次，别让按钮凭空空掉。
      useEffect(() => {
        if (tab !== "update" || !data) return
        const declared = Number(counts && counts.updatable) || 0
        if (declared > 0 && bulkReady.length === 0 && busy !== "load") {
          load(true)
        }
      }, [tab, data, counts && counts.updatable, bulkReady.length, busy])
      const groupNames = data && Array.isArray(data.groups) ? data.groups : []
      const sections = []
      if (tab === "all" && !keyword && groupNames.length) {
        for (const name of groupNames) {
          const rows = ordered.filter((item) => item.group === name)
          if (rows.length) sections.push({ key: name, label: name, rows })
        }
        const rest = ordered.filter((item) => !item.group)
        if (rest.length) sections.push({ key: "__ungrouped", label: "未分组", rows: rest })
      } else {
        sections.push({ key: "__all", label: "", rows: ordered })
      }

      const actionBtn = (text, onClick, opts) => h("button", {
        type: "button",
        style: {
          ...chipBtn,
          padding: "2px 8px",
          ...(opts && opts.primary ? { color: "var(--dpb-primary, #4C7DF0)", borderColor: "var(--dpb-primary, #4C7DF0)" } : null),
          ...(opts && opts.danger ? { color: "var(--dpb-danger, #ff6b6b)", borderColor: "var(--dpb-danger, #ff6b6b)" } : null),
        },
        title: (opts && opts.title) || "",
        disabled: Boolean(opts && opts.disabled),
        onClick,
      }, text)
      const chipTag = (text, color) => h("span", { style: { ...chip, ...(color ? { color, borderColor: color } : null) } }, text)
      // 组头的「全部启用 / 全部禁用」：只在真有该做的事时出现（全启用就没有「全部启用」），
      // 数字标在括号里，样式压到最小——它是个批量动作，不该跟分组标题抢视线。
      const groupAction = (text, count, onClick, opts) => h("button", {
        type: "button",
        style: {
          height: "20px",
          padding: "0 7px",
          borderRadius: "999px",
          border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))",
          background: "transparent",
          color: opts && opts.danger ? "var(--dpb-muted, var(--dsw-alias-label-secondary))" : "var(--dpb-muted, var(--dsw-alias-label-secondary))",
          fontSize: "11px",
          lineHeight: "18px",
          fontFamily: "inherit",
          cursor: (opts && opts.disabled) ? "default" : "pointer",
          opacity: (opts && opts.disabled) ? 0.45 : 1,
        },
        title: (opts && opts.title) || "",
        disabled: Boolean(opts && opts.disabled),
        onClick,
      }, text + " (" + count + ")")

      const managerRow = (item, nested) => h("div", {
        key: (nested ? "sub-" : "row-") + item.name,
        className: "dpb-manager-row",
        style: {
          display: "flex", gap: "10px", alignItems: "flex-start",
          padding: "7px 2px 7px " + (nested ? "9px" : "2px"),
          borderTop: nested ? "0.5px dashed var(--dpb-line, var(--dsw-alias-border-l2))" : "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))",
          opacity: item.enabled ? 1 : 0.62,
        },
      },
        icons.get(item.name)
          ? h("img", {
            src: icons.get(item.name),
            alt: item.title || item.name,
            title: "点一下看大图",
            onClick: () => setZoomIcon({ name: item.title || item.name, dataUrl: icons.get(item.name) }),
            style: { width: "34px", height: "34px", borderRadius: "8px", flexShrink: 0, objectFit: "cover", cursor: "zoom-in", background: "rgba(128,128,128,0.10)", opacity: item.enabled ? 1 : 0.62 },
          })
          : h("div", {
            style: {
              width: "34px", height: "34px", borderRadius: "8px", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: "15px", fontWeight: 600, color: "var(--dpb-on-primary, #fff)",
              background: item.hasUpdate ? "linear-gradient(135deg,var(--dpb-warn, #ffb36b),var(--dpb-warn, #ff7a59))" : item.enabled ? "linear-gradient(135deg,var(--dpb-primary, var(--dsw-alias-brand-primary, #7FA3F5)),var(--dpb-primary, #4C7DF0))" : "linear-gradient(135deg,var(--dpb-muted, #b9bec9),var(--dpb-muted, var(--dsw-alias-label-tertiary, #8b8f99)))",
            },
          }, pluginInitial(item)),
        h("div", { className: "dpb-manager-main", style: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "2px" } },
          h("div", { style: { display: "flex", gap: "6px", alignItems: "baseline", flexWrap: "wrap" } },
            h("span", { style: { ...strong, fontSize: "13.5px" } }, item.title || item.name),
            item.title ? h("span", { style: hint }, "| " + item.name) : null,
            h("span", { style: { ...mono, color: item.hasUpdate ? "var(--dpb-warn, #ff9b52)" : "var(--dpb-muted, var(--dsw-alias-label-tertiary))" } }, item.version || "?"),
            item.hasUpdate ? h("span", { style: { color: "var(--dpb-warn, #ff9b52)", fontSize: "12px" }, title: "插件市场目录里的最新版" }, "↑ " + item.latestVersion) : null,
            Array.isArray(item.issues) && item.issues.length > 0
              ? item.issues.map((issue) => h("span", {
                key: "issue-" + item.name + "-" + issue.code + "-" + ((issue.dependency && issue.dependency.peer) || ""),
                style: {
                  fontSize: "11px", lineHeight: "18px", padding: "0 7px", borderRadius: "999px",
                  color: "var(--dpb-on-danger, #fff)", background: "var(--dpb-danger, #e5484d)", border: "1px solid var(--dpb-danger, #e5484d)",
                  whiteSpace: "normal", wordBreak: "break-word",
                },
                title: (issue.message || "") + (issue.suggestion ? "\n建议：" + issue.suggestion : ""),
              }, "⚠ " + (issue.label || issue.code))) : null,
            // 停用的插件照样出现在「可更新」里，但默认不参与一键更新：行上直接标出来，
            // 免得用户以为它被藏了，或者反过来以为一键更新会动它。
            item.hasUpdate && item.enabled === false
              ? h("span", { style: { color: "var(--dpb-muted, var(--dsw-alias-label-tertiary))", fontSize: "11px" }, title: "停用的插件不参与一键更新；要升它就在这一行点「更新」" }, "· 不参与批量")
              : null,
            childrenOf(item.name).length
              ? h("button", {
                type: "button",
                title: subFold[item.name] ? "收起这 " + childrenOf(item.name).length + " 个子包（它们只是随父包装进来的内部组件）" : "展开这 " + childrenOf(item.name).length + " 个子包（它们只是随父包装进来的内部组件）",
                onClick: () => setSubFold({ ...subFold, [item.name]: !subFold[item.name] }),
                style: { ...chipBtn, padding: "0 6px", fontSize: "11.5px", color: "var(--dpb-primary, #4C7DF0)", borderColor: "var(--dpb-line, var(--dpb-line, var(--dsw-alias-border-l2)))" },
              }, (subFold[item.name] ? "▾ " : "▸ ") + "子包 " + childrenOf(item.name).length)
              : null),
          h("div", { style: { display: "flex", gap: "5px", flexWrap: "wrap", alignItems: "center" } },
            h("span", {
              // 停用要说清是哪一层关的：市场名单 / 配置层 cordis.patch.yml，排查时省得猜
              title: item.enabled ? (item.hostManaged ? "宿主插件管理：已启用" : "") : item.bundleDisabled ? "停用原因：不在 dsh.profile.bundles 里（宿主不会加载它）" : item.configDisabled ? "停用原因：配置层 cordis.patch.yml 的 disabled: true" : "停用原因：插件市场的停用名单",
            }, chipTag(item.enabled ? "启用" : "禁用", item.enabled ? "var(--dpb-ok, var(--dsw-alias-state-success-primary, #2bb673))" : "var(--dpb-muted, var(--dsw-alias-label-tertiary, #8b8f99))")),
            item.source === "market"
              ? chipTag("市场", "var(--dpb-primary, #4C7DF0)")
              : item.source === "npm"
                ? h("span", { title: "npm 上装的，但插件市场没有记录这条（不会跟着市场更新）" }, chipTag("npm", "var(--dpb-muted, var(--dsw-alias-label-tertiary, #8b8f99))"))
                : item.source === "git"
                  ? h("span", { title: "git 装的（" + (item.installSpec || "") + "）：不按市场版本更新，要用 git 那套拉新" }, chipTag("Git", "var(--dpb-muted, var(--dsw-alias-label-tertiary, #8b8f99))"))
                  : h("span", { title: "本地/压缩包装的（" + (item.installSpec || "file:/link:") + "），不会跟着市场更新" }, chipTag("本地", "var(--dpb-muted, var(--dsw-alias-label-tertiary, #8b8f99))")),
            item.isDirect === false ? chipTag("子包 · 跟随 " + (item.transitiveOf || "父插件"), "var(--dpb-warn, #ffb020)") : null,
            item.isOrphan ? chipTag("残留包", "var(--dpb-warn, #ffb020)") : null,
            item.hasConfig ? chipTag("有配置", "") : null),
          item.description ? h("div", { style: { ...hint, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, item.description) : null),
        h("div", { className: "dpb-manager-actions", style: { display: "flex", gap: "4px", flexWrap: "wrap", justifyContent: "flex-end", maxWidth: compact ? "150px" : "240px" } },
          item.followParent === true
            ? h("span", { style: { ...hint, alignSelf: "center" } }, item.staleVersion ? "随主包更新（有新版 " + item.latestVersion + "）" : "随主包更新")
            : null,
        item.followParent === true ? null : (item.hasUpdate ? actionBtn("更新", () => startUpdateOne(item), { primary: true, disabled: Boolean(pending["update:" + item.name]), title: "更新到插件市场最新版本 " + item.latestVersion + "（不卸载、保留配置与当前启停状态）" }) : null),
        item.followParent === true ? null : actionBtn("重装", () => openAsk(item, item.latestVersion && item.hasUpdate ? "latest" : "current"), { disabled: Boolean(pending["reinstall:" + item.name]), title: "先卸载再安装；可以选要不要保留本机配置" }),
        item.isDirect === false ? null : actionBtn(item.enabled ? "禁用" : "启用", () => toggle(item), { disabled: Boolean(pending["toggle:" + item.name]), danger: item.enabled, title: "同步宿主插件管理状态，并写入配置层与停用名单" }),
        item.isDirect === false ? null : actionBtn("删除", () => removeItem(item), { danger: true, disabled: Boolean(pending["remove:" + item.name]), title: "卸载并删除这个插件（含清理本机配置条目）；子包请删除父插件" })))

      // 父项 + 它名下的子包：子包永远缩进在父项下面这一条虚线框里，收起时整组不画。
      const managerBlock = (item) => {
        const kids = childrenOf(item.name).filter(childShown)
        const open = Boolean(subFold[item.name]) && kids.length > 0
        return h("div", { key: "blk-" + item.name, style: { display: "flex", flexDirection: "column" } },
          managerRow(item),
          open
            ? h("div", { style: { display: "flex", flexDirection: "column", paddingLeft: "12px", marginLeft: "24px", borderLeft: "2px solid var(--dpb-line, rgba(128,128,128,0.25))" } },
              kids.map((child) => managerRow(child, true)))
            : null)
      }

      const bulkBox = askBulk ? h("div", {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.38)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4000 },
        onClick: (event) => { if (event && event.target === event.currentTarget) setAskBulk(null) },
      },
        h("div", { style: { width: "min(460px, 92vw)", background: "var(--dpb-card, var(--dsw-alias-bg-layer-1, #fff))", color: "var(--dpb-text, var(--dsw-alias-label-primary))", border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px", boxShadow: "0 12px 32px rgba(0,0,0,0.22)" } },
          h("div", { style: strong }, "一键更新 " + askBulk.names.length + " 个插件"),
          h("div", { style: hint }, "只更新启用中且能按市场版本装的那几个；不卸载、不动配置，装完要重启 DSH 才生效。"),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "2px", maxHeight: "220px", overflowY: "auto" } },
            items.filter((item) => askBulk.names.includes(item.name)).map((item) => h("div", { key: "bulk-" + item.name, style: { display: "flex", gap: "8px", alignItems: "baseline", fontSize: "12px" } },
              h("span", { style: { ...mono, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" } }, item.name),
              h("span", { style: { ...hint, color: "var(--dpb-warn, #ff9b52)" } }, (item.version || "?") + " → " + (item.latestVersion || "最新"))))),
          bulkSkipped.length
            ? h("div", { style: hint }, "这次不动：" + bulkSkipped.map((item) => item.name + (item.installSpec ? "（按路径装）" : "（已停用）")).join("、"))
            : null,
          h("div", { style: { ...row, justifyContent: "flex-end" } },
            actionBtn("取消", () => setAskBulk(null)),
        actionBtn("开始更新", startBulk, { primary: true, disabled: Boolean(pending.bulk) }))))
        : null

      const zoomBox = zoomIcon ? h("div", {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.62)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 5000 },
        onClick: () => setZoomIcon(null),
      },
        h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", alignItems: "center" } },
          h("img", { src: zoomIcon.dataUrl, alt: zoomIcon.name, style: { maxWidth: "min(70vw, 560px)", maxHeight: "70vh", borderRadius: "12px", background: "var(--dpb-card, var(--dsw-alias-bg-base, #fff))", padding: "8px" } }),
          h("span", { style: { color: "var(--dpb-on-primary, #fff)", fontSize: "12.5px" } }, zoomIcon.name + " · 点任意处关闭")))
        : null

      // 插件问题详情弹窗：按有问题插件展示该插件自身的问题，每项右侧可立即禁用
      const depsBox = (depInfo || depError) ? h("div", {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.42)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4200 },
        onClick: (event) => { if (event && event.target === event.currentTarget) { setDepInfo(null); setDepError("") } },
      },
        h("div", {
          style: {
            width: "min(600px, 94vw)", maxHeight: "86vh", background: "var(--dpb-card, var(--dsw-alias-bg-layer-1, #fff))",
            color: "var(--dpb-text, var(--dsw-alias-label-primary))", border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))",
            borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px", boxShadow: "0 12px 32px rgba(0,0,0,0.26)", minHeight: 0,
          },
        },
          h("div", { style: { ...row, justifyContent: "space-between" } },
            h("div", { style: strong }, "插件问题详情"),
            h("button", {
              type: "button",
              style: { ...chipBtn, padding: "2px 9px" },
              onClick: () => { setDepInfo(null); setDepError("") },
            }, "关闭")),
          depError ? h(Notice, { tone: "bad" }, depError) : null,
          depProblemPlugins.length > 0
            ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", overflowY: "auto", minHeight: 0, paddingRight: "2px" } },
              depProblemPlugins.map((plugin) => {
                const disabling = depBusy === "disable"
                return h("div", {
                  key: "dep-" + plugin.name,
                  style: {
                    border: "1px solid var(--dpb-line, var(--dsw-alias-border-l2))", borderRadius: "8px", padding: "9px 10px",
                    display: "flex", gap: "8px", alignItems: "flex-start", justifyContent: "space-between",
                  },
                },
                  h("div", { style: { display: "flex", flexDirection: "column", gap: "5px", minWidth: 0, flex: 1 } },
                    h("div", { style: { display: "flex", gap: "6px", alignItems: "baseline", flexWrap: "wrap" } },
                      h("span", { style: { ...strong, fontSize: "13px" } }, plugin.title || plugin.name),
                      plugin.title && plugin.title !== plugin.name ? h("span", { style: hint }, "| " + plugin.name) : null,
                      h("span", { style: mono }, plugin.version || "")),
                    plugin.issues.map((issue, index) => {
                      const color = issue.severity === "warn" ? "var(--dpb-warn, #b45309)" : "var(--dpb-danger, #e5484d)"
                      return h("div", {
                        key: plugin.name + "-issue-" + index,
                        style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", fontSize: "12px" },
                      },
                        h("span", {
                          style: {
                            fontSize: "11px", lineHeight: "18px", padding: "0 7px", borderRadius: "999px",
                            color: "var(--dpb-on-danger, #fff)", background: color, whiteSpace: "nowrap",
                          },
                        }, issue.label),
                        issue.text ? h("span", { style: { wordBreak: "break-word" } }, issue.text) : null,
                        issue.kind === "dep" && issue.peer
                          ? actionBtn(depBusy === "fix" ? "正在补齐…" : "补齐", () => fixDependencies([{ plugin: plugin.name, peer: issue.peer }]), { primary: true, disabled: depBusy !== "", title: "补齐 " + plugin.name + " 缺少或需要升级的前置依赖：" + issue.peer })
                          : null)
                    })),
                  actionBtn(disabling ? "正在禁用…" : "立即禁用", () => disableProblemPlugins([plugin.name], false), { danger: true, disabled: depBusy !== "", title: "立即禁用 " + plugin.name })
                )
              }))
            : null,
          h("div", { style: { ...row, justifyContent: "flex-end", flexWrap: "wrap" } },
            depFixSelections.length > 0
              ? actionBtn(depBusy === "fix" ? "正在补齐…" : "一键补齐依赖 (" + depFixSelections.length + ")", () => fixDependencies(depFixSelections), { primary: true, danger: false, disabled: depBusy !== "", title: "按声明的版本范围安装或升级缺失的前置依赖；完成后重启 DSH 生效" })
              : null,
            actionBtn(depBusy === "disable" ? "正在禁用…" : depDisableLabel, () => disableProblemPlugins(depAllNames, true), { primary: true, danger: true, disabled: depBusy !== "" || depAllNames.length === 0 }))))
        : null

      const askBox = ask ? h("div", {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.38)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4000 },
        onClick: (event) => { if (event && event.target === event.currentTarget) setAsk(null) },
      },
        h("div", { style: { width: "min(440px, 92vw)", background: "var(--dpb-card, var(--dsw-alias-bg-layer-1, #fff))", color: "var(--dpb-text, var(--dsw-alias-label-primary))", border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px", boxShadow: "0 12px 32px rgba(0,0,0,0.22)" } },
          h("div", { style: strong }, "重装 " + (ask.item.title || ask.item.name)),
          h("div", { style: hint }, "会先卸载再安装（和插件市场装的是同一条路），做完要重启 DSH 才生效。"),
          h("div", { style: row },
            h("span", { style: label }, "装哪个版本"),
            actionBtn("最新版 " + (ask.item.latestVersion || "（目录里没有）"), () => setAsk({ ...ask, mode: "latest" }), { primary: ask.mode === "latest", disabled: Boolean(ask.item.installSpec) || !ask.item.latestVersion, title: "插件市场目录里的最新版" }),
            actionBtn("当前版本 " + (ask.item.version || "?"), () => setAsk({ ...ask, mode: "current" }), { primary: ask.mode === "current" })),
          ask.item.installSpec
            ? h("div", { style: hint }, "这个插件是按路径装的（" + ask.item.installSpec + "），重装只会重读这份目录，不会换成市场版。")
            : null,
          h("div", { style: row },
            h("span", { style: label }, "本机配置"),
            actionBtn("保留本机配置", () => setAsk({ ...ask, keepConfig: true }), { primary: ask.keepConfig, title: "重装后照旧用你现在这份设置" }),
            actionBtn("清掉配置，用默认值", () => setAsk({ ...ask, keepConfig: false }), { primary: !ask.keepConfig, danger: !ask.keepConfig, title: "把 cordis.patch.yml 里这个插件的条目一起删掉" })),
          h("div", { style: hint }, ask.keepConfig ? "保留配置：只换插件本体，设置不动。" : "不保留配置：插件在 cordis.patch.yml 里的条目会被删掉，回到默认设置。"),
          h("div", { style: { ...row, justifyContent: "flex-end" } },
            actionBtn("取消", () => setAsk(null)),
        actionBtn("开始重装", startReinstall, { primary: true, disabled: Boolean(pending["reinstall:" + (ask && ask.item ? ask.item.name : "")]) }))))
        : null

      const groupMembersOf = (name) => {
        const fromServer = data && data.groupMembers && Array.isArray(data.groupMembers[name]) ? data.groupMembers[name] : null
        if (fromServer) return fromServer
        return directItems.filter((item) => item.group === name).map((item) => item.name)
      }
      const groupsBox = groupMgr ? (() => {
        const names = data && Array.isArray(data.groups) ? data.groups : []
        const current = activeGroup && names.includes(activeGroup) ? activeGroup : (names[0] || "")
        const byItemName = new Map(directItems.map((item) => [item.name, item]))
        const members = current ? groupMembersOf(current) : []
        const missing = data && data.groupMissing && Array.isArray(data.groupMissing[current]) ? data.groupMissing[current] : []
        const available = directItems.filter((item) => !members.includes(item.name)).sort((a, b) => String(a.name).localeCompare(String(b.name)))
        return h("div", {
          style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.42)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4300 },
          onClick: (event) => { if (event && event.target === event.currentTarget) setGroupMgr(false) },
        },
          h("div", {
            style: {
              width: "min(680px, 95vw)", maxHeight: "88vh", background: "var(--dpb-card, var(--dsw-alias-bg-layer-1, #fff))",
              color: "var(--dpb-text, var(--dsw-alias-label-primary))", border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))",
              borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "10px",
              boxShadow: "0 12px 32px rgba(0,0,0,0.26)", minHeight: 0,
            },
          },
            h("div", { style: { ...row, justifyContent: "space-between" } },
              h("div", { style: { display: "flex", gap: "8px", alignItems: "baseline", flexWrap: "wrap" } },
                h("span", { style: strong }, "分组管理"),
                h("span", { style: hint }, "与插件市场共用同一份分组；市场里改这边会自动同步，这边改也会写回市场")),
              h("button", { type: "button", style: { ...chipBtn, padding: "2px 9px" }, onClick: () => setGroupMgr(false) }, "关闭")),
            h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
              h("input", {
                type: "text",
                style: { ...input, flex: 1, minWidth: "160px" },
                placeholder: "新分组名称（中英文 / 数字 / 空格 / _ / -，1-40 字）",
                value: newGroup,
                onChange: (event) => setNewGroup(event.target.value || ""),
              }),
              actionBtn(groupBusy === "create:" ? "创建中…" : "新建分组", () => {
                const name = newGroup
                if (!name) { setGroupErr("先填分组名称"); return }
                runGroupCmd({ action: "create", name }, "已新建分组「" + name + "」").then((ok) => {
                  if (ok) { setNewGroup(""); setActiveGroup(name) }
                })
              }, { primary: true, disabled: Boolean(groupBusy) }),
            ),
            groupErr ? h(Notice, { tone: "bad", onClose: () => setGroupErr("") }, groupErr) : null,
            groupNotice ? h(Notice, { tone: "ok", onClose: () => setGroupNotice("") }, groupNotice) : null,
            names.length === 0
              ? h("div", { style: hint }, "还没有分组。新建一个分组后，把插件加进去就能在列表里按组显示和批量开关。")
              : h("div", { style: { display: "flex", gap: "10px", minHeight: 0, flex: 1, flexWrap: "wrap" } },
                h("div", { style: { width: "180px", flexShrink: 0, display: "flex", flexDirection: "column", gap: "4px", maxHeight: "46vh", overflowY: "auto" } },
                  names.map((name) => {
                    const active = name === current
                    const count = groupMembersOf(name).length
                    return h("button", {
                      type: "button",
                      key: "gsel-" + name,
                      onClick: () => { setActiveGroup(name); setAddChoice(""); setRenaming(""); setGroupErr("") },
                      style: {
                        textAlign: "left", padding: "6px 8px", borderRadius: "7px", cursor: "pointer", fontFamily: "inherit", fontSize: "12.5px",
                        border: active ? "1px solid var(--dpb-primary, #4C7DF0)" : "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))",
                        background: active ? "color-mix(in srgb, var(--dpb-primary, #4C7DF0) 12%, transparent)" : "transparent",
                        color: "var(--dpb-text, var(--dsw-alias-label-primary))",
                      },
                    }, name + " · " + count)
                  }))
                ,
                h("div", { style: { flex: 1, minWidth: "260px", display: "flex", flexDirection: "column", gap: "8px", maxHeight: "56vh", overflowY: "auto", paddingRight: "2px" } },
                  current
                    ? h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
                      h("div", { style: { ...row, justifyContent: "space-between", gap: "6px", flexWrap: "wrap" } },
                        h("span", { style: strong }, "分组「" + current + "」"),
                        h("div", { style: { display: "flex", gap: "4px", flexWrap: "wrap" } },
                          actionBtn("启用整组", () => bulkGroup(current, true), { title: "启用这一组里所有停用的插件", disabled: Boolean(groupBusy) || Boolean(pending["group:" + current]) }),
                          actionBtn("禁用整组", () => bulkGroup(current, false), { danger: true, title: "禁用这一组里所有启用的插件", disabled: Boolean(groupBusy) || Boolean(pending["group:" + current]) }),
                          actionBtn("重命名", () => { setRenaming(current); setRenameText(current) }, { disabled: Boolean(groupBusy) }),
                          actionBtn("删除分组", () => {
                            if (window.confirm("确定删除分组「" + current + "」？插件本身不会被删除，只会取消分组关系。")) {
                              runGroupCmd({ action: "delete", name: current }, "已删除分组「" + current + "」")
                            }
                          }, { danger: true, disabled: Boolean(groupBusy) }),
                        )),
                      renaming === current
                        ? h("div", { style: { ...row, gap: "6px", flexWrap: "wrap" } },
                          h("input", {
                            type: "text", style: { ...input, flex: 1, minWidth: "140px" }, value: renameText,
                            onChange: (event) => setRenameText(event.target.value || ""),
                          }),
                          actionBtn(groupBusy === "rename:" + current ? "保存中…" : "保存名称", () => runGroupCmd({ action: "rename", name: current, newName: renameText }, "已重命名为「" + renameText + "」"), { primary: true, disabled: Boolean(groupBusy) }),
                          actionBtn("取消", () => setRenaming(""), {}))
                        : null,
                      h("div", { style: hint }, "成员（" + members.length + "）"),
                      members.length === 0
                        ? h("div", { style: hint }, "这个组还没有成员，从下面选一个插件加进来。")
                        : h("div", { style: { display: "flex", gap: "5px", flexWrap: "wrap" } },
                          members.map((member) => {
                            const item = byItemName.get(member)
                            return h("span", { key: "gm-" + current + "-" + member, style: { ...chip, display: "inline-flex", gap: "5px", alignItems: "center" } },
                              h("span", { title: member }, (item && (item.title || item.name)) || member),
                              h("button", {
                                type: "button",
                                title: "从「" + current + "」移出",
                                disabled: Boolean(groupBusy),
                                onClick: () => runGroupCmd({ action: "set-members", name: current, members: members.filter((name) => name !== member) }, "已把 " + member + " 移出「" + current + "」"),
                                style: { border: "none", background: "transparent", cursor: "pointer", padding: "0 1px", color: "var(--dpb-danger, #e5484d)", fontFamily: "inherit", fontSize: "12px" },
                              }, "×"))
                          })),
                      missing.length
                        ? h("div", { style: hint }, "已不在本机（保存成员时会被自动清掉）：" + missing.join("、"))
                        : null,
                      h("div", { style: { ...row, gap: "6px", flexWrap: "wrap" } },
                        h("select", {
                          style: { ...input, flex: 1, minWidth: "160px" },
                          value: addChoice,
                          onChange: (event) => setAddChoice(event.target.value || ""),
                        },
                          h("option", { value: "" }, "选择插件添加到「" + current + "」…"),
                          available.map((item) => h("option", { key: "gadd-" + item.name, value: item.name }, (item.title || item.name) + " (" + item.name + ")" + (item.group ? " · 已在「" + item.group + "」" : "")))),
                        actionBtn("添加成员", () => {
                          if (!addChoice) { setGroupErr("先选一个插件"); return }
                          runGroupCmd({ action: "set-members", name: current, members: [...members, addChoice] }, "已把 " + addChoice + " 加入「" + current + "」").then((ok) => { if (ok) setAddChoice("") })
                        }, { primary: true, disabled: Boolean(groupBusy) || !addChoice }),
                      ),
                      available.length === 0 ? h("div", { style: hint }, "本机所有主插件都已经在这个组里了。") : null,
                    )
                    : null,
                )))
          )
      })() : null

      return h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
        h("div", { style: row },
          h("div", { style: { ...strong, fontSize: compact ? "13px" : "14px" } }, "插件管家"),
          data ? h("span", { style: hint }, (data.marketPresent ? "与插件市场同一份停用名单 · 共 " : "没装插件市场：停用写配置层 · 共 ") + counts.all + " 个" + (Number(counts.subPackages || 0) > 0 ? "（另有 " + counts.subPackages + " 个子包随主插件，不计入）" : "")) : h("span", { style: hint }, "读取中…")),
        h("input", {
          type: "search",
          style: { ...input, width: "100%" },
          placeholder: "搜索插件名称 / 描述 / 分组",
          value: query,
          onChange: (event) => setQuery(event.target.value || ""),
        }),
        // 诊断行：界面构建戳 + 当前栏 + 服务端计数 + 本地算出来的可批量数。
        // 只占一行灰字，用来在真机上确认「代码是哪一份、数字对不对」。
        h("div", { style: { ...hint, fontSize: "11.5px" } },
          "界面版本 " + BUILD_STAMP + " · 栏 " + tab + " · 服务端可更新 " + (data && data.counts ? String(data.counts.updatable) : "-") + " · 列表 " + items.length + " · 可批量 " + bulkReady.length),
        h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" } },
          MANAGER_TABS.map((entry) => h("button", {
            type: "button",
            key: "mtab-" + entry.id,
            onClick: () => setTab(entry.id),
            style: {
              height: "26px", padding: "0 12px", borderRadius: "999px", cursor: "pointer", fontFamily: "inherit", fontSize: "12.5px",
              border: tab === entry.id ? "1px solid transparent" : "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))",
              background: tab === entry.id ? "var(--dpb-primary, #2f6bf3)" : "transparent",
              color: tab === entry.id ? "var(--dpb-on-primary, #fff)" : "var(--dpb-muted, var(--dsw-alias-label-secondary))",
              fontWeight: tab === entry.id ? 600 : 400,
            },
          }, entry.label + " (" + tabCount(entry.id) + ")")),
          h("button", {
            type: "button",
            style: {
              height: "26px", padding: "0 10px", borderRadius: "999px", cursor: "pointer", fontFamily: "inherit", fontSize: "12.5px",
              color: "var(--dpb-primary, #2f6bf3)", border: "1px solid var(--dpb-primary, #2f6bf3)", background: groupMgr ? "color-mix(in srgb, var(--dpb-primary, #2f6bf3) 12%, transparent)" : "transparent",
            },
            title: "新建 / 重命名 / 删除分组，调整成员；与插件市场的分组双向同步",
            onClick: () => { setGroupMgr((prev) => !prev); setGroupErr(""); setGroupNotice(""); load(true) },
          }, "分组管理"),
          data && tab === "update"
            ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
              h("button", {
                type: "button",
                style: {
                  height: "26px", padding: "0 10px", borderRadius: "999px", cursor: checking ? "default" : "pointer",
                  fontFamily: "inherit", fontSize: "12.5px", color: "var(--dpb-primary, #2f6bf3)",
                  border: "1px solid var(--dpb-primary, #2f6bf3)", background: "transparent",
                },
                disabled: checking,
                title: "让插件市场目录重新对一次版本（页面第一次打开时也会自动查一次）",
                onClick: () => checkUpdates(true),
              }, checking ? "正在检查…" : "检查更新"),
              bulkReady.length > 0
                ? h("button", {
                  type: "button",
                  style: {
                    height: "26px", padding: "0 12px", borderRadius: "999px", cursor: pending.bulk ? "default" : "pointer",
                    fontFamily: "inherit", fontSize: "12.5px", fontWeight: 600,
                    border: "1px solid var(--dpb-primary, #2f6bf3)", background: "var(--dpb-primary, #2f6bf3)", color: "var(--dpb-on-primary, #fff)",
                  },
                  disabled: Boolean(pending.bulk),
                  title: "更新这 " + bulkReady.length + " 个插件（停用的、按路径装的不在内）",
                  onClick: () => setAskBulk({ names: bulkReady.map((item) => item.name) }),
                }, "一键更新 (" + bulkReady.length + ")")
                : null)
            : null,
          (data && data.marketPresent === false) || props.dirBtn
            ? h("div", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" } },
              data && data.marketPresent === false ? h("span", { style: hint }, "没装插件市场也能开关，只是停用写进配置层") : null,
              props.dirBtn || null)
            : null,
          ),
        error ? h(Notice, { tone: "bad" }, error) : null,
        msg ? h(Notice, { tone: "ok", onClose: () => setMsg("") }, msg) : null,
        // 插件健康与兼容性：同类型问题合并成一条红色建议，列出受影响的插件
        Array.isArray(data && data.healthGroups) && data.healthGroups.length > 0
          ? h("div", {
            style: {
              display: "flex", flexDirection: "column", gap: "6px", padding: "8px 10px",
              borderRadius: "8px", border: "1px solid var(--dpb-danger, #e5484d)",
              background: "color-mix(in srgb, var(--dpb-danger, #e5484d) 10%, var(--dpb-card, transparent))",
            },
          },
            h("div", { style: { fontSize: "12.5px", fontWeight: 600, color: "var(--dpb-danger, #e5484d)" } },
              "发现 " + (Number(counts.problems || 0) || data.healthGroups.reduce((sum, g) => sum + (g.names ? g.names.length : 0), 0)) + " 个插件有兼容/健康问题"),
            data.healthGroups.map((group) => h("div", { key: "hgroup-" + (group.key || group.code), style: { display: "flex", gap: "6px", alignItems: "baseline", flexWrap: "wrap", fontSize: "12px" } },
              h("span", {
                style: {
                  padding: "0 7px", borderRadius: "999px", color: "var(--dpb-on-danger, #fff)",
                  background: group.severity === "warn" ? "var(--dpb-warn-bg, #b45309)" : "var(--dpb-danger, #e5484d)",
                  whiteSpace: "normal",
                },
              }, group.label + " × " + (group.names ? group.names.length : 0)),
              h("span", { style: { ...hint, wordBreak: "break-word" } },
                (group.names || []).join("、") + (group.suggestion ? " —— 建议：" + group.suggestion : "")),
              String(group.code || "").startsWith("peer-") || Array.isArray(group.dependencies)
                ? h("button", {
                  type: "button",
                  style: {
                    fontFamily: "inherit", fontSize: "11.5px", lineHeight: "18px", padding: "0 8px", borderRadius: "999px", cursor: "pointer",
                    color: "var(--dpb-danger, #e5484d)", border: "1px solid var(--dpb-danger, #e5484d)", background: "transparent",
                  },
                  title: "查看这些插件具体缺哪些前置依赖，以及本机是没装还是版本不够高",
                  onClick: () => openDeps(),
                }, "查看详情")
                : null)),
          )
          : null,
        !data
          ? h("div", { style: hint }, busy === "load" ? "正在读取本机插件…" : "还没读到插件列表。用页签行的「刷新」重来一次。")
          : ordered.length === 0
            ? h("div", { style: hint }, items.length === 0 ? "这个 profile 里还没有装任何插件。" : "没有符合当前筛选的插件。")
            : h("div", { style: { display: "flex", flexDirection: "column", gap: "2px", maxHeight: compact ? "340px" : "none", overflow: compact ? "auto" : "visible" } },
              sections.map((section) => h("div", { key: "sec-" + section.key, style: { display: "flex", flexDirection: "column", gap: "2px", marginTop: section.label ? "6px" : 0 } },
                section.label
                  ? h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
                    h("button", {
                      type: "button",
                      style: { display: "flex", gap: "6px", alignItems: "center", background: "transparent", border: "none", padding: "2px 0", cursor: "pointer", color: "var(--dpb-text, var(--dsw-alias-label-primary))", fontSize: "12px", fontWeight: 600, fontFamily: "inherit" },
                      onClick: () => setCollapsed({ ...collapsed, [section.key]: !collapsed[section.key] }),
                    }, (collapsed[section.key] ? "▸ " : "▾ ") + section.label + "（" + section.rows.length + "）"),
                    h("span", { style: { flex: 1 } }),
                    (() => {
                      // 子包不单独开关：只数主插件（transitiveOf 为空），跟批量动作的口径保持一致
                      const heads = section.rows.filter((item) => !item.transitiveOf)
                      const canEnable = heads.filter((item) => item.enabled === false).length
                      const canDisable = heads.filter((item) => item.enabled !== false).length
                      const key = section.key === "__ungrouped" ? "" : section.key
                      return h("div", { style: { display: "flex", gap: "4px", alignItems: "center" } },
                        canEnable > 0
                          ? groupAction("全部启用", canEnable, () => bulkGroup(key, true), {
                            title: "把这一组里还没启用的 " + canEnable + " 个插件打开；子包跟着父插件走，不单独开关",
                            disabled: Boolean(pending["group:" + key]),
                          })
                          : null,
                        canDisable > 0
                          ? groupAction("全部禁用", canDisable, () => bulkGroup(key, false), {
                            title: "把这一组里已启用的 " + canDisable + " 个插件关掉；子包跟着父插件走，不单独开关",
                            danger: true,
                            disabled: Boolean(pending["group:" + key]),
                          })
                          : null)
                    })(),
                    bulk[section.key === "__ungrouped" ? "" : section.key]
                      ? h("span", { style: hint }, "进行中 " + bulk[section.key === "__ungrouped" ? "" : section.key].done + "/" + bulk[section.key === "__ungrouped" ? "" : section.key].total)
                      : null)
                  : null,
                section.label && collapsed[section.key] ? null : section.rows.map(managerBlock)))),
        askBox,
        bulkBox,
        depsBox,
        groupsBox,
        zoomBox)
    }
    function Icon(props) {
      const size = (props && props.size) || 16
      return h("svg", { width: size, height: size, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
        h("path", { d: "M2.2 5.2 8 2.3l5.8 2.9v5.6L8 13.7l-5.8-2.9z" }),
        h("path", { d: "M2.2 5.2 8 8.1l5.8-2.9M8 8.1v5.6" }))
    }
    // 设置页只保留插件管家自己的外观、显示位置、任务测试与悬浮窗设置。
    function SettingsPanel(props) {
      const [cfg, setCfg] = useState(() => ({ ...((props.status && props.status.config) || {}), ...(liveCfg.value || {}) }))
      const [saved, setSaved] = useState("")
      const [busy, setBusy] = useState(false)
      const patch = async (p) => {
        setBusy(true); setSaved("")
        try {
          const data = await api("/settings", { patch: p })
          if (data && data.ok) {
            setCfg(data.config)
            mergeLiveConfig(data.config)
            if (data.theme) setLiveTheme({ theme: data.theme, uiStyle: data.uiStyle })
            else if (data.config) setLiveTheme({ theme: localTheme(data.config), uiStyle: data.uiStyle || data.config.uiStyle })
            setSaved("已保存")
            return true
          }
          setSaved((data && data.error) || "保存失败")
          return false
        } catch (e) {
          setSaved((e && e.message) || String(e))
          return false
        } finally { setBusy(false) }
      }
      const setField = (key, value) => setCfg((prev) => ({ ...(prev || {}), [key]: value }))
      const placementOn = {
        showInSettings: !!cfg && cfg.showInSettings !== false,
        showInSidebar: !!cfg && cfg.showInSidebar !== false,
        showInPluginsTab: !!cfg && cfg.showInPluginsTab === true,
      }
      const placementCount = (placementOn.showInSettings ? 1 : 0) + (placementOn.showInSidebar ? 1 : 0) + (placementOn.showInPluginsTab ? 1 : 0)
      // 只剩一处开着时，这一处锁死：点了只会提示，不能让三处全关
      const placementLocked = (key) => placementCount <= 1 && placementOn[key] === true
      const savePlacement = async (key, value) => {
        const next = { ...(cfg || {}), [key]: value }
        const want = {
          settings: next.showInSettings !== false,
          sidebar: next.showInSidebar !== false,
          pluginsTab: next.showInPluginsTab === true,
        }
        if (!want.settings && !want.sidebar && !want.pluginsTab) { setSaved("三处至少留一处，最后剩的那个不能关"); return }
        setCfg(next)
        setPlacement(want)
        setBusy(true)
        try {
          const data = await api("/settings", { patch: { [key]: value } })
          if (data && data.ok) { setCfg(data.config); mergeLiveConfig(data.config); setSaved("已保存") } else setSaved((data && data.error) || "保存失败")
        } catch (e) {
          setSaved(e.message || String(e))
        } finally { setBusy(false) }
      }
      if (!cfg) return h("div", { style: hint }, "设置读取中…")
      // 测试模式：所有会真的下载 / 安装 / 改本机的操作只走流程，进度与弹窗照常（服务端见 lib/testmode.mjs）
      const testModeBox = h("div", {
        style: { ...box, display: "flex", flexDirection: "column", gap: "8px", border: cfg.testMode === true ? "1px solid var(--dpb-warn, #ff9a3c)" : "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))" },
      },
        h("div", { style: { ...strong, color: cfg.testMode === true ? "var(--dpb-warn, #ff9a3c)" : undefined } }, "测试模式" + (cfg.testMode === true ? "（已开启）" : "")),
        h(Switch, {
          checked: cfg.testMode === true,
          label: "只走流程，不下载、不改 profile、不写插件状态",
          title: "开着时：更新、重装、删除、启停都只演一遍，不写 profile，也不改插件状态和安装记录；进度窗与确认弹窗照常出现。",
          onChange: (v) => { setField("testMode", v); patch({ testMode: v }) },
        }),
        h("div", { style: hint }, "用来检查界面与确认流程：更新 / 重装 / 删除 / 启停只返回演练结果，不改任何本机插件。测试期间关闭即可恢复正常操作。"),
        cfg.testMode === true ? h("div", { style: { ...hint, color: "var(--dpb-warn, #ff9a3c)" } }, "注意：现在整台机器看到的都是流程，做完测试记得关掉。") : null)
      const classicUiNow = (((liveTheme.value && liveTheme.value.uiStyle) || (props.status && props.status.uiStyle)) === "classic")
      // classic：卡片回到改版前的朴素样式（没有左侧色条、间距更松），也不显示配色块与章节跳转
      const settingsCard = classicUiNow
        ? { ...box, display: "flex", flexDirection: "column", gap: "8px" }
        : { ...box, display: "flex", flexDirection: "column", gap: "10px" }
      const SETTINGS_NAV = [["style", "界面风格"], ["theme", "配色"], ["test", "测试模式"], ["place", "显示位置"], ["dock", "悬浮窗"]]
      const jumpTo = (id) => {
        try {
          const doc = typeof document === "undefined" ? null : document
          const node = doc && doc.getElementById("dpb-set-" + id)
          if (node && node.scrollIntoView) node.scrollIntoView({ behavior: "smooth", block: "start" })
        } catch (err) { /* 没有 document 时（测试里）跳不过去就算了 */ }
      }

      // 配色：预设卡片 + 自定义两个颜色。整套配色只在客户端用 --dpb-* 变量取，宿主其它面板不受影响。
      const theme = (liveTheme.value && liveTheme.value.theme) || localTheme(cfg)
      const LOCAL_PRESETS = [
        { id: "forest", label: "墨绿 + 琥珀", primary: "#2E7D6B", accent: "#E0A33E", note: "默认。安静的墨绿标题带 + 琥珀点缀，长时间看列表不累", swatch: ["#2E7D6B", "#E0A33E", "#F2F7F5"] }, // lint-allow-color：预设色板
        { id: "mist", label: "雾蓝（PCL 色系）", primary: "#1B7BE8", accent: "#16C2C8", note: "标题栏蓝 + 青，白卡片、浅蓝渐变底", swatch: ["#1B7BE8", "#16C2C8", "#EEF5FF"] }, // lint-allow-color：预设色板
        { id: "dusk", label: "暮紫 + 樱粉", primary: "#6A5AE0", accent: "#F2A0A8", note: "夜间观感更柔，暗色下偏蓝紫", swatch: ["#6A5AE0", "#F2A0A8", "#F4F2FF"] }, // lint-allow-color：预设色板
        { id: "native", label: "跟 DSH 原生（黑 / 白）", primary: "", accent: "", note: "底色是黑是白，跟着系统的夜间 / 白天走；不注入任何颜色", swatch: [] },
      ] // lint-allow-color：预设色板，就是这几个颜色本身
      const providedPresets = Array.isArray(props.status && props.status.themePresets) ? props.status.themePresets : []
      const presets = providedPresets.length ? providedPresets : LOCAL_PRESETS
      const themeVarsNow = (theme && theme.vars && Object.keys(theme.vars).length)
        ? theme.vars
        : (theme && theme.id === "native" ? HOST_VARS : (classicUiNow ? CLASSIC_VARS : {}))
      // 存下来的配色（最多两套）：themeId 用 saved:1 / saved:2 指过去
      const savedThemes = Array.isArray(cfg.customThemes) ? cfg.customThemes.slice(0, 2) : []
      const removeSaved = (index) => {
        const next = savedThemes.filter((_, i2) => i2 !== index)
        const body = { customThemes: next }
        if (String(cfg.themeId || "") === "saved:" + index) {
          const keep = savedThemes[index - 1] || {}
          body.themeId = "custom"
          body.themePrimary = String(keep.primary || "")
          body.themeAccent = String(keep.accent || "")
          body.themeCard = String(keep.card || "")
        }
        patch(body)
      }
      const saveTheme = () => {
        const entry = {
          primary: String(cfg.themePrimary || theme.primary || ""),
          accent: String(cfg.themeAccent || theme.accent || ""),
          card: String(cfg.themeCard || ""),
        }
        const next = savedThemes.concat([entry]).slice(0, 2)
        patch({ customThemes: next, themeId: "saved:" + next.length, themePrimary: entry.primary, themeAccent: entry.accent, themeCard: entry.card })
      }
      const themeBox = h("div", { id: "dpb-set-theme", style: settingsCard },
        h("div", { style: row },
          h("span", { style: strong }, "配色与外观"),
          h("span", { style: { ...hint, marginLeft: "auto" } }, "只改本插件自己的界面")),
        h("div", { style: { display: "flex", height: "34px", borderRadius: "8px", overflow: "hidden", border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))" } },
          h("span", { style: { flex: "2", background: themeVarsNow["--dpb-primary"] || "var(--dsw-alias-bg-layer-1, var(--dpb-on-primary, #fff))" } }),
          h("span", { style: { flex: "1", background: themeVarsNow["--dpb-accent"] || "var(--dpb-line, var(--dsw-alias-bg-layer-2, #eee))" } }),
          h("span", { style: { flex: "3", background: themeVarsNow["--dpb-page"] || "var(--dsw-alias-bg-layer-1, var(--dpb-on-primary, #fff))" } })),
        h("div", { style: hint }, "主色管重点（主按钮、选中页签），附属色管强调（筛选胶囊、开关、进度条）。选「跟 DSH 原生（黑 / 白）」时一个颜色都不注入，底色是黑是白跟着系统的夜间 / 白天走。"),
        (() => {
          // 预设卡和「你存下来的」用同一种卡：点一下套用，颜色同时填到下面三个输入框里
          const cards = presets.map((preset) => ({ ...preset, savedIndex: 0 })).concat(savedThemes.map((saved, index) => ({
            id: "saved:" + (index + 1),
            label: "自定义 " + (index + 1),
            primary: saved.primary,
            accent: saved.accent,
            card: saved.card || "",
            note: "你存下来的这套；点一下套用，右上角可以删",
            swatch: [saved.primary, saved.accent, saved.card].filter((color) => hexOk(color)),
            savedIndex: index + 1,
          })))
          // 等宽网格：四张卡（含存下来的）宽度一致，换行也不会一宽一窄
          return h("div", { className: "dpb-settings-grid", style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(178px, 1fr))", gap: "8px" } }, cards.map((preset) => {
            const on = String(cfg.themeId || theme.id || "forest") === preset.id
            return h("div", {
              key: "theme-" + preset.id,
              role: "button",
              title: "套用这套配色，并把颜色填到下面",
              onClick: () => {
                if (busy) return
                patch({ themeId: preset.id, themePrimary: String(preset.primary || ""), themeAccent: String(preset.accent || ""), themeCard: String(preset.card || "") })
              },
              style: {
                position: "relative", textAlign: "left", cursor: busy ? "default" : "pointer", padding: "10px", borderRadius: "10px",
                display: "flex", flexDirection: "column", gap: "6px", minWidth: "0",
                // 用这套配色自己的颜色画边框：不管当前是哪套，卡片上看到的就是点下去的样子
                border: on ? "1.5px solid " + (preset.primary || "var(--dpb-muted, var(--dsw-alias-label-tertiary))") : "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))",
                background: cardSurface,
                color: "var(--dpb-text, var(--dsw-alias-label-primary))",
              },
            },
              preset.savedIndex
                ? h("button", {
                  type: "button", title: "删掉这套配色",
                  onClick: (event) => { event.stopPropagation(); removeSaved(preset.savedIndex) },
                  style: { position: "absolute", top: "3px", right: "3px", background: "transparent", border: "0", color: "var(--dpb-muted, var(--dsw-alias-label-tertiary))", cursor: "pointer", fontSize: "12px", lineHeight: "14px", padding: "2px 4px" },
                }, "✕")
                : null,
              h("span", { style: { ...strong, fontSize: "12.5px", paddingRight: preset.savedIndex ? "12px" : "0", color: "var(--dpb-text, var(--dsw-alias-label-primary))" } }, preset.label),
              h("span", { style: { display: "flex", gap: "4px" } },
                (preset.swatch || []).map((color, index) => h("span", {
                  key: "sw-" + preset.id + "-" + index,
                  style: { width: "26px", height: "10px", borderRadius: "3px", background: color, border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))" },
                }))),
              h("span", { style: { ...hint, fontSize: "11.5px" } }, preset.note || ""))
          }))
        })(),
        h("div", { style: row },
          h("span", { style: label }, "主色"),
          h("input", { style: { ...input, width: "104px" }, value: String(cfg.themePrimary || ""), placeholder: theme.primary || "#2E7D6B", onChange: (e) => setField("themePrimary", e.target.value) }), // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
          h("span", { style: label }, "附属色"),
          h("input", { style: { ...input, width: "104px" }, value: String(cfg.themeAccent || ""), placeholder: theme.accent || "#E0A33E", onChange: (e) => setField("themeAccent", e.target.value) }), // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
          h("span", { style: label }, "卡片底色"),
          h("input", { style: { ...input, width: "104px" }, value: String(cfg.themeCard || ""), placeholder: "#FFFFFF", onChange: (e) => setField("themeCard", e.target.value) }), // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
          h("button", {
            style: btn, type: "button", disabled: busy || savedThemes.length >= 2,
            title: savedThemes.length >= 2 ? "最多存两套；先删一套再存" : "把上面三个颜色存成一张卡，之后点一下就能用",
            onClick: saveTheme,
          }, "存成自定义（" + savedThemes.length + "/2）"),
          h("button", {
            style: btn, type: "button", disabled: busy,
            onClick: () => patch({ themeId: "custom", themePrimary: String(cfg.themePrimary || ""), themeAccent: String(cfg.themeAccent || ""), themeCard: String(cfg.themeCard || "") }),
          }, "套用自定义"),
          h("button", { style: btn, type: "button", disabled: busy, onClick: () => patch({ themeId: "forest", themePrimary: "", themeAccent: "", themeCard: "" }) }, "恢复默认")),
        h("div", { style: hint }, "点任意一张卡就会把它的颜色填到上面、并立刻套用。改造完想留着，点「存成自定义」——最多存两套，卡片会跟你挑的预设排在一起，右上角能删。三个颜色都要 #RRGGBB；填错会被忽略、退回预设色。"))

    // 界面风格：三选一卡片；每张卡的配色用的是它自己那套（写死的 hex），
      // 所以不管当前是哪种风格，卡片上看到的就是点下去之后的样子。
      // 新版卡片的色带：上了主题就跟着主题走（所见即所得）；经典 / 原生这两档没有我们的主题色，就用固定的展示色
      const followTheme = !classicUiNow && !(theme && theme.id === "native")
      const UI_CHOICES = [
        { id: "new", title: "新版", note: "分区卡片、章节跳转；卡片、页签、按钮和文字都跟着下面选的主题走。", primary: followTheme ? "var(--dpb-primary, #1B7BE8)" : "#1B7BE8", accent: followTheme ? "var(--dpb-accent, #16C2C8)" : "#16C2C8", page: followTheme ? "var(--dpb-card, #ffffff)" : "#EEF5FF" }, // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
        { id: "classic", title: "经典（改版前）", note: "不上美化：方角、无卡片底、无阴影、页签平铺。", primary: "#8A919C", accent: "#C2C8D2", page: "transparent" }, // lint-allow-color：取色表 / 示例色，不是界面里直接上色的地方
      ]
      const styleBox = h("div", { id: "dpb-set-style", style: settingsCard },
        h("div", { style: row },
          h("span", { style: strong }, "界面风格"),
          h("span", { style: { ...hint, marginLeft: "auto" } }, classicUiNow ? "现在是改版前的样子" : "现在是新版")),
        h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
          UI_CHOICES.map((choice) => {
            const on = choice.id === (classicUiNow ? "classic" : "new")
            const pick = () => { if (!busy) patch({ uiStyle: choice.id }) }
            return h("div", {
              key: "ui-" + choice.id,
              role: "button",
              tabIndex: 0,
              "aria-disabled": busy ? "true" : "false",
              title: on ? "现在用的就是这个" : "点一下换成这个",
              style: {
                flex: "1 1 210px", minWidth: "190px", padding: "9px 10px", borderRadius: "8px",
                cursor: busy ? "default" : "pointer",
                border: on ? "1.5px solid " + choice.primary : "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))",
                background: cardSurface,
                color: "var(--dpb-text, var(--dsw-alias-label-primary))",
              },
              onClick: pick,
              onKeyDown: (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); pick() } },
            },
              h("div", { style: { display: "flex", gap: "6px", alignItems: "baseline" } },
                h("span", { style: { fontWeight: 600, fontSize: "12.5px" } }, choice.title),
                on ? h("span", { style: { ...chip, color: choice.primary, borderColor: choice.primary } }, "在用") : null),
              h("div", { style: { display: "flex", height: "18px", borderRadius: "5px", overflow: "hidden", marginTop: "6px", border: "0.5px solid " + choice.page } },
                h("span", { style: { flex: "2", background: choice.primary } }),
                h("span", { style: { flex: "1", background: choice.accent } }),
                h("span", { style: { flex: "3", background: choice.page } })),
              h("div", { style: { ...hint, marginTop: "5px" } }, choice.note))
          })),
        h("div", { style: hint }, "两边随时能换，不影响已存的插件配置与显示位置。"))
      const placementBox = h("div", { id: "dpb-set-place", style: settingsCard },
        h("div", { style: strong }, "显示位置"),
        h("div", { style: hint }, "三处互相独立，一点就生效，不用重启。关掉只是不挂载入口，功能与接口都还在。至少留一处：只剩一个时，那个开关会变灰、点不动。"),
        h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
          h(Switch, { checked: cfg.showInSettings !== false, disabled: placementLocked("showInSettings"), label: "在设置里显示（插件设置页内一栏「插件管家」）" + (placementLocked("showInSettings") ? "（最后剩这一个，不能关）" : ""), onChange: (v) => savePlacement("showInSettings", v) }),
          h(Switch, { checked: cfg.showInSidebar !== false, disabled: placementLocked("showInSidebar"), label: "在侧边栏显示（左侧栏「插件管家」入口）" + (placementLocked("showInSidebar") ? "（最后剩这一个，不能关）" : ""), onChange: (v) => savePlacement("showInSidebar", v) }),
          h(Switch, { checked: cfg.showInPluginsTab === true, disabled: placementLocked("showInPluginsTab"), label: "在插件页内显示（单开一栏「插件管家」）" + (placementLocked("showInPluginsTab") ? "（最后剩这一个，不能关）" : ""), onChange: (v) => savePlacement("showInPluginsTab", v) })),
        saved ? h("span", { style: hint }, saved) : null)

      const dockBox = h("div", { id: "dpb-set-dock", style: settingsCard },
        h("div", { style: strong }, "悬浮窗"),
        h("div", { style: hint }, "更新、重装、删除、启停任务进行时，进度窗会出现在页面右下角；可以按住标题栏拖动，也能收起。位置保存在本机浏览器里，任务结束后自动收起。"),
        h("div", { style: row },
          h("button", { type: "button", style: btn, title: "把进度窗叫回右下角的默认位置", onClick: () => { requestDockReset(); setSaved("悬浮窗已回到右下角") } }, "召回进度窗"),
          h("span", { style: hint }, "只重置悬浮窗位置，不改插件配置")))

      return h("div", { style: { display: "flex", flexDirection: "column", gap: classicUiNow ? "14px" : "12px" } },
        h("div", { style: { ...settingsCard } },
          h("div", { style: { ...strong, fontSize: "15px" } }, "设置"),
          classicUiNow
            ? null
            : h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
              SETTINGS_NAV.map(([key, label]) => h("button", {
                key: "snav-" + key, type: "button",
                style: { ...chipBtn, fontSize: "12px", borderColor: "var(--dpb-accent-soft, #D7F6F8)", color: "var(--dpb-accent-strong, var(--dpb-accent, #16C2C8))", background: "var(--dpb-accent-soft, #D7F6F8)" },
                onClick: () => jumpTo(key),
              }, label))),
          saved ? h("div", { style: { ...hint, color: "var(--dpb-primary, #2f6bf3)" }, role: "status" }, saved) : null),
        styleBox,
        classicUiNow ? null : themeBox,
        h("div", { id: "dpb-set-test", style: { display: "flex", flexDirection: "column", gap: "6px" } }, testModeBox),
        placementBox,
        dockBox)
    }

    const HOME_TABS = [["manager", "插件管家"], ["settings", "设置"]]
    const homeView = { tab: "manager" }
    const dockHost = { active: null, tokens: new Set(), listeners: new Set() }
    function chooseDockHost() {
      if (dockHost.active && !dockHost.tokens.has(dockHost.active)) dockHost.active = null
      if (!dockHost.active) { for (const token of dockHost.tokens) { dockHost.active = token; break } }
      for (const listener of Array.from(dockHost.listeners)) { try { listener() } catch (e) { /* 单个挂载点失效不影响其他挂载点 */ } }
    }
    // DSH 可能同时挂载侧栏与设置两个入口；任务轮询可以共享，fixed 悬浮窗只能由一个实例渲染。
    function useDockHost() {
      const ref = useRef(null)
      if (!ref.current) ref.current = {}
      const [host, setHost] = useState(false)
      useEffect(() => {
        const token = ref.current
        const listener = () => setHost(dockHost.active === token)
        dockHost.tokens.add(token)
        dockHost.listeners.add(listener)
        chooseDockHost()
        return () => {
          dockHost.tokens.delete(token)
          dockHost.listeners.delete(listener)
          if (dockHost.active === token) { dockHost.active = null; chooseDockHost() }
        }
      }, [])
      return host
    }

    function Home(props) {
      const surface = props.surface || "sidebar"
      const embedded = surface === "plugins"
      const status = props.status || null
      const themed = props.themeOn === true
      const plain = props.plain === true
      const gen = props.gen || 0
      const [tab, setTab] = useState(() => homeView.tab === "settings" ? "settings" : "manager")
      const rememberTab = (next) => { homeView.tab = next; setTab(next) }
      const jobs = useJobs()
      const dockHostHere = useDockHost()
      const [refreshing, setRefreshing] = useState(false)
      const [refreshMsg, setRefreshMsg] = useState("")
      const [openingDir, setOpeningDir] = useState(false)
      useEffect(() => {
        if (!refreshMsg) return undefined
        const timer = setTimeout(() => setRefreshMsg(""), 3000)
        return () => clearTimeout(timer)
      }, [refreshMsg])
      const doRefresh = async () => {
        if (refreshing) return
        setRefreshing(true); setRefreshMsg("")
        try {
          if (props.onRefresh) await props.onRefresh()
          setRefreshMsg("已刷新")
        } catch (e) {
          setRefreshMsg("刷新失败：" + String((e && e.message) || e))
        } finally { setRefreshing(false) }
      }
      const openPluginsDir = async () => {
        if (openingDir) return
        setOpeningDir(true); setRefreshMsg("")
        try {
          const res = await api("/plugins/reveal-root", {})
          setRefreshMsg("已打开插件目录" + (res && res.dir ? "：" + res.dir : ""))
        } catch (e) {
          setRefreshMsg("打开插件目录失败：" + String((e && e.message) || e))
        } finally { setOpeningDir(false) }
      }
      const recallDock = () => { requestDockReset(); setRefreshMsg("进度窗已回到右下角") }
      if (!status) {
        return h("div", { className: "dpb-root", style: { padding: "22px 26px", color: "var(--dpb-text, var(--dsw-alias-label-primary))" } },
          h(Notice, { tone: "warn" }, "插件管家：读取环境…"))
      }
      const installed = Array.isArray(status.installed) ? status.installed.length : 0
      const envLine = h("span", { className: "dpb-env", style: { ...hint, marginLeft: "auto" } },
        "DSH " + (status.dshVersion || "?") + " · 已装 " + installed + " 个插件 · v" + (status.pluginVersion || "?"))
      const rt = status.runtime
      const staleNode = rt && rt.stale
        ? h("div", { style: { ...box, borderColor: "var(--dpb-warn, var(--dsw-alias-state-warn-primary, #E0A33E))", background: "var(--dpb-card-soft, transparent)", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }, title: "运行中的这份在 " + new Date(rt.loadedAt).toLocaleString() + " 读入；磁盘上 " + (rt.newestFile || "文件") + " 在 " + new Date(rt.newestMtime).toLocaleString() + " 被改过" },
          h("span", { style: { ...strong, color: "var(--dpb-warn, var(--dsw-alias-state-warn-primary, #E0A33E))" } }, "插件文件已更新"),
          h("span", { style: hint }, "运行中的这份是在 " + new Date(rt.loadedAt).toLocaleString() + " 读入的。完全退出 DSH 再打开，新代码才会生效；浏览器里再强制刷新一次。"))
        : null
      // 墨绿标题带上的操作按钮必须用标题带的前景色；沿用卡片文字色会变成深色字叠深色底，几乎看不见。
      const headerChipBtn = themed && !embedded && !plain
        ? { ...chipBtn, color: "var(--dpb-on-primary, #fff)", borderColor: "currentColor", background: "transparent" }
        : chipBtn
      const refreshBtn = h("button", {
        type: "button", style: { ...headerChipBtn, whiteSpace: "nowrap", flexShrink: 0, ...(refreshing ? { opacity: 0.6 } : null) },
        disabled: refreshing, title: "重新读取插件列表与运行环境", onClick: doRefresh,
      }, refreshing ? "刷新中…" : "刷新")
      const recallBtn = h("button", {
        type: "button", style: { ...headerChipBtn, whiteSpace: "nowrap", flexShrink: 0 },
        title: "把进度窗叫回右下角的默认位置（拖到角落挡住了界面就用这个）", onClick: recallDock,
      }, "召回进度窗")
      const dirBtn = h("button", {
        type: "button", style: { ...chipBtn, whiteSpace: "nowrap", flexShrink: 0, ...(openingDir ? { opacity: 0.6 } : null) },
        disabled: openingDir, title: "在资源管理器里打开本机所有插件的统一安装目录（profile/node_modules）", onClick: openPluginsDir,
      }, openingDir ? "正在打开…" : "查看插件目录")
      const refreshToast = refreshMsg
        ? h("div", { role: "status", style: { position: "fixed", top: "14px", left: "50%", transform: "translateX(-50%)", zIndex: 5100, padding: "6px 12px", borderRadius: "999px", pointerEvents: "none", background: "var(--dpb-card, var(--dsw-alias-bg-layer-1, #fff))", color: "var(--dpb-text, var(--dsw-alias-label-primary))", border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))", boxShadow: "var(--dpb-shadow-strong, none)", fontSize: "12px", maxWidth: "78vw", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, refreshMsg)
        : null
      const testChip = (status.testMode === true || (status.config && status.config.testMode === true))
        ? h("span", { style: { ...chip, color: "var(--dpb-warn, #ff9a3c)", border: "1px solid var(--dpb-warn, #ff9a3c)", fontWeight: 600 }, title: "测试模式已开启：更新、重装、删除、启停只走流程，不改任何本机插件" }, "测试模式")
        : null
      const panelSurface = plain ? null : { background: "var(--dpb-card, var(--dsw-alias-card-fill, var(--dsw-alias-bg-layer-1, transparent)))", borderRadius: "var(--dpb-radius, 10px)", border: "0.5px solid var(--dpb-line, var(--dsw-alias-border-l2))", boxShadow: "var(--dpb-shadow, none)", padding: "14px", minWidth: 0 }
      const tabs = h("div", { className: "dpb-tabs", role: "tablist", "aria-label": "插件管家导航", style: { ...row, gap: plain ? "14px" : "8px" } },
        HOME_TABS.map(([key, text]) => h("button", {
          key, type: "button", role: "tab", "aria-selected": tab === key ? "true" : "false", onClick: () => rememberTab(key),
          style: plain
            ? { fontFamily: "inherit", fontSize: embedded ? "12px" : "13px", padding: "4px 2px", cursor: "pointer", border: "none", borderRadius: "0px", background: "transparent", color: "var(--dpb-text, var(--dsw-alias-label-primary))", fontWeight: tab === key ? 600 : 400, borderBottom: tab === key ? "2px solid var(--dpb-text, var(--dsw-alias-label-primary))" : "2px solid transparent" }
            : { ...btn, fontSize: embedded ? "12px" : btn.fontSize, padding: embedded ? "3px 9px" : btn.padding, borderColor: tab === key ? "transparent" : "var(--dpb-line, var(--dsw-alias-border-l2))", background: tab === key ? "var(--dpb-primary, var(--dsw-alias-brand-primary, #3b6cf6))" : "var(--dpb-card, transparent)", color: tab === key ? "var(--dpb-on-primary, #fff)" : "var(--dpb-text, var(--dsw-alias-label-primary))", borderRadius: "999px", boxShadow: tab === key ? "var(--dpb-shadow, none)" : "none" },
        }, text)))
      const actions = h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, recallBtn, refreshBtn)
      const topBar = themed && !embedded && !plain
        ? h("div", { style: { display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap", padding: "15px 20px", borderRadius: "var(--dpb-radius, 10px)", background: "var(--dpb-header, var(--dpb-primary))", color: "var(--dpb-on-primary, #fff)", boxShadow: "var(--dpb-shadow-strong, none)" } },
          h(Icon, { size: 28 }),
          h("div", { style: { display: "flex", flexDirection: "column", gap: "3px", minWidth: 0 } },
            h("div", { style: { fontSize: "19px", fontWeight: 600, letterSpacing: "0.2px" } }, "插件管家"),
            h("div", { style: { fontSize: "11.5px", opacity: 0.88, lineHeight: "16px" } }, "启停 · 更新 · 重装 · 悬浮任务进度")),
          h("div", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: "11.5px", opacity: 0.95 } }, actions))
        : h("div", { style: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" } },
          embedded ? null : h("h2", { style: { margin: 0, fontSize: "20px", fontWeight: 600 } }, "插件管家"),
          embedded ? h("span", { style: { ...strong, fontSize: "14px" } }, "插件管家") : null,
          h("div", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, actions))
      const panelContent = tab === "settings"
        ? h(SettingsPanel, { key: "settings-" + gen, status })
        : h(PluginManagerPanel, { key: "manager-" + gen, status, dirBtn })
      const rootSurface = embedded
        ? { className: "dpb-root dpb-root-embedded", style: { display: "flex", flexDirection: "column", color: "var(--dpb-text, var(--dsw-alias-label-primary))", padding: "10px 2px 24px", position: "relative", minHeight: "100%", boxSizing: "border-box", background: themed ? "var(--dpb-page-grad, linear-gradient(180deg, rgba(120, 160, 240, 0.10) 0%, rgba(255, 255, 255, 0) 78%))" : "transparent", backgroundAttachment: "local" } }
        : { className: "dpb-root", style: { height: "100%", minHeight: "100vh", overflow: "auto", boxSizing: "border-box", padding: plain ? "16px 18px 36px" : "22px 26px 44px", color: "var(--dpb-text, var(--dsw-alias-label-primary))", position: "relative", background: themed ? "var(--dpb-page-grad, linear-gradient(180deg, rgba(120, 160, 240, 0.10) 0%, rgba(255, 255, 255, 0) 78%))" : "transparent", backgroundAttachment: "local" } }
      return h("div", rootSurface,
        h("div", { className: "dpb-col", style: { maxWidth: "1020px", margin: "0 auto", width: "100%", minWidth: 0, display: "flex", flexDirection: "column", gap: plain ? "12px" : "14px", ...(embedded && themed ? { padding: "12px 14px 18px" } : {}) } },
          AdaptiveStyle(),
          topBar,
          h("div", { style: { ...row, gap: "8px" } }, tabs, testChip, envLine),
          refreshToast,
          staleNode,
          h("div", { className: "dpb-panel", style: panelSurface }, panelContent)),
        dockHostHere ? h(JobDock, { jobs }) : null)
    }

    // 独立入口：只读取本插件自己的状态、配置与显示位置。
    function Page(props) {
      const [status, setStatus] = useState(null)
      const [error, setError] = useState("")
      const [tries, setTries] = useState(0)
      const [gen, setGen] = useState(0)
      const alive = useRef(true)
      const [live, setLive] = useState(() => ({ ...liveTheme.value }))
      useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
      useEffect(() => {
        const fn = (value) => setLive({ ...(value || {}) })
        liveTheme.listeners.add(fn)
        return () => { liveTheme.listeners.delete(fn) }
      }, [])
      const load = async (attempts) => {
        setError("")
        if (!status) setStatus(null)
        for (let n = 0; n < Math.max(1, attempts || 1); n++) {
          try {
            const data = await api("/status")
            if (data && data.ok) {
              if (!alive.current) return false
              setStatus(data)
              mergeLiveConfig(data.config)
              setPlacement(normalizePlacement(data.placements))
              return true
            }
            if (!alive.current) return false
            setError((data && data.error) || "后端没有返回可用状态")
          } catch (e) {
            if (!alive.current) return false
            setError((e && e.message) || String(e))
          }
          if (n + 1 < Math.max(1, attempts || 1)) await new Promise((resolve) => setTimeout(resolve, 350 * (n + 1)))
        }
        return false
      }
      useEffect(() => {
        if (tries >= 3) return
        let cancelled = false
        const timer = setTimeout(async () => {
          const ok = await load(3 - tries)
          if (!cancelled && !ok && alive.current) setTries((n) => n + 1)
        }, tries === 0 ? 0 : 900 * tries)
        return () => { cancelled = true; clearTimeout(timer) }
      }, [tries])
      useEffect(() => { if (status) applyThemeVars(null) }, [])
      const themeNow = (live && live.theme) || (status && status.theme) || localTheme(status && status.config)
      const themeVars = themeNow && themeNow.vars ? themeNow.vars : {}
      const classicUi = (((live && live.uiStyle) || (status && status.uiStyle)) === "classic")
      const themeOn = !classicUi && !!(themeNow && themeNow.id && themeNow.id !== "native" && themeNow.primary)
      useEffect(() => {
        const vars = classicUi ? CLASSIC_VARS : (Object.keys(themeVars).length ? themeVars : hostVarsFor(themeNow))
        applyThemeVars(vars)
        return () => { /* 保留本插件变量，避免短暂切换页签时闪屏 */ }
      }, [classicUi, themeNow && themeNow.id, themeNow && themeNow.primary, themeNow && themeNow.accent, themeNow && themeNow.card])
      if (!status) {
        return h("div", { className: "dpb-root", style: { padding: "22px 26px", color: "var(--dpb-text, var(--dsw-alias-label-primary))" } },
          h(Notice, { tone: error ? "warn" : undefined },
            error ? "插件管家没起来：" + error : "插件管家：读取环境…",
            error ? h("button", { type: "button", style: chipBtn, onClick: () => setTries((n) => n + 1) }, "重试") : null))
      }
      return h(Home, {
        status,
        surface: props.surface,
        themeOn,
        plain: classicUi,
        gen,
        onRefresh: async () => { await load(2); setGen((n) => n + 1) },
      })
    }

    const inject = ["slots"]

    // 三处显示位各自注册什么。开关一翻就整组挂上 / 整组撤掉，不动别的插件。
    const PLACEMENT_MOUNTS = {
      settings: () => [
        { slot: "settings.section", spec: { name: "settings.section", id: "dsh-plugin-butler", order: 45, label: () => "插件管家" }, Comp: () => h(Page, { surface: "settings" }) },
      ],
      pluginsTab: () => [
        { slot: "plugins.tab", spec: { name: "plugins.tab", id: "dsh-plugin-butler", order: 1, label: () => "插件管家" }, Comp: () => h(Page, { surface: "plugins" }) },
      ],
      sidebar: () => [
        { slot: "sidebar.panellist", spec: { name: "sidebar.panellist", id: "dsh-plugin-butler", order: 60, label: () => "插件管家" }, Comp: Icon },
        { slot: "main", spec: { name: "main", key: "dsh-plugin-butler" }, Comp: () => h(Page, { surface: "sidebar" }) },
      ],
    }

    function apply(ctx) {
      const mounted = new Map()
      const mount = (group, item) => {
        const key = group + ":" + item.slot
        if (mounted.has(key)) return
        try {
          const off = ctx.slots.inject(item.slot, () => ctx.slots.register(item.spec, item.Comp))
          mounted.set(key, typeof off === "function" ? off : () => {})
        } catch (e) {
          // 某个宿主版本没有这个槽位时跳过，别的显示位照常。
        }
      }
      const unmount = (key) => {
        const off = mounted.get(key)
        if (!off) return
        mounted.delete(key)
        try { off() } catch (e) { /* 卸载时忽略 */ }
      }
      const sync = (value) => {
        const want = normalizePlacement(value)
        for (const group of Object.keys(PLACEMENT_MOUNTS)) {
          const items = PLACEMENT_MOUNTS[group]()
          if (want[group]) for (const item of items) mount(group, item)
          else for (const item of items) unmount(group + ":" + item.slot)
        }
      }
      const refreshPlacement = async (left) => {
        try {
          const data = await api("/status")
          if (data && data.ok) {
            if (data.placements) setPlacement(data.placements)
            if (data.config) mergeLiveConfig(data.config)
            sync((data && data.placements) || placement.value)
          } else if (left > 1) {
            setTimeout(() => { refreshPlacement(left - 1) }, 700 * (4 - left))
          }
        } catch (e) {
          if (left > 1) setTimeout(() => { refreshPlacement(left - 1) }, 700 * (4 - left))
        }
      }
      const dispose = ctx.effect(() => {
        const unsubscribe = subscribePlacement(sync)
        sync(placement.value)
        refreshPlacement(3)
        const timers = [900, 2600, 6000, 11000].map((ms) => setTimeout(() => sync(placement.value), ms))
        return () => {
          unsubscribe()
          for (const timer of timers) clearTimeout(timer)
          for (const key of [...mounted.keys()]) unmount(key)
        }
      }, "dsh-plugin-butler: 三处显示位")
      return dispose
    }

    return { apply, inject, Page, Home, PluginManagerPanel, SettingsPanel, Icon, Notice, HOST_VARS, CLASSIC_VARS, __JobDock: JobDock }
  },
})
