/**
 * @file lib/host-peer.mjs
 * @role 宿主自带的 peer 依赖判定（从旧 plugin-graph.mjs 单函数抽出，不引入插件树/市场代码）
 */
export function hostOwnedPeer(name) {
  const text = String(name || '')
  return text.startsWith('@deepseek-ai/') || text === 'dsh' || text.startsWith('@dsh/') || text === 'react' || text === 'react-dom'
}
