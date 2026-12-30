import { effectScope, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { AbeleConfig } from '@/services/AbeleConfig'
import { followReaderSettings } from '@/reader/followSettings'
import { ReaderLayoutGeneration } from '@/reader/layoutGeneration'
import { deferred } from '../helpers/deferred'

it('keeps a published flow when the earlier font layout finishes last', async () => {
  const config = AbeleConfig.getInstance()
  config.reader = { flow: 'paginated' } as never
  const layout = new ReaderLayoutGeneration()
  const fonts = deferred<void>()
  const staleMeasure = vi.fn()
  const old = layout.finish(layout.begin('paginated'), fonts.promise, staleMeasure)
  let current: Promise<void> | undefined
  const stop = followReaderSettings(() => {
    current = layout.finish(layout.begin(config.reader.flow), Promise.resolve(), () => {})
  })
  try {
    config.editSettings(() => {
      config.reader = { ...config.reader, flow: 'scrolled' }
    })
    config.version.value++
    await nextTick()
    expect(current).toBeDefined()
    await current
    fonts.resolve()
    await old
    expect(staleMeasure).not.toHaveBeenCalled()
    expect(layout).toMatchObject({ requested: 2, completed: 2, key: 'scrolled', error: null })
  } finally {
    fonts.resolve()
    stop()
  }
})

it('retries an unapplied settings publication when the save notifies again', () => {
  const config = AbeleConfig.getInstance()
  config.reader = { flow: 'paginated' } as never
  let saved = () => {}
  const subscription = vi.spyOn(config, 'onSaved').mockImplementation((listener) => {
    saved = listener
    return () => {}
  })
  const changed = vi.fn().mockImplementationOnce(() => {
    throw Error('layout interrupted')
  })
  const stop = followReaderSettings(changed)
  try {
    config.reader = { ...config.reader, flow: 'scrolled' }
    expect(saved).toThrow('layout interrupted')
    saved()
    expect(changed).toHaveBeenCalledTimes(2)
  } finally {
    stop()
    subscription.mockRestore()
  }
})

it('applies published font changes without waiting for a settings save', async () => {
  const config = AbeleConfig.getInstance()
  config.reader = { flow: 'paginated', fontSize: 100 } as never
  const opener = effectScope()
  const changed = vi.fn()
  const stop = opener.run(() => followReaderSettings(changed))!
  opener.stop()
  try {
    config.reader = { ...config.reader, fontSize: 150 }
    config.version.value++
    await nextTick()
    expect(changed).toHaveBeenCalledOnce()
    config.version.value++
    await nextTick()
    expect(changed).toHaveBeenCalledOnce()
    stop()
    config.reader = { ...config.reader, fontSize: 100 }
    config.version.value++
    await nextTick()
    expect(changed).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
})

it('keeps a view subscribed after the opening screen is disposed, until the view closes', async () => {
  const config = AbeleConfig.getInstance()
  config.reader = { flow: 'paginated', fontSize: 100 } as never
  const listeners = new Set<() => void>()
  const saved = () => {
    for (const listener of listeners) listener()
  }
  const subscription = vi.spyOn(config, 'onSaved').mockImplementation((listener) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  })
  const opener = effectScope()
  const changed = vi.fn()
  const stop = opener.run(() => followReaderSettings(changed))!
  opener.stop()
  config.reader = { ...config.reader, flow: 'scrolled', fontSize: 120 }
  config.version.value++
  saved()
  await nextTick()
  expect(changed).toHaveBeenCalledOnce()
  config.version.value++
  saved()
  await nextTick()
  expect(changed).toHaveBeenCalledOnce()
  stop()
  config.reader = { ...config.reader, fontSize: 130 }
  config.version.value++
  saved()
  await nextTick()
  expect(changed).toHaveBeenCalledOnce()
  expect(listeners.size).toBe(0)
  subscription.mockRestore()
})
