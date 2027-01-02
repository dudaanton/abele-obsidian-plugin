import { defineComponent, h, withDirectives } from 'vue'
import { vGalleryVideo } from '@/helpers/galleryVideo'
import { Menu, Notice } from 'obsidian'
import { request } from '@/helpers/http'
import { trackMigration } from '../helpers/migrateView'
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import GalleryViewer from '@/components/GalleryViewer.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { buildFakeVault } from '../helpers/fakeVault'
import { openImageInk } from '@/drawing/files'
import type { ViewerImage } from '@/helpers/viewerImage'
import { ShellModal } from '@/modal/ShellModal'

vi.mock('@/helpers/http', async (original) => ({
  ...(await original<typeof import('@/helpers/http')>()),
  request: vi.fn(),
}))

vi.mock('@/drawing/files', () => ({ openImageInk: vi.fn() }))

let wrapper: VueWrapper | undefined
const images = [0, 1].map((i) => ({
  url: `https://example.invalid/sample-${i}.png`,
  path: `https://example.invalid/sample-${i}.png`,
  alt: `Sample ${i}`,
  type: 'remote' as const,
}))
afterEach(() => {
  wrapper?.unmount()
  vi.restoreAllMocks()
})
async function open(
  isActive?: () => boolean,
  entries: ViewerImage[] = images,
  snapshot = false,
  galleryFilePath = '',
  readonly = false
) {
  ;(GlobalStore.getInstance() as any)._app = buildFakeVault([
    { path: 'Sample.md', content: '' },
    { path: 'sample.canvas', content: '{}' },
  ])
  wrapper = mount(GalleryViewer, {
    attachTo: isActive ? document.body : undefined,
    props: { images: entries, startIndex: 0, galleryFilePath, isActive, snapshot, readonly },
    global: { stubs: { teleport: true, ObsidianModal: { template: '<div><slot /></div>' } } },
  })
  await flushPromises()
  return wrapper
}

it('starts a promised clipboard write in the tap and retrieves remote PNG bytes without CORS', async () => {
  const viewer = await open()
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof request>>>()
  vi.mocked(request).mockReturnValueOnce(pending.promise)
  const fetch = vi.fn().mockRejectedValue(new Error('CORS refused'))
  const write = vi.fn(
    async ([item]: Array<{ data: Record<string, Promise<Blob>> }>) => item.data['image/png']
  )
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(readonly data: Record<string, Promise<Blob>>) {}
    }
  )
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 3
      naturalHeight = 2
      onload?: () => void
      set src(_url: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
  )
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
  try {
    const bytes = new Uint8Array([137, 80, 78, 71]).buffer
    const click = viewer.get('[aria-label="Copy the picture"]').trigger('click')
    expect(write).toHaveBeenCalledOnce()
    expect(vi.mocked(request)).toHaveBeenCalledWith({ url: images[0].url, throw: false })
    pending.resolve({
      status: 200,
      headers: { 'content-type': 'image/png' },
      arrayBuffer: bytes,
    } as Awaited<ReturnType<typeof request>>)
    await click
    const blob = await write.mock.results[0].value
    expect(blob.type).toBe('image/png')
    expect(await blob.arrayBuffer()).toEqual(bytes)
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    pending.resolve({ status: 500 } as Awaited<ReturnType<typeof request>>)
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
    vi.unstubAllGlobals()
  }
})

it.each(['jpeg', 'webp', 'svg+xml', 'gif', 'html', 'broken', 'status'])(
  'copies remote %s from received bytes or displays the failure notice',
  async (format) => {
    const viewer = await open()
    Notice.shown.length = 0
    const bytes = new Uint8Array([1, 2, 3]).buffer
    vi.mocked(request).mockResolvedValueOnce({
      status: format === 'status' ? 404 : 200,
      headers: {
        'Content-Type':
          format === 'html' ? 'text/html' : format === 'broken' ? 'image/png' : `image/${format}`,
      },
      arrayBuffer: bytes,
    } as Awaited<ReturnType<typeof request>>)
    const contents = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample-copy')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const imageSources: string[] = []
    const canvas = document.createElement('canvas')
    const createElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((name: string) =>
      name === 'canvas' ? canvas : createElement(name)
    )
    vi.spyOn(canvas, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
    const png = new Blob(['sample PNG'], { type: 'image/png' })
    vi.spyOn(canvas, 'toBlob').mockImplementation((done) => {
      expect([canvas.width, canvas.height]).toEqual([3, 2])
      done(png)
    })
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 3
        naturalHeight = 2
        onload?: () => void
        onerror?: () => void
        set src(url: string) {
          imageSources.push(url)
          queueMicrotask(() => (format === 'broken' ? this.onerror?.() : this.onload?.()))
        }
      }
    )
    const saved: Blob[] = []
    const restore = mockClipboard(async (blob) => {
      saved.push(await blob)
    })
    try {
      await viewer.get('[aria-label="Copy the picture"]').trigger('click')
      await flushPromises()
      if (['html', 'broken', 'status'].includes(format)) {
        expect(saved).toEqual([])
        expect(Notice.shown).toContain('Failed to copy image')
      } else {
        expect(saved).toEqual([png])
        expect(imageSources).toEqual(['blob:sample-copy'])
        expect(await (contents.mock.calls[0][0] as Blob).arrayBuffer()).toEqual(bytes)
        expect([canvas.width, canvas.height]).toEqual([0, 0])
      }
      if (!['html', 'status'].includes(format)) {
        expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:sample-copy')
      }
    } finally {
      restore()
    }
  }
)

function mockClipboard(save: (blob: Blob | Promise<Blob>) => Promise<void>, legacy = false) {
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(readonly data: Record<string, Blob | Promise<Blob>>) {
        if (legacy && !(data['image/png'] instanceof Blob)) throw new TypeError('Blob required')
      }
    }
  )
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: ([item]: Array<{ data: Record<string, Blob | Promise<Blob>> }>) =>
        save(item.data['image/png']),
    },
  })
  return () => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
    vi.unstubAllGlobals()
  }
}

it.each([
  ['local', 'app://sample.png'],
  ['node', 'blob:sample-node'],
  ['remote', 'data:image/png;base64,c2FtcGxl'],
  ['remote', 'blob:sample-memory'],
] as const)(
  'copies %s %s using the resource URL and supports Blob-only clipboard items',
  async (type, url) => {
    const viewer = await open(undefined, [{ url, path: url, alt: '', type }])
    const png = new Blob(['sample'], { type: 'image/png' })
    const fetch = vi.fn(async () => ({ blob: async () => png }))
    vi.stubGlobal('fetch', fetch)
    vi.mocked(request).mockClear()
    const save = vi.fn(async (value: Blob | Promise<Blob>) => {
      expect(await value).toBe(png)
    })
    const restore = mockClipboard(save, true)
    try {
      await viewer.get('[aria-label="Copy the picture"]').trigger('click')
      await flushPromises()
      expect(fetch).toHaveBeenCalledExactlyOnceWith(url)
      expect(save).toHaveBeenCalledExactlyOnceWith(png)
      expect(request).not.toHaveBeenCalled()
    } finally {
      restore()
    }
  }
)

it('copies each pressed picture even after navigation and suppresses late notices after closing', async () => {
  const viewer = await open()
  Notice.shown.length = 0
  const responses = images.map(() => Promise.withResolvers<Awaited<ReturnType<typeof request>>>())
  for (const response of responses) vi.mocked(request).mockReturnValueOnce(response.promise)
  vi.stubGlobal(
    'Image',
    class {
      onload?: () => void
      set src(_url: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
  )
  const writes: Array<Promise<Blob>> = []
  const restore = mockClipboard(async (blob) => {
    const pending = Promise.resolve(blob)
    writes.push(pending)
    await pending
  })
  try {
    const copy = () => viewer.get('[aria-label="Copy the picture"]').trigger('click')
    await copy()
    await viewer.get('.abele-gallery-viewer__nav--next').trigger('click')
    await copy()
    expect(writes).toHaveLength(2)
    viewer.unmount()
    wrapper = undefined
    const bytes = new Uint8Array([1, 2]).buffer
    responses[0].resolve({
      status: 200,
      headers: { 'content-type': 'image/png' },
      arrayBuffer: bytes,
    } as Awaited<ReturnType<typeof request>>)
    responses[1].resolve({ status: 404 } as Awaited<ReturnType<typeof request>>)
    expect(await (await writes[0]).arrayBuffer()).toEqual(bytes)
    await expect(writes[1]).rejects.toThrow('HTTP 404')
    await flushPromises()
    expect(
      vi
        .mocked(request)
        .mock.calls.slice(-2)
        .map(([options]) => options.url)
    ).toEqual(images.map((image) => image.url))
    expect(Notice.shown).toEqual([])
  } finally {
    for (const response of responses)
      response.resolve({ status: 500 } as Awaited<ReturnType<typeof request>>)
    restore()
  }
})

it('preserves editor focus and ignores keys while the gallery leaf is inactive', async () => {
  const input = document.body.appendChild(document.createElement('input'))
  input.focus()
  let active = false
  try {
    const viewer = await open(() => active)
    expect(document.activeElement).toBe(input)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(viewer.emitted('close')).toBeUndefined()
    active = true
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(viewer.emitted('close')).toHaveLength(1)
  } finally {
    input.remove()
  }
})

it('moves gallery keyboard navigation to the new document', async () => {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const migration = trackMigration()
  try {
    const viewer = await open()
    const win = frame.contentWindow!
    migration.move(viewer.element as HTMLElement, win)
    win.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await flushPromises()
    expect(viewer.find('img').attributes('alt')).toBe('Sample 1')
  } finally {
    migration.restore()
    frame.remove()
  }
})

it('waits for the viewer backdrop to close before opening the crop editor', async () => {
  ;(GlobalStore.getInstance() as any)._app = buildFakeVault([{ path: 'sample.png', content: '' }])
  let finish!: () => void
  vi.spyOn(ShellModal, 'whenClosed').mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve
    })
  )
  wrapper = mount(GalleryViewer, {
    props: {
      images: [{ url: 'app://sample.png', path: 'sample.png', alt: '', type: 'local' }],
      startIndex: 0,
      galleryFilePath: '',
    },
    global: { stubs: { teleport: true, ObsidianModal: { template: '<div><slot /></div>' } } },
  })
  await flushPromises()
  await wrapper.get('[aria-label="Crop, turn or mirror this picture"]').trigger('click')
  expect(wrapper.emitted('close')).toHaveLength(1)
  expect(openImageInk).not.toHaveBeenCalled()
  finish()
  await flushPromises()
  expect(openImageInk).toHaveBeenCalledWith(
    expect.anything(),
    'sample.png',
    undefined,
    null,
    undefined,
    true
  )
})

it('keeps arrow-key navigation, wraps around and closes on Escape', async () => {
  const viewer = await open()
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  await flushPromises()
  expect(viewer.find('img').attributes('alt')).toBe('Sample 1')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  await flushPromises()
  expect(viewer.find('img').attributes('alt')).toBe('Sample 0')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  expect(viewer.emitted('close')).toHaveLength(1)
})

it('keeps navigation, zoom and Escape in a view-only gallery', async () => {
  const entries = images.map(({ alt }, i) => ({
    url: 'app://sample-' + i + '.png',
    path: 'sample-' + i + '.png',
    alt,
    type: 'local' as const,
  }))
  const viewer = await open(undefined, entries, true)
  expect(viewer.find('[data-icon="rotate-cw"]').exists()).toBe(false)
  expect(viewer.find('[data-icon="more-horizontal"]').exists()).toBe(false)
  const frame = viewer.get('.abele-gallery-viewer__image-wrap')
  const fire = (type: string, id: number, x: number) =>
    frame.element.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: 'touch',
        clientX: x,
        clientY: 100,
        bubbles: true,
      })
    )
  fire('pointerdown', 1, 100)
  fire('pointerdown', 2, 200)
  fire('pointermove', 2, 300)
  await flushPromises()
  expect(viewer.get('img').element.closest('[style*="scale"]')?.getAttribute('style')).toContain(
    'scale(2)'
  )
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  await flushPromises()
  expect(viewer.get('img').attributes('alt')).toBe('Sample 1')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
  await flushPromises()
  expect(viewer.get('img').attributes('alt')).toBe('Sample 0')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  expect(viewer.emitted('close')).toHaveLength(1)
})

// BUG: the gallery has a separate touch-only gesture path rather than the shared pointer viewer.
it('pinches with two pointers, pans with the remaining finger and resets for the next image', async () => {
  const viewer = await open()
  const frame = viewer.find('.abele-gallery-viewer__image-wrap')
  const fire = (type: string, id: number, x: number, y: number) =>
    frame.element.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: 'touch',
        clientX: x,
        clientY: y,
        bubbles: true,
      })
    )
  fire('pointerdown', 1, 100, 100)
  fire('pointerdown', 2, 200, 100)
  fire('pointermove', 2, 300, 100)
  await flushPromises()
  const scaled = viewer.find('img').element.closest('[style*="scale"]') as HTMLElement
  expect(scaled?.style.transform).toContain('scale(2)')
  const before = scaled.style.transform
  fire('pointerup', 2, 300, 100)
  fire('pointermove', 1, 120, 120)
  await flushPromises()
  expect(scaled.style.transform).not.toBe(before)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  await flushPromises()
  expect(
    (viewer.find('img').element.closest('[style*="scale"]') as HTMLElement).style.transform
  ).toContain('scale(1)')
})

it('swipes at fit, but never navigates on a cancelled gesture', async () => {
  const viewer = await open()
  const frame = viewer.find('.abele-gallery-viewer__image-wrap')
  const fire = (type: string, x: number) =>
    frame.element.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        pointerType: 'touch',
        clientX: x,
        clientY: 100,
        bubbles: true,
      })
    )
  fire('pointerdown', 200)
  fire('pointermove', 100)
  fire('pointercancel', 100)
  await flushPromises()
  expect(viewer.find('img').attributes('alt')).toBe('Sample 0')
  fire('pointerdown', 200)
  fire('pointermove', 100)
  fire('pointerup', 100)
  await flushPromises()
  expect(viewer.find('img').attributes('alt')).toBe('Sample 1')
})

it.each(['local', 'remote'] as const)(
  'fits %s video controls within the viewer frame',
  async (type) => {
    const path = type === 'local' ? 'sample.mp4' : 'https://media.example/original#video'
    const viewer = await open(undefined, [{ type, path, url: path, alt: 'Sample video' }])
    expect(viewer.get('video').classes()).toContain('abele-gallery-viewer__video')
    expect(viewer.get('video').attributes()).toHaveProperty('controls')
  }
)

it.each(['local', 'remote'] as const)(
  'leaves arrow keys to focused %s video controls',
  async (type) => {
    const path = type === 'local' ? 'sample.mp4' : 'https://media.example/original#video'
    const viewer = await open(
      () => true,
      [{ type, path, url: path, alt: 'Sample video' }, ...images]
    )
    const video = viewer.get('video').element as HTMLVideoElement
    video.tabIndex = 0
    video.focus()
    expect(document.activeElement).toBe(video)
    const seek = vi.fn()
    video.addEventListener('keydown', seek)
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      video.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }))
      await flushPromises()
      expect(viewer.find('video').exists()).toBe(true)
    }
    expect(seek).toHaveBeenCalledTimes(2)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await flushPromises()
    expect(viewer.get('img').attributes('alt')).toBe('Sample 0')
  }
)

it('copies the original address including the media and playback fragments', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  try {
    const url = 'https://media.example/sample.mp4#t=1'
    const path = 'https://media.example/sample.mp4#image&t=1'
    const viewer = await open(undefined, [{ type: 'remote', path, url, alt: 'Sample picture' }])
    await viewer.get('[aria-label="Copy its address"]').trigger('click')
    expect(writeText).toHaveBeenCalledWith(path)
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each(['load', 'error'])('defers the poster and handles its %s event', async (event) => {
  let enter!: () => void
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        enter = () =>
          callback(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          )
      }
      observe() {}
      disconnect() {}
    }
  )
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  try {
    const src = 'https://media.example/sample.mp4'
    const path = src + '#poster=still.jpg'
    const viewer = await open(
      undefined,
      [{ type: 'remote', path, url: path, alt: 'Sample video' }],
      false,
      'Sample.md'
    )
    const video = viewer.get('video')
    expect(video.attributes('src')).toBe(src)
    expect(video.attributes('preload')).toBe('none')
    expect(video.attributes('poster')).toBeUndefined()
    const player = video.element as HTMLVideoElement
    const ratio = () => player.style.getPropertyValue('--abele-gallery-poster-ratio')
    expect(video.attributes()).toHaveProperty('data-gallery-poster')
    expect(ratio()).toBe('')
    const image = document.createElement('img')
    Object.defineProperties(image, {
      naturalWidth: { value: 90 },
      naturalHeight: { value: 160 },
    })
    const createElement = vi.spyOn(document, 'createElement').mockReturnValueOnce(image)
    try {
      enter()
      expect(image.src).toBe('https://media.example/still.jpg')
      image.dispatchEvent(new Event(event))
    } finally {
      createElement.mockRestore()
    }
    await flushPromises()
    expect(viewer.find('[aria-label^="More"]').exists()).toBe(event === 'load')
    if (event === 'load') {
      expect(video.attributes('poster')).toBe(image.src)
      expect(ratio()).toBe('90 / 160')
      await video.trigger('loadedmetadata')
      expect(ratio()).toBe('90 / 160')
      expect(video.attributes('src')).toBe(src)
    } else {
      expect(video.attributes('poster')).toBeUndefined()
      expect(video.attributes()).not.toHaveProperty('data-gallery-poster')
      expect(ratio()).toBe('')
      expect(video.attributes('src')).toBe(src + '#t=0.001')
      expect(video.attributes('preload')).toBe('metadata')
      expect(debug).toHaveBeenCalledWith('Gallery video poster failed to load')
    }
  } finally {
    debug.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('clears the previous ratio when a player is reused', async () => {
  vi.stubGlobal('IntersectionObserver', undefined)
  try {
    const player = defineComponent({
      props: { poster: String },
      setup(props) {
        return () =>
          withDirectives(h('video'), [
            [
              vGalleryVideo,
              {
                src: 'https://media.example/sample.mp4',
                poster: props.poster,
              },
            ],
          ])
      },
    })
    const image = document.createElement('img')
    Object.defineProperties(image, {
      naturalWidth: { value: 160 },
      naturalHeight: { value: 90 },
    })
    wrapper = mount(player)
    const video = wrapper.get('video').element
    const ratio = () => video.style.getPropertyValue('--abele-gallery-poster-ratio')
    const createElement = vi.spyOn(document, 'createElement').mockReturnValueOnce(image)
    try {
      await wrapper.setProps({ poster: 'https://media.example/first.jpg' })
    } finally {
      createElement.mockRestore()
    }
    image.dispatchEvent(new Event('load'))
    expect(ratio()).toBe('160 / 90')
    await wrapper.setProps({ poster: 'https://media.example/next.jpg' })
    expect(wrapper.get('video').element).toBe(video)
    expect(video.hasAttribute('data-gallery-poster')).toBe(true)
    expect(ratio()).toBe('')
    image.dispatchEvent(new Event('load'))
    expect(ratio()).toBe('')
    await wrapper.setProps({ poster: undefined })
    expect(video.hasAttribute('data-gallery-poster')).toBe(false)
    expect(ratio()).toBe('')
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  [
    'remote',
    'https://media.example/sample%20clip.mp4?token=sample#video&poster=/poster.svg',
    'sample clip.mp4',
  ],
  ['remote', 'https://media.example/e/sample/original#video&poster=poster', 'original'],
  ['remote', 'https://media.example/?sample=/other#video&poster=/poster.svg', 'media.example'],
  ['local', 'Media/sample%20clip#draft.mp4', 'sample%20clip#draft.mp4'],
] as const)('uses the media name in the viewer title for a %s item', async (type, path, title) => {
  const viewer = await open(undefined, [{ type, path, url: path, alt: 'Sample video' }])
  expect(viewer.attributes('title')).toBe(title)
})

it('offers only the cover action for a decoded remote image and hides it on failure', async () => {
  const viewer = await open(undefined, images, false, 'Sample.md')
  const more = '[aria-label^="More"]'
  expect(viewer.find(more).exists()).toBe(false)
  await viewer.get('img').trigger('load')
  const show = vi.spyOn(Menu.prototype, 'showAtPosition')
  await viewer.get(more).trigger('click')
  expect((show.mock.contexts[0] as Menu).items.map((item) => item.title)).toEqual(['Set as cover'])
  await viewer.get('img').trigger('error')
  expect(viewer.find(more).exists()).toBe(false)
})

it.each([
  ['Sample.md', true, false],
  ['Sample.md', false, true],
  ['sample.canvas', false, false],
  ['missing.md', false, false],
] as const)(
  'hides remote cover for %s (snapshot %s, readonly %s)',
  async (path, snapshot, readonly) => {
    const viewer = await open(undefined, images, snapshot, path, readonly)
    await viewer.get('img').trigger('load')
    expect(viewer.find('[aria-label^="More"]').exists()).toBe(false)
  }
)
