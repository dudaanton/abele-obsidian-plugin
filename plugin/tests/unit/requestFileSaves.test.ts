import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FileCollections,
  UnreadableRequestFile,
  type RequestFilePort,
} from '@/requests/FileCollections'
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

it('keeps an edit just typed when its tab is opened again before it is written', async () => {
  vi.useFakeTimers()
  const { file, port } = slowFile(two, 0)
  const { model, ids, address } = await opened(port)
  address(ids[0], 'typed')
  await model.open(ids[0])
  expect(model.entry(ids[0]).doc?.url).toBe('https://example.test/typed')
  await vi.advanceTimersByTimeAsync(5000)
  expect(file.text).toContain('/typed')
  model.destroy()
})

/** An edit the node was away for: typed, refused once, and still in the tab. */
async function refusedOnce() {
  vi.useFakeTimers()
  const { file, port } = slowFile(two, 0)
  const all = await opened(port)
  vi.spyOn(port, 'read').mockRejectedValueOnce(new Error('The node is away'))
  all.address(all.ids[0], 'typed')
  await vi.advanceTimersByTimeAsync(5000)
  expect(all.model.entry(all.ids[0]).error).toMatch(/Not saved: .*away/)
  expect(file.text).toBe(two)
  return { ...all, file, port, id: all.ids[0] }
}

it('keeps an edit that was not saved when its request is opened again', async () => {
  const { model, id } = await refusedOnce()
  await model.open(id)
  expect(model.entry(id).doc?.url).toBe('https://example.test/typed')
  expect(model.entry(id).error).toMatch(/Not saved/)
  model.destroy()
})

it('writes an edit that was not saved before it is sent or its tab closes', async () => {
  const { model, id, file } = await refusedOnce()
  await Promise.all([model.flush(id), vi.advanceTimersByTimeAsync(10)])
  expect(file.text).toContain('/typed')
  expect(model.entry(id).error).toBeUndefined()
  model.destroy()
})

it('still refuses an edit that was not saved once the file says something else', async () => {
  const { model, id, file } = await refusedOnce()
  file.text = two.replace('/first', '/outside')
  await expect(model.flush(id)).rejects.toThrow(/changed/)
  expect(file.text).toContain('/outside')
  expect(model.entry(id).doc?.url).toBe('https://example.test/typed')
  model.destroy()
})

/** An edit in conflict with a file changed outside, kept as a draft there unless `lost`. */
async function conflicted(lost = false) {
  const { file, port } = slowFile(two, 0)
  const draft = { kept: false, discarded: false }
  port.conflict = vi.fn(async () => {
    if (lost) throw new Error('The node is away')
    draft.kept = true
  })
  port.retained = () => draft.kept
  port.resolved = async () => {
    const settled = draft.kept && draft.discarded
    if (settled) draft.kept = false
    return settled
  }
  const all = await opened(port)
  all.address(all.ids[0], 'typed')
  file.text = two.replace('/first', '/outside')
  await expect(all.model.flush(all.ids[0])).rejects.toThrow(lost ? /away/ : /changed/)
  expect(port.conflict).toHaveBeenCalledOnce()
  return { ...all, file, port, draft, id: all.ids[0] }
}

it('says why an edit in conflict is not saved, and does not hand it over again', async () => {
  const { model, port, id } = await conflicted()
  await expect(model.flush(id)).rejects.toThrow(/Not saved: .*changed/)
  await expect(model.flush(id)).rejects.toThrow(/changed/)
  expect(port.conflict).toHaveBeenCalledOnce()
  expect(model.entry(id).doc?.url).toBe('https://example.test/typed')
  model.destroy()
})

it('goes on with the file once the edit in conflict was discarded there', async () => {
  const { model, port, id, file, draft } = await conflicted()
  draft.discarded = true
  await model.flush(id)
  expect(port.conflict).toHaveBeenCalledOnce()
  expect(file.text).toContain('/outside')
  expect(model.entry(id).doc?.url).toBe('https://example.test/outside')
  expect(model.entry(id).error).toBeUndefined()
  model.destroy()
})

it('hands an edit in conflict over again when nothing of it was kept', async () => {
  const { model, port, id } = await conflicted(true)
  await expect(model.flush(id)).rejects.toThrow(/away/)
  expect(port.conflict).toHaveBeenCalledTimes(2)
  model.destroy()
})

it('writes an edit that was not saved though the project cannot be listed', async () => {
  const { model, port, id, file } = await refusedOnce()
  vi.spyOn(port, 'list').mockRejectedValue(new Error('Request file discovery did not finish'))
  await Promise.all([model.flush(id), vi.advanceTimersByTimeAsync(10)])
  expect(file.text).toContain('/typed')
  model.destroy()
})

it('writes an edit that was not saved when the plugin unloads', async () => {
  const { model, port } = await refusedOnce()
  const last: string[] = []
  port.writeLast = async (_path, _base, text) => void last.push(text)
  model.destroy()
  expect(last).toEqual([two.replace('/first', '/typed')])
})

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
  // Handed over in this very turn: the shared connection closes in the same one, and sends what
  // it was given before that.
  expect(node.calls).toContain('http.v1.request.save')
  await vi.waitFor(() => expect(node.files.get(id)!.url).toBe('https://example.test/last'))
  expect(node.calls.filter((c) => c === 'http.v1.request.save')).toHaveLength(1)
})

/** A project of files by path; what a test changes is read at the next refresh. */
function project(contents: Record<string, string>) {
  return new FileCollections({
    list: async () => Object.keys(contents),
    read: async (file) => ({ text: contents[file], contentId: contents[file] }),
    write: async (file, _base, text) => {
      contents[file] = text
    },
    watch: async () => () => {},
  })
}

it.each(['{"dev": {', '[]', ''])(
  'keeps requests refreshing beside an environment file it cannot read: %j',
  async (broken) => {
    const contents: Record<string, string> = {
      'api/sample.http': 'GET {{base}}/first',
      'api/http-client.env.json': '{"dev":{"base":"https://example.test"}}',
      'web/other.http': 'GET {{base}}/web',
      'web/http-client.env.json': '{"dev":{"base":"https://web.example.test"}}',
    }
    const files = project(contents)
    await files.refresh()
    const known = files.environments[0]
    contents['api/http-client.env.json'] = broken
    contents['api/sample.http'] = 'GET {{base}}/second'
    contents['web/http-client.env.json'] = '{"dev":{"base":"https://web2.example.test"}}'
    await files.refresh()
    expect(files.collections[0].requests[0].doc.url).toBe('{{base}}/second')
    expect(files.collections[0].file.problem).toMatchObject({
      file: 'api/http-client.env.json',
      line: 1,
    })
    expect(files.collections[1].file.problem).toBeUndefined()
    // The last values read whole stay until the file is whole again.
    expect(files.environments[0]).toBe(known)
    expect(files.environments[1].doc.vars[0].value).toBe('https://web2.example.test')
    await expect(files.saveEnvironment(known.doc)).rejects.toThrow(/changed/)
    expect(contents['api/http-client.env.json']).toBe(broken)
    contents['api/http-client.env.json'] = '{"dev":{"base":"https://fixed.example.test"}}'
    await files.refresh()
    expect(files.collections[0].file.problem).toBeUndefined()
    expect(files.environments[0].doc.vars[0].value).toBe('https://fixed.example.test')
  }
)

it('offers no half-read environment when its private file is broken from the start', async () => {
  const files = project({
    'sample.http': 'GET {{base}}/first',
    'http-client.env.json': '{"dev":{"base":"https://public.example.test"}}',
    'http-client.private.env.json': '{"dev":',
  })
  await files.refresh()
  expect(files.collections[0].requests).toHaveLength(1)
  expect(files.collections[0].file.problem?.file).toBe('http-client.private.env.json')
  expect(files.environments).toEqual([])
})

it('keeps the other files refreshing beside one that is no text', async () => {
  const contents: Record<string, string> = {
    'binary.http': '',
    'sample.http': 'GET https://example.test/first',
  }
  const files = new FileCollections({
    list: async () => Object.keys(contents),
    read: async (file) => {
      if (file === 'binary.http') throw new UnreadableRequestFile(file)
      return { text: contents[file], contentId: contents[file] }
    },
    write: async () => {},
    watch: async () => () => {},
  })
  await files.refresh()
  expect(files.collections.map((c) => [c.file.path, c.requests.length])).toEqual([
    ['binary.http', 0],
    ['sample.http', 1],
  ])
  expect(files.collections[0].file.problem).toMatchObject({ file: 'binary.http', line: 1 })
})

it('writes the last edits of a file at once when the plugin unloads', async () => {
  const { file, port } = slowFile(two)
  const last: { path: string; base: string; text: string }[] = []
  port.writeLast = async (at, base, text) => {
    last.push({ path: at, base: base.text, text })
  }
  const { model, ids, address } = await opened(port)
  address(ids[0], 'one')
  address(ids[1], 'other')
  const read = vi.spyOn(port, 'read')
  model.destroy()
  // The connection is gone right after this call: nothing may wait for a later turn.
  expect(last).toEqual([
    { path, base: two, text: two.replace('/first', '/one').replace('/second', '/other') },
  ])
  await Promise.resolve()
  expect(read).not.toHaveBeenCalled()
  expect(file.writes).toBe(0)
})

it('keeps requests refreshing beside an environment file that is no text', async () => {
  const contents: Record<string, string> = {
    'sample.http': 'GET {{base}}/first',
    'http-client.env.json': '{"dev":{"base":"https://example.test"}}',
  }
  let binary = false
  const files = new FileCollections({
    list: async () => Object.keys(contents),
    read: async (file) => {
      if (binary && file.endsWith('.json')) throw new UnreadableRequestFile(file)
      return { text: contents[file], contentId: contents[file] }
    },
    write: async () => {},
    watch: async () => () => {},
  })
  await files.refresh()
  const known = files.environments[0]
  binary = true
  contents['sample.http'] = 'GET {{base}}/second'
  await files.refresh()
  expect(files.collections[0].requests[0].doc.url).toBe('{{base}}/second')
  expect(files.collections[0].file.problem).toMatchObject({ file: 'http-client.env.json', line: 1 })
  expect(files.environments).toEqual([known])
})

it('takes back the comment it wrote for a header once that header is written again', async () => {
  const text = 'GET https://example.test/a\n# X-One: a note of the file\nX-One: 1\nX-Two: 2\n'
  const contents: Record<string, string> = { 'sample.http': text }
  const files = project(contents)
  await files.refresh()
  const { id, doc: shown } = files.collections[0].requests[0]
  // The tab keeps the header it switched off, though the file read again has none.
  const save = async (value: string, off: boolean) => {
    files.beginEdit(id)
    await files.save(id, {
      ...shown,
      headers: [
        { key: 'X-One', value, ...(off ? { off: true } : {}) },
        { key: 'X-Two', value: '2' },
      ],
    })
    return contents['sample.http']
  }
  const off = (value: string) => text.replace('\nX-One: 1', `\n# X-One: ${value}`)
  expect(await save('1', true)).toBe(off('1'))
  expect(await save('2', true)).toBe(off('2'))
  expect(await save('3', true)).toBe(off('3'))
  expect(await save('3', false)).toBe(text.replace('X-One: 1', 'X-One: 3'))
})

it('keeps the comment of a switched-off header the tab no longer holds', async () => {
  const contents: Record<string, string> = {
    'sample.http': 'GET https://example.test/a\nX-One: 1\nX-Two: 2\n',
  }
  const files = project(contents)
  await files.refresh()
  const { id, doc: shown } = files.collections[0].requests[0]
  files.beginEdit(id)
  await files.save(id, {
    ...shown,
    headers: shown.headers.map((h) => (h.key === 'X-One' ? { ...h, off: true } : h)),
  })
  files.beginEdit(id)
  await files.save(id, { ...files.get(id).doc, headers: [{ key: 'X-Two', value: '3' }] })
  expect(contents['sample.http']).toBe('GET https://example.test/a\n# X-One: 1\nX-Two: 3\n')
})

describe('an environment of a project file changed while its dialog is open', () => {
  const PUBLIC = 'http-client.env.json'
  const PRIVATE = 'http-client.private.env.json'
  const opened = async (extra: Record<string, string> = {}) => {
    const contents: Record<string, string> = {
      'sample.http': 'GET {{host}}/first',
      [PUBLIC]: '{"dev":{"host":"https://one.example.test","path":"a"}}',
      ...extra,
    }
    const files = project(contents)
    await files.refresh()
    const { doc: env, id } = files.environments[0]
    const edited = JSON.parse(JSON.stringify(env)) as typeof env
    edited.vars.find((v) => v.key === 'path')!.value = 'b'
    return { contents, files, base: files.environmentBase(id), edited }
  }

  it('is not saved over what another device added, though the files were read again', async () => {
    const { contents, files, base, edited } = await opened()
    const theirs = '{"dev":{"host":"https://two.example.test","path":"a","region":"north"}}'
    contents[PUBLIC] = theirs
    await files.refresh()
    await expect(files.saveEnvironment(edited, base)).rejects.toThrow(/changed/)
    expect(contents[PUBLIC]).toBe(theirs)
  })

  it('leaves both its files alone when only the second one changed', async () => {
    const { contents, files, base, edited } = await opened({
      [PRIVATE]: '{"dev":{"region":"north"}}',
    })
    const before = contents[PUBLIC]
    contents[PRIVATE] = '{"dev":{"region":"south"}}'
    await files.refresh()
    await expect(files.saveEnvironment(edited, base)).rejects.toThrow(/changed/)
    expect(contents[PUBLIC]).toBe(before)
  })

  it('is saved when nothing changed', async () => {
    const { contents, files, base, edited } = await opened()
    await files.refresh()
    await files.saveEnvironment(edited, base)
    expect(JSON.parse(contents[PUBLIC]).dev.path).toBe('b')
  })
})
