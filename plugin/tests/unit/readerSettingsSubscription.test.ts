import { effectScope, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { AbeleConfig } from '@/services/AbeleConfig'
import { followReaderSettings } from '@/reader/followSettings'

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
