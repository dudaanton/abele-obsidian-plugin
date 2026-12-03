import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('isolates the empty panel inventory without removing existing registrations', async () => {
  const source = readFileSync('tests/e2e/folderNodeAccess.e2e.test.ts', 'utf8')
  const start = source.indexOf(
    "await chats.folders.setNodeScope('Sample node collection',[]);",
    source.indexOf("await shot('folder-disconnected')")
  )
  const end = source.indexOf("await shot('folder-empty');", start)
  const existing = { id: 'existing-node' }
  const registered = [existing]
  const nodes = {
    nodes: { value: registered },
    registry: { list: () => registered },
    remove: async (id: string) => {
      expect(id).toBe('fixture-node')
    },
  }
  const state: Record<string, unknown> = { registration: 'fixture-node' }
  const editor = () => ({
    textContent: nodes.nodes.value.length ? 'Nodes available' : 'No nodes connected here',
    querySelector: (selector: string) => (selector.includes('Refresh') ? { click() {} } : null),
  })
  const run = new Function(
    'chats',
    'nodes',
    'window',
    'editor',
    'until',
    `return (async()=>{${source.slice(start, end)}})()`
  )
  await run(
    { folders: { setNodeScope: async () => {} } },
    nodes,
    { __folderNodeReview: state },
    editor,
    async (check: () => boolean) => {
      expect(check()).toBeTruthy()
    }
  )
  expect(state.inventory).toEqual([existing])
  expect(nodes.nodes.value).toEqual([])
  const cleanupStart = source.indexOf('if(state?.inventory)')
  expect(cleanupStart).toBeGreaterThan(-1)
  const cleanupEnd = source.indexOf(';', cleanupStart) + 1
  expect(cleanupEnd).toBeGreaterThan(cleanupStart)
  new Function('nodes', 'state', source.slice(cleanupStart, cleanupEnd))(nodes, state)
  expect(nodes.nodes.value).toEqual([existing])
})
