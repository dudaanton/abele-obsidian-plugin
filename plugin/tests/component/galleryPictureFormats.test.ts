/**
 * Actions that redraw a picture over itself: the file keeps the format its name promises, and a
 * format a canvas can only spoil is left untouched.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { Menu, Notice } from 'obsidian'
import GalleryView from '@/components/Gallery.vue'
import GalleryViewer from '@/components/GalleryViewer.vue'
import { Gallery } from '@/entities/Gallery'
import { parseImageLine } from '@/helpers/galleryUtils'
import { canRewritePicture, reduceImageFile } from '@/helpers/reduceImage'
import { useVault } from '../helpers/testEnv'

let app: ReturnType<typeof useVault>
let wrapper: VueWrapper | undefined
let modify: ReturnType<typeof vi.spyOn>
let encoded: (string | undefined)[]
let webpEncoder: boolean

class LoadedImage {
  naturalWidth = 20
  naturalHeight = 10
  onload?: () => void
  onerror?: (error: Error) => void
  set src(_: string) {
    queueMicrotask(() => this.onload?.())
  }
}

// The stand-in menu has no lifecycle; the gallery closes its menus when it goes.
Object.assign(Menu.prototype, { unload() {} })

beforeEach(async () => {
  Notice.shown.length = 0
  encoded = []
  webpEncoder = true
  app = useVault([{ path: 'sample.md', content: '' }])
  Object.assign(app.vault, { getResourcePath: (f: { path: string }) => `app://vault/${f.path}` })
  for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'avif', 'heic', 'mp4'])
    await app.vault.createBinary(`sample.${ext}`, new Uint8Array(100).buffer)
  modify = vi.spyOn(app.vault, 'modifyBinary')
  vi.stubGlobal('Image', LoadedImage)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
  } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => {
    encoded.push(type)
    const real = type === 'image/webp' && !webpEncoder ? 'image/png' : type
    done(new Blob([new Uint8Array(10)], { type: real }))
  })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const file = (ext: string) => app.vault.getFileByPath(`sample.${ext}`)!

describe('reducing a picture', () => {
  it.each([
    ['png', 'image/png'],
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['webp', 'image/webp'],
    ['bmp', 'image/jpeg'],
    ['avif', 'image/jpeg'],
    ['heic', 'image/jpeg'],
  ])('writes a %s back as %s', async (ext, mime) => {
    expect((await reduceImageFile(file(ext))).reduced).toBe(true)
    expect(encoded).toEqual([mime])
    expect(modify).toHaveBeenCalledTimes(1)
  })

  it('reads the format whatever the case of the extension', async () => {
    const png = file('png')
    png.extension = 'PNG'
    await reduceImageFile(png)
    expect(encoded).toEqual(['image/png'])
  })

  it.each(['gif', 'svg'])('writes nothing over a %s', async (ext) => {
    expect((await reduceImageFile(file(ext))).reduced).toBe(false)
    expect(modify).not.toHaveBeenCalled()
  })

  it('writes nothing over a webp where the canvas can only answer with another format', async () => {
    webpEncoder = false
    expect((await reduceImageFile(file('webp'))).reduced).toBe(false)
    expect(modify).not.toHaveBeenCalled()
  })
})

async function press(ext: string, action: string) {
  wrapper = mount(GalleryViewer, {
    props: {
      images: [
        { url: `app://sample.${ext}`, path: `sample.${ext}`, alt: '', type: 'local' as const },
      ],
      startIndex: 0,
      galleryFilePath: 'sample.md',
    },
    global: { stubs: { teleport: true, ObsidianModal: { template: '<div><slot /></div>' } } },
  })
  await flushPromises()
  await (wrapper.vm as any).$.setupState[action]()
  await flushPromises()
}

describe('the viewer', () => {
  it.each(['rotateImage', 'stripMetadata', 'reduceSize'])(
    '%s leaves a gif and an svg alone and says so',
    async (action) => {
      for (const ext of ['gif', 'svg']) {
        await press(ext, action)
        expect(Notice.shown.at(-1)).toContain(`sample.${ext} was left as it was`)
        wrapper?.unmount()
      }
      expect(modify).not.toHaveBeenCalled()
    }
  )

  it.each(['rotateImage', 'stripMetadata'])('%s keeps a webp a webp', async (action) => {
    await press('webp', action)
    expect(encoded).toEqual(['image/webp'])
    expect(modify).toHaveBeenCalledTimes(1)
  })
})

describe('a video', () => {
  it.each(['rotateImage', 'stripMetadata', 'reduceSize'])(
    '%s never writes a picture over it, even where it loads as one',
    async (action) => {
      await press('mp4', action)
      expect(encoded).toEqual([])
      expect(modify).not.toHaveBeenCalled()
      expect(Notice.shown.at(-1)).toContain('sample.mp4 was left as it was')
    }
  )

  it.each(['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv', 'MP4'])('is told by .%s', (extension) => {
    const video = file('mp4')
    video.extension = extension
    expect(canRewritePicture(video)).toBe(false)
  })
})

describe('reducing a whole gallery', () => {
  it('passes over videos and the formats it cannot keep, and reduces the rest', async () => {
    const gallery = new Gallery({
      file: null,
      sourcePath: 'sample.md',
      images: ['mp4', 'gif', 'png', 'jpg'].map((ext) => parseImageLine(`![[sample.${ext}]]`)!),
      layout: 'grid',
      height: 300,
      bg: true,
    })
    wrapper = mount(GalleryView, { props: { gallery } })
    const read = vi.spyOn(app.vault, 'readBinary')
    await (wrapper.vm as any).$.setupState.reduceAllImages()
    expect(modify.mock.calls.map(([f]) => (f as { path: string }).path)).toEqual([
      'sample.png',
      'sample.jpg',
    ])
    expect(read.mock.calls.map(([f]) => f.path)).not.toContain('sample.mp4')
    expect(Notice.shown.join('\n')).toContain('Left as they were: 1')
    expect(Notice.shown.join('\n')).toContain('Reduced 2/3 images')
  })
})

describe('a picture replaced while it is being redrawn', () => {
  const newer = new Uint8Array([9, 8, 7])
  /** Another device's version lands after the picture was read, while the canvas encodes it. */
  const replacedMeanwhile = () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce((done, type) => {
      void app.vault.adapter
        .writeBinary('sample.png', newer.slice().buffer)
        .then(() => done(new Blob([new Uint8Array(10)], { type })))
    })
  }
  const bytes = async () => new Uint8Array(await app.vault.readBinary(file('png')))

  it.each(['rotateImage', 'stripMetadata', 'reduceSize'])(
    '%s leaves the newer picture and says so',
    async (action) => {
      replacedMeanwhile()
      await press('png', action)
      expect(await bytes()).toEqual(newer)
      expect(Notice.shown).toEqual([
        'sample.png changed in the meantime, so it was left as it is. Try again.',
      ])
    }
  )

  it.each(['rotateImage', 'stripMetadata', 'reduceSize'])(
    '%s writes the redrawn picture when nothing else did',
    async (action) => {
      await press('png', action)
      expect(await bytes()).toEqual(new Uint8Array(10))
    }
  )
})
