/**
 * @file lib/plugin-lookup.mjs
 * @role 只读插件市场目录缓存，为 listManaged 补 title/description/category/version（不联网、不同步、不写缓存）
 * @exports catalogCandidates / readMarketIndex / lookupPlugins
 * @reads <state>/catalog/market.json（新家目录）；兼容回退只读旧 ~/.dsh/dsh-modpack/catalog/market.json
 * @writes 无
 */
import fs from 'node:fs'
import path from 'node:path'
import { dshHome, pathsFor } from './store.mjs'

/** 依次尝试的缓存路径：新家目录优先；旧整合包缓存只在本地已存在时只读回退。 */
export function catalogCandidates(config) {
  const out = [path.join(pathsFor(config || {}).home, 'catalog', 'market.json')]
  const newHome = pathsFor(config || {}).home
  const oldOverride = String(process.env.DSH_MODPACK_STATE_DIR || '').trim()
  if (oldOverride) {
    const dir = path.resolve(oldOverride)
    const file = path.join(dir, 'catalog', 'market.json')
    if (dir !== newHome && !out.includes(file)) out.push(file)
  }
  const legacy = path.join(dshHome(), 'dsh-modpack', 'catalog', 'market.json')
  if (!out.includes(legacy)) out.push(legacy)
  return out
}

const memory = { key: '', data: null }

/**
 * 读市场目录索引（旧 lib/market-catalog.mjs 的 readIndex 只读部分）。
 * 只看插件自己的新缓存目录，以及旧整合包可能留下的只读缓存；不要求旧插件在运行。
 * @returns {{builtAt:string,source:string,count:number,plugins:Array,file:string}|null}
 */
export function readMarketIndex(config) {
  for (const file of catalogCandidates(config)) {
    let stat = null
    try { stat = fs.statSync(file) } catch { continue }
    if (!stat || !stat.isFile()) continue
    const key = file + ':' + stat.mtimeMs + ':' + stat.size
    if (memory.key === key && memory.data) return memory.data
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!raw || !Array.isArray(raw.plugins)) continue
      const data = {
        builtAt: raw.builtAt || '',
        source: raw.source || '',
        count: raw.count || raw.plugins.length,
        plugins: raw.plugins,
        file,
      }
      memory.key = key
      memory.data = data
      return data
    } catch {
      // 缓存损坏时继续试下一个候选路径
    }
  }
  return null
}

/** 按名字取市场条目；返回字段与旧实现保持一致（title/description/category/version/homepage/repository）。 */
export function lookupPlugins(config, names) {
  const index = readMarketIndex(config)
  const out = {}
  if (!index || !Array.isArray(names)) return out
  const wanted = new Set(names)
  for (const plugin of index.plugins) {
    if (!plugin || !wanted.has(plugin.name) || out[plugin.name]) continue
    out[plugin.name] = {
      name: plugin.name,
      title: plugin.title,
      description: plugin.description,
      category: plugin.category,
      version: plugin.version,
      homepage: plugin.homepage,
      repository: plugin.repository,
    }
  }
  return out
}
