import { expect, it, vi } from 'vitest'
import { LEAF_HISTORY, type stepLeafHistory as Step } from '../e2e/helpers/leafHistory'

const step = new Function(`${LEAF_HISTORY}; return stepLeafHistory`)() as typeof Step

/** A leaf that, like the host's, drops a history step taken while it is working. */
function leaf() {
  const host = {
    working: true,
    shown: 'second',
    history: {
      backHistory: [] as string[],
      forwardHistory: [] as string[],
      back: vi.fn(async () => {
        if (!host.working) host.shown = host.history.backHistory.pop() ?? host.shown
      }),
      forward: vi.fn(async () => {
        if (!host.working) host.shown = host.history.forwardHistory.pop() ?? host.shown
      }),
    },
  }
  return host
}

it('goes back only after the leaf finished working and recorded the step', async () => {
  const host = leaf()
  const back = step(host, 'back')
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(host.history.back).not.toHaveBeenCalled()
  host.history.backHistory.push('first')
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(host.history.back).not.toHaveBeenCalled()
  host.working = false
  await back
  expect(host.shown).toBe('first')
  expect(host.history.back).toHaveBeenCalledOnce()
})

it('goes forward through its own steps', async () => {
  const host = leaf()
  host.working = false
  host.history.forwardHistory.push('third')
  await step(host, 'forward')
  expect(host.shown).toBe('third')
})

it('says why a step was impossible', async () => {
  const host = leaf()
  host.history.backHistory.push('first')
  await expect(step(host, 'back', 40)).rejects.toThrow(
    'The leaf could not go back: working=true, steps=1'
  )
  expect(host.history.back).not.toHaveBeenCalled()
})
