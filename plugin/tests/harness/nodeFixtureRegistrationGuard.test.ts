import { expect, it, vi } from 'vitest'
import {
  cleanNodeFixtureRegistry,
  fixtureLabels,
  installNodeFixtureRegistrationGuard,
  nodeFixtureRegistrationGuard,
  nodeFixtureRegistryCleanup,
  removeNodeFixtureRegistrationGuard,
  uninstallNodeFixtureRegistrationGuard,
} from '../e2e/helpers/nodePathRegistry'

it('rejects a discovered non-fixture node before registration and permits fixture nodes', async () => {
  const add = vi.fn(async (_label: string, _url?: string) => 'registered')
  const service = { add }
  installNodeFixtureRegistrationGuard(service, fixtureLabels)

  await expect(service.add('Installed local node', 'http://127.0.0.1:4567')).rejects.toThrow(
    'Node e2e refused a non-fixture registration'
  )
  expect(add).not.toHaveBeenCalled()
  await expect(service.add('Sample node', 'http://127.0.0.1:4321')).resolves.toBe('registered')
  expect(add).toHaveBeenCalledOnce()

  installNodeFixtureRegistrationGuard(service, fixtureLabels)
  await expect(service.add('Another installed node', 'http://127.0.0.1:4567')).rejects.toThrow(
    'Node e2e refused a non-fixture registration'
  )
  expect(add).toHaveBeenCalledOnce()

  uninstallNodeFixtureRegistrationGuard(service)
  await expect(service.add('Installed local node', 'http://127.0.0.1:4567')).resolves.toBe(
    'registered'
  )
})

it('cleans a marked fixture by node identity and port while retaining an unrelated node', () => {
  const entries = [
    {
      id: 'fixture-registration',
      label: 'Discovered name',
      url: 'http://127.0.0.1:4321',
      expectedNodeId: 'fixture-node',
    },
    {
      id: 'other-registration',
      label: 'Discovered name',
      url: 'http://127.0.0.1:4567',
      expectedNodeId: 'other-node',
    },
  ]
  const nodes = {
    registry: { list: () => entries },
    remove: (id: string) => {
      const index = entries.findIndex((entry) => entry.id === id)
      if (index >= 0) entries.splice(index, 1)
    },
  }
  const browser = { __abeleTest: { NodeService: { getInstance: () => nodes } } }
  let marker: { nodeId: string; port: string } | null = {
    nodeId: 'fixture-node',
    port: '4321',
  }
  const app = {
    loadLocalStorage: () => marker,
    saveLocalStorage: (_key: string, value: typeof marker) => {
      marker = value
    },
  }
  const run = (script: string) => Function('window', 'app', `return ${script}`)(browser, app)

  expect(() => run(cleanNodeFixtureRegistry())).toThrow('Use a clean node registry fixture')
  expect(entries.map((entry) => entry.id)).toEqual(['other-registration'])
  expect(marker).toBeNull()

  entries.push({
    id: 'fixture-registration',
    label: 'Discovered name',
    url: 'http://127.0.0.1:4321',
    expectedNodeId: 'fixture-node',
  })
  marker = { nodeId: 'fixture-node', port: '4321' }
  run(nodeFixtureRegistryCleanup([]))
  expect(entries.map((entry) => entry.id)).toEqual(['other-registration'])
  expect(marker).toBeNull()
})

it('installs and removes the guard through self-contained browser scripts', async () => {
  const add = vi.fn(async (_label: string) => 'registered')
  const service = { add }
  const browser = {
    __abeleTest: { NodeService: { getInstance: () => service } },
  }
  const run = (script: string) => Function('window', `return ${script}`)(browser)

  run(nodeFixtureRegistrationGuard({ nodeId: 'host-node', port: '4567' }))
  await expect(service.add('Installed local node')).rejects.toThrow(
    'Node e2e refused a non-fixture registration'
  )
  expect(add).not.toHaveBeenCalled()
  run(removeNodeFixtureRegistrationGuard())
  await expect(service.add('Installed local node')).resolves.toBe('registered')
})

it('blocks the host identity and permits an exact local fixture regardless of its label', async () => {
  const add = vi.fn(
    async (_label: string, _url?: string, _token?: string, _nodeId?: string) => 'registered'
  )
  const service = { add }
  installNodeFixtureRegistrationGuard(service, fixtureLabels, {
    nodeId: 'host-node',
    port: '4567',
  })

  await expect(
    service.add('Sample node', 'http://127.0.0.1:4567', 'token', 'host-node')
  ).rejects.toThrow('Node e2e refused a non-fixture registration')
  await expect(
    service.add('Discovered name', 'http://127.0.0.1:4321', 'token', 'fixture-node')
  ).rejects.toThrow('Node e2e refused a non-fixture registration')
  expect(add).not.toHaveBeenCalled()
  ;(
    service.add as typeof service.add & { __abeleAllowFixture: (id: string, url: string) => void }
  ).__abeleAllowFixture('fixture-node', 'ws://127.0.0.1:4321/channel')
  await expect(
    service.add('Discovered name', 'http://127.0.0.1:4321', 'token', 'fixture-node')
  ).resolves.toBe('registered')
  await expect(
    service.add('Discovered name', 'http://127.0.0.1:4322', 'token', 'fixture-node')
  ).rejects.toThrow('Node e2e refused a non-fixture registration')
  expect(add).toHaveBeenCalledOnce()
})
