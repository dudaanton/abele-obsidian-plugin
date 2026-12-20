import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { TFile } from 'obsidian'
import { encode } from 'jpeg-js'
import AiChatInput from '@/components/AiChatInput.vue'
import GalleryViewer from '@/components/GalleryViewer.vue'
import ChatPicture from '@/components/ChatPicture.vue'
import * as thumbnails from '@/helpers/galleryThumbnails'
import { clearGalleryThumbnails } from '@/helpers/galleryThumbnails'
import { resolveAttachmentsForApi } from '@/ai/attachments'
import { useVault } from '../helpers/testEnv'
import { fakeNoteEditors } from '../helpers/fakeNoteEditor'

vi.mock('@/editor/embeddedEditor', () => import('../helpers/fakeNoteEditor'))
afterEach(() => {
  clearGalleryThumbnails()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the original out of the composer while decoding and ignores a replaced preview', async () => {
  const app = useVault([
    { path: 'Attachments/sample-first.jpg', content: '' },
    { path: 'Attachments/sample-second.jpg', content: '' },
  ])
  for (const file of app.vault.getFiles()) file.stat.size = 50 * 1024 * 1024
  const pending: Array<(url: string) => void> = []
  const prepare = vi
    .spyOn(thumbnails, 'galleryThumbnail')
    .mockImplementation(() => new Promise((resolve) => pending.push(resolve)))
  const release = vi.spyOn(thumbnails, 'releaseGalleryThumbnail')
  const w = mount(ChatPicture, { props: { path: 'Attachments/sample-first.jpg', pending: true } })
  try {
    expect(w.find('img').exists()).toBe(false)
    await w.setProps({ path: 'Attachments/sample-second.jpg' })
    expect(release).toHaveBeenCalledTimes(1)
    pending[1]('blob:second-preview')
    await flushPromises()
    pending[0]('blob:stale-preview')
    await flushPromises()
    expect(w.get('img').attributes('src')).toBe('blob:second-preview')
    expect(prepare).toHaveBeenCalledTimes(2)
  } finally {
    w.unmount()
  }
  expect(release).toHaveBeenCalledTimes(2)
})

it('decodes a 50 MB attachment once into a small preview and never touches its bytes while typing', async () => {
  const app = useVault([{ path: 'Attachments/sample-heavy.jpg', content: '' }])
  const image = app.vault.getAbstractFileByPath('Attachments/sample-heavy.jpg') as TFile
  const bytes = new Uint8Array(50 * 1024 * 1024)
  // A generated JPEG with trailing padding; the live tier supplies full-resolution pixels.
  bytes.set(encode({ width: 1, height: 1, data: new Uint8Array([128, 160, 192, 255]) }, 80).data)
  image.stat.size = bytes.byteLength
  const read = vi.spyOn(app.vault.adapter, 'readBinary').mockResolvedValue(bytes.buffer)
  ;(app.vault as any).getResourcePath = () => 'app://sample/original.jpg'
  const close = vi.fn()
  const decode = vi.fn(async () => ({ width: 768, height: 512, close }))
  vi.stubGlobal('createImageBitmap', decode)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (callback) {
    callback(new Blob(['small preview'], { type: 'image/jpeg' }))
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:small-preview')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const w = mount(AiChatInput, {
    props: {
      isStreaming: false,
      isBusy: false,
      canContinue: false,
      tokenDisplay: '',
      scopeLabel: '',
    },
    global: { stubs: { GalleryViewer: true } },
  })
  try {
    w.vm.addAttachment(image)
    await flushPromises()
    expect(w.get('.abele-chat-input__attachments img').attributes('src')).toBe('blob:small-preview')
    expect(read).toHaveBeenCalledTimes(1)
    expect(decode).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
    read.mockClear()
    decode.mockClear()
    const editor = fakeNoteEditors.at(-1)!
    for (let i = 1; i <= 30; i++) {
      editor.type('Sample text '.repeat(i))
      await w.vm.$nextTick()
    }
    expect(read).not.toHaveBeenCalled()
    expect(decode).not.toHaveBeenCalled()
    expect(w.vm.takeDraft().attachments.map((f) => f.path)).toEqual([image.path])
    expect(await resolveAttachmentsForApi([image.path])).toContainEqual({
      type: 'image_url',
      image_url: { url: `vault:${image.path}` },
    })
    await w.get('.abele-chat-picture').trigger('click')
    expect(w.findComponent(GalleryViewer).props('images')[0].url).toContain('original.jpg')
  } finally {
    w.unmount()
  }
})
