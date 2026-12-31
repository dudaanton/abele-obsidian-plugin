import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import LocalSpeechModel from '@/components/LocalSpeechModel.vue'
import { stopModelDownloads } from '@/audio/local/modelDownloads'
import { DamagedSpeechDownload } from '@/audio/local/models'

const runtime = vi.hoisted(() => ({ has: vi.fn(), remove: vi.fn(), download: vi.fn() }))
vi.mock('@/audio/local/runtime', () => ({
  supportsLocalSpeech: () => true,
  speechStore: () => runtime,
  downloadLocalSpeech: runtime.download,
}))

afterEach(async () => {
  stopModelDownloads()
  await flushPromises()
})

it.each(['Unexpected model size', 'Model SHA-256 mismatch'])(
  'explains a damaged download and clears the error when the model appears (%s)',
  async (reason) => {
    runtime.has.mockResolvedValue(false)
    runtime.download.mockRejectedValueOnce(new DamagedSpeechDownload(reason))
    const wrapper = mount(LocalSpeechModel, { props: { language: 'ja' } })
    await flushPromises()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('The download was damaged. Try again.')
    runtime.has.mockResolvedValue(true)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.text()).toContain('Ready')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    wrapper.unmount()
  }
)

it('refreshes readiness when its window regains focus', async () => {
  runtime.has.mockResolvedValue(false)
  const wrapper = mount(LocalSpeechModel)
  await flushPromises()
  expect(wrapper.get('button').text()).toBe('Download model')
  runtime.has.mockResolvedValue(true)
  window.dispatchEvent(new Event('focus'))
  await flushPromises()
  expect(wrapper.get('button').text()).toBe('Delete model')
  wrapper.unmount()
})

it('renders missing, downloading, failed and ready states and only downloads on a press', async () => {
  runtime.has.mockResolvedValue(false)
  runtime.remove.mockImplementation(async () => {
    runtime.has.mockResolvedValue(false)
  })
  let rejectDownload: (reason: Error) => void = () => {}
  runtime.download
    .mockImplementationOnce((_signal, progress) => {
      progress(5_000_000)
      return new Promise<void>((_resolve, reject) => {
        rejectDownload = reject
      })
    })
    .mockImplementationOnce(async () => {
      runtime.has.mockResolvedValue(true)
    })
  const wrapper = mount(LocalSpeechModel)
  await flushPromises()
  expect(wrapper.text()).toContain('raw.githubusercontent.com')
  expect(runtime.download).not.toHaveBeenCalled()
  await wrapper.get('button').trigger('click')
  expect(wrapper.text()).toContain('Downloading')
  expect(wrapper.get('button').text()).toBe('Cancel')
  rejectDownload(new Error('Sample connection failed'))
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toBe('Sample connection failed')
  expect(wrapper.get('button').text()).toBe('Retry download')
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('Ready')
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(runtime.remove).toHaveBeenCalledOnce()
  expect(wrapper.get('button').text()).toBe('Download model')
  wrapper.unmount()
})

it('keeps one download across settings and voice card unmounts and can cancel it from either card', async () => {
  runtime.has.mockResolvedValue(false)
  let signal: AbortSignal | undefined
  runtime.download.mockImplementationOnce((request: AbortSignal, progress) => {
    signal = request
    progress(5_000_000)
    return new Promise<void>((_resolve, reject) => {
      request.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true })
    })
  })
  const settings = mount(LocalSpeechModel)
  await flushPromises()
  await settings.get('button').trigger('click')
  settings.unmount()
  expect(signal?.aborted).toBe(false)
  const card = mount(LocalSpeechModel, { props: { compact: true } })
  await flushPromises()
  expect(card.text()).toContain('Downloading')
  expect(card.get('button').text()).toBe('Cancel')
  const second = mount(LocalSpeechModel, { props: { language: 'ja' } })
  await flushPromises()
  expect(second.get('button').text()).toBe('Cancel')
  await card.get('button').trigger('click')
  await flushPromises()
  expect(signal?.aborted).toBe(true)
  expect(card.get('button').text()).toBe('Download model')
  second.unmount()
  card.unmount()
})

it('aborts a download on plugin unload even with all cards closed', async () => {
  let signal: AbortSignal | undefined
  runtime.download.mockImplementationOnce((request: AbortSignal) => {
    signal = request
    return new Promise<void>((_resolve, reject) => {
      request.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true })
    })
  })
  const settings = mount(LocalSpeechModel)
  await flushPromises()
  await settings.get('button').trigger('click')
  settings.unmount()
  expect(signal?.aborted).toBe(false)
  stopModelDownloads()
  await flushPromises()
  expect(signal?.aborted).toBe(true)
})
