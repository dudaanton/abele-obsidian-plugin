// @vitest-environment node
import { expect, it } from 'vitest'
import { nodePathRegistryCleanup } from '../e2e/helpers/nodePathRegistry'

it('removes fixture registrations even when the caller did not receive their ids', () => {
  const nodes = {
    nodes: {
      value: [
        { id: 'local', label: 'Sample node' },
        { id: 'paired', label: 'Sample node' },
        { id: 'known', label: 'Other node' },
        { id: 'unrelated', label: 'Other node' },
      ],
    },
    remove(id: string) {
      this.nodes.value = this.nodes.value.filter((node) => node.id !== id)
    },
  }
  const run = new Function('window', `return ${nodePathRegistryCleanup(['known'])}`)
  expect(run({ __abeleTest: { NodeService: { getInstance: () => nodes } } })).toBe(
    'fixture registrations removed'
  )
  expect(nodes.nodes.value).toEqual([{ id: 'unrelated', label: 'Other node' }])
})
