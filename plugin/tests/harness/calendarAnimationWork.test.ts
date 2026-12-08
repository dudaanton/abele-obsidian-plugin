// @vitest-environment node
import { expect, it } from 'vitest'
import { measureAnimationWork } from '../helpers/calendarAnimationWork'

it('excludes frame admission delay while retaining slow synchronous rendering', () => {
  let time = 0
  const pending: FrameRequestCallback[] = []
  const view = { requestAnimationFrame: (fn: FrameRequestCallback) => pending.push(fn) }
  const original = view.requestAnimationFrame
  const work = measureAnimationWork(view, () => time)
  view.requestAnimationFrame(() => {
    time += 7
  })
  time += 2000 // Another pool renderer can delay admission for seconds.
  pending.shift()!(time)
  view.requestAnimationFrame(() => {
    time += 1200
  })
  time += 2000
  pending.shift()!(time)
  expect(work.stop()).toEqual({ frames: 2, maxMs: 1200 })
  expect(view.requestAnimationFrame).toBe(original)
})

it('restores frame scheduling even when the measured callback throws', () => {
  let pending: FrameRequestCallback = () => {}
  const view = {
    requestAnimationFrame: (fn: FrameRequestCallback) => {
      pending = fn
      return 1
    },
  }
  const original = view.requestAnimationFrame
  const work = measureAnimationWork(view, () => 0)
  view.requestAnimationFrame(() => {
    throw Error('Sample render failed')
  })
  expect(() => pending(0)).toThrow('Sample render failed')
  expect(work.stop().frames).toBe(1)
  expect(view.requestAnimationFrame).toBe(original)
})
