/**
 * 后端冒烟测试（完全离线、只在系统临时目录里操作）：
 * - 用临时 DSH_HOME / DSH_PLUGIN_MANAGER_STATE_DIR / 旧状态目录，不接触真实 ~/.dsh 与真实 profile
 * - 用假的 ctx.webServer / agents / pluginManager 驱动注册的 handler
 * - 覆盖：配置与白名单迁移、owner 校验、settings/status、插件列表→旧目录缓存只读回退、
 *   依赖报告、检查更新任务 kind='update-check' 复用、测试模式写路由、真实启停（临时 profile）、图标、任务接口
 * 运行：<bundled node> --test test/backend.test.mjs
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-manager-test-'))
const HOME = path.join(tmp, 'home')
const STATE = path.join(tmp, 'state')
const LEGACY = path.join(tmp, 'legacy-state')
const PROFILE = path.join(HOME, 'profiles', 'desktop')
const FIXTURE = 'dsh-pm-fixture'

// 必须在 import 插件模块之前设置：store.mjs 在模块求值阶段不读 env，但 loadConfig 在 apply 时读
process.env.DSH_HOME = HOME
process.env.DSH_PLUGIN_MANAGER_STATE_DIR = STATE
process.env.DSH_PROFILE = 'desktop'
process.env.DSH_PLUGIN_MANAGER_NO_AUTOCHECK = '1'
process.env.DSH_PLUGIN_MANAGER_TEST_STEP_MS = '0'
process.env.DSH_MODPACK_STATE_DIR = LEGACY

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// —— 旧整合包状态（只读迁移来源）：settings + catalog/market.json ——
fs.mkdirSync(path.join(LEGACY, 'catalog'), { recursive: true })
const legacySettings = {
  profile: 'desktop',
  testMode: false,
  jobKeepSeconds: 30,
  showInSettings: true,
  showInSidebar: false,
  showInPluginsTab: false,
  uiStyle: 'classic',
  themeId: 'dusk',
  themePrimary: '#123456',
  themeAccent: '',
  themeCard: '',
  customThemes: [],
  // 以下都是旧整合包专有字段，不该被独立插件带进来
  packDir: 'D:/old-packs',
  includePayload: true,
  autoClearPack: true,
  showModpackMarket: true,
  catalogPageSize: 50,
  registries: ['https://evil.invalid'],
  allowHosts: ['evil.invalid'],
}
const legacySettingsText = JSON.stringify(legacySettings, null, 2)
fs.writeFileSync(path.join(LEGACY, 'settings.json'), legacySettingsText, 'utf8')
fs.writeFileSync(path.join(LEGACY, 'catalog', 'market.json'), JSON.stringify({
  builtAt: '2026-01-01T00:00:00.000Z',
  source: 'smoke-test-legacy',
  count: 1,
  plugins: [{
    name: FIXTURE, title: '测试插件', description: '来自旧目录缓存的描述', category: 'general',
    version: '2.0.0', homepage: '', repository: '',
  }],
}), 'utf8')
const legacyMarketText = fs.readFileSync(path.join(LEGACY, 'catalog', 'market.json'), 'utf8')

const { default: plugin, API_PREFIX } = await import(pathToFileURL(path.join(ROOT, 'index.js')).href)
const P = API_PREFIX

// —— 假宿主 ——
const routes = new Map()
const cleanups = []
const fake = { bundleDelay: 0, hostRows: [], calls: [], agentsRunning: false }
const fakeManager = {
  async listBundles() {
    if (fake.bundleDelay > 0) await delay(fake.bundleDelay)
    return fake.hostRows
  },
  async setBundleEnabled(name, enabled) {
    fake.calls.push(['setBundleEnabled', name, enabled])
    const row = fake.hostRows.find((item) => item && item.name === name)
    if (row) row.enabled = enabled
  },
  async removeBundle() { throw new Error('offline test: removeBundle must not be called') },
  async installBundle() { throw new Error('offline test: installBundle must not be called') },
  async updateBundle() { throw new Error('offline test: updateBundle must not be called') },
}
const fakeAgents = { list: () => (fake.agentsRunning ? [{ id: 'agent-smoke', status: 'running' }] : []) }
const ctx = {
  webServer: {
    register(def) {
      routes.set(def.path, def)
      return () => { if (routes.get(def.path) === def) routes.delete(def.path) }
    },
  },
  get(name) {
    if (name === 'pluginManager') return fakeManager
    if (name === 'agents') return fakeAgents
    return undefined
  },
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') cleanups.push(dispose)
    return dispose
  },
}

function makeResponse() {
  return {
    statusCode: null,
    headers: null,
    text: '',
    writeHead(code, headers) { this.statusCode = code; this.headers = headers },
    end(text = '') {
      this.text = String(text)
      this.body = this.text ? JSON.parse(this.text) : null
      this._done && this._done()
    },
  }
}

async function call(method, url, body, principal = { kind: 'owner' }) {
  const u = new URL(url, 'http://127.0.0.1')
  const def = routes.get(u.pathname)
  assert.ok(def, 'route should be registered: ' + u.pathname)
  const req = new EventEmitter()
  req.method = method
  req.url = u.pathname + u.search
  req.destroy = () => {}
  process.nextTick(() => {
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body), 'utf8'))
    req.emit('end')
  })
  const res = makeResponse()
  let done
  const finished = new Promise((resolve) => { done = resolve })
  res._done = done
  await def.handler(req, res, { principal })
  await Promise.race([finished, delay(3000)])
  return { status: res.statusCode, body: res.body }
}

const get = (url) => call('GET', url)
const post = (url, body, principal) => call('POST', url, body, principal)

async function waitJob(id, timeoutMs = 4000) {
  const started = Date.now()
  for (;;) {
    const res = await get(P + '/jobs')
    const job = res.body.jobs.find((item) => item.id === id)
    if (job && job.status !== 'running' && job.status !== 'paused') return job
    if (Date.now() - started > timeoutMs) throw new Error('job did not finish: ' + id + ' last=' + JSON.stringify(job))
    await delay(15)
  }
}

after(async () => {
  for (const dispose of cleanups) { try { dispose() } catch {} }
  await delay(30)
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
})

test('插件管理后端：独立状态、接口语义与临时 profile 写操作', async (t) => {
  plugin.apply(ctx)

  await t.test('注册 20 条路由，全部位于新前缀；没有旧前缀或打包/市场路由', () => {
    assert.equal(plugin.name, 'dsh-plugin-manager')
    assert.equal(API_PREFIX, '/dsh-plugin-manager/api')
    const paths = [...routes.keys()].sort()
    assert.equal(paths.length, 20, JSON.stringify(paths))
    assert.ok(paths.every((p) => p.startsWith(API_PREFIX + '/')), paths.join('\n'))
    assert.ok(!paths.some((p) => p.includes('dsh-modpack-kit')), '旧前缀不应出现')
    for (const forbidden of ['/pack', '/download', '/install', '/inspect', '/packs', '/upload', '/market', '/catalog', '/community', '/subplugins', '/save']) {
      assert.ok(!paths.some((p) => p.endsWith(forbidden) || p.includes(forbidden + '/')), '不应注册 ' + forbidden)
    }
    for (const need of ['/status', '/settings', '/versions', '/plugins', '/plugins/groups', '/plugins/dependencies', '/plugins/fix-dependencies', '/plugins/check-updates', '/plugins/toggle', '/plugins/reveal', '/plugins/reveal-root', '/plugins/remove', '/plugins/icon', '/plugins/update-all', '/plugins/reinstall', '/jobs/ack', '/jobs/dismiss', '/jobs/clear', '/jobs/cancel', '/jobs']) {
      assert.ok(routes.has(API_PREFIX + need), '缺路由 ' + need)
    }
  })

  await t.test('首次配置：只迁移白名单键，把旧值写进新状态目录，旧目录内容不变', () => {
    const saved = JSON.parse(fs.readFileSync(path.join(STATE, 'settings.json'), 'utf8'))
    assert.equal(saved.profile, 'desktop')
    assert.equal(saved.jobKeepSeconds, 30)
    assert.equal(saved.showInSidebar, false)
    assert.equal(saved.themeId, 'dusk')
    assert.equal(saved.themePrimary, '#123456')
    assert.equal(saved.uiStyle, 'classic')
    for (const gone of ['packDir', 'includePayload', 'autoClearPack', 'showModpackMarket', 'catalogPageSize']) {
      assert.equal(Object.prototype.hasOwnProperty.call(saved, gone), false, '旧整合包字段不应迁移: ' + gone)
    }
    assert.deepEqual(saved.registries, ['https://registry.npmjs.org', 'https://registry.npmmirror.com'])
    assert.deepEqual(saved.allowHosts, ['registry.npmjs.org', 'registry.npmmirror.com'])
    assert.equal(fs.readFileSync(path.join(LEGACY, 'settings.json'), 'utf8'), legacySettingsText)
    assert.equal(fs.readFileSync(path.join(LEGACY, 'catalog', 'market.json'), 'utf8'), legacyMarketText)
    assert.ok(fs.existsSync(path.join(STATE, 'settings.json')))
    assert.ok(!fs.existsSync(path.join(STATE, 'packs')))
    assert.ok(!fs.existsSync(path.join(STATE, 'catalog', 'market.json')), '检查更新不应写市场缓存/同步目录')
  })

  await t.test('/status：必要字段、主题/显示位与旧状态路径', async () => {
    const res = await get(P + '/status')
    assert.equal(res.status, 200)
    const s = res.body
    assert.equal(s.ok, true)
    assert.equal(s.pluginVersion, JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version)
    assert.equal(s.profile, 'desktop')
    assert.equal(s.paths.home, STATE)
    assert.equal(s.paths.profile, PROFILE)
    assert.equal(s.testMode, false)
    assert.equal(s.uiStyle, 'classic')
    assert.deepEqual(s.placements, { settings: true, sidebar: false, pluginsTab: false })
    assert.ok(Array.isArray(s.themePresets) && s.themePresets.length > 0)
    assert.equal(typeof s.agentGuardAvailable, 'boolean')
    assert.deepEqual(s.runningAgents, [])
    assert.equal(s.config.packDir, undefined)
    assert.equal(typeof s.version, 'string')
    assert.ok(Array.isArray(s.installed), 'status 返回已装插件列表供页头显示数量')
    assert.ok(s.theme && typeof s.theme === 'object')
    assert.ok(s.defaults && s.defaults.uiStyle === 'new')
  })

  await t.test('owner-only：非 owner 全部 403', async () => {
    const res = await get(P + '/status', undefined)
    assert.equal(res.status, 200)
    const denied = await call('GET', P + '/status', undefined, { kind: 'user' })
    assert.equal(denied.status, 403)
    assert.equal(denied.body.code, 'forbidden')
    const deniedPost = await post(P + '/settings', { patch: { testMode: true } }, { kind: 'guest' })
    assert.equal(deniedPost.status, 403)
  })

  await t.test('settings：三处显示至少留一处；未知字段不写入；主题/显示位生效并落新状态目录', async () => {
    const bad = await post(P + '/settings', { patch: { showInSettings: false, showInSidebar: false, showInPluginsTab: false } })
    assert.equal(bad.status, 400)
    assert.match(bad.body.error, /三处显示至少留一处/u)
    const good = await post(P + '/settings', { patch: {
      showInSettings: true, showInSidebar: true, showInPluginsTab: false,
      uiStyle: 'new', themeId: 'mist', themePrimary: '#112233', packDir: 'D:/nope', includePayload: true,
    } })
    assert.equal(good.status, 200)
    assert.equal(good.body.ok, true)
    assert.equal(good.body.config.uiStyle, 'new')
    assert.equal(good.body.config.themeId, 'mist')
    assert.equal(good.body.config.themePrimary, '#112233')
    assert.equal(good.body.config.packDir, undefined)
    assert.equal(good.body.config.includePayload, undefined)
    assert.equal(good.body.themed, true)
    assert.ok(Object.keys(good.body.theme.vars || {}).length > 0)
    assert.equal(typeof good.body.theme.vars['--dpm-primary'], 'string')
    assert.equal(typeof good.body.theme.vars['--dpm-on-primary'], 'string')
    assert.ok(Object.keys(good.body.theme.vars).every((key) => !key.startsWith('--mp-')), 'JSON vars 应全部是 --dpm-*')
    assert.ok(!JSON.stringify(good.body.theme).includes('--mp-'), '主题回包不应出现旧 --mp- 前缀')
    const saved = JSON.parse(fs.readFileSync(path.join(STATE, 'settings.json'), 'utf8'))
    assert.equal(saved.themeId, 'mist')
    assert.equal(saved.showInSidebar, true)
    assert.equal(saved.packDir, undefined)
    const s = (await get(P + '/status')).body
    assert.equal(s.uiStyle, 'new')
    assert.equal(s.placements.sidebar, true)
    assert.equal(s.theme.themed, true)
    assert.ok(Object.keys(s.theme.vars || {}).length > 0)
    assert.equal(typeof s.theme.vars['--dpm-primary'], 'string')
    assert.ok(Object.keys(s.theme.vars).every((key) => !key.startsWith('--mp-')), 'status 主题变量也应全部是 --dpm-*')
    assert.ok(!JSON.stringify(s.theme).includes('--mp-'), 'status 回包不应出现旧 --mp- 前缀')
  })

  await t.test('检查更新：独立只读、不等旧插件；kind=update-check，重复请求复用同一任务；不触碰旧状态', async () => {
    fake.bundleDelay = 150
    const first = await post(P + '/plugins/check-updates', {})
    assert.equal(first.status, 200)
    assert.equal(first.body.ok, true)
    assert.equal(first.body.accepted, true)
    assert.equal(first.body.reused, false)
    assert.equal(first.body.job.kind, 'update-check')
    const second = await post(P + '/plugins/check-updates', {})
    assert.equal(second.body.ok, true)
    assert.equal(second.body.reused, true)
    assert.equal(second.body.job.id, first.body.job.id)
    const job = await waitJob(first.body.job.id)
    assert.equal(job.status, 'done')
    assert.equal(job.kind, 'update-check')
    assert.deepEqual(job.data.updates, [])
    assert.ok(job.data.sources.includes('market-cache'))
    assert.equal(job.data.catalog.skipped, true)
    assert.equal(job.data.catalog.ok, true)
    assert.equal(typeof job.data.checkedAt, 'string')
    assert.ok(job.data.registry && typeof job.data.registry === 'object')
    await delay(170)
    // 结束后再点「检查更新」会新建同 kind 任务，不复用已完成任务
    const third = await post(P + '/plugins/check-updates', {})
    assert.equal(third.body.accepted, true)
    assert.equal(third.body.reused, false)
    assert.notEqual(third.body.job.id, first.body.job.id)
    await waitJob(third.body.job.id)
    // auto=true：本次启动只自动查一次
    fake.bundleDelay = 0
    const auto = await post(P + '/plugins/check-updates', { auto: true })
    if (auto.body.accepted) await waitJob(auto.body.job.id)
    const autoAgain = await post(P + '/plugins/check-updates', { auto: true })
    assert.equal(autoAgain.body.skipped, true)
    // 旧目录没有任何写入
    assert.equal(fs.readFileSync(path.join(LEGACY, 'settings.json'), 'utf8'), legacySettingsText)
    assert.equal(fs.readFileSync(path.join(LEGACY, 'catalog', 'market.json'), 'utf8'), legacyMarketText)
  })

  await t.test('任务接口：dismiss/clear/ack/cancel 的错误语义与清理', async () => {
    let res = await post(P + '/jobs/dismiss', { id: 'job_missing' })
    assert.equal(res.status, 404)
    res = await get(P + '/jobs')
    assert.ok(Array.isArray(res.body.jobs) && res.body.jobs.length > 0)
    const doneJob = res.body.jobs.find((j) => j.kind === 'update-check' && j.status === 'done')
    assert.ok(doneJob)
    const dismissed = await post(P + '/jobs/dismiss', { id: doneJob.id })
    assert.equal(dismissed.body.ok, true)
    assert.equal(dismissed.body.removed, doneJob.id)
    const missing = await post(P + '/jobs/cancel', { id: 'job_missing' })
    assert.equal(missing.status, 404)
    const ackMissing = await post(P + '/jobs/ack', { id: 'job_missing' })
    assert.equal(ackMissing.status, 404)
    const ackDone = await post(P + '/jobs/ack', { id: doneJob.id })
    assert.equal(ackDone.status, 404)
    const clear = await post(P + '/jobs/clear', {})
    assert.equal(clear.body.ok, true)
    assert.ok(Array.isArray(clear.body.jobs))
    assert.ok(clear.body.jobs.every((j) => j.status === 'running' || j.status === 'paused'))
  })

  await t.test('准备临时 profile fixture（只在临时 DSH_HOME 下）', () => {
    fs.mkdirSync(path.join(PROFILE, 'node_modules', FIXTURE, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(PROFILE, 'package.json'), JSON.stringify({
      name: 'dsh-profile-desktop', private: true,
      dependencies: { [FIXTURE]: '1.0.0' },
      // 留一个占位 bundle：原版 setPluginEnabled 只在 bundles 非空时才 ensureBundles 回来
      dsh: { profile: { bundles: [FIXTURE, 'dsh-pm-sibling'] } },
    }, null, 2), 'utf8')
    fs.writeFileSync(path.join(PROFILE, 'node_modules', FIXTURE, 'package.json'), JSON.stringify({
      name: FIXTURE, version: '1.0.0', description: '离线测试用插件',
      keywords: ['dsh-plugin'],
      dsh: { client: { platform: 'web' } },
      peerDependencies: { 'left-pad': '^1.3.0', '@deepseek-ai/dsh-base': '>=0.3.0' },
    }, null, 2), 'utf8')
    fs.writeFileSync(path.join(PROFILE, 'node_modules', FIXTURE, 'assets', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#123456"/></svg>', 'utf8')
  })

  await t.test('GET /plugins：读到临时插件与旧目录缓存标题；不改旧缓存', async () => {
    const res = await get(P + '/plugins')
    assert.equal(res.status, 200)
    assert.equal(res.body.ok, true)
    const statusAfterFixture = await get(P + '/status')
    assert.ok(statusAfterFixture.body.installed.some((item) => item.name === FIXTURE), 'status 直接安装清单包含临时插件')
    assert.ok(statusAfterFixture.body.installed.every((item) => item.isDirect), '已装计数不含子包与传递依赖')
    assert.equal(res.body.profile, 'desktop')
    const item = res.body.items.find((x) => x.name === FIXTURE)
    assert.ok(item, 'fixture should be listed: ' + JSON.stringify(res.body.items))
    assert.equal(item.version, '1.0.0')
    assert.equal(item.latestVersion, '2.0.0')
    assert.equal(item.hasUpdate, true)
    assert.equal(item.title, '测试插件')
    assert.equal(item.enabled, true)
    assert.equal(item.source, 'npm')
    assert.equal(res.body.counts.updatable, 1)
    assert.equal(item.health !== undefined, true)
    assert.equal(fs.readFileSync(path.join(LEGACY, 'catalog', 'market.json'), 'utf8'), legacyMarketText)
    assert.ok(!fs.existsSync(path.join(STATE, 'catalog', 'market.json')))
  })

  await t.test('分组管理：与插件市场同一份 state.json，增删改成员并保留其它键', async () => {
    const marketDir = path.join(PROFILE, '.dsh-market')
    try {
      fs.mkdirSync(marketDir, { recursive: true })
      fs.writeFileSync(path.join(marketDir, 'state.json'), JSON.stringify({
        disabled: ['keep-disabled'], installTimes: { demo: 1 }, extraKey: 'keep',
        groups: {}, groupOrder: [],
      }, null, 2), 'utf8')
      let res = await post(P + '/plugins/groups', { action: 'create', name: '测试组' })
      assert.equal(res.status, 200)
      assert.equal(res.body.ok, true)
      assert.deepEqual(res.body.groups, ['测试组'])
      res = await post(P + '/plugins/groups', { action: 'create', name: '测试组' })
      assert.equal(res.status, 400)
      assert.match(res.body.error, /分组已存在/u)
      res = await post(P + '/plugins/groups', { action: 'create', name: '坏/名字' })
      assert.equal(res.status, 400)
      assert.match(res.body.error, /分组名称无效/u)
      res = await post(P + '/plugins/groups', { action: 'set-members', name: '测试组', members: [FIXTURE, 'ghost', 'dsh-market', FIXTURE] })
      assert.equal(res.status, 200)
      assert.deepEqual(res.body.groupMembers['测试组'], [FIXTURE])
      assert.deepEqual(res.body.groupMissing['测试组'] || [], [], '保存成员时只保留本机已安装插件')
      assert.equal(res.body.items.find((item) => item.name === FIXTURE).group, '测试组')
      res = await post(P + '/plugins/groups', { action: 'rename', name: '测试组', newName: '改名组' })
      assert.equal(res.status, 200)
      assert.deepEqual(res.body.groups, ['改名组'])
      assert.deepEqual(res.body.groupMembers['改名组'], [FIXTURE])
      let state = JSON.parse(fs.readFileSync(path.join(marketDir, 'state.json'), 'utf8'))
      assert.deepEqual(state.disabled, ['keep-disabled'])
      assert.equal(state.installTimes.demo, 1)
      assert.equal(state.extraKey, 'keep')
      assert.deepEqual(state.groups['改名组'], [FIXTURE])
      assert.deepEqual(state.groupOrder, ['改名组'])
      res = await post(P + '/plugins/groups', { action: 'delete', name: '改名组' })
      assert.equal(res.status, 200)
      assert.deepEqual(res.body.groups, [])
      state = JSON.parse(fs.readFileSync(path.join(marketDir, 'state.json'), 'utf8'))
      assert.deepEqual(state.groups, {})
      res = await post(P + '/plugins/groups', { action: 'nope', name: 'x' })
      assert.equal(res.status, 400)
    } finally {
      fs.rmSync(marketDir, { recursive: true, force: true })
    }
  })

  await t.test('依赖报告：识别非宿主 peer 缺失；/versions 对非法包名返回 ok:false', async () => {
    const dep = await post(P + '/plugins/dependencies', { plugins: [FIXTURE] })
    assert.equal(dep.status, 200)
    assert.equal(dep.body.ok, true)
    assert.ok(dep.body.plugins && dep.body.plugins.some((p) => p.name === FIXTURE))
    const row = dep.body.plugins.find((p) => p.name === FIXTURE)
    assert.ok(row.problems.some((p) => p.peer === 'left-pad' && p.status === 'missing'))
    assert.ok(!row.problems.some((p) => p.peer === '@deepseek-ai/dsh-base'), '宿主提供的 peer 不应算缺失')
    assert.ok(dep.body.totals.missing >= 1)
    const versions = await post(P + '/versions', { name: 'bad name !!' })
    assert.equal(versions.status, 200)
    assert.equal(versions.body.ok, false)
  })

  await t.test('测试模式：所有写路由只走流程，不改临时 profile；guard agent 409 与确认继续', async () => {
    const on = await post(P + '/settings', { patch: { testMode: true } })
    assert.equal(on.body.config.testMode, true)
    const before = fs.readFileSync(path.join(PROFILE, 'package.json'), 'utf8')
    fake.agentsRunning = true
    const blocked = await post(P + '/plugins/fix-dependencies', { selections: [{ plugin: FIXTURE, peer: 'left-pad' }] })
    assert.equal(blocked.status, 409)
    assert.equal(blocked.body.agentsBusy, true)
    assert.deepEqual(blocked.body.runningAgents, ['agent-smoke'])
    assert.equal(blocked.body.ok, false)
    const fix = await post(P + '/plugins/fix-dependencies', { selections: [{ plugin: FIXTURE, peer: 'left-pad' }], confirmAgentsRunning: true })
    assert.equal(fix.status, 200)
    assert.equal(fix.body.ok, true)
    assert.equal(fix.body.test, true)
    assert.match(fix.body.summary, /测试模式/u)
    const tg = await post(P + '/plugins/toggle', { name: FIXTURE, enabled: false, confirmAgentsRunning: true })
    assert.equal(tg.body.ok, true)
    assert.equal(tg.body.test, true)
    assert.equal(tg.body.enabled, false)
    const rm = await post(P + '/plugins/remove', { name: FIXTURE, confirmAgentsRunning: true })
    assert.equal(rm.status, 200)
    assert.equal(rm.body.test, true)
    assert.equal(rm.body.job.kind, 'remove')
    assert.equal(rm.body.job.steps.length, 3, '测试模式步骤由 testStepsFor(remove) 给出')
    const re = await post(P + '/plugins/reinstall', { name: FIXTURE, confirmAgentsRunning: true })
    assert.equal(re.status, 200)
    assert.equal(re.body.test, true)
    assert.equal(re.body.job.kind, 'reinstall')
    assert.equal(re.body.target, '2.0.0')
    const up = await post(P + '/plugins/update-all', { names: [FIXTURE], confirmAgentsRunning: true })
    assert.equal(up.status, 200)
    assert.equal(up.body.test, true)
    assert.equal(up.body.job.kind, 'update')
    assert.deepEqual(up.body.names, [FIXTURE])
    assert.notEqual(up.body.job.id, rm.body.job.id)
    const selfDel = await post(P + '/plugins/remove', { name: 'dsh-plugin-manager', confirmAgentsRunning: true })
    assert.equal(selfDel.status, 400)
    assert.match(selfDel.body.error, /不能删除插件管理自己/u)
    const selfDelOld = await post(P + '/plugins/remove', { name: 'dsh-modpack-kit', confirmAgentsRunning: true })
    assert.equal(selfDelOld.status, 404)
    assert.equal(fs.readFileSync(path.join(PROFILE, 'package.json'), 'utf8'), before, '测试模式不改 profile')
    assert.equal(fs.existsSync(path.join(PROFILE, 'node_modules', FIXTURE, 'package.json')), true)
    assert.ok(!fs.existsSync(path.join(PROFILE, 'cordis.patch.yml')))
    await delay(40)
    const jobsRes = await get(P + '/jobs')
    for (const id of [rm.body.job.id, re.body.job.id, up.body.job.id]) {
      const job = jobsRes.body.jobs.find((j) => j.id === id)
      assert.ok(job && job.status === 'done', 'test job should finish: ' + id + ' ' + JSON.stringify(job))
      assert.equal(job.data.test, true)
    }
    // 取消一个正在跑的任务（测试模式把步骤拉长一点，确保 cancel 发生在 running 期）
    process.env.DSH_PLUGIN_MANAGER_TEST_STEP_MS = '25'
    const up2 = await post(P + '/plugins/update-all', { names: [FIXTURE], confirmAgentsRunning: true })
    assert.equal(up2.body.job.status, 'running')
    const cancel = await post(P + '/jobs/cancel', { id: up2.body.job.id })
    assert.equal(cancel.status, 200)
    assert.equal(cancel.body.ok, true)
    // 原版 /jobs/cancel 只有「检查更新还在等网络」的只读快速分支才带 stopped:true；
    // 普通任务（含测试模式的 update）收尾回包是 { ok, job }，这里保持原语义。
    assert.equal(cancel.body.stopped, undefined)
    assert.equal(cancel.body.job.status, 'cancelled')
    assert.equal(cancel.body.job.pct, 100)
    assert.match(cancel.body.job.note, /已终止/u)
    await delay(130)
    process.env.DSH_PLUGIN_MANAGER_TEST_STEP_MS = '0'
    const clear = await post(P + '/jobs/clear', {})
    assert.equal(clear.body.ok, true)
    assert.equal(clear.body.jobs.length, 0)
    fake.agentsRunning = false
    await post(P + '/settings', { patch: { testMode: false } })
  })

  await t.test('真实启停（仅临时 profile）：先宿主 setBundleEnabled，再写配置层/bundles；可再启用', async () => {
    fake.agentsRunning = false
    // 真实启停需要 profile 已有这个插件的配置条目（正常安装流程会写），补上再测
    fs.writeFileSync(path.join(PROFILE, 'cordis.patch.yml'), '- id: ' + FIXTURE + '\n  name: ' + FIXTURE + '\n', 'utf8')
    fake.hostRows = [{ name: FIXTURE, enabled: true }]
    fake.calls = []
    const off = await post(P + '/plugins/toggle', { name: FIXTURE, enabled: false })
    assert.equal(off.status, 200, JSON.stringify(off.body))
    assert.equal(off.body.ok, true)
    assert.equal(off.body.hostSynced, true)
    assert.equal(off.body.enabled, false)
    assert.equal(off.body.restartRequired, true)
    assert.equal(off.body.scope, 'patch')
    assert.deepEqual(fake.calls, [['setBundleEnabled', FIXTURE, false]])
    const pkgOff = JSON.parse(fs.readFileSync(path.join(PROFILE, 'package.json'), 'utf8'))
    assert.ok(!pkgOff.dsh.profile.bundles.includes(FIXTURE), '停用后应从 bundles 移除')
    const patchOff = fs.readFileSync(path.join(PROFILE, 'cordis.patch.yml'), 'utf8')
    assert.ok(patchOff.includes(FIXTURE) && /disabled:\s*true/u.test(patchOff), patchOff)
    let view = (await get(P + '/plugins')).body
    assert.equal(view.items.find((x) => x.name === FIXTURE).enabled, false)
    const on = await post(P + '/plugins/toggle', { name: FIXTURE, enabled: true })
    assert.equal(on.status, 200, JSON.stringify(on.body))
    assert.equal(on.body.ok, true)
    assert.equal(on.body.enabled, true)
    assert.equal(fake.calls.length, 2)
    const pkgOn = JSON.parse(fs.readFileSync(path.join(PROFILE, 'package.json'), 'utf8'))
    assert.ok(pkgOn.dsh.profile.bundles.includes(FIXTURE))
    view = (await get(P + '/plugins')).body
    assert.equal(view.items.find((x) => x.name === FIXTURE).enabled, true)
    // 启停写的是临时 profile，不是状态目录里的那个 profile
    assert.ok(!fs.existsSync(path.join(STATE, 'profiles')))
    assert.equal(fs.readFileSync(path.join(LEGACY, 'settings.json'), 'utf8'), legacySettingsText)
    assert.equal(fs.readFileSync(path.join(LEGACY, 'catalog', 'market.json'), 'utf8'), legacyMarketText)
  })

  await t.test('图标/错误语义：只读临时包内图标；缺插件、非法名、无效更新目标', async () => {
    const icon = await get(P + '/plugins/icon?name=' + encodeURIComponent(FIXTURE))
    assert.equal(icon.status, 200)
    assert.equal(icon.body.ok, true)
    assert.equal(icon.body.mime, 'image/svg+xml')
    assert.ok(icon.body.dataUrl.startsWith('data:image/svg+xml;base64,'))
    const badIcon = await get(P + '/plugins/icon?name=' + encodeURIComponent('../x'))
    assert.equal(badIcon.status, 400)
    const noIcon = await get(P + '/plugins/icon?name=dsh-not-installed')
    assert.equal(noIcon.status, 404)
    const missing = await post(P + '/plugins/toggle', { name: 'dsh-not-installed', enabled: false })
    assert.equal(missing.status, 400)
    assert.match(missing.body.error, /本机没有这个插件/u)
    const invalid = await post(P + '/plugins/toggle', { name: '../bad', enabled: false })
    assert.equal(invalid.status, 400)
    const emptyTargets = await post(P + '/plugins/update-all', { names: ['dsh-not-installed'] })
    assert.equal(emptyTargets.status, 400)
    assert.equal(emptyTargets.body.error, '没有可更新的插件')
    for (const route of ['/plugins/reveal', '/plugins/reveal-root']) {
      assert.ok(routes.has(P + route))
    }
    const ackDone = await post(P + '/jobs/ack', { id: 'job_missing' })
    assert.equal(ackDone.status, 404)
  })
})
