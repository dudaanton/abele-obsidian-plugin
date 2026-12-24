/** "Remove with pictures": the pictures follow the gallery out of the note, never without it. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { Menu, Notice } from 'obsidian'
import GalleryView from '@/components/Gallery.vue'
import { Gallery } from '@/entities/Gallery'
import { parseImageLine } from '@/helpers/galleryUtils'
import { useVault } from '../helpers/testEnv'

const confirm = vi.hoisted(() => vi.fn(async () => true))
vi.mock('@/components/obsidian/dialogs', async (original) => ({
  ...(await original<typeof import('@/components/obsidian/dialogs')>()),
  confirmDialog: confirm,
}))
// The stand-in menu has no lifecycle; the gallery closes its menus when it goes.
Object.assign(Menu.prototype, { unload() {} })

beforeEach(() => {
  Notice.shown.length = 0
})
afterEach(() => vi.restoreAllMocks())

function open(removed: boolean) {
  const app = useVault([
    { path: 'sample.md', content: '' },
    { path: 'sample.png', content: '' },
  ])
  Object.assign(app.vault, { getResourcePath: (f: { path: string }) => `app://vault/${f.path}` })
  const gallery = new Gallery({
    file: null,
    sourcePath: 'sample.md',
    images: [parseImageLine('![[sample.png]]')!],
    layout: 'grid',
    height: 300,
    bg: true,
  })
  vi.spyOn(gallery, 'removeBlock').mockReturnValue(removed)
  const trash = vi.fn(async () => {})
  Object.assign(app.fileManager, { trashFile: trash })
  const wrapper = mount(GalleryView, { props: { gallery } })
  return { trash, wrapper, remove: () => (wrapper.vm as any).$.setupState.handleDeleteMenu('all') }
}

it('keeps the pictures when the gallery could not be taken out of the note', async () => {
  const { trash, wrapper, remove } = open(false)
  await remove()
  expect(trash).not.toHaveBeenCalled()
  expect(Notice.shown.at(-1)).toContain('Nothing was removed')
  wrapper.unmount()
})

it('moves the pictures to the trash once the gallery is gone', async () => {
  const { trash, wrapper, remove } = open(true)
  await remove()
  expect(trash).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})
