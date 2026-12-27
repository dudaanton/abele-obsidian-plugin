import { expect, it } from 'vitest'
import { settingsPopoutLifecycle } from '../e2e/helpers/settingsPopoutLifecycle'

it('allows a hidden old window but rejects it as the next opening', () => {
  const lifecycle = settingsPopoutLifecycle()
  const hidden = { id: 20, visible: false, destroyed: false }
  const closed = lifecycle.observe([hidden], false)
  expect(closed.closed).toBe(true)
  expect(
    lifecycle.fresh(lifecycle.observe([{ ...hidden, visible: true }], true), [20], 20)
  ).toBeNull()
  const opened = lifecycle.observe([hidden, { ...hidden, id: 21, visible: true }], true)
  expect(lifecycle.fresh(opened, [20], 21)).toBe(21)
  expect(opened.windows.map(({ id, order }) => [id, order])).toEqual([
    [20, 1],
    [21, 2],
  ])
})

it('rejects a visible leftover or a connected modal and records destroyed windows', () => {
  const lifecycle = settingsPopoutLifecycle()
  const visible = { id: 20, visible: true, destroyed: false }
  expect(lifecycle.observe([visible], false).closed).toBe(false)
  expect(lifecycle.observe([], true).closed).toBe(false)
  expect(lifecycle.observe([], false).windows).toEqual([
    { id: 20, visible: false, destroyed: true, order: 1 },
  ])
  const opened = lifecycle.observe([visible, { ...visible, id: 21 }], true)
  expect(lifecycle.fresh(opened, [20], 21)).toBeNull()
})
