import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import LocalSpeechModel from '@/components/LocalSpeechModel.vue'

const runtime = vi.hoisted(() => ({ has: vi.fn(), remove: vi.fn(), download: vi.fn() }))
vi.mock('@/audio/local/runtime', () => ({
  supportsLocalSpeech: () => true,
  speechStore: () => runtime,
  downloadLocalSpeech: runtime.download,
}))

it('renders missing, downloading, failed and ready states and only downloads on a press', async () => {
  runtime.has.mockResolvedValue(false)
  runtime.remove.mockResolvedValue(undefined)
  let rejectDownload: (reason: Error) => void = () => {}
  runtime.download
    .mockImplementationOnce((_signal, progress) => {
      progress(5_000_000)
      return new Promise<void>((_resolve, reject) => {
        rejectDownload = reject
      })
    })
    .mockResolvedValueOnce(undefined)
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
