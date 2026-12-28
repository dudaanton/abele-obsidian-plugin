import { trackMigration } from '../helpers/migrateView'
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import GalleryViewer from '@/components/GalleryViewer.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { buildFakeVault } from '../helpers/fakeVault'
import { openImageInk } from '@/drawing/files'
import type { ViewerImage } from '@/helpers/viewerImage'
import { ShellModal } from '@/modal/ShellModal'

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
async function open(isActive?: () => boolean, entries: ViewerImage[] = images, snapshot = false) {
  ;(GlobalStore.getInstance() as any)._app = buildFakeVault([])
  wrapper = mount(GalleryViewer, {
    attachTo: isActive ? document.body : undefined,
    props: { images: entries, startIndex: 0, galleryFilePath: '', isActive, snapshot },
    global: { stubs: { teleport: true, ObsidianModal: { template: '<div><slot /></div>' } } },
  })
  await flushPromises()
  return wrapper
}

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
