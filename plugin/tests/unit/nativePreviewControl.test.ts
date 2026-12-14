import { afterEach, expect, it, vi } from 'vitest'
import { nativePreviewClose, phoneFocusProbe } from '../e2e/helpers/nativePreviewControl'

const controls = `    Button, {{4, 24}, {40, 40}}, label: 'Close'
    Button, {{300, 24}, {40, 40}}, label: 'Share'`

afterEach(() => {
  document.getElementById('abele-phone-boundary-focus')?.remove()
  document.body.style.removeProperty('--keyboard-height')
  vi.unstubAllGlobals()
})

it('uses the measured native preview close control, never a WebView Close action', () => {
  expect(nativePreviewClose('Application\n  Other\n' + controls)).toEqual(['tap', '24', '44'])
  expect(nativePreviewClose('Application\n  WebView\n' + controls)).toBeNull()
  expect(
    nativePreviewClose("Application\n  Button, {{4, 24}, {40, 40}}, label: 'Close'")
  ).toBeNull()
  expect(nativePreviewClose('Application\n' + controls + '\n' + controls)).toBeNull()
})

it('requires both native tap focus and a keyboard, then removes the disposable field', () => {
  vi.stubGlobal('visualViewport', { height: innerHeight })
  phoneFocusProbe('create')
  expect(phoneFocusProbe('check').ready).toBe(false)
  const field = document.getElementById('abele-phone-boundary-focus')!
  field.focus()
  expect(phoneFocusProbe('check').ready).toBe(false)
  document.body.style.setProperty('--keyboard-height', '280px')
  expect(phoneFocusProbe('check').ready).toBe(true)
  expect(phoneFocusProbe('remove').ready).toBe(false)
  expect(document.getElementById('abele-phone-boundary-focus')).toBeNull()
  document.body.style.setProperty('--keyboard-height', '0px')
  expect(phoneFocusProbe('remove').ready).toBe(true)
})
