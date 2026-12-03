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

it('keeps the registration guard when the service singleton is replaced', async () => {
  const add = vi.fn(async (_label: string) => 'registered')
  class Service {
    static current = new Service()
    static getInstance(): Service {
      return this.current
    }
    add(label: string): Promise<string> {
      return add(label)
    }
  }
  const browser = { __abeleTest: { NodeService: Service } }
  const run = (script: string) => Function('window', `return ${script}`)(browser)

  run(nodeFixtureRegistrationGuard({ nodeId: 'host-node', port: '4567' }))
  Service.current = new Service()
  expect(
    typeof (
      Service.getInstance().add as typeof Service.prototype.add & {
        __abeleAllowFixture?: (id: string, url: string) => void
      }
    ).__abeleAllowFixture
  ).toBe('function')
  await expect(Service.getInstance().add('Installed local node')).rejects.toThrow(
    'Node e2e refused a non-fixture registration'
  )
  expect(add).not.toHaveBeenCalled()
  run(removeNodeFixtureRegistrationGuard())
  await expect(Service.getInstance().add('Installed local node')).resolves.toBe('registered')

  // A window reload creates a new class, and the reload hook installs the guard again.
  class ReloadedService {
    static current = new ReloadedService()
    static getInstance(): ReloadedService {
      return this.current
    }
    add(label: string): Promise<string> {
      return add(label)
    }
  }
  browser.__abeleTest.NodeService = ReloadedService as unknown as typeof Service
  run(nodeFixtureRegistrationGuard({ nodeId: 'host-node', port: '4567' }))
  await expect(ReloadedService.getInstance().add('Installed local node')).rejects.toThrow(
    'Node e2e refused a non-fixture registration'
  )
  run(removeNodeFixtureRegistrationGuard())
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

it('binds a three-argument settings registration to its authorized runtime identity', async () => {
  const add = vi.fn(
    async (_label: string, _url: string, _token: string, expectedNodeId?: string) => {
      if (expectedNodeId !== 'fixture-node') throw Error('runtime identity was not checked')
      return 'registered'
    }
  )
  const service = { add }
  installNodeFixtureRegistrationGuard(service, fixtureLabels, { nodeId: 'host-node', port: '4567' })
  ;(
    service.add as typeof add & { __abeleAllowFixture: (id: string, url: string) => void }
  ).__abeleAllowFixture('fixture-node', 'http://127.0.0.1:4321')
  await expect(
    service.add('Sample acceptance node', 'http://127.0.0.1:4321', 'token')
  ).resolves.toBe('registered')
  expect(add).toHaveBeenCalledWith(
    'Sample acceptance node',
    'http://127.0.0.1:4321',
    'token',
    'fixture-node'
  )
  await expect(
    service.add('Sample acceptance node', 'http://127.0.0.1:4567', 'token')
  ).rejects.toThrow('Node e2e refused a non-fixture registration')
})
