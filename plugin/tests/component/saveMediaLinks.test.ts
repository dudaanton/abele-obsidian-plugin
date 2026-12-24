/** What saving a picture from the web does to the rest of the note it is in. */
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import SaveMediaModal from '@/components/SaveMediaModal.vue'
import { useVault } from '../helpers/testEnv'

vi.mock('@/helpers/http', async (original) => ({
  ...(await original<typeof import('@/helpers/http')>()),
  request: vi.fn(async () => ({
    status: 200,
    headers: { 'content-type': 'image/png' },
    arrayBuffer: new TextEncoder().encode('sample binary').buffer,
  })),
}))
afterEach(() => vi.restoreAllMocks())

const URL_A = 'https://media.sample.invalid/a.png'

async function save(content: string) {
  const app = useVault([{ path: 'sample-note.md', content }])
  const wrapper = mount(SaveMediaModal, {
    shallow: true,
    global: { stubs: { ObsidianModal: { template: '<div><slot /></div>' } } },
  })
  try {
    const state = (wrapper.vm as any).$.setupState
    await state.scan()
    const item = state.items.find((i: { url: string }) => i.url === URL_A)
    await state.downloadItem(item)
    await flushPromises()
    const saved = state.items.find((i: { url: string }) => i.url === URL_A).savedPath as string
    expect(saved).toBeTruthy()
    return { saved, text: await app.vault.read(app.vault.getFileByPath('sample-note.md')!) }
  } finally {
    wrapper.unmount()
  }
}

it('keeps the caption, and a size after it', async () => {
  const { saved, text } = await save(
    `![Harbour at dusk](${URL_A})\n![](${URL_A})\n![Quay|300](${URL_A})`
  )
  expect(text).toBe(`![[${saved}|Harbour at dusk]]\n![[${saved}]]\n![[${saved}|Quay|300]]`)
})

it('leaves other addresses that begin the same, and plain links to the picture', async () => {
  const rest = `![Big](${URL_A}?size=large)\n[the original](${URL_A})\n${URL_A}`
  const { saved, text } = await save(`![Small](${URL_A})\n${rest}`)
  expect(text).toBe(`![[${saved}|Small]]\n${rest}`)
})

it('still points properties and HTML at the saved file', async () => {
  const { saved, text } = await save(
    `---\ncover: "${URL_A}"\n---\n<img alt="${URL_A}" src="${URL_A}">\n<video src='${URL_A}'></video>`
  )
  expect(text).toBe(
    `---\ncover: "${saved}"\n---\n<img alt="${URL_A}" src="${saved}">\n<video src='${saved}'></video>`
  )
})

it('writes a caption that cannot stand in a wikilink so that the link still works', async () => {
  const { saved, text } = await save(`![View [north](${URL_A})`)
  expect(text).toBe(`![[${saved}|View (north]]`)
})
