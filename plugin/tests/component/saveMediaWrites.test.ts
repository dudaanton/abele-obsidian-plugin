/** A picture saved from the web while its note does not stand still. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import SaveMediaModal from '@/components/SaveMediaModal.vue'
import { useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'

const net = vi.hoisted(() => ({ during: async (): Promise<unknown> => undefined }))
vi.mock('@/helpers/http', async (original) => ({
  ...(await original<typeof import('@/helpers/http')>()),
  request: vi.fn(async () => {
    await net.during()
    return {
      status: 200,
      headers: { 'content-type': 'image/png' },
      arrayBuffer: new TextEncoder().encode('sample binary').buffer,
    }
  }),
}))

const URL_A = 'https://media.sample.invalid/a.png'
const PATH = 'Notes/Sample.md'
type Item = { url: string; status: string; savedPath?: string }

let app: FakeApp
let wrapper: VueWrapper
let state: { scan(): Promise<void>; items: Item[]; downloadItem(item: Item): Promise<void> }

beforeEach(async () => {
  net.during = async () => undefined
  app = useVault([{ path: PATH, content: `Before\n![Quay](${URL_A})\n` }])
  wrapper = mount(SaveMediaModal, {
    shallow: true,
    global: { stubs: { ObsidianModal: { template: '<div><slot /></div>' } } },
  })
  state = (wrapper.vm as unknown as { $: { setupState: typeof state } }).$.setupState
  await state.scan()
})
afterEach(() => {
  wrapper.unmount()
  vi.restoreAllMocks()
})

it('keeps what was typed into the note during the download', async () => {
  const note = app.vault.getFileByPath(PATH)
  net.during = () => app.vault.modify(note, `Before\n![Quay](${URL_A})\nTyped meanwhile\n`)
  await state.downloadItem(state.items[0])
  const { savedPath } = state.items[0]
  expect(savedPath).toBeTruthy()
  expect(await app.vault.read(note)).toBe(`Before\n![[${savedPath}|Quay]]\nTyped meanwhile\n`)
})

it('points the note at the saved picture when it is renamed during the download', async () => {
  const note = app.vault.getFileByPath(PATH)
  net.during = () => app.fileManager.renameFile(note, 'Notes/Renamed.md')
  await state.downloadItem(state.items[0])
  const { savedPath } = state.items[0]
  expect(await app.vault.read(app.vault.getFileByPath('Notes/Renamed.md'))).toBe(
    `Before\n![[${savedPath}|Quay]]\n`
  )
})

it('keeps the address and offers it again when the note could not be written', async () => {
  const note = app.vault.getFileByPath(PATH)
  vi.spyOn(app.vault, 'process').mockRejectedValueOnce(new Error('locked'))
  await state.downloadItem(state.items[0])
  expect(state.items[0].status).toBe('error')
  expect(await app.vault.read(note)).toContain(URL_A)

  await state.downloadItem(state.items[0])
  expect(state.items[0].status).toBe('done')
  expect(await app.vault.read(note)).toBe(`Before\n![[${state.items[0].savedPath}|Quay]]\n`)
  expect(app.vault.getFiles().filter((f) => f.extension === 'png')).toHaveLength(1)
})
