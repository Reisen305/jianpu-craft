/**
 * jpfun 2.0 起，排版几何从可见节点（旧 `layout.objects`）迁到每轮新建的
 * `LayoutHost`（`layout.hosts` / `layout.hostOf(node)`），节点本体保持只读。
 *
 * 配词、和弦、小节网格与测试需要同时读 AST、时间（t/T）和最终盒子；这里把
 * host 与 node 合成旧视图，避免几十处调用点各拼一遍，也便于以后按需直接迁到 host。
 */
export function layoutNodes(compiled: any): any[] {
  const layout = compiled?.layout
  const hosts = layout?.hosts
  if (!Array.isArray(hosts)) return []
  return hosts.map((host: any) => {
    const node = host?.node ?? {}
    return {
      node,
      host,
      ast: node.ast,
      t: node.t,
      T: node.T,
      ports: host?.ports,
      box: host?.box,
      resolvedMidi: node.resolvedMidi,
      name: node.name,
      acc: node.acc,
      octave: node.octave,
      layoutLine: typeof layout.lineOf === "function" ? layout.lineOf(node) : undefined,
    }
  })
}