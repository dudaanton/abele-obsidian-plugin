import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useSettingsSave } from '@/composables/useSettingsSave'
import { beforeHidden, debounceSave } from '@/helpers/beforeHidden'
import { AbeleConfig } from '@/services/AbeleConfig'

vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  debounce: (await import('../helpers/deferredDebounce')).deferredDebounce,
}))

const hide = (state = 'hidden') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state as DocumentVisibilityState)
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('writes what is waiting once, with its latest value, when the app is hidden', () => {
  const save = vi.fn()
  const later = debounceSave(save, 500, true)
  later('a')
  later('b')
  hide('visible')
  expect(save).not.toHaveBeenCalled()
  hide()
  expect(save.mock.calls).toEqual([['b']])
  vi.advanceTimersByTime(1000)
  hide()
  expect(save).toHaveBeenCalledOnce()
})

it('writes nothing on hiding once written or cancelled', () => {
  const save = vi.fn()
  const later = debounceSave(save, 500)
  later('a')
  vi.advanceTimersByTime(500)
  later('b')
  later.cancel()
  hide()
  expect(save.mock.calls).toEqual([['a']])
})

it('goes on with the others when one save fails', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const second = vi.fn()
  beforeHidden(() => {
    throw new Error('sample')
  })
  beforeHidden(second)
  hide()
  expect(second).toHaveBeenCalledOnce()
})

it('writes a settings screen that is still open when the app is hidden', () => {
  const config = AbeleConfig.getInstance()
  const write = vi.spyOn(config, 'saveSettings').mockResolvedValue(undefined)
  vi.spyOn(config, 'editSettings').mockImplementation((apply) => apply())
  const scope = effectScope()
  const { save } = scope.run(() =>
    useSettingsSave(
      () => {},
      () => {}
    )
  )!
  save()
  expect(write).not.toHaveBeenCalled()
  hide()
  expect(write).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1000)
  expect(write).toHaveBeenCalledOnce()
  scope.stop()
})
