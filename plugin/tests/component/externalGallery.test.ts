import { Menu } from 'obsidian'
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import GalleryView from '@/components/Gallery.vue'
import { Gallery } from '@/entities/Gallery'
import { parseImageLine } from '@/helpers/galleryUtils'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'

vi.mock('obsidian', async (importOriginal) => {
  const actual = await importOriginal<typeof import('obsidian')>()
  return {
    ...actual,
    Menu: class extends actual.Menu {
      unload() {}
    },
  }
})

afterEach(() => vi.unstubAllGlobals())

it.each(['grid', 'masonry', 'slider'])(
  'loads only visible rows and preserves links in %s galleries',
  async (layout) => {
    let report!: (entries: Partial<IntersectionObserverEntry>[]) => void
    const disconnect = vi.fn()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        unobserve() {}
        disconnect = disconnect
      }
    )
    const app = useVault([{ path: 'Media/sample.png.abele-ref', content: 'projection' }])
    Object.assign(app.vault, {
      getResourcePath: (file: { path: string }) => `app://vault/${file.path}?1`,
    })
    const manager = tokenOffloadsOf(app.vault, pathCoordinatorOf(app.vault))
    manager.remember('sample', [{ path: 'Media/sample.png', size: 100, mtime: 1 }], [])
    const hydrate = vi.fn(async () => {
      await app.vault.create('Media/sample.png', 'image bytes')
    })
    manager.hydrator('sample', hydrate)
    const gallery = new Gallery({
      file: null,
      sourcePath: 'sample.md',
      images: [parseImageLine('![[Media/sample.png]]')!],
      layout,
      height: 300,
      bg: true,
      readonly: true,
    })
    const wrapper = mount(GalleryView, { props: { gallery } })
    await flushPromises()
    const target = wrapper.get('[data-gallery-index]').element
    report([{ target, isIntersecting: false }])
    expect(hydrate).not.toHaveBeenCalled()
    report([{ target, isIntersecting: true }])
    await flushPromises()
    expect(hydrate).toHaveBeenCalledOnce()
    expect(wrapper.get('img').attributes('src')).toContain('Media/sample.png')
    expect(gallery.images[0].raw).toBe('![[Media/sample.png]]')
    wrapper.unmount()
    expect(disconnect).toHaveBeenCalled()
  }
)

it.each([
  ['![[Media/sample.png]]', 'Media/sample.png'],
  ['![](https://example.test/sample.png#image)', 'https://example.test/sample.png'],
])('sets a cover from reading view for %s', async (embed, cover) => {
  const app = useVault([
    { path: 'Sample.md', content: embed },
    { path: 'Media/sample.png', content: 'picture' },
  ])
  const config = AbeleConfig.getInstance()
  const previousAi = config.ai
  config.ai = { ...DEFAULT_AI_SETTINGS, enabled: false }
  const file = app.vault.getFileByPath('Sample.md')!
  const gallery = new Gallery({
    file,
    images: [parseImageLine(embed)!],
    layout: 'grid',
    height: 300,
    bg: true,
    readonly: true,
  })
  const wrapper = mount(GalleryView, {
    props: { gallery },
    global: { stubs: { teleport: true, ObsidianModal: { template: '<div><slot /></div>' } } },
  })
  const show = vi.spyOn(Menu.prototype, 'showAtPosition')
  try {
    await flushPromises()
    await wrapper.get('img.abele-gallery__image').trigger('click')
    await flushPromises()
    await wrapper.get('.abele-gallery-viewer img').trigger('load')
    await wrapper.get('.abele-gallery-viewer [aria-label^="More"]').trigger('click')
    const action = (show.mock.contexts[0] as Menu).items.find(
      (item) => item.title === 'Set as cover'
    )
    expect(action).toBeDefined()
    action?.handler?.()
    await flushPromises()
    expect(app.metadataCache.getFileCache(file)?.frontmatter?.cover).toBe(cover)
  } finally {
    wrapper.unmount()
    show.mockRestore()
    config.ai = previousAi
  }
})
