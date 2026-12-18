import { expect, it, vi } from 'vitest'
import { settleFixtureNavigation } from '../e2e/helpers/fixtureNavigation'

it('waits for click-initiated navigation after the card DOM appears, before opening another note', async () => {
  let finish!: () => void
  let active = 'initial'
  const prototype = {
    setViewState: vi.fn(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      active = 'card'
    }),
  }
  const original = prototype.setViewState
  let settled = false
  const injected = new Function(
    `return (${settleFixtureNavigation.toString()})`
  )() as typeof settleFixtureNavigation
  const navigation = injected(prototype, () => {
    // The UI event starts navigation without returning its promise.
    void prototype.setViewState()
  }).then(() => {
    settled = true
  })
  await Promise.resolve()
  await Promise.resolve()
  try {
    expect(settled).toBe(false)
  } finally {
    finish()
    await navigation
  }
  active = 'next note'
  await Promise.resolve()
  expect(active).toBe('next note')
  expect(prototype.setViewState).toBe(original)
  expect(original).toHaveBeenCalledOnce()
})

it('preserves a navigation failure and restores the method without replaying the click', async () => {
  const failure = new Error('Sample navigation failed')
  const prototype = { setViewState: vi.fn(() => Promise.reject(failure)) }
  const original = prototype.setViewState
  const action = vi.fn(() => {
    void prototype.setViewState()
  })
  await expect(settleFixtureNavigation(prototype, action)).rejects.toBe(failure)
  expect(action).toHaveBeenCalledOnce()
  expect(original).toHaveBeenCalledOnce()
  expect(prototype.setViewState).toBe(original)
})
