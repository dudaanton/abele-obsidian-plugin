// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('waits for the Keep decision before closing settings and starting another exchange', async () => {
  const source = readFileSync('tests/e2e/syncSettings.e2e.test.ts', 'utf8')
  const script = /`([^`]*await press\([^`]*"Keep this device's"[^`]*)`/.exec(source)?.[1]
  expect(script).toBeDefined()
  let pending = true
  let clicked = false
  // The connection pane retains its review block after the decision. Busy state,
  // not removal of that snapshot, tells us when the action has finished.
  const block = { isConnected: true }
  const button = { disabled: false }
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
    'buttonIn',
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
      button.disabled = false
      expect(ready()).toBe(true)
    },
    () => block,
    async () => {
      clicked = true
      button.disabled = true
    },
    async () => {
      expect(pending, 'Keep is still running').toBe(false)
    },
    90000,
    () => button
  )
  expect(clicked).toBe(true)
})
