// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('waits for connection readiness before selecting the uncached performance target', async () => {
  const source = readFileSync('tests/e2e/nodePathPerformance.e2e.test.ts', 'utf8')
  const setup = source
    .split('\n')
    .find((line) => line.includes('const project=await connection.client.nodePath.register'))!
    .trim()
    .slice(1, -1)
    .replace('${prelude}', '')
    .replaceAll('${JSON.stringify(registration)}', '"sample-registration"')
    .replaceAll('${JSON.stringify(repo)}', '"/sample-repository"')
  let online = false
  const calls: string[] = []
  const model = {
    async refresh() {},
    select() {
      if (!online) throw new Error('Uncached target selected before connection readiness')
      calls.push('selected')
      return Promise.resolve()
    },
  }
  const service = {
    model: () => model,
    async ready() {
      await Promise.resolve()
      online = true
      calls.push('ready')
    },
  }
  const nodes = {
    connection: () => ({
      client: {
        nodePath: { register: async () => ({ project_id: 'sample-project' }) },
        repository: {
          worktrees: async () => ({ entries: [{ kind: 'root', worktree_id: 'sample-tree' }] }),
        },
      },
    }),
    nodes: { value: [{ id: 'sample-registration', expectedNodeId: 'sample-node' }] },
  }
  const run = new Function('api', 'nodes', 'window', `return ${setup}`)
  await run({ NodePathService: { getInstance: () => service } }, nodes, {})
  expect(calls).toEqual(['ready', 'selected'])
})
