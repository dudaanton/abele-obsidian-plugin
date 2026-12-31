/**
 * A gallery drawn where nothing can be edited.
 *
 * Reading mode, an embed and a script view have no editor behind them, so the header's add,
 * edit, settings and delete would do nothing there. They are not shown at all; the pictures
 * and the viewer are.
 */
import { describe, it, expect, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import GalleryView from '@/components/Gallery.vue'
import { Gallery } from '@/entities/Gallery'
import { GlobalStore } from '@/stores/GlobalStore'
import { parseImageLine } from '@/helpers/galleryUtils'
import { useVault } from '../helpers/testEnv'

vi.mock('obsidian', async (importOriginal) => {
  const obsidian = await importOriginal<typeof import('obsidian')>()
  return {
    ...obsidian,
    Menu: class extends obsidian.Menu {
      unload() {}
    },
  }
})

function gallery(readonly: boolean, layout = 'grid', line = '![[a.jpg]]') {
  const app = useVault([{ path: 'Notes/A.md', content: '' }, { path: 'Attachments/a.jpg', content: '' }])
  ;(
    app.vault as unknown as { getResourcePath: (f: { path: string }) => string }
  ).getResourcePath = (f) => `app://vault/${f.path}?1`
  return new Gallery({
    file: null,
    sourcePath: 'Notes/A.md',
    images: [parseImageLine(line)!],
    layout,
    height: 300,
    bg: true,
    readonly,
  })
}

describe('a read-only gallery', () => {
  it('shows the pictures and none of the editing controls', () => {
    const w = mount(GalleryView, { props: { gallery: gallery(true) } })

    expect(w.find('.abele-gallery__header').exists()).toBe(false)
    expect(w.classes()).toContain('abele-gallery_readonly')
    expect(w.find('.abele-gallery__image').attributes('src')).toBe('app://vault/Attachments/a.jpg?1')
  })

  it('is the editable one everywhere else', () => {
    const w = mount(GalleryView, { props: { gallery: gallery(false) } })

    expect(w.find('.abele-gallery__header').exists()).toBe(true)
  })

  it('does not turn into a drop target', async () => {
    const w = mount(GalleryView, { props: { gallery: gallery(true) } })

    await w.trigger('dragenter', { dataTransfer: { types: ['Files'], files: [] } })

    expect(w.classes()).not.toContain('abele-gallery_dragging')
    expect(w.find('.abele-gallery__drop-zone').exists()).toBe(false)
  })
})

describe('dropping files from the system onto an editable gallery', () => {
  it('copies pictures and videos into the note attachment folder and adds them to the gallery', async () => {
    const item = gallery(false)
    const addImages = vi.spyOn(item, 'addImages').mockReturnValue(true)
    const { app } = GlobalStore.getInstance()
    ;(app.vault as unknown as { getConfig: () => string }).getConfig = () => './Media'

    const photo = new File(['photo'], 'summer.jpg', { type: 'image/jpeg' })
    const video = new File(['video'], 'walk.mp4', { type: 'video/mp4' })
    const text = new File(['notes'], 'notes.txt', { type: 'text/plain' })
    for (const file of [photo, video, text]) {
      Object.defineProperty(file, 'arrayBuffer', {
        value: async () => new TextEncoder().encode(await file.text()).buffer,
      })
    }

    const w = mount(GalleryView, { props: { gallery: item } })
    const transfer = { types: ['Files'], files: [photo, video, text] }
    await w.trigger('dragenter', { dataTransfer: transfer })

    expect(w.classes()).toContain('abele-gallery_dragging')
    expect(w.find('.abele-gallery__drop-zone').text()).toContain('Drop')

    await w.trigger('drop', { dataTransfer: transfer })
    await flushPromises()

    expect(w.classes()).not.toContain('abele-gallery_dragging')
    expect(app.vault.getAbstractFileByPath('Notes/Media/summer.jpg')).not.toBeNull()
    expect(app.vault.getAbstractFileByPath('Notes/Media/walk.mp4')).not.toBeNull()
    expect(app.vault.getAbstractFileByPath('Notes/Media/notes.txt')).toBeNull()
    expect(addImages).toHaveBeenCalledWith(['Notes/Media/summer.jpg', 'Notes/Media/walk.mp4'])
  })
})

describe('a gallery using the same-folder attachment setting', () => {
  it('puts dropped images beside the note, without trying to create ./', async () => {
    const item = gallery(false)
    const { app } = GlobalStore.getInstance()
    ;(app.vault as unknown as { getConfig: () => string }).getConfig = () => './'
    const createFolder = vi.spyOn(app.vault, 'createFolder').mockRejectedValue(new Error('Folder already exists.'))
    const addImages = vi.spyOn(item, 'addImages').mockReturnValue(true)
    const photo = new File(['sample'], 'sample-photo.jpg', { type: 'image/jpeg' })
    Object.defineProperty(photo, 'arrayBuffer', { value: async () => new TextEncoder().encode('sample').buffer })
    const w = mount(GalleryView, { props: { gallery: item } })
    await w.trigger('drop', { dataTransfer: { types: ['Files'], files: [photo] } })
    await flushPromises()
    expect(createFolder).not.toHaveBeenCalled()
    expect(addImages).toHaveBeenCalledWith(['Notes/sample-photo.jpg'])
    expect(app.vault.getAbstractFileByPath('Notes/sample-photo.jpg')).not.toBeNull()
  })
})

describe('a picture that is not in the vault yet', () => {
  it('shows up as soon as it arrives, without the note being opened again', async () => {
    // On a phone the note often arrives from sync before its attachment does.
    const item = gallery(true)
    const app = GlobalStore.getInstance().app as unknown as ReturnType<typeof useVault>
    const arrived = app.vault.getAbstractFileByPath('Attachments/a.jpg')
    const resolve = app.metadataCache.getFirstLinkpathDest.bind(app.metadataCache)
    let there = false
    app.metadataCache.getFirstLinkpathDest = (link, source) =>
      there ? resolve(link, source) : null

    const w = mount(GalleryView, { props: { gallery: item } })
    expect(w.find('.abele-gallery__image-error').exists()).toBe(true)

    there = true
    app.emit('vault', 'create', arrived)
    await flushPromises()

    expect(w.find('.abele-gallery__image-error').exists()).toBe(false)
    expect(w.find('.abele-gallery__image').attributes('src')).toBe(
      'app://vault/Attachments/a.jpg?1'
    )
  })
})

describe('an empty gallery', () => {
  const empty = (readonly: boolean) => {
    const item = gallery(readonly)
    item.images = []
    return item
  }

  it('says there are no pictures yet and offers to add some', () => {
    const w = mount(GalleryView, { props: { gallery: empty(false) } })
    expect(w.get('.abele-empty-state__title').text()).toBe('No pictures yet')
    const actions = w.get('.abele-gallery__empty-actions')
    expect(actions.findAll('button').map((button) => button.text())).toEqual([
      'Add files',
      'From the vault',
    ])
    expect(actions.get('button.mod-cta').text()).toBe('Add files')
  })

  it('offers nothing to add where it cannot be changed', () => {
    const w = mount(GalleryView, { props: { gallery: empty(true) } })
    expect(w.get('.abele-empty-state__title').text()).toBe('No pictures yet')
    expect(w.find('.abele-empty-state__action').exists()).toBe(false)
  })
})

describe('remote gallery media', () => {
  it.each(['grid', 'masonry', 'slider', 'column'])(
    'tries video after an image error in %s',
    async (layout) => {
      const path = `https://media.example/${layout}/original#t=1`
      const item = gallery(true, layout, `![Sample](${path})`)
      const wrapper = mount(GalleryView, { props: { gallery: item } })
      expect(wrapper.find('video').exists()).toBe(false)
      expect(wrapper.get('[data-gallery-index="0"]').classes()).toContain('abele-gallery__item--ambiguous')
      await wrapper.get('img').trigger('error')
      const player = wrapper.get('video')
      expect(player.attributes('src')).toBe(path)
      await player.trigger('loadedmetadata')
      expect(wrapper.get('video').element).toBe(player.element)
      wrapper.unmount()

      const redraw = mount(GalleryView, { props: { gallery: item } })
      expect(redraw.get('video').attributes('src')).toBe(path)
      redraw.unmount()
    }
  )

  it('reserves the slider controls area only while a video is visible', async () => {
    const item = gallery(true, 'slider', '![Sample](https://media.example/slider-controls/original)')
    item.images.push(parseImageLine('![[a.jpg]]')!)
    const wrapper = mount(GalleryView, { props: { gallery: item } })
    const slider = wrapper.get('.abele-gallery__slider')
    const frame = wrapper.get('.abele-gallery__slider-wrap')
    Object.defineProperty(slider.element, 'clientWidth', { value: 320 })
    expect(frame.classes()).not.toContain('abele-gallery__slider-wrap--video')
    await wrapper.get('img').trigger('error')
    expect(frame.classes()).toContain('abele-gallery__slider-wrap--video')
    slider.element.scrollLeft = 320
    await slider.trigger('scroll')
    expect(frame.classes()).not.toContain('abele-gallery__slider-wrap--video')
    slider.element.scrollLeft = 0
    await slider.trigger('scroll')
    expect(frame.classes()).toContain('abele-gallery__slider-wrap--video')
    wrapper.unmount()
  })

  it('keeps pending and failed attempts in the gallery that tried them', async () => {
    const item = gallery(true, 'grid', '![Missing](https://media.example/missing/original)')
    const wrapper = mount(GalleryView, { props: { gallery: item } })
    await wrapper.get('img').trigger('error')
    const other = mount(GalleryView, { props: { gallery: item } })
    expect(other.find('img').exists()).toBe(true)
    await wrapper.get('video').trigger('error')
    expect(other.find('img').exists()).toBe(true)
    other.unmount()
    expect(wrapper.find('.abele-gallery__image-error').exists()).toBe(true)
    wrapper.unmount()
    const redraw = mount(GalleryView, { props: { gallery: item } })
    expect(redraw.find('img').exists()).toBe(true)
    expect(redraw.find('video').exists()).toBe(false)
    redraw.unmount()
  })
})
