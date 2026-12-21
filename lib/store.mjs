/**
 * @file lib/store.mjs
 * @role 独立插件管理的本地状态：路径、精简配置、原子写与日志
 * @exports dshHome / pluginHome / profileName / profileDir / DEFAULT_CONFIG / MIGRATED_CONFIG_KEYS / pathsFor / clampConfig / loadConfig / writeJsonAtomic / saveConfig / appendLog
 * @reads ~/.dsh/profiles、首次迁移时只读旧的 ~/.dsh/dsh-modpack/settings.json
 * @writes 只写 <state>/settings.json、plugin-manager.log（不写旧目录）
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

/** 新插件的独立状态目录。只有测试/排查时用 DSH_PLUGIN_MANAGER_STATE_DIR 覆盖。 */
export function pluginHome() {
  const override = String(process.env.DSH_PLUGIN_MANAGER_STATE_DIR || '').trim()
  if (override) return path.resolve(override)
  return path.join(dshHome(), 'dsh-plugin-manager')
}

/** 旧整合包的状态目录：仅用于首次只读迁移 settings，绝不写入。 */
function legacyPluginHome() {
  const override = String(process.env.DSH_MODPACK_STATE_DIR || '').trim()
  if (override) return path.resolve(override)
  return path.join(dshHome(), 'dsh-modpack')
}

export function profileName(config) {
  const fromEnv = process.env.DSH_PROFILE || process.env.DSH_PROFILE_NAME || ''
  const name = (config && config.profile) || fromEnv || 'desktop'
  return /^[A-Za-z0-9_-]{1,64}$/u.test(name) ? name : 'desktop'
}

export function profileDir(config) {
  return path.join(dshHome(), 'profiles', profileName(config))
}

/** 独立配置：只有 UI/显示位/任务/测试/网络这些插件管理自己用的键。 */
export const DEFAULT_CONFIG = {
  profile: '',
  registries: ['https://registry.npmjs.org', 'https://registry.npmmirror.com'],
  allowHosts: ['registry.npmjs.org', 'registry.npmmirror.com'],
  netTimeoutSeconds: 60,
  netRetries: 1,
  curlFallback: true,
  maxDownloadBytes: 256 * 1024 * 1024,
  maxMetadataBytes: 64,
  jobKeepSeconds: 0,
  testMode: false,
  showInSettings: true,
  showInSidebar: true,
  showInPluginsTab: false,
  uiStyle: 'new',
  themeId: 'forest',
  themePrimary: '',
  themeAccent: '',
  themeCard: '',
  customThemes: [],
}

/**
 * 首次没有 settings.json 时，从旧整合包设置迁移的键白名单：
 * 只带 UI/显示位/任务/测试/profile 相关项，不带旧整合包的打包、安装器、数据目录等业务字段，
 * 也不带 registries/allowHosts 等旧网络配置（独立插件使用自己的默认值）。
 */
export const MIGRATED_CONFIG_KEYS = [
  'profile', 'jobKeepSeconds', 'testMode',
  'showInSettings', 'showInSidebar', 'showInPluginsTab',
  'uiStyle', 'themeId', 'themePrimary', 'themeAccent', 'themeCard', 'customThemes',
]

export function pathsFor(config) {
  const home = pluginHome()
  return {
    home,
    settings: path.join(home, 'settings.json'),
    log: path.join(home, 'plugin-manager.log'),
    catalog: path.join(home, 'catalog'),
    profile: profileDir(config || {}),
  }
}

export function clampConfig(raw) {
  const cfg = { ...DEFAULT_CONFIG }
  if (!raw || typeof raw !== 'object') return cfg
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    const value = raw[key]
    if (value === undefined) continue
    const def = DEFAULT_CONFIG[key]
    if (Array.isArray(def)) {
      if (Array.isArray(value)) cfg[key] = value.filter((v) => typeof v === 'string').slice(0, 200)
    } else if (typeof def === 'boolean') {
      if (typeof value === 'boolean') cfg[key] = value
    } else if (typeof def === 'number') {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) cfg[key] = Math.floor(value)
    } else if (typeof value === 'string') {
      cfg[key] = value.slice(0, 512)
    }
  }
  // jobKeepSeconds 的 0 是合法值（测试、立刻清理都要用）
  const keepRaw = raw && typeof raw.jobKeepSeconds === 'number' ? raw.jobKeepSeconds : DEFAULT_CONFIG.jobKeepSeconds
  cfg.jobKeepSeconds = Math.min(3600, Math.max(0, Math.floor(Number(keepRaw) || 0)))
  cfg.testMode = raw.testMode === true
  // 主题/界面风格：默认 forest + new，只认白名单值
  const themeIds = ['forest', 'mist', 'dusk', 'native', 'custom']
  const themeWanted = String(cfg.themeId || '')
  cfg.themeId = themeIds.includes(themeWanted) || /^saved:[12]$/u.test(themeWanted) ? themeWanted : 'forest'
  cfg.themePrimary = /^#[0-9a-fA-F]{6}$/u.test(String(cfg.themePrimary || '')) ? String(cfg.themePrimary) : ''
  cfg.themeAccent = /^#[0-9a-fA-F]{6}$/u.test(String(cfg.themeAccent || '')) ? String(cfg.themeAccent) : ''
  cfg.themeCard = /^#[0-9a-fA-F]{6}$/u.test(String(cfg.themeCard || '')) ? String(cfg.themeCard) : ''
  cfg.customThemes = (Array.isArray(raw.customThemes) ? raw.customThemes : [])
    .filter((item) => item && /^#[0-9a-fA-F]{6}$/u.test(String(item.primary || '')))
    .slice(0, 2)
    .map((item) => ({
      primary: String(item.primary),
      accent: /^#[0-9a-fA-F]{6}$/u.test(String(item.accent || '')) ? String(item.accent) : String(item.primary),
      card: /^#[0-9a-fA-F]{6}$/u.test(String(item.card || '')) ? String(item.card) : '',
      label: typeof item.label === 'string' ? item.label.slice(0, 20) : '',
    }))
  cfg.uiStyle = String(cfg.uiStyle || '') === 'classic' ? 'classic' : 'new'
  // 网络参数只需覆盖 npm metadata 查询：保留边界但不开放无限大
  cfg.registries = (cfg.registries || []).map((v) => v.trim()).filter((v) => /^https?:\/\//u.test(v)).slice(0, 10)
  cfg.allowHosts = (cfg.allowHosts || []).map((v) => v.trim()).filter(Boolean).slice(0, 200)
  cfg.netTimeoutSeconds = Math.min(120, Math.max(5, Math.floor(Number(cfg.netTimeoutSeconds) || DEFAULT_CONFIG.netTimeoutSeconds)))
  cfg.netRetries = Math.min(5, Math.max(0, Math.floor(Number(cfg.netRetries) || 0)))
  cfg.curlFallback = cfg.curlFallback !== false
  const oneMb = 1024 * 1024
  cfg.maxDownloadBytes = Math.min(4096 * oneMb, Math.max(16 * oneMb, Math.floor(Number(cfg.maxDownloadBytes) || DEFAULT_CONFIG.maxDownloadBytes)))
  cfg.maxMetadataBytes = Math.min(512, Math.max(4, Math.floor(Number(cfg.maxMetadataBytes) || DEFAULT_CONFIG.maxMetadataBytes)))
  return cfg
}

/** 读旧 settings；文件不存在或不是对象返回 null。只读。 */
export function readLegacySettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(legacyPluginHome(), 'settings.json'), 'utf8'))
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
  } catch {
    return null
  }
}

export function loadConfig() {
  const file = pathsFor({}).settings
  let exists = false
  try { exists = fs.existsSync(file) } catch { exists = false }
  if (exists) {
    try { return clampConfig(JSON.parse(fs.readFileSync(file, 'utf8'))) } catch { return clampConfig(null) }
  }
  // 首次运行（新 settings 不存在）：只迁移白名单里的 UI/显示位/任务/测试/profile 键
  const legacy = readLegacySettings()
  if (!legacy) return clampConfig(null)
  const migrated = {}
  for (const key of MIGRATED_CONFIG_KEYS) {
    if (Object.prototype.hasOwnProperty.call(legacy, key)) migrated[key] = legacy[key]
  }
  const cfg = clampConfig(migrated)
  try { writeJsonAtomic(file, cfg) } catch { /* 写不了也不阻塞启动，配置仍在本进程生效 */ }
  return cfg
}

export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + randomBytes(4).toString('hex') + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  fs.renameSync(tmp, file)
}

export function saveConfig(config) {
  const cfg = clampConfig(config)
  writeJsonAtomic(pathsFor(cfg).settings, cfg)
  return cfg
}

export function appendLog(line) {
  try {
    fs.mkdirSync(pluginHome(), { recursive: true })
    fs.appendFileSync(pathsFor({}).log, new Date().toISOString() + ' ' + line + '\n')
  } catch {
    // 日志写不进去不该影响主流程
  }
}
