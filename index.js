/**
 * @file index.js
 * @role 插件管理（dsh-plugin-manager）宿主半边：独立路由 /dsh-plugin-manager/api/*，插件列表/分组管理/启停/删除/重装/更新/依赖/图标/版本 + 任务队列
 * @exports default { name:'dsh-plugin-manager', inject:['webServer'], apply(ctx) }；named API_PREFIX / PLUGIN_ID
 * @reads profile（只读列表/健康检查）、插件自己的状态目录；写操作全部经 lib/plugin-manager.mjs 与 host pluginManager
 * @writes 只写 $DSH_HOME/dsh-plugin-manager（或 DSH_PLUGIN_MANAGER_STATE_DIR）；启停/删除/重装/更新才按原有语义改 profile
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig, saveConfig, pathsFor, profileName, appendLog, DEFAULT_CONFIG } from './lib/store.mjs'
import { dshVersion, listInstalled } from './lib/profile.mjs'
import { startCreep } from './lib/progress.mjs'
import { npmMetadata } from './lib/registry.mjs'
import { guardPayload, runningAgentIds as guardIds } from './lib/agent-guard.mjs'
import {
  listManaged, setPluginEnabled, reinstallPlugin, removePlugin, resolveReinstallVersion,
  revealPluginDir, revealPluginsRoot, isValidPluginName, isValidVersion, pluginIcon,
  updatableItems, updatePlugins, applyUpdateCheckOverlay,
} from './lib/plugin-manager.mjs'
import { enrichUpdatesFromRegistry } from './lib/update-check.mjs'
import { mutateMarketGroups } from './lib/groups.mjs'
import { inspectPeerNeeds, fixPeerDependencies } from './lib/plugin-deps.mjs'
import { themeActive, themeOf, themeVars, themeOptions } from './lib/theme.mjs'
import { testModeOn, playTestJob, testNote, testStepsFor } from './lib/testmode.mjs'
import { sendJson as json, readJsonBody } from './lib/http.mjs'

export const PLUGIN_ID = 'dsh-plugin-manager'
export const API_PREFIX = '/dsh-plugin-manager/api'

const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0.0.0' } catch { return '0.0.0' }
})()
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const LOADED_AT = Date.now()
// 磁盘文件比进程加载时间新 → 客户端提示重启。只看自己的入口/状态模块。
const RUNTIME_FILES = ['index.js', 'client.js', 'lib/plugin-manager.mjs', 'lib/store.mjs', 'lib/theme.mjs', 'lib/update-check.mjs', 'cordis.patch.yml']

function runtimeFreshness() {
  let newest = 0
  let newestFile = ''
  for (const rel of RUNTIME_FILES) {
    try {
      const st = fs.statSync(path.join(ROOT, rel))
      if (st.mtimeMs > newest) { newest = st.mtimeMs; newestFile = rel }
    } catch {}
  }
  return { loadedAt: LOADED_AT, newestMtime: Math.round(newest), newestFile, stale: newest > LOADED_AT + 1500 }
}

const UPDATE_CHECK_KIND = 'update-check'

export default {
  name: PLUGIN_ID,
  inject: ['webServer'],
  apply(ctx) {
    let config = loadConfig()
    // 最近一次「检查更新」结果（含 npm registry 纠偏）；GET /plugins 与 update-all 都叠这一层
    let lastUpdateCheck = null
    const disposers = []
    const log = (...args) => { try { console.log('[dsh-plugin-manager]', ...args) } catch {} }

    const profileDir = () => pathsFor(config).profile

    // 宿主官方插件管理的实时状态；拿不到服务（宿主旧版）时退回本地文件判断
    const hostBundles = async () => {
      try {
        const pm = ctx.get('pluginManager')
        if (!pm || typeof pm.listBundles !== 'function') return []
        const rows = await pm.listBundles()
        return Array.isArray(rows) ? rows : []
      } catch { return [] }
    }

    const snapshot = () => {
      const dir = profileDir()
      let installed = []
      let version = ''
      let error = ''
      try {
        // 页头「已装」只数用户直接安装的包；子包和传递依赖跟着父包走，不重复计入。
        installed = listInstalled(dir).filter((item) => item && item.isDirect)
        version = dshVersion(dir)
      } catch (e) { error = String((e && e.message) || e) }
      const theme = themeOf(config)
      return {
        ok: !error,
        error,
        version,
        platform: process.platform,
        node: process.version,
        electron: process.versions.electron || '',
        dshVersion: version,
        pluginVersion: VERSION,
        installed,
        testMode: testModeOn(config),
        runningAgents: guardIds(ctx.get('agents')).ids,
        agentGuardAvailable: guardIds(ctx.get('agents')).available,
        theme: {
          ...theme,
          vars: config.uiStyle === 'classic' ? {} : themeVars(theme),
          themed: themeActive(theme, config.uiStyle),
        },
        themePresets: themeOptions(),
        uiStyle: config.uiStyle === 'classic' ? 'classic' : 'new',
        profile: profileName(config),
        paths: pathsFor(config),
        runtime: (() => { try { return runtimeFreshness() } catch { return null } })(),
        placements: {
          settings: config.showInSettings !== false,
          sidebar: config.showInSidebar !== false,
          pluginsTab: config.showInPluginsTab === true,
        },
        config,
        defaults: DEFAULT_CONFIG,
      }
    }

    function route(pathname, handler) {
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: pathname,
        auth: 'required',
        handler: async (req, res, peer) => {
          const principal = peer && peer.principal ? peer.principal : null
          if (!principal || principal.kind !== 'owner') {
            json(res, 403, { ok: false, code: 'forbidden', error: '只允许本机主人访问' })
            return
          }
          try {
            await handler(req, res)
          } catch (error) {
            const code = error && error.statusCode ? error.statusCode : 500
            try { json(res, code, { ok: false, error: String((error && error.message) || error) }) } catch {}
          }
        },
      }))
    }

    const blockedByAgents = (res, body, what) => {
      const payload = guardPayload(ctx.get('agents'), body, what)
      if (!payload) return false
      json(res, 409, payload)
      return true
    }

    const needPost = (req, res) => {
      if (req.method === 'POST') return true
      json(res, 405, { ok: false, error: '只接受 POST' })
      return false
    }

    // —— 任务队列（与旧插件相同的状态机/字段；只有插件管理自己的任务） ——
    const jobs = new Map()
    let jobSeq = 0
    const FAILED_KEEP = 15 * 1000
    const RUNNING_STALE = 10 * 60 * 1000
    const keepMs = () => {
      const seconds = Number(config.jobKeepSeconds)
      return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0
    }
    const heartbeatAge = (job, now) => {
      const stamp = Date.parse(job.updatedAt || job.finishedAt || job.startedAt || '') || 0
      return stamp > 0 ? now - stamp : 0
    }
    const reapStuck = (job, now) => {
      if (job.status !== 'running') return
      if (job.queued) return
      if (heartbeatAge(job, now) <= RUNNING_STALE) return
      job.status = 'failed'
      job.error = '卡住了：很久没有新进度，已自动收掉'
      job.note = '已自动收掉'
      job.finishedAt = new Date().toISOString()
      job.updatedAt = job.finishedAt
    }
    const pruneJobs = () => {
      const now = Date.now()
      const keep = keepMs()
      for (const [id, job] of jobs) {
        reapStuck(job, now)
        if (job.status === 'paused') continue
        if (job.status === 'running') continue
        if (keep <= 0) continue
        const age = heartbeatAge(job, now)
        const limit = job.status === 'done' || job.status === 'acked' ? keep : Math.min(keep, FAILED_KEEP)
        if (age > limit) jobs.delete(id)
      }
      for (const id of [...jobs.keys()]) {
        if (jobs.size <= 200) break
        const job = jobs.get(id)
        if (job.status === 'running' || job.status === 'paused') continue
        jobs.delete(id)
      }
    }
    const createJob = (kind, label, options = {}) => {
      const lane = options && options.lane
        ? String(options.lane)
        : (kind === 'install' || kind === 'reinstall' ? 'install' : 'parallel')
      const job = {
        id: 'job_' + (++jobSeq).toString(36) + '_' + Date.now().toString(36),
        kind,
        label,
        lane,
        queued: false,
        status: 'running',
        pct: 0,
        note: '准备中',
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        finishedAt: '',
        error: '',
        data: null,
        steps: [],
        risk: null,
        body: null,
        onCancel: null,
      }
      let lastPct = 0
      Object.defineProperty(job, 'pct', {
        configurable: true,
        enumerable: true,
        get: () => lastPct,
        set: (value) => {
          const n = Number(value)
          if (!Number.isFinite(n)) return
          const clamped = Math.max(0, Math.min(100, n))
          if (job.status === 'running' && clamped < lastPct) return
          lastPct = clamped
        },
      })
      jobs.set(job.id, job)
      pruneJobs()
      return job
    }
    const installLane = { active: null, queue: [] }
    const cancelQueuedInstall = (job) => {
      if (!job || !job.queued) return false
      const at = installLane.queue.findIndex((entry) => entry.job === job)
      if (at < 0) return false
      const [entry] = installLane.queue.splice(at, 1)
      job.queued = false
      if (entry.resolve) entry.resolve(false)
      return true
    }
    const releaseInstallSlot = (entry) => {
      if (installLane.active !== entry) return
      while (installLane.queue.length) {
        const next = installLane.queue.shift()
        const job = next.job
        if (job && (job.cancelled || job.status !== 'running')) {
          job.queued = false
          if (next.resolve) next.resolve(false)
          continue
        }
        installLane.active = next
        if (job) {
          job.queued = false
          job.updatedAt = new Date().toISOString()
          if (job.status === 'running' && (!job.note || /^排队中/u.test(job.note))) job.note = '开始执行'
        }
        if (next.resolve) next.resolve(true)
        return
      }
      installLane.active = null
    }
    const runInInstallLane = async (job, action) => {
      if (job && job.lane !== 'install') return action()
      const entry = { job: job || null, resolve: null }
      if (!installLane.active) {
        installLane.active = entry
        if (job) job.queued = false
      } else {
        if (job) {
          job.queued = true
          job.note = '排队中：等待前一个下载/安装任务完成'
          job.updatedAt = new Date().toISOString()
        }
        const acquired = await new Promise((resolve) => {
          entry.resolve = resolve
          installLane.queue.push(entry)
        })
        if (!acquired) return undefined
      }
      try {
        return await action()
      } finally {
        releaseInstallSlot(entry)
      }
    }
    const publicJob = (job) => ({
      id: job.id,
      kind: job.kind,
      label: job.label,
      lane: job.lane || 'parallel',
      queued: Boolean(job.queued),
      status: job.status,
      pct: job.pct,
      note: job.note,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      error: job.error,
      data: job.data,
      steps: Array.isArray(job.steps) ? job.steps : [],
      risk: job.risk,
      canAck: Boolean(job.risk && job.risk.needsAck && job.status === 'paused'),
      canDismiss: job.status !== 'running',
    })
    class JobCancelled extends Error {}

    // —— 概览 ——
    route(API_PREFIX + '/status', async (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false }); return }
      json(res, 200, snapshot())
    })

    // —— 设置（精简后的独立配置；只认 DEFAULT_CONFIG 的键） ——
    route(API_PREFIX + '/settings', async (req, res) => {
      if (req.method === 'GET') {
        json(res, 200, { ok: true, config, defaults: DEFAULT_CONFIG })
        return
      }
      if (!needPost(req, res)) return
      const body = await readJsonBody(req, null)
      if (!body || typeof body !== 'object') { json(res, 400, { ok: false, error: '请求体不是对象' }); return }
      const patch = body.patch && typeof body.patch === 'object' ? body.patch : body
      const next = { ...config }
      for (const key of Object.keys(DEFAULT_CONFIG)) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key]
      }
      if (next.showInSettings === false && next.showInSidebar === false && next.showInPluginsTab === false) {
        json(res, 400, { ok: false, error: '三处显示至少留一处，否则就没有入口能关回来了' })
        return
      }
      config = saveConfig(next)
      const themeNow = themeOf(config)
      json(res, 200, {
        ok: true,
        config,
        uiStyle: config.uiStyle === 'classic' ? 'classic' : 'new',
        theme: { ...themeNow, vars: config.uiStyle === 'classic' ? {} : themeVars(themeNow), themed: themeActive(themeNow, config.uiStyle) },
        themed: themeActive(themeNow, config.uiStyle),
        themePresets: themeOptions(),
      })
    })

    // —— 查某个包的可用版本（重装下拉/版本列表用） ——
    route(API_PREFIX + '/versions', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const name = String((body && body.name) || '')
      try {
        const { meta, registry } = await npmMetadata(name, config, { full: true })
        const versions = Object.keys((meta && meta.versions) || {})
          .map((v) => ({ version: v, time: (meta.time && meta.time[v]) || '', deprecated: Boolean(meta.versions[v] && meta.versions[v].deprecated) }))
          .reverse()
        json(res, 200, { ok: true, name, registry, versions: versions.slice(0, 60) })
      } catch (e) {
        json(res, 200, { ok: false, error: String((e && e.message) || e) })
      }
    })

    // —— 插件列表：已装插件 + 插件市场那份状态（读不到市场就退回配置层） ——
    route(API_PREFIX + '/plugins', async (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false, error: '只支持 GET' }); return }
      try {
        const view = listManaged(profileDir(), config, { hostBundles: await hostBundles() })
        applyUpdateCheckOverlay(view, lastUpdateCheck)
        json(res, 200, { ok: true, ...view, profile: profileName(config) })
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // 分组 CRUD 的本地兜底：市场在跑时客户端优先走 /dsh-market/groups（同步市场内存），
    // 市场没装或旧版没有分组接口时才落到这里直接写 .dsh-market/state.json。
    route(API_PREFIX + '/plugins/groups', async (req, res) => {
      if (!needPost(req, res)) return
      try {
        const body = await readJsonBody(req).catch(() => ({}))
        const dir = profileDir()
        const before = listManaged(dir, config, { hostBundles: await hostBundles() })
        const installed = new Set((before.items || []).filter((item) => item.isDirect !== false).map((item) => item.name))
        const looksTheme = (item) => /theme|skin|主题|外观/i.test(String(item.name || '') + ' ' + String(item.title || '') + ' ' + String(item.category || ''))
        const themes = new Set((before.items || []).filter(looksTheme).map((item) => item.name))
        const result = mutateMarketGroups(dir, body, { installed, themes })
        if (!result.ok) { json(res, 400, { ok: false, error: result.error || '分组操作失败' }); return }
        const fresh = listManaged(dir, config, { hostBundles: await hostBundles() })
        applyUpdateCheckOverlay(fresh, lastUpdateCheck)
        json(res, 200, {
          ok: true,
          groups: fresh.groups,
          groupMembers: fresh.groupMembers,
          groupMissing: fresh.groupMissing,
          groupOrder: fresh.groups,
          items: fresh.items,
          counts: fresh.counts,
        })
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // —— 缺失/版本不满足的前置依赖明细 ——
    route(API_PREFIX + '/plugins/dependencies', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req).catch(() => ({}))
      const names = Array.isArray(body && body.plugins) ? body.plugins.map((name) => String(name || '').trim()).filter(Boolean) : []
      try {
        const dir = profileDir()
        const view = listManaged(dir, config, { hostBundles: await hostBundles() })
        const titles = new Map((view.items || []).map((item) => [item.name, item.title || item.name]))
        const report = inspectPeerNeeds(dir, { plugins: names, titles })
        json(res, 200, { ok: true, ...(testModeOn(config) ? { test: true, note: testNote('查看缺失前置') } : {}), ...report })
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // —— 一键补齐前置：按勾选的 {plugin, peer} 解析版本后调官方 CLI 安装 ——
    route(API_PREFIX + '/plugins/fix-dependencies', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '补齐依赖')) return
      const selections = (Array.isArray(body.selections) ? body.selections : [])
        .map((row) => ({ plugin: String((row && row.plugin) || '').trim(), peer: String((row && row.peer) || '').trim() }))
        .filter((row) => row.plugin && row.peer)
      if (selections.length === 0) {
        json(res, 400, { ok: false, error: '没有选择要补齐的前置依赖' })
        return
      }
      if (testModeOn(config)) {
        json(res, 200, {
          ok: true, test: true, note: testNote('补齐前置依赖'),
          selections, targets: selections.map((row) => ({ ...row, version: 'test' })),
          results: selections.map((row) => ({ ...row, ok: true, test: true, version: 'test' })),
          errors: [], restartRequired: true, summary: '测试模式：未真的安装前置依赖',
        })
        return
      }
      try {
        const dir = profileDir()
        const result = await runInInstallLane(null, () => fixPeerDependencies({
          profileDir: dir,
          profile: profileName(config),
          config,
          selections,
          onProgress: (line) => { try { appendLog('peer fix ' + line) } catch {} },
        }))
        appendLog('peers fix ' + result.summary + ' :: ' + (result.results || []).map((row) => row.spec + '=' + (row.ok ? 'ok' : 'fail')).join(','))
        json(res, 200, result)
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // —— 检查更新：只读市场目录缓存 + 直接问 npm registry，不调用旧 syncCatalog、不依赖旧插件运行 ——
    // 任务 kind 固定为 'update-check'，不会与 update-all 的写任务（kind='update'）互相复用。
    const startUpdateCheck = ({ auto = false } = {}) => {
      for (const existing of jobs.values()) {
        if (existing.kind === UPDATE_CHECK_KIND && existing.status === 'running') return { job: existing, reused: true }
      }
      const job = createJob(UPDATE_CHECK_KIND, '检查插件更新')
      void (async () => {
        try {
          job.pct = 10
          job.note = auto ? '启动后自动检查插件更新（正在比对版本）' : '正在比对版本（只读本地市场缓存 + npm registry）'
          if (job.cancelled) throw new JobCancelled('已取消')
          const stopCompare = startCreep({
            job,
            from: 10,
            to: 97,
            shouldStop: () => job.cancelled || job.status !== 'running',
            note: (seconds) => '正在比对版本（已等 ' + seconds + ' 秒）',
          })
          let view = null
          let registryStats = null
          try {
            view = listManaged(profileDir(), config, { hostBundles: await hostBundles() })
            if (!job.cancelled) {
              try {
                const enriched = await enrichUpdatesFromRegistry(view, config, {})
                registryStats = enriched.stats
              } catch (error) {
                registryStats = { ok: false, checked: 0, updated: 0, failed: 0, timedOut: false, ms: 0, errors: [String((error && error.message) || error)] }
              }
            }
          } finally {
            stopCompare()
          }
          if (job.cancelled) throw new JobCancelled('已取消')
          const updates = view.items
            .filter((item) => item.isDirect !== false && item.hasUpdate)
            .map((item) => ({ name: item.name, version: item.version, latestVersion: item.latestVersion, enabled: item.enabled !== false, source: item.source, updateSource: item.updateSource || 'market' }))
          if (job.cancelled || job.status === 'cancelled') throw new JobCancelled('已取消')
          job.pct = 100
          job.status = 'done'
          const reminded = updates.filter((item) => item.enabled !== false)
          job.note = reminded.length ? '有 ' + reminded.length + ' 个启用的插件可以更新' : (updates.length ? '可更新的 ' + updates.length + ' 个插件都已禁用，不提醒' : '都是最新版')
          job.data = {
            updates,
            auto,
            checkedAt: new Date().toISOString(),
            sources: ['market-cache', 'npm'],
            registry: registryStats,
            // 保留 catalog 字段形状供旧界面读取；检查更新已不做目录同步
            catalog: { ok: true, timedOut: false, skipped: true, count: 0, source: 'cache', ms: 0, error: '' },
          }
          lastUpdateCheck = { checkedAt: job.data.checkedAt, updates }
        } catch (error) {
          job.pct = 100
          if (error && error.name === 'JobCancelled') {
            job.status = 'cancelled'
            job.note = '已终止（没改任何插件）'
          } else {
            job.status = 'failed'
            job.error = String((error && error.message) || error)
            job.note = '检查更新失败：' + job.error
          }
        } finally {
          job.finishedAt = new Date().toISOString()
        }
      })()
      return { job, reused: false }
    }

    const autoSyncDone = { updates: false }

    route(API_PREFIX + '/plugins/check-updates', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req).catch(() => ({}))
      const auto = body && body.auto === true
      if (auto && autoSyncDone.updates) {
        json(res, 200, { ok: true, skipped: true, reason: '本次启动已经自动查过一次更新', note: '要再查请点「检查更新」' })
        return
      }
      if (auto) autoSyncDone.updates = true
      if (testModeOn(config)) {
        const view = listManaged(profileDir(), config, { hostBundles: await hostBundles() })
        json(res, 200, { ok: true, test: true, note: testNote('检查插件更新'), checked: view.items.length, updates: [], testedAt: new Date().toISOString() })
        return
      }
      const { job, reused } = startUpdateCheck({ auto })
      json(res, 200, { ok: true, job: publicJob(job), accepted: true, reused })
    })

    // —— 启用/停用：先让宿主官方插件管理做（兼容/保护校验），再写本地状态 ——
    route(API_PREFIX + '/plugins/toggle', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '启停')) return
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!isValidPluginName(name)) { json(res, 400, { ok: false, error: '插件名不合法' }); return }
      if (typeof body.enabled !== 'boolean') { json(res, 400, { ok: false, error: 'enabled 要给 true 或 false' }); return }
      if (testModeOn(config)) {
        json(res, 200, { ok: true, test: true, note: testNote(body.enabled ? '启用插件' : '停用插件'), name, enabled: body.enabled, restartRequired: true })
        return
      }
      try {
        let hostSynced = false
        try {
          const pm = ctx.get('pluginManager')
          const rows = pm && typeof pm.listBundles === 'function' ? await pm.listBundles() : []
          const hostRow = (Array.isArray(rows) ? rows : []).find((row) => row && row.name === name) || null
          if (hostRow && typeof pm.setBundleEnabled === 'function') {
            await pm.setBundleEnabled(name, body.enabled)
            hostSynced = true
          }
        } catch (hostError) {
          const message = String((hostError && hostError.message) || hostError)
          json(res, 400, {
            ok: false,
            name,
            error: '宿主插件管理拒绝了这次' + (body.enabled ? '启用' : '停用') + '：' + message,
            hint: '不兼容或受保护的插件不能在这里启用；没有改动任何文件。',
          })
          return
        }
        const changed = setPluginEnabled(profileDir(), name, body.enabled)
        let health = null
        if (body.enabled) {
          const view = listManaged(profileDir(), config, { hostBundles: await hostBundles() })
          const row = view.items.find((item) => item.name === name) || null
          if (row) health = { health: row.health || 'ok', issues: row.issues || [], suggestion: row.suggestion || '' }
        }
        json(res, 200, { ok: true, hostSynced, ...changed, health })
      } catch (error) {
        json(res, 400, {
          ok: false,
          name,
          error: String((error && error.message) || error),
          hint: '停用状态写在插件市场那份名单里（没装市场就写配置层），下次启动 DSH 才生效。',
        })
      }
    })

    route(API_PREFIX + '/plugins/reveal', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      try {
        json(res, 200, { ok: true, ...revealPluginDir(profileDir(), name) })
      } catch (error) {
        json(res, 400, { ok: false, error: String((error && error.message) || error) })
      }
    })

    route(API_PREFIX + '/plugins/reveal-root', async (req, res) => {
      if (!needPost(req, res)) return
      await readJsonBody(req)
      try {
        json(res, 200, { ok: true, ...revealPluginsRoot(profileDir()) })
      } catch (error) {
        json(res, 400, { ok: false, error: String((error && error.message) || error) })
      }
    })

    // —— 删除插件：卸载并移除插件文件，同时清掉配置块、profile 依赖/bundles 与市场状态 ——
    route(API_PREFIX + '/plugins/remove', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '删除插件')) return
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!isValidPluginName(name)) { json(res, 400, { ok: false, error: '插件名不合法' }); return }
      if (name === PLUGIN_ID) { json(res, 400, { ok: false, error: '不能删除插件管理自己' }); return }
      const dir = profileDir()
      let current = null
      try {
        current = listManaged(dir, config, { hostBundles: await hostBundles() }).items.find((item) => item.name === name) || null
      } catch { current = null }
      if (!current) { json(res, 404, { ok: false, error: '本机没有这个插件：' + name }); return }
      if (current.isDirect === false) {
        json(res, 400, { ok: false, error: '这是别的插件的子包，请删除父插件：' + (current.transitiveOf || '父插件') })
        return
      }
      const job = createJob('remove', '删除 ' + name, { lane: 'install' })
      const plan = [
        ['read', '读取插件信息'],
        ['remove', '卸载并移除插件文件'],
        ['cleanup', '清理配置与依赖登记'],
        ['done', '收尾'],
      ]
      job.steps = plan.map(([key, label]) => ({ key, label, state: 'pending', note: '' }))
      job.note = '准备删除 ' + name
      const markStep = (key) => {
        const at = job.steps.findIndex((step) => step.key === key)
        if (at < 0) return
        job.steps.forEach((step, index) => {
          if (index < at && step.state !== 'done') step.state = 'done'
          if (index === at && step.state === 'pending') step.state = 'running'
        })
      }
      if (testModeOn(config)) {
        playTestJob(job, testStepsFor('remove'), {
          action: '删除',
          cancelled: () => Boolean(job.cancelled),
          data: { name, fromVersion: current.version || '' },
        })
        json(res, 200, { ok: true, job: publicJob(job), name, test: true })
        return
      }
      json(res, 200, { ok: true, job: publicJob(job), name })
      ;(async () => {
        await runInInstallLane(job, async () => {
          try {
            const result = await removePlugin({
              profileDir: dir,
              profile: profileName(config),
              name,
              config,
              manager: (() => { try { return ctx.get('pluginManager') } catch { return undefined } })(),
              isCancelled: () => Boolean(job.cancelled),
              onProgress: (info) => {
                if (job.cancelled) return
                job.pct = Math.max(job.pct || 0, Number(info.pct) || 0)
                job.note = String(info.note || job.note)
                job.updatedAt = new Date().toISOString()
                if (info.step) markStep(info.step)
              },
            })
            if (job.cancelled || job.status === 'cancelled') {
              const running = job.steps.find((step) => step.state === 'running')
              if (running) { running.state = 'cancelled'; running.note = '已终止' }
              job.status = 'cancelled'
              job.note = '已终止'
              job.data = result
              return
            }
            job.steps = job.steps.map((step) => ({ ...step, state: step.state === 'pending' || step.state === 'running' ? 'done' : step.state }))
            job.status = 'done'
            job.pct = 100
            job.note = result.note || ('已删除 ' + name)
            job.data = result
          } catch (error) {
            const message = String((error && error.message) || error)
            const cancelled = Boolean(job.cancelled) || /已取消/u.test(message)
            const running = job.steps.find((step) => step.state === 'running')
            if (running) {
              running.state = cancelled ? 'cancelled' : 'failed'
              running.note = message.slice(0, 200)
            }
            job.status = cancelled ? 'cancelled' : 'failed'
            job.error = message
            job.note = cancelled ? '已取消' : message.slice(0, 160)
          } finally {
            job.finishedAt = new Date().toISOString()
            job.updatedAt = job.finishedAt
          }
        })
      })()
    })

    // —— 行首图标：只从已装插件的包里读，不联网 ——
    route(API_PREFIX + '/plugins/icon', (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false, error: '只支持 GET' }); return }
      let name = ''
      try {
        const url = new URL(String(req.url || '/'), 'http://dsh.local')
        name = String(url.searchParams.get('name') || '').trim()
      } catch { name = '' }
      if (!isValidPluginName(name)) { json(res, 400, { ok: false, error: '插件名不合法' }); return }
      try {
        const icon = pluginIcon(profileDir(), name)
        json(res, 200, { ok: true, name: icon.name, mime: icon.mime, file: icon.file, size: icon.size, dataUrl: 'data:' + icon.mime + ';base64,' + icon.base64 })
      } catch (error) {
        json(res, 404, { ok: false, name, error: String((error && error.message) || error) })
      }
    })

    // —— 一键更新（写任务，kind='update'） ——
    route(API_PREFIX + '/plugins/update-all', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '批量更新')) return
      const dir = profileDir()
      let items = []
      try {
        items = applyUpdateCheckOverlay(listManaged(dir, config, { hostBundles: await hostBundles() }), lastUpdateCheck).items
      } catch (error) {
        json(res, 500, { ok: false, error: String((error && error.message) || error) })
        return
      }
      const wanted = Array.isArray(body.names) ? body.names.map((name) => String(name || '').trim()).filter(Boolean) : []
      let targets = wanted.length ? [] : updatableItems(items)
      if (wanted.length) {
        for (const item of items) {
          if (!wanted.includes(item.name)) continue
          if (!item.hasUpdate || item.installSpec || item.isDirect === false) continue
          targets.push(item)
        }
        for (const item of items) {
          if (!wanted.includes(item.name)) continue
          if (targets.some((row) => row.name === item.name)) continue
          const kind = String(item.installKind || '')
          if (kind !== 'git' && kind !== 'archive' && kind !== 'url') continue
          if (item.isDirect === false) continue
          targets.push({ ...item, latest: '', spec: item.installSpec })
        }
      }
      if (!targets.length) {
        json(res, 400, {
          ok: false,
          error: '没有可更新的插件',
          hint: wanted.length ? '选中的插件没有可更新的版本，或按路径装的不走市场更新。' : '停用的插件、按路径装的插件默认不参与批量更新；可在行尾单独点「更新」。',
        })
        return
      }
      const job = createJob('update', '一键更新 ' + targets.length + ' 个插件', { lane: 'install' })
      if (testModeOn(config)) {
        const picked = new Set(targets.map((item) => item.name))
        const skipped = items.filter((item) => item.hasUpdate && !picked.has(item.name)).map((item) => item.name)
        playTestJob(job, testStepsFor('update'), {
          action: '更新',
          cancelled: () => Boolean(job.cancelled),
          data: { updated: targets.map((item) => ({ name: item.name, from: item.version, to: item.latest })), failed: [], skipped },
        })
        json(res, 200, { ok: true, job: publicJob(job), names: targets.map((item) => item.name), test: true })
        return
      }
      job.steps = targets.map((item) => ({ key: item.name, label: item.name + (item.latest ? ' → ' + item.latest : ''), state: 'pending', note: '' }))
      job.note = '准备更新 ' + targets.length + ' 个插件'
      const targetNames = new Set(targets.map((item) => item.name))
      job.data = { names: targets.map((item) => item.name), skipped: items.filter((item) => item.hasUpdate && !targetNames.has(item.name)).map((item) => item.name) }
      json(res, 200, { ok: true, job: publicJob(job), names: targets.map((item) => item.name) })
      ;(async () => {
        await runInInstallLane(job, async () => {
          let current = ''
          try {
            const result = await updatePlugins({
              profileDir: dir,
              profile: profileName(config),
              config,
              manager: (() => { try { return ctx.get('pluginManager') } catch { return undefined } })(),
              targets: targets.map((item) => ({ name: item.name, latest: item.latest, latestVersion: item.latestVersion, spec: item.spec || (item.installSpec && item.installSpec) || '' })),
              isCancelled: () => Boolean(job.cancelled),
              onProgress: (info) => {
                if (job.cancelled) return
                job.pct = Math.max(job.pct || 0, Number(info.pct) || 0)
                job.note = String(info.note || job.note)
                job.updatedAt = new Date().toISOString()
                if (info.step && info.step !== current) {
                  const at = job.steps.findIndex((step) => step.key === info.step)
                  if (at >= 0) {
                    job.steps.forEach((step, index) => {
                      if (index < at && step.state !== 'done' && step.state !== 'failed') step.state = 'done'
                    })
                    const row = job.steps[at]
                    if (row.state === 'pending') row.state = 'running'
                  }
                  current = info.step
                }
              },
            })
            const failedNames = new Set((result.results || []).filter((row) => !row.ok).map((row) => row.name))
            job.steps = job.steps.map((step) => (
              failedNames.has(step.key)
                ? { ...step, state: 'failed', note: ((result.results || []).find((row) => row.name === step.key) || {}).error || '' }
                : { ...step, state: 'done' }
            ))
            if (job.cancelled || job.status === 'cancelled') {
              const running = job.steps.find((step) => step.state === 'running')
              if (running) { running.state = 'cancelled'; running.note = '已终止' }
              job.status = 'cancelled'
              job.note = '已终止（后面的插件没再更新）'
              job.error = job.error || '已终止'
              job.data = { ...result, cancelled: true }
              return
            }
            job.status = 'done'
            job.pct = 100
            job.note = result.failed
              ? '更新完成：' + result.updated + ' 个装上、' + result.failed + ' 个失败' + (result.unverified ? '、' + result.unverified + ' 个版本没变' : '')
              : result.unverified
                ? '更新完成：' + result.updated + ' 个装上，其中 ' + result.unverified + ' 个版本没变（仍在可更新里）'
                : '全部更新完成（' + result.updated + ' 个，版本都核对过）'
            job.data = {
              ...result,
              skipped: (job.data && job.data.skipped) || [],
              verifiedNames: (result.results || []).filter((row) => row.ok && row.verified).map((row) => row.name),
              unverifiedNames: (result.results || []).filter((row) => row.ok && row.verified === false).map((row) => row.name),
            }
          } catch (error) {
            const message = String((error && error.message) || error)
            const running = job.steps.find((step) => step.state === 'running')
            const cancelled = Boolean(job.cancelled) || (error && error.name === 'JobCancelled')
            if (running) { running.state = cancelled ? 'cancelled' : 'failed'; running.note = cancelled ? '已终止' : message.slice(0, 200) }
            job.status = cancelled ? 'cancelled' : 'failed'
            job.error = message
            job.note = cancelled ? '已终止' : message.slice(0, 160)
          } finally {
            job.finishedAt = new Date().toISOString()
            job.updatedAt = job.finishedAt
          }
        })
      })()
    })

    route(API_PREFIX + '/plugins/reinstall', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      if (blockedByAgents(res, body, '重装')) return
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!isValidPluginName(name)) { json(res, 400, { ok: false, error: '插件名不合法' }); return }
      const wanted = typeof body.version === 'string' ? body.version.trim() : ''
      if (wanted && !isValidVersion(wanted)) { json(res, 400, { ok: false, error: '版本号要给完整 semver（例如 1.2.3）' }); return }
      const keepConfig = body.keepConfig !== false
      const dir = profileDir()
      let current = null
      try {
        current = listManaged(dir, config, { hostBundles: await hostBundles() }).items.find((item) => item.name === name) || null
      } catch { current = null }
      if (!current) { json(res, 404, { ok: false, error: '本机没有这个插件：' + name }); return }
      const target = wanted || resolveReinstallVersion(current)
      const job = createJob('reinstall', '重装 ' + name + (target ? '@' + target : ''))
      const plan = [
        ['read', '读取当前状态'],
        ['config', keepConfig ? '保留本机配置' : '清掉本机配置'],
        ['remove', '卸载旧版本'],
        ['install', '安装' + (target ? ' ' + target : ' 最新版')],
        ['restore', '恢复启用状态'],
        ['done', '收尾'],
      ]
      job.steps = plan.map(([key, label]) => ({ key, label, state: 'pending', note: '' }))
      job.note = '准备重装 ' + name
      const markStep = (key) => {
        const at = job.steps.findIndex((step) => step.key === key)
        if (at < 0) return
        job.steps.forEach((step, index) => {
          if (index < at && step.state !== 'done') step.state = 'done'
          if (index === at && step.state === 'pending') step.state = 'running'
        })
      }
      if (testModeOn(config)) {
        playTestJob(job, testStepsFor('reinstall'), { action: '重装', cancelled: () => Boolean(job.cancelled), data: { name, target, keepConfig } })
        json(res, 200, { ok: true, job: publicJob(job), target, test: true })
        return
      }
      json(res, 200, { ok: true, job: publicJob(job), target })
      ;(async () => {
        await runInInstallLane(job, async () => {
          try {
            const result = await reinstallPlugin({
              profileDir: dir,
              profile: profileName(config),
              name,
              version: target || undefined,
              keepConfig,
              config,
              manager: (() => { try { return ctx.get('pluginManager') } catch { return undefined } })(),
              isCancelled: () => Boolean(job.cancelled),
              onProgress: (info) => {
                if (job.cancelled) return
                job.pct = Math.max(job.pct || 0, Number(info.pct) || 0)
                job.note = String(info.note || job.note)
                job.updatedAt = new Date().toISOString()
                if (info.step) markStep(info.step)
              },
            })
            if (job.cancelled || job.status === 'cancelled') {
              const running = job.steps.find((step) => step.state === 'running')
              if (running) { running.state = 'cancelled'; running.note = '已终止' }
              job.status = 'cancelled'
              job.note = result && result.toVersion
                ? '已终止；插件已装回 ' + name + ' → ' + result.toVersion
                : '已终止'
              job.data = result
              return
            }
            job.steps = job.steps.map((step) => ({ ...step, state: step.state === 'pending' || step.state === 'running' ? 'done' : step.state }))
            job.status = 'done'
            job.pct = 100
            job.note = result.verified === false
              ? '装回来了，但版本没变：' + name + ' 仍是 ' + (result.toVersion || '未知') + '（可能被 lockfile 或缓存挡住）'
              : '已重装 ' + name + (result.toVersion ? ' → ' + result.toVersion : '')
            job.data = result
          } catch (error) {
            const message = String((error && error.message) || error)
            const cancelled = Boolean(job.cancelled) || /已取消/u.test(message)
            const running = job.steps.find((step) => step.state === 'running')
            if (running) {
              running.state = cancelled ? 'cancelled' : 'failed'
              running.note = message.slice(0, 200)
            }
            job.status = cancelled ? 'cancelled' : 'failed'
            job.error = message
            job.note = cancelled ? '已取消' : message.slice(0, 160)
          } finally {
            job.finishedAt = new Date().toISOString()
            job.updatedAt = job.finishedAt
          }
        })
      })()
    })

    // —— 任务队列路由：ack（保留线协议；插件管理没有风险暂停任务）/ dismiss / clear / cancel / GET ——
    route(API_PREFIX + '/jobs/ack', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const job = jobs.get(String((body && body.id) || ''))
      if (!job) { json(res, 404, { ok: false, error: '没有这个任务（可能已完成并过期）' }); return }
      if (!job.risk) { json(res, 400, { ok: false, error: '这个任务没有风险项，不需要确认' }); return }
      if (job.risk.needsAck !== true) { json(res, 400, { ok: false, error: '这些风险不在插件市场目录里，没法确认继续' }); return }
      if (job.status === 'running') { json(res, 409, { ok: false, error: '任务还在跑，等它到风险点再说' }); return }
      if (job.status !== 'paused') { json(res, 400, { ok: false, error: '这个任务已经收尾了，不能再确认' }); return }
      json(res, 400, { ok: false, error: '插件管理没有待确认的风险任务' })
    })

    route(API_PREFIX + '/jobs/dismiss', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const id = String((body && body.id) || '')
      const job = jobs.get(id)
      if (!job) { json(res, 404, { ok: false, error: '没有这个任务（可能已经删了）' }); return }
      if (job.status === 'running') { json(res, 400, { ok: false, error: '还在跑，先终止再删' }); return }
      jobs.delete(id)
      json(res, 200, { ok: true, removed: id })
    })

    route(API_PREFIX + '/jobs/clear', async (req, res) => {
      if (!needPost(req, res)) return
      const removed = []
      const now = Date.now()
      for (const [id, job] of [...jobs.entries()]) {
        if (job.status === 'paused') continue
        if (job.status === 'running') {
          reapStuck(job, now)
          if (job.status === 'running') continue
        }
        jobs.delete(id)
        removed.push(id)
      }
      pruneJobs()
      json(res, 200, { ok: true, removed, jobs: [...jobs.values()].map(publicJob) })
    })

    route(API_PREFIX + '/jobs/cancel', async (req, res) => {
      if (!needPost(req, res)) return
      const body = await readJsonBody(req)
      const job = jobs.get(String((body && body.id) || ''))
      if (!job) { json(res, 404, { ok: false, error: '没有这个任务（可能已完成并过期）' }); return }
      if (job.status !== 'running') {
        if (job.status === 'paused') {
          job.checkpoint = null
          job.status = 'cancelled'
          job.note = '已停止（未生成文件，本地没有残留）'
          job.finishedAt = job.finishedAt || new Date().toISOString()
          json(res, 200, { ok: true, job: publicJob(job) })
          return
        }
        json(res, 200, { ok: true, already: true, job: publicJob(job) })
        return
      }
      job.cancelled = true
      cancelQueuedInstall(job)
      if (typeof job.onCancel === 'function') {
        try { job.onCancel() } catch {}
      }
      // 只读的检查更新任务：随时可以立刻停，不等网络回来（仅 update-check 走这个分支）
      if (job.kind === UPDATE_CHECK_KIND && job.data === null) {
        job.status = 'cancelled'
        job.pct = 100
        job.note = '已终止（没改任何插件）'
        job.finishedAt = new Date().toISOString()
        json(res, 200, { ok: true, job: publicJob(job), stopped: true })
        return
      }
      job.status = 'cancelled'
      job.pct = 100
      job.note = '已终止'
      job.error = job.error || '已终止'
      job.finishedAt = new Date().toISOString()
      job.updatedAt = job.finishedAt
      json(res, 200, { ok: true, job: publicJob(job) })
    })

    route(API_PREFIX + '/jobs', (req, res) => {
      if (req.method !== 'GET') { json(res, 405, { ok: false, error: '只支持 GET' }); return }
      pruneJobs()
      json(res, 200, { ok: true, jobs: [...jobs.values()].map(publicJob) })
    })

    // 启动后自动查一次更新（8 秒后、不阻塞启动）；测试可用 DSH_PLUGIN_MANAGER_NO_AUTOCHECK=1 关闭
    let startupTimer = null
    const scheduleStartupCheck = () => {
      if (process.env.DSH_PLUGIN_MANAGER_NO_AUTOCHECK === '1') return
      if (config.enabled === false || testModeOn(config) || autoSyncDone.updates) return
      autoSyncDone.updates = true
      startupTimer = setTimeout(() => {
        startupTimer = null
        try {
          if (config.enabled === false || testModeOn(config)) return
          startUpdateCheck({ auto: true })
        } catch (error) {
          appendLog('startup update check failed: ' + String((error && error.message) || error))
        }
      }, 8000)
      if (startupTimer && typeof startupTimer.unref === 'function') startupTimer.unref()
    }
    scheduleStartupCheck()

    log('routes ready')
    ctx.effect(() => {
      return () => {
        if (startupTimer) { clearTimeout(startupTimer); startupTimer = null }
        for (const dispose of disposers) { try { dispose() } catch {} }
      }
    }, 'dsh-plugin-manager:routes')
  },
}
