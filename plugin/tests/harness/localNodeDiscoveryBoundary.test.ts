import { describe, expect, it, vi } from 'vitest'
import {
  beginLocalNodeDiscoveryIsolation,
  endLocalNodeDiscoveryIsolation,
} from '../e2e/helpers/localNodeDiscoveryBoundary'

describe('e2e local node discovery boundary', () => {
  it('uses the fixture state for an open sidebar and restores the original path', () => {
    const values = new Map<string, unknown>()
    const refresh = vi.fn()
    const app = {
      loadLocalStorage: (key: string) => values.get(key),
      saveLocalStorage: (key: string, value: unknown) => values.set(key, value),
      workspace: { getLeavesOfType: () => [{ view: { refreshLocalDiscovery: refresh } }] },
    }
    values.set('abele-node-local-state-dir', '/sample/original-state')

    const previous = beginLocalNodeDiscoveryIsolation(app, '/sample/fixture-state')
    expect(values.get('abele-node-local-state-dir')).toBe('/sample/fixture-state')
    expect(refresh).toHaveBeenCalledTimes(1)

    endLocalNodeDiscoveryIsolation(app, previous)
    expect(values.get('abele-node-local-state-dir')).toBe('/sample/original-state')
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('keeps an absent setting absent after the fixture', () => {
    const values = new Map<string, unknown>()
    const app = {
      loadLocalStorage: (key: string) => values.get(key),
      saveLocalStorage: (key: string, value: unknown) => values.set(key, value),
      workspace: { getLeavesOfType: () => [] },
    }
    const previous = beginLocalNodeDiscoveryIsolation(app, '/sample/fixture-state')
    endLocalNodeDiscoveryIsolation(app, previous)
    expect(values.get('abele-node-local-state-dir')).toBeUndefined()
  })

  it('can run the boundary functions as self-contained page scripts', () => {
    const values = new Map<string, unknown>()
    const app = {
      loadLocalStorage: (key: string) => values.get(key),
      saveLocalStorage: (key: string, value: unknown) => values.set(key, value),
      workspace: { getLeavesOfType: () => [] },
    }
    const begin = new Function(
      'app',
      `return (${beginLocalNodeDiscoveryIsolation.toString()})(app,'/sample/state')`
    )
    const end = new Function(
      'app',
      'previous',
      `(${endLocalNodeDiscoveryIsolation.toString()})(app,previous)`
    )
    const previous = begin(app)
    expect(values.get('abele-node-local-state-dir')).toBe('/sample/state')
    end(app, previous)
    expect(values.get('abele-node-local-state-dir')).toBeUndefined()
  })
})
