import { describe, expect, it } from 'vitest'
import { waitFor } from '../e2e/helpers/wait'
import { newModal } from '../e2e/helpers/modalMotion'

describe('readiness', () => {
  it('throws with the last observed state instead of returning an expired result', async () => {
    let count = 0
    await expect(
      waitFor(
        () => ({ count: ++count }),
        (state) => state.count > 100,
        'drawer',
        5,
        1
      )
    ).rejects.toThrow(/drawer.*count/)
  })

  it('requires a modal created after the action', () => {
    const old = document.createElement('div')
    old.className = 'modal'
    document.body.append(old)
    expect(newModal([old], document)).toBeNull()
    const fresh = document.createElement('div')
    fresh.className = 'modal'
    document.body.append(fresh)
    expect(newModal([old], document)).toBe(fresh)
    document.body.replaceChildren()
  })
})
