import { afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import TransferScanModal from '@/components/settings/transfer/TransferScanModal.vue'
import Button from '@/components/obsidian/Button.vue'
import { deferred } from '../helpers/deferred'
import { useVault } from '../helpers/testEnv'
import { AbeleConfig } from '@/services/AbeleConfig'

const openModal = () => {
  useVault([])
  AbeleConfig.getInstance().applySettings(undefined)
  return mount(TransferScanModal, {
    global: { stubs: { ObsidianModal: { template: '<div><slot /></div>' } } },
  })
}
const press = async (screen: ReturnType<typeof openModal>, text: string) => {
  await screen
    .findAllComponents(Button)
    .find((button) => button.props('text') === text)!
    .vm.$emit('click')
  await flushPromises()
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(['permission', 'playback'] as const)(
  'does not leave a camera or scan timer after closing during %s',
  async (stage) => {
    useVault([])
    AbeleConfig.getInstance().applySettings(undefined)
    const permission = deferred<MediaStream>()
    const playing = deferred<void>()
    const track = { stop: vi.fn() }
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => permission.promise } })
    vi.spyOn(HTMLMediaElement.prototype, 'srcObject', 'set').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => playing.promise)
    const interval = vi.spyOn(window, 'setInterval').mockReturnValue(1234)
    const screen = mount(TransferScanModal, {
      global: { stubs: { ObsidianModal: { template: '<div><slot /></div>' } } },
    })
    const start = screen
      .findAllComponents(Button)
      .find((button) => button.props('text') === 'Use the camera')!
    await start.vm.$emit('click')
    if (stage === 'playback') {
      permission.resolve({ getTracks: () => [track] } as unknown as MediaStream)
      await flushPromises()
    }
    screen.unmount()
    permission.resolve({ getTracks: () => [track] } as unknown as MediaStream)
    playing.resolve()
    await flushPromises()
    expect(track.stop).toHaveBeenCalledOnce()
    expect(interval).not.toHaveBeenCalled()
  }
)

it('says so when a picked picture cannot be read, and forgets it with the next one', async () => {
  const screen = openModal()
  const before = Object.getOwnPropertyDescriptor(window, 'createEl')
  Object.defineProperty(window, 'createEl', {
    configurable: true,
    value: () => ({
      files: [new File(['sample'], 'sample-image.png')],
      onchange: null as (() => void) | null,
      click() {
        this.onchange?.()
      },
    }),
  })
  try {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('Cannot decode')))
    await press(screen, 'Take a photo')
    expect(screen.find('.abele-transfer-scan__error').text()).toContain('No code in that picture')

    vi.stubGlobal('createImageBitmap', () => new Promise(() => {}))
    await press(screen, 'Take a photo')
    expect(screen.find('.abele-transfer-scan__error').exists()).toBe(false)
  } finally {
    if (before) Object.defineProperty(window, 'createEl', before)
    else Reflect.deleteProperty(window, 'createEl')
    screen.unmount()
  }
})

it('puts the camera away and says so when its picture will not play', async () => {
  const screen = openModal()
  const track = { stop: vi.fn() }
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) },
  })
  vi.spyOn(HTMLMediaElement.prototype, 'srcObject', 'set').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('Refused'))
  const interval = vi.spyOn(window, 'setInterval').mockReturnValue(1234 as never)
  await press(screen, 'Use the camera')
  expect(track.stop).toHaveBeenCalledOnce()
  expect(interval).not.toHaveBeenCalled()
  expect(screen.find('.abele-transfer-scan__error').text()).toContain('No camera here')
  expect(screen.text()).toContain('Take a photo')
  screen.unmount()
})
