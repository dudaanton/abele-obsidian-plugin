// @vitest-environment node
import { expect, it } from 'vitest'
import {
  cleanNodeFixtureRegistry,
  nodeFixtureRegistryCleanup,
} from '../e2e/helpers/nodePathRegistry'

const app = {
  loadLocalStorage: (_key: string) => null,
  saveLocalStorage: (_key: string, _value: unknown) => {},
}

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
    registry: { list: () => nodes.nodes.value },
    remove(id: string) {
      this.nodes.value = this.nodes.value.filter((node) => node.id !== id)
    },
  }
  const run = new Function(
    'window',
    'app',
    `return ${nodeFixtureRegistryCleanup(['Sample node'], ['known'])}`
  )
  expect(run({ __abeleTest: { NodeService: { getInstance: () => nodes } } }, app)).toBe(
    'fixture registrations removed'
  )
  expect(nodes.nodes.value).toEqual([{ id: 'unrelated', label: 'Other node' }])
})

it('clears only known fixture labels and rejects an unknown registration', () => {
  const nodes = {
    nodes: {
      value: [
        { id: 'recovery', label: 'Sample recovery node' },
        { id: 'grant', label: 'Sample workstation' },
        { id: 'unrelated', label: 'Other node' },
      ],
    },
    registry: { list: () => nodes.nodes.value },
    remove(id: string) {
      this.nodes.value = this.nodes.value.filter((node) => node.id !== id)
    },
  }
  const run = new Function('window', 'app', `return ${cleanNodeFixtureRegistry()}`)
  expect(() => run({ __abeleTest: { NodeService: { getInstance: () => nodes } } }, app)).toThrow(
    'Use a clean node registry fixture: Other node'
  )
  expect(nodes.nodes.value).toEqual([{ id: 'unrelated', label: 'Other node' }])
})

it('cleans the stored registry when a fixture has hidden its displayed inventory', () => {
  const stored = [{ id: 'hidden', label: 'Sample node' }]
  const nodes = {
    nodes: { value: [] },
    registry: { list: () => stored },
    remove(id: string) {
      stored.splice(
        stored.findIndex((node) => node.id === id),
        1
      )
    },
  }
  const run = new Function('window', 'app', `return ${nodeFixtureRegistryCleanup(['Sample node'])}`)
  expect(run({ __abeleTest: { NodeService: { getInstance: () => nodes } } }, app)).toBe(
    'fixture registrations removed'
  )
  expect(stored).toEqual([])
})
