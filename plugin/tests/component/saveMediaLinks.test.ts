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

async function save(content: string, propertiesAfterScan?: string) {
  const app = useVault([{ path: 'sample-note.md', content }])
  const wrapper = mount(SaveMediaModal, {
    shallow: true,
    global: { stubs: { ObsidianModal: { template: '<div><slot /></div>' } } },
  })
  try {
    const state = (wrapper.vm as any).$.setupState
    await state.scan()
    if (propertiesAfterScan !== undefined) state.setProps(propertiesAfterScan)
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

it('keeps the caption inside its cell when the picture stands in a table', async () => {
  const { saved, text } = await save(
    [
      `| ![Harbour](${URL_A}) | Notes |`,
      '| --- | :---: |',
      `| ![Quay](${URL_A}) | text |`,
      `| ![Pier\\|300](${URL_A}) | ![](${URL_A}) |`,
      '',
      `Left | right ![Mole](${URL_A})`,
      '',
      '> | Place |',
      '> |---|',
      `> | ![Dock](${URL_A}) |`,
      `![Shore](${URL_A})`,
    ].join('\n')
  )
  expect(text).toBe(
    [
      `| ![[${saved}\\|Harbour]] | Notes |`,
      '| --- | :---: |',
      `| ![[${saved}\\|Quay]] | text |`,
      `| ![[${saved}\\|Pier\\|300]] | ![[${saved}]] |`,
      '',
      `Left | right ![[${saved}|Mole]]`,
      '',
      '> | Place |',
      '> |---|',
      `> | ![[${saved}\\|Dock]] |`,
      `![[${saved}|Shore]]`,
    ].join('\n')
  )
})

it('leaves the caption out where the line may or may not be a table row', async () => {
  const { saved, text } = await save(
    `| ![Harbour](${URL_A}) | Notes |\n| --- |\n\n| A | B |\n|---|---|\n![Quay](${URL_A})`
  )
  expect(text).toBe(`| ![[${saved}]] | Notes |\n| --- |\n\n| A | B |\n|---|---|\n![[${saved}]]`)
})

it('updates every place the scan found, whatever Properties says by then', async () => {
  const { saved, text } = await save(`---\ncover: ${URL_A}\n---`, 'banner')
  expect(text).toBe(`---\ncover: ${saved}\n---`)
})

it('leaves alone a property named only after the scan', async () => {
  const { saved, text } = await save(`---\nphoto: ${URL_A}\n---\n![](${URL_A})`, 'photo')
  expect(text).toBe(`---\nphoto: ${URL_A}\n---\n![[${saved}]]`)
})

it('leaves a note alone where the picture is not chosen, though another note has it too', async () => {
  const app = useVault([
    { path: 'chosen-note.md', content: `![](${URL_A})` },
    { path: 'other-note.md', content: `![](${URL_A})` },
  ])
  const wrapper = mount(SaveMediaModal, {
    shallow: true,
    global: { stubs: { ObsidianModal: { template: '<div><slot /></div>' } } },
  })
  const read = (path: string) => app.vault.read(app.vault.getFileByPath(path)!)
  try {
    const state = (wrapper.vm as any).$.setupState
    await state.scan()
    const other = state.items.find((i: { filePath: string }) => i.filePath === 'other-note.md')
    state.toggle(other)
    await state.downloadAll()
    await flushPromises()

    expect(await read('chosen-note.md')).toMatch(/^!\[\[/)
    expect(await read('other-note.md')).toBe(`![](${URL_A})`)

    // It is still there to be chosen, and takes the file saved already.
    const left = state.items.find((i: { filePath: string }) => i.filePath === 'other-note.md')
    expect(left.status).toBe('pending')
    state.toggle(left)
    await state.downloadAll()
    expect(await read('other-note.md')).toBe(await read('chosen-note.md'))
  } finally {
    wrapper.unmount()
  }
})
