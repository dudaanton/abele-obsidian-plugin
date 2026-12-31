import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { Menu } from 'obsidian'
import GalleryView from '@/components/Gallery.vue'
import ObsidianIcon from '@/components/obsidian/Icon.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import type { FakeApp } from '../helpers/fakeVault'
import { Gallery } from '@/entities/Gallery'
import { parseImageLine } from '@/helpers/galleryUtils'
import { galleryThumbnail, releaseGalleryThumbnail } from '@/helpers/galleryThumbnails'
import { prepareExternalFile } from '@/sync/external/fileAccess'
import { useVault } from '../helpers/testEnv'

vi.mock('@/sync/external/fileAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/sync/external/fileAccess')>()),
  prepareExternalFile: vi.fn(async (_app: unknown, path: string) => path),
}))
vi.mock('@/helpers/galleryThumbnails', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/helpers/galleryThumbnails')>()),
  galleryThumbnail: vi.fn(async () => 'blob:reduced'),
  releaseGalleryThumbnail: vi.fn(),
}))

type Seen = { target: Element; isIntersecting: boolean }
const observers: Array<{ observed: Element[]; emit: (target: Element) => void }> = []

function fixture(layout: string, count = 1): Gallery {
  const files = Array.from({ length: count }, (_, i) => ({
    path: `Photos/sample-${i}.jpg`,
    content: 'photo',
  }))
  const app = useVault([{ path: 'Notes/Sample.md', content: '' }, ...files])
  ;(
    app.vault as unknown as { getResourcePath: (file: { path: string }) => string }
  ).getResourcePath = (file) => `app://vault/${file.path}`
  for (const file of files) {
    const found = app.vault.getFileByPath(file.path)!
    found.stat.size = 4_000_000
  }
  return new Gallery({
    file: null,
    sourcePath: 'Notes/Sample.md',
    images: files.map((_, i) => parseImageLine(`![[sample-${i}.jpg]]`)!),
    layout,
    height: 300,
    bg: true,
  })
}

beforeEach(() => {
  Object.defineProperty(Menu.prototype, 'unload', { configurable: true, value: () => {} })
  observers.length = 0
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observed: Element[] = []
      private callback: (entries: Seen[]) => void
      constructor(callback: (entries: Seen[]) => void) {
        this.callback = callback
        observers.push(this)
      }
      observe(target: Element) {
        this.observed.push(target)
      }
      unobserve(target: Element) {
        this.observed = this.observed.filter((el) => el !== target)
      }
      disconnect() {
        this.observed = []
      }
      emit(target: Element) {
        this.callback([{ target, isIntersecting: true }])
      }
    }
  )
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(function (
    this: HTMLImageElement
  ) {
    return this.getAttribute('src') === 'blob:reduced' ? 768 : 4032
  })
})
afterEach(() => {
  vi.useRealTimers()
  delete (Menu.prototype as { unload?: () => void }).unload
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('large gallery photos', () => {
  it('does not retain a preview when preparation finishes after unmount', async () => {
    let finishPreparation!: (path: string) => void
    vi.mocked(prepareExternalFile).mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishPreparation = resolve
        })
    )
    vi.mocked(galleryThumbnail).mockClear()
    const wrapper = mount(GalleryView, { props: { gallery: fixture('grid') } })
    await flushPromises()
    observers.at(-1)!.emit(observers.at(-1)!.observed[0])
    expect(prepareExternalFile).toHaveBeenCalled()
    wrapper.unmount()
    finishPreparation('Photos/sample-0.jpg')
    await flushPromises()
    expect(galleryThumbnail).not.toHaveBeenCalled()
  })

  it('starts one preview when visibility callbacks overlap', async () => {
    const preview = vi.mocked(galleryThumbnail)
    preview.mockClear()
    const wrapper = mount(GalleryView, { props: { gallery: fixture('grid') } })
    await flushPromises()
    const item = observers.at(-1)!.observed[0]
    observers.at(-1)!.emit(item)
    observers.at(-1)!.emit(item)
    await flushPromises()
    expect(preview).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('releases the previous preview exactly once after a picture changes in place', async () => {
    const real = await vi.importActual<typeof import('@/helpers/galleryThumbnails')>(
      '@/helpers/galleryThumbnails'
    )
    real.clearGalleryThumbnails()
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const release = vi.mocked(releaseGalleryThumbnail)
    release.mockClear()
    const gallery = fixture('grid')
    const app = GlobalStore.getInstance().app as unknown as FakeApp
    const file = app.vault.getFileByPath('Photos/sample-0.jpg')!
    const oldKey = real.galleryThumbnailKey(file)
    const read = async () => new ArrayBuffer(4)
    const preview = vi.mocked(galleryThumbnail)
    for (const url of ['blob:before-edit', 'blob:after-edit']) {
      preview.mockImplementationOnce((photo, _, __, retain, edge) =>
        real.galleryThumbnail(photo, read, async () => url, retain, edge)
      )
    }
    const wrapper = mount(GalleryView, { props: { gallery } })
    const show = async () => {
      await flushPromises()
      const observer = observers.at(-1)!
      observer.emit(observer.observed[0])
      await flushPromises()
    }
    const fillCache = async () => {
      for (let i = 0; i < 97; i++) {
        const sample = { path: `sample-${i}.jpg`, stat: { size: 600_000, mtime: 1 } }
        await real.galleryThumbnail(sample, read, async () => null)
      }
    }
    try {
      await release.withImplementation(real.releaseGalleryThumbnail, async () => {
        await show()
        expect(wrapper.get('img.abele-gallery__image').attributes('src')).toBe('blob:before-edit')
        file.stat.mtime++
        file.stat.size++
        app.emit('vault', 'modify', file)
        await show()
        expect(wrapper.get('img.abele-gallery__image').attributes('src')).toBe('blob:after-edit')
        expect(release.mock.calls).toEqual([[oldKey]])
        await fillCache()
        expect(revoke.mock.calls).toEqual([['blob:before-edit']])
        wrapper.unmount()
        expect(release.mock.calls).toEqual([[oldKey], [real.galleryThumbnailKey(file)]])
      })
    } finally {
      if (wrapper.exists()) wrapper.unmount()
      real.clearGalleryThumbnails()
      await flushPromises()
    }
  })

  it('uses the original address when preview creation fails', async () => {
    vi.mocked(galleryThumbnail).mockResolvedValueOnce(null)
    const wrapper = mount(GalleryView, { props: { gallery: fixture('grid') } })
    await flushPromises()
    observers.at(-1)!.emit(observers.at(-1)!.observed[0])
    await flushPromises()
    const image = wrapper.get('img.abele-gallery__image')
    expect(image.attributes('src')).toMatch(/^app:\/\/vault\/Photos\/sample-0\.jpg\?/)
    wrapper.unmount()
  })

  it('recovers when a retained preview fails after a layout switch', async () => {
    const gallery = fixture('grid')
    const wrapper = mount(GalleryView, { props: { gallery } })
    await flushPromises()
    observers.at(-1)!.emit(observers.at(-1)!.observed[0])
    await flushPromises()
    expect(wrapper.get('img.abele-gallery__image').attributes('src')).toBe('blob:reduced')
    const changedLayout = new Gallery({
      file: null,
      sourcePath: gallery.filePath,
      images: gallery.images,
      layout: 'masonry',
      height: gallery.height,
      bg: gallery.bg,
    })
    await wrapper.setProps({ gallery: changedLayout })
    const image = wrapper.get('img.abele-gallery__image')
    expect(image.attributes('src')).toBe('blob:reduced')
    await image.trigger('error')
    expect(image.attributes('src')).toMatch(/^app:\/\/vault\/Photos\/sample-0\.jpg\?/)
    expect(image.attributes('data-gallery-stage')).toBe('error-original')
    await image.trigger('error')
    expect(image.attributes('src')).toMatch(/^app:\/\/vault\/Photos\/sample-0\.jpg\?/)
    wrapper.unmount()
  })

  it.each(['grid', 'masonry', 'slider'])(
    'rescues a visible %s tile when the intersection observer stays silent',
    async (layout) => {
      vi.useFakeTimers()
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        top: 10,
        bottom: 110,
        left: 10,
        right: 110,
        width: 100,
        height: 100,
      } as DOMRect)
      vi.mocked(galleryThumbnail).mockClear()
      const wrapper = mount(GalleryView, {
        attachTo: document.body,
        props: { gallery: fixture(layout) },
      })
      await wrapper.vm.$nextTick()
      await vi.advanceTimersByTimeAsync(600)
      expect(galleryThumbnail).toHaveBeenCalledTimes(1)
      expect(wrapper.get('img.abele-gallery__image').attributes('src')).toBe('blob:reduced')
      wrapper.unmount()
      vi.useRealTimers()
    }
  )

  it('stops measuring the page once every picture has its preview', async () => {
    vi.useFakeTimers()
    const measured = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 10,
      bottom: 110,
      left: 10,
      right: 110,
      width: 100,
      height: 100,
    } as DOMRect)
    const wrapper = mount(GalleryView, {
      attachTo: document.body,
      props: { gallery: fixture('grid', 2) },
    })
    await wrapper.vm.$nextTick()
    await vi.advanceTimersByTimeAsync(600)
    expect(measured).toHaveBeenCalled()
    expect(wrapper.findAll('img').map((image) => image.attributes('src'))).toEqual([
      'blob:reduced',
      'blob:reduced',
    ])
    measured.mockClear()
    await vi.advanceTimersByTimeAsync(5000)
    expect(measured).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('gives a visible tile its original URL if preparation stalls', async () => {
    vi.useFakeTimers()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 10,
      bottom: 110,
      left: 10,
      right: 110,
      width: 100,
      height: 100,
    } as DOMRect)
    vi.mocked(prepareExternalFile).mockImplementationOnce(() => new Promise(() => {}))
    const wrapper = mount(GalleryView, {
      attachTo: document.body,
      props: { gallery: fixture('grid') },
    })
    await wrapper.vm.$nextTick()
    await vi.advanceTimersByTimeAsync(2200)
    const image = wrapper.get('img.abele-gallery__image')
    expect(image.attributes('src')).toMatch(/^app:\/\/vault\/Photos\/sample-0\.jpg\?/)
    expect(image.attributes('data-gallery-stage')).toBe('timeout-original')
    wrapper.unmount()
    vi.useRealTimers()
  })

  it('replaces a timed original fallback when the reduced preview arrives', async () => {
    vi.useFakeTimers()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 10,
      bottom: 110,
      left: 10,
      right: 110,
      width: 100,
      height: 100,
    } as DOMRect)
    let finishPreview!: (url: string) => void
    vi.mocked(galleryThumbnail).mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishPreview = resolve
        })
    )
    const wrapper = mount(GalleryView, {
      attachTo: document.body,
      props: { gallery: fixture('grid') },
    })
    await wrapper.vm.$nextTick()
    await vi.advanceTimersByTimeAsync(2200)
    const image = wrapper.get('img.abele-gallery__image')
    expect(image.attributes('data-gallery-stage')).toBe('timeout-original')
    finishPreview('blob:reduced')
    await wrapper.vm.$nextTick()
    await Promise.resolve()
    await wrapper.vm.$nextTick()
    expect(image.attributes('src')).toBe('blob:reduced')
    expect(image.attributes('data-gallery-stage')).toBe('preview')
    wrapper.unmount()
  })

  it('keeps a hidden duplicate from decoding while the visible gallery prepares', async () => {
    vi.useFakeTimers()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element
    ) {
      const hidden = !!this.closest('[data-hidden-gallery]')
      return { top: 10, bottom: hidden ? 10 : 110, width: hidden ? 0 : 100 } as DOMRect
    })
    vi.mocked(galleryThumbnail).mockClear()
    const gallery = fixture('grid')
    const hiddenHost = document.createElement('div')
    hiddenHost.dataset.hiddenGallery = ''
    const visibleHost = document.createElement('div')
    document.body.append(hiddenHost, visibleHost)
    const hidden = mount(GalleryView, { attachTo: hiddenHost, props: { gallery } })
    const visible = mount(GalleryView, { attachTo: visibleHost, props: { gallery } })
    await visible.vm.$nextTick()
    await vi.advanceTimersByTimeAsync(600)
    expect(galleryThumbnail).toHaveBeenCalledTimes(1)
    expect(hidden.get('img.abele-gallery__image').attributes('src')).toBeUndefined()
    expect(visible.get('img.abele-gallery__image').attributes('src')).toBe('blob:reduced')
    hidden.unmount()
    visible.unmount()
    hiddenHost.remove()
    visibleHost.remove()
  })

  it.each(['grid', 'masonry', 'slider'])('renders a reduced %s preview', async (layout) => {
    const wrapper = mount(GalleryView, { props: { gallery: fixture(layout) } })
    await flushPromises()
    const item = observers.at(-1)!.observed[0]
    observers.at(-1)!.emit(item)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(galleryThumbnail).toHaveBeenCalled()
    const image = wrapper.get('img.abele-gallery__image').element as HTMLImageElement
    expect(image.getAttribute('src')).toBe('blob:reduced')
    expect(image.naturalWidth).toBeLessThanOrEqual(1024)
    wrapper.unmount()
    expect(releaseGalleryThumbnail).toHaveBeenCalled()
  })

  it('observes replacement rows when edit mode opens', async () => {
    const wrapper = mount(GalleryView, { props: { gallery: fixture('grid', 2) } })
    await flushPromises()
    const first = observers.at(-1)!.observed[0]
    observers.at(-1)!.emit(first)
    await flushPromises()
    const edit = wrapper
      .findAllComponents(ObsidianIcon)
      .find((icon) => icon.props('icon') === 'pencil')!
    await edit.trigger('click')
    await flushPromises()
    const second = wrapper.get('[data-gallery-index="1"]').element
    expect(observers.at(-1)!.observed).toContain(second)
    observers.at(-1)!.emit(second)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(
      wrapper.findAll('.abele-gallery__edit-item .abele-file-thumb img')[1]?.attributes('src')
    ).toBe('blob:reduced')
    wrapper.unmount()
  })
})
