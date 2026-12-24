import { afterEach, expect, it, vi } from 'vitest'
import { FileCollections, type RequestFilePort } from '@/requests/FileCollections'
import { RequestsModel } from '@/requests/RequestsModel'
import { doc, fakeNode, ports } from '../helpers/requestsFakeNode'

const path = 'sample.http'
const two = 'GET https://example.test/first\n\n### Second\nGET https://example.test/second\n'

afterEach(() => vi.useRealTimers())

/** One file on a node that refuses a write while another is unfinished, as the draft store does. */
function slowFile(text: string, writeMs = 1000) {
  const file = { text, writes: 0 }
  let unfinished = false
  const port: RequestFilePort = {
    list: async () => [path],
    read: async () => ({ text: file.text, contentId: file.text }),
    write: async (_path, base, next) => {
      if (unfinished) throw new Error('Open the file to review its pending edit')
      unfinished = true
      await new Promise((resolve) => window.setTimeout(resolve, writeMs))
      unfinished = false
      if (base.text !== file.text) throw new Error('conflict')
      file.text = next
      file.writes++
    },
    watch: async () => () => {},
  }
  return { file, port }
}

async function opened(port: RequestFilePort) {
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'project-1', ports({ files: port }))
  await model.load()
  const ids = model.files!.collections[0].requests.map((r) => r.id)
  for (const id of ids) await model.open(id)
  const address = (id: string, url: string) =>
    model.change(id, { ...model.entry(id).doc!, url: `https://example.test/${url}` })
  return { node, model, ids, address }
}

it('saves an edit made while the previous one is still being written', async () => {
  vi.useFakeTimers()
  const { file, port } = slowFile(two)
  const { model, ids, address } = await opened(port)
  address(ids[0], 'one')
  await vi.advanceTimersByTimeAsync(500)
  address(ids[0], 'two')
  await vi.advanceTimersByTimeAsync(5000)
  expect(model.entry(ids[0]).error).toBeUndefined()
  expect(file.text).toBe(two.replace('/first', '/two'))
  expect(file.writes).toBe(2)
  await expect(model.flush(ids[0])).resolves.toBeUndefined()
  model.destroy()
})

it('saves edits of two requests of one file one after the other', async () => {
  vi.useFakeTimers()
  const { file, port } = slowFile(two)
  const { model, ids, address } = await opened(port)
  address(ids[0], 'one')
  address(ids[1], 'other')
  await vi.advanceTimersByTimeAsync(5000)
  expect(ids.map((id) => model.entry(id).error)).toEqual([undefined, undefined])
  expect(file.text).toBe(two.replace('/first', '/one').replace('/second', '/other'))
  model.destroy()
})

it('still refuses a newer edit when the file changed outside after the first was written', async () => {
  vi.useFakeTimers()
  const { file, port } = slowFile(two)
  const { model, ids, address } = await opened(port)
  address(ids[0], 'one')
  // Written from 400 ms to 1400 ms; the newer edit starts before that and waits until 1600 ms.
  await vi.advanceTimersByTimeAsync(1200)
  address(ids[0], 'two')
  await vi.advanceTimersByTimeAsync(250)
  expect(file.text).toContain('/one')
  file.text = file.text.replace('/one', '/outside')
  await model.refreshFiles()
  await vi.advanceTimersByTimeAsync(5000)
  expect(model.entry(ids[0]).error).toMatch(/changed/)
  expect(file.text).toContain('/outside')
  model.destroy()
})

it('counts a written edit as saved when the project cannot be listed again afterwards', async () => {
  const { file, port } = slowFile(two, 0)
  const files = new FileCollections(port)
  await files.refresh()
  const request = files.collections[0].requests[0]
  files.beginEdit(request.id)
  port.list = async () => {
    throw new Error('Request file discovery did not finish within 5 seconds.')
  }
  await files.save(request.id, { ...request.doc, url: 'https://example.test/one' })
  expect(file.text).toContain('/one')
  files.beginEdit(request.id)
  await files.save(request.id, { ...request.doc, url: 'https://example.test/two' })
  expect(file.text).toContain('/two')
})

it('writes edits still waiting when the plugin unloads', async () => {
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'project-1', ports())
  const id = 'Samples/Create sample.http'
  await model.load()
  await model.open(id)
  model.change(id, doc({ url: 'https://example.test/last' }))
  model.destroy()
  await vi.waitFor(() => expect(node.files.get(id)!.url).toBe('https://example.test/last'))
  expect(node.calls.filter((c) => c === 'http.v1.request.save')).toHaveLength(1)
})
