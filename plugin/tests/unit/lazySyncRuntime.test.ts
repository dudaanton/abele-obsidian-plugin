import { expect, it, vi } from 'vitest'
import '@/sync/tokenEngines'

const evaluated = vi.hoisted(() => ({ runtime: false }))

vi.mock('@/sync/tokenEngineRuntime', async (original) => {
  evaluated.runtime = true
  return original()
})

it('does not evaluate the exchange runtime just to import connection controls', () => {
  expect(evaluated.runtime).toBe(false)
})
