/** Collapse feedback cycles before computing the longest path through signal flow. */
export function rankSignalGraph(edges: ReadonlyArray<ReadonlySet<number>>): number[] {
  const visited = edges.map(() => -1)
  const low = edges.map(() => -1)
  const group = edges.map(() => -1)
  const stack: number[] = []
  const active = new Set<number>()
  let sequence = 0
  let groups = 0

  function visit(id: number): void {
    visited[id] = low[id] = sequence++
    stack.push(id)
    active.add(id)
    for (const to of edges[id]) {
      if (visited[to] === -1) {
        visit(to)
        low[id] = Math.min(low[id], low[to])
      } else if (active.has(to)) {
        low[id] = Math.min(low[id], visited[to])
      }
    }
    if (low[id] !== visited[id]) return
    for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
      group[member] = groups
      active.delete(member)
      if (member === id) break
    }
    groups++
  }

  for (const [id, at] of visited.entries()) {
    if (at === -1) visit(id)
  }

  const ranks = new Array<number>(groups).fill(0)
  const members: number[][] = Array.from({ length: groups }, (): number[] => [])
  for (const [id, component] of group.entries()) members[component].push(id)
  // Tarjan emits a component after everything reachable from it.
  for (let component = groups - 1; component >= 0; component--) {
    for (const id of members[component]) {
      for (const to of edges[id]) {
        if (group[to] !== component)
          ranks[group[to]] = Math.max(ranks[group[to]], ranks[component] + 1)
      }
    }
  }
  return group.map((id) => ranks[id])
}
