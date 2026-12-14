import { expect, it, vi } from 'vitest'
import { ReaderLayoutGeneration } from '@/reader/layoutGeneration'

it('waits for fonts and geometry and ignores an older font load finishing late', async () => {
  const layout = new ReaderLayoutGeneration()
  let release!: () => void
  const fonts = new Promise<void>((resolve) => {
    release = resolve
  })
  const old = layout.begin('paginated')
  const staleMeasure = vi.fn()
  const first = layout.finish(old, fonts, staleMeasure)
  expect(layout.completed).toBe(0)
  const current = layout.begin('scrolled')
  const measure = vi.fn(() => {
    expect(layout.completed).toBe(0)
  })
  await layout.finish(current, Promise.resolve(), measure)
  expect(measure).toHaveBeenCalledOnce()
  expect(layout.completed).toBe(current)
  release()
  await first
  expect(staleMeasure).not.toHaveBeenCalled()
  expect(layout.completed).toBe(current)
  expect(layout.key).toBe('scrolled')
})

it('reports failed geometry without publishing completion and permits the next request', async () => {
  const layout = new ReaderLayoutGeneration()
  const generation = layout.begin('two columns')
  await layout.finish(generation, Promise.resolve(), () => {
    throw Error('geometry unavailable')
  })
  expect(layout.error).toContain('geometry unavailable')
  expect(layout.completed).toBe(0)
  const next = layout.begin('one column')
  await layout.finish(next, Promise.resolve(), () => {})
  expect(layout.completed).toBe(next)
  expect(layout.error).toBeNull()
})
