import { expect, it, vi } from 'vitest'
import {
  fixtureLabels,
  installNodeFixtureRegistrationGuard,
  nodeFixtureRegistrationGuard,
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

it('installs and removes the guard through self-contained browser scripts', async () => {
  const add = vi.fn(async (_label: string) => 'registered')
  const service = { add }
  const browser = {
    __abeleTest: { NodeService: { getInstance: () => service } },
  }
  const run = (script: string) => Function('window', `return ${script}`)(browser)

  run(nodeFixtureRegistrationGuard())
  await expect(service.add('Installed local node')).rejects.toThrow(
    'Node e2e refused a non-fixture registration'
  )
  expect(add).not.toHaveBeenCalled()
  run(removeNodeFixtureRegistrationGuard())
  await expect(service.add('Installed local node')).resolves.toBe('registered')
})
