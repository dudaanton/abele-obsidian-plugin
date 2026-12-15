// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('waits for the Keep decision before closing settings and starting another exchange', async () => {
  const source = readFileSync('tests/e2e/syncSettings.e2e.test.ts', 'utf8')
  const script = /`([^`]*await press\([^`]*"Keep this device's"[^`]*)`/.exec(source)?.[1]
  expect(script).toBeDefined()
  let pending = true
  let clicked = false
  const evaluate = new Function(
    'openSyncTab',
    'icon',
    'connectionRow',
    'svc',
    'poll',
    'inWindows',
    'press',
    'closeSettings',
    'actionTimeoutMs',
    `return (async()=>{${script}})()`
  )
  await evaluate(
    async () => ({}),
    () => {},
    () => ({}),
    { rows: { value: [{ id: 'sample' }] } },
    async (ready: () => boolean) => {
      // The first observation after the click still sees an unfinished decision.
      if (ready()) return
      expect(clicked).toBe(true)
      pending = false
      expect(ready()).toBe(true)
    },
    () => (pending ? {} : null),
    async () => {
      clicked = true
    },
    async () => {
      expect(pending, 'Keep is still running').toBe(false)
    },
    90000
  )
  expect(clicked).toBe(true)
})
