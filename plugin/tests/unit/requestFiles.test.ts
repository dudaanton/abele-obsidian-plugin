import { describe, expect, it, vi } from 'vitest'
import { parseRequestFile, replaceRequestBlock } from '@/requests/files'
import { addressOf } from '@/requests/resolve'
import type { RequestDoc } from '@/requests/wire'
import { FileCollections } from '@/requests/FileCollections'
import { validateParams } from '@abele/node-protocol'

const source =
  '# @name create\nPOST https://example.test/items\n\n{}\n### Read\nGET https://example.test/items/{{create.response.body.$.id}}\n### Broken\nnot an address\n'

it('resolves file environment variables and preserves its display label in send metadata', async () => {
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const node = fakeNode()
  vi.spyOn(node.rpc, 'status').mockResolvedValue({
    send: {
      id: 'sample-send',
      at: '2026-01-01T00:00:00.000Z',
      method: 'GET',
      url: 'https://example.test/sample',
    },
    outcome: {
      state: 'answered',
      response: { status: 200, reason: 'OK', ms: 1, bytes: 2, headers: [], body: '{}' },
    },
  })
  const model = new RequestsModel(
    node.rpc,
    'project-1',
    ports({
      files: {
        list: async () => ['sample.http', 'http-client.env.json'],
        read: async (path) => ({
          text: path.endsWith('.json')
            ? JSON.stringify({ dev: { base: 'https://example.test' } })
            : 'GET {{base}}/sample',
          contentId: 'sample',
        }),
        write: async () => {},
        watch: async () => () => {},
      },
    })
  )
  try {
    await model.load()
    const environment = model.files!.environments[0].id
    await model.selectEnvironment(environment)
    const id = model.files!.collections[0].requests[0].id
    await model.send(id, { interactive: true })
    expect(node.sent[0].url).toBe('https://example.test/sample')
    expect(node.sent[0].environment).toBe(environment)
  } finally {
    model.destroy()
  }
})

it.fails('BUG: the send protocol rejects file environment display labels', () => {
  expect(() =>
    validateParams('http.v1.send', {
      project_id: 'sample-project',
      environment: 'http-client.env.json · local',
      method: 'GET',
      url: 'https://example.test/sample',
      headers: [],
      secrets: [],
    })
  ).not.toThrow()
})

describe('project request files', () => {
  it('keeps origins, named requests and partial parsing problems', () => {
    const result = parseRequestFile('api/sample.http', source)
    expect(result.requests.map((r) => r.origin)).toEqual([
      { file: 'api/sample.http', line: 2 },
      { file: 'api/sample.http', line: 6 },
    ])
    expect(result.requests[0].captureName).toBe('create')
    expect(result.problems).toEqual([{ line: 8, text: expect.any(String) }])
  })
  it('shows source scripts without adding them to the outgoing body', () => {
    const result = parseRequestFile(
      'sample.http',
      'POST https://example.test\n\n{}\n> {% client.global.set("id", 1); %}'
    )
    expect(result.requests[0].doc.body?.text).toBe('{}')
    expect(result.requests[0].script).toContain('client.global.set')
    expect(result.requests[0].doc.scripts).toEqual({})
  })
  it('changes only the chosen block and preserves line endings', () => {
    const text = source.replaceAll('\n', '\r\n')
    const parsed = parseRequestFile('sample.http', text)
    const changed = replaceRequestBlock(text, parsed.requests[1], {
      ...parsed.requests[1].doc,
      url: 'https://example.test/other',
    })
    expect(changed).toContain('GET https://example.test/other\r\n### Broken\r\nnot an address')
    expect(changed.slice(0, changed.indexOf('### Read'))).toBe(
      text.slice(0, text.indexOf('### Read'))
    )
  })
  it('discovers through a port, scopes captures and refuses stale writes', async () => {
    let text = source
    const write = vi.fn(async () => {})
    const files = new FileCollections({
      list: async () => ['sample.http', 'other.rest', 'plain.bru'],
      read: async (path) => ({
        text:
          path === 'sample.http' ? text : 'GET https://example.test/{{create.response.body.id}}',
        contentId: text,
      }),
      write,
      watch: async () => () => {},
    })
    await files.refresh()
    expect(files.collections).toHaveLength(2)
    const [create, read] = files.collections[0].requests
    expect(files.captures(read.id)[0].value).toBeUndefined()
    files.capture(create.id, {
      status: 201,
      body: '{"id":"sample-42"}',
      headers: [{ key: 'Location', value: '/sample-42' }],
    })
    expect(files.captures(read.id)[0].value).toBe('sample-42')
    expect(files.captures(files.collections[1].requests[0].id)[0].value).toBeUndefined()
    text += '# external edit\n'
    await expect(
      files.save(read.id, { ...read.doc, url: 'https://example.test/new' })
    ).rejects.toThrow(/changed/)
    expect(write).not.toHaveBeenCalled()
  })
  it('marks deleted files gone while retaining an open entry', async () => {
    let paths = ['sample.http']
    const files = new FileCollections({
      list: async () => paths,
      read: async () => ({ text: source, contentId: 'v1' }),
      write: async () => {},
      watch: async () => () => {},
    })
    await files.refresh()
    const id = files.collections[0].requests[0].id
    paths = []
    await files.refresh()
    expect(files.collections).toEqual([])
    expect(files.get(id)?.gone).toBe(true)
  })
})

it('does not adopt an external baseline while an edit is pending', async () => {
  let text = source
  const write = vi.fn(async () => {})
  const files = new FileCollections({
    list: async () => ['sample.http'],
    read: async () => ({ text, contentId: text }),
    write,
    watch: async () => () => {},
  })
  await files.refresh()
  const request = files.collections[0].requests[0]
  files.beginEdit(request.id)
  text = text.replace('{}', '{"external":true}')
  await files.refresh()
  await expect(
    files.save(request.id, { ...request.doc, url: 'https://example.test/new' })
  ).rejects.toThrow(/changed/)
  expect(write).not.toHaveBeenCalled()
})

it('reads merged file environments and moves an exposed secret only on an explicit action', async () => {
  const contents: Record<string, string> = {
    'sample.http': source,
    'http-client.env.json': JSON.stringify({
      dev: { base: 'https://example.test', token: 'sample-secret' },
    }),
    'http-client.private.env.json': JSON.stringify({ dev: { password: 'sample-password' } }),
  }
  const write = vi.fn(async (path: string, _base: unknown, text: string) => {
    contents[path] = text
  })
  const files = new FileCollections({
    list: async () => Object.keys(contents),
    read: async (path) => ({ text: contents[path], contentId: contents[path] }),
    write,
    writeSensitive: write,
    watch: async () => () => {},
  })
  await files.refresh()
  expect(files.environments[0].doc.vars).toHaveLength(3)
  expect(write).not.toHaveBeenCalled()
  const put = vi.fn(async () => 'sample-key')
  await files.moveSecret(files.environments[0].id, 'token', put)
  expect(put).toHaveBeenCalledWith('token', 'sample-secret')
  expect(contents['http-client.env.json']).not.toContain('sample-secret')
  expect(contents['http-client.env.json']).toContain('${abele_key:sample-key}')
  expect(contents['http-client.private.env.json']).toContain('sample-password')
})

it('blocks a dependent send, sends a chain in order, and stops on an error answer', async () => {
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const node = fakeNode()
  const file =
    '# @name create\nPOST https://example.test/items\n\n{}\n### Read\nGET https://example.test/items/{{create.response.body.$.id}}\n### Later\nGET https://example.test/later'
  const model = new RequestsModel(
    node.rpc,
    'project-1',
    ports({
      files: {
        list: async () => ['sample.http'],
        read: async () => ({ text: file, contentId: 'v1' }),
        write: async () => {},
        watch: async () => () => {},
      },
    })
  )
  await model.load()
  const [create, read] = model.files!.collections[0].requests
  await expect(model.send(read.id, { interactive: true })).rejects.toThrow(/Send create first/)
  expect(node.sent).toHaveLength(0)
  vi.spyOn(node.rpc, 'status')
    .mockResolvedValueOnce({
      send: { id: 'first', at: new Date().toISOString(), method: 'POST', url: '' },
      outcome: {
        state: 'answered',
        response: {
          status: 201,
          reason: 'Created',
          ms: 1,
          bytes: 10,
          headers: [],
          body: '{"id":"sample-id"}',
        },
      },
    })
    .mockResolvedValueOnce({
      send: { id: 'second', at: new Date().toISOString(), method: 'GET', url: '' },
      outcome: {
        state: 'answered',
        response: { status: 500, reason: 'Error', ms: 1, bytes: 2, headers: [], body: '{}' },
      },
    })
  await model.sendAll('sample.http', { interactive: true })
  expect(node.sent).toHaveLength(2)
  expect(node.sent[1].url).toBe('https://example.test/items/sample-id')
  expect(node.sent[0]).not.toHaveProperty('request_id')
  expect(model.entry(create.id).outcome?.kind).toBe('answered')
})

it('preserves literal headers and body comments when editing only the address', () => {
  const text =
    '### Sample\r\nGET https://example.test/old\r\n# header note\r\nX-Sample: value\r\n\r\n# literal body line\r\n'
  const request = parseRequestFile('sample.http', text).requests[0]
  expect(
    replaceRequestBlock(text, request, { ...request.doc, url: 'https://example.test/new' })
  ).toBe(text.replace('/old', '/new'))
})

it('keeps a named request identity when a block is inserted ahead of it', () => {
  const before = parseRequestFile('sample.http', source).requests[0]
  const after = parseRequestFile('sample.http', 'GET https://example.test/first\n###\n' + source)
    .requests[1]
  expect(after.id).toBe(before.id)
})

it('does not serialize an existing exposed environment secret during an ordinary save', async () => {
  const files = new FileCollections({
    list: async () => ['sample.http', 'http-client.env.json'],
    read: async (path) => ({
      text: path.endsWith('.json') ? '{"dev":{"token":"sample-secret"}}' : source,
      contentId: 'v1',
    }),
    write: vi.fn(),
    watch: async () => () => {},
  })
  await files.refresh()
  await expect(files.saveEnvironment(files.environments[0].doc)).rejects.toThrow(/Move secrets/)
  expect(files.port.write).not.toHaveBeenCalled()
})

it('reports malformed headers without dropping the other requests', () => {
  const parsed = parseRequestFile(
    'sample.http',
    'GET https://example.test\nnot a header\n\n### Next\nGET https://example.test/next'
  )
  expect(parsed.requests).toHaveLength(2)
  expect(parsed.problems).toContainEqual({ line: 2, text: expect.any(String) })
})

it('releases a delayed watch from an older view lifetime', async () => {
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  let finish!: (stop: () => void) => void
  const release = vi.fn()
  const watch = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValue(() => {})
  const model = new RequestsModel(
    fakeNode().rpc,
    'sample-project',
    ports({
      files: {
        list: async () => [],
        read: async () => ({ text: '', contentId: '' }),
        write: async () => {},
        watch,
      },
    })
  )
  const first = model.followFiles()
  first()
  const second = model.followFiles()
  finish(release)
  await Promise.resolve()
  await Promise.resolve()
  expect(release).toHaveBeenCalledOnce()
  second()
  model.destroy()
})

it('does not silently send edits after a background save conflict', async () => {
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const node = fakeNode()
  let text = source
  const model = new RequestsModel(
    node.rpc,
    'sample-project',
    ports({
      files: {
        list: async () => ['sample.http'],
        read: async () => ({ text, contentId: text }),
        write: async () => {},
        watch: async () => () => {},
      },
    })
  )
  await model.load()
  const id = model.files!.collections[0].requests[0].id
  await model.open(id)
  const changed = { ...model.entry(id).doc!, url: 'https://example.test/edited' }
  vi.useFakeTimers()
  model.change(id, changed)
  text += '# external\n'
  try {
    // A later send must not bypass a failed conditional save.
    await expect(model.flush(id)).rejects.toThrow(/changed/)
    await model.refreshFiles()
    expect(model.entry(id).doc?.url).toBe(changed.url)
    await expect(model.send(id, { interactive: true })).rejects.toThrow(/changed/)
    expect(node.sent).toHaveLength(0)
  } finally {
    vi.useRealTimers()
    model.destroy()
  }
})

it('edits a Bruno URL without duplicating query parameters or rewriting unrelated blocks', () => {
  const text =
    'meta {\n  name: Sample\n  type: http\n  seq: 2\n}\n\nget {\n  url: https://example.test/old\n  body: none\n  auth: none\n}\n\nparams:query {\n  page: 2\n}\n\nheaders {\n  X-Sample: value\n}\n'
  const request = parseRequestFile('collection/sample.bru', text).requests[0]
  const changed = replaceRequestBlock(text, request, {
    ...request.doc,
    url: 'https://example.test/new',
  })
  expect(changed).toBe(text.replace('/old', '/new'))
})

it('orders a Bruno collection by sequence and keeps problems at their actual source', async () => {
  const files = new FileCollections({
    list: async () => ['api/bruno.json', 'api/a.bru', 'api/b.bru'],
    read: async (path) => ({
      text: `meta {\n  name: ${path}\n  seq: ${path.endsWith('a.bru') ? 2 : 1}\n}\nget {\n  url: https://example.test\n}`,
      contentId: path,
    }),
    write: async () => {},
    watch: async () => () => {},
  })
  await files.refresh()
  expect(files.collections[0].requests.map((r) => r.origin.file)).toEqual([
    'api/b.bru',
    'api/a.bru',
  ])
})

it('lists exposed secrets from both environment files even when one shadows the other', async () => {
  const files = new FileCollections({
    list: async () => ['sample.http', 'http-client.env.json', 'http-client.private.env.json'],
    read: async (path) => ({
      text: path.endsWith('.json') ? '{"dev":{"token":"sample-secret"}}' : source,
      contentId: path,
    }),
    write: async () => {},
    watch: async () => () => {},
  })
  await files.refresh()
  expect(files.environments[0].exposed).toEqual([
    { key: 'token', file: 'http-client.env.json' },
    { key: 'token', file: 'http-client.private.env.json' },
  ])
})

it('reads source credentials and body comments without applying clipboard import filtering', () => {
  const parsed = parseRequestFile(
    'sample.http',
    'POST https://example.test\nAuthorization: Bearer sample-source-token\n\n# literal body text'
  )
  expect(parsed.requests[0].doc.headers).toEqual([
    { key: 'Authorization', value: 'Bearer sample-source-token' },
  ])
  expect(parsed.requests[0].doc.body?.text).toBe('# literal body text')
})

it('does not block the producer on an unused file variable that reads its own answer', async () => {
  const text =
    '@itemId = {{create.response.body.$.id}}\n### Create\n# @name create\nPOST https://example.test/items\n\n{}\n### Read\nGET https://example.test/items/{{itemId}}'
  const files = new FileCollections({
    list: async () => ['sample.http'],
    read: async () => ({ text, contentId: 'v1' }),
    write: async () => {},
    watch: async () => () => {},
  })
  await files.refresh()
  const [create, read] = files.collections[0].requests
  expect(files.captures(create.id)).toEqual([])
  files.capture(create.id, { status: 201, headers: [], body: '{"id":"sample-id"}' })
  expect(files.values(read.id).itemId).toBe('sample-id')
})

it('never turns a deleted file environment into a saved environment', async () => {
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const node = fakeNode()
  let paths = ['sample.http', 'http-client.env.json']
  const model = new RequestsModel(
    node.rpc,
    'sample-project',
    ports({
      files: {
        list: async () => paths,
        read: async (path) => ({
          text: path.endsWith('.json') ? '{"dev":{"token":"sample-private-value"}}' : source,
          contentId: path,
        }),
        write: async () => {},
        watch: async () => () => {},
      },
    })
  )
  await model.load()
  const edit = model.files!.environments[0].doc
  paths = ['sample.http']
  await model.refreshFiles()
  const save = vi.spyOn(node.rpc, 'saveEnvironment')
  await expect(model.saveEnvironment(edit)).rejects.toThrow(/gone/)
  expect(save).not.toHaveBeenCalled()
})

it('resolves response headers case-insensitively and JSON array paths', async () => {
  const text =
    '# @name create\nPOST https://example.test/items\n\n{}\n### Next\nGET https://example.test/items/{{create.response.body.$.items[0].id}}\nX-Location: {{create.response.headers.Location}}'
  const files = new FileCollections({
    list: async () => ['sample.http'],
    read: async () => ({ text, contentId: 'v1' }),
    write: async () => {},
    watch: async () => () => {},
  })
  await files.refresh()
  const [create, next] = files.collections[0].requests
  files.capture(create.id, {
    status: 201,
    headers: [{ key: 'location', value: 'https://example.test/items/sample-id' }],
    body: '{"items":[{"id":"sample-id"}]}',
  })
  expect(files.values(next.id)).toMatchObject({
    'create.response.body.$.items[0].id': 'sample-id',
    'create.response.headers.Location': 'https://example.test/items/sample-id',
  })
})

it.each([{ headers: [] }, { headers: [{ key: 'X-Sample', value: 'new' }] }])(
  'replaces unterminated HTTP headers with %j',
  ({ headers }) => {
    const text = 'GET https://example.test\nX-Sample: old'
    const request = parseRequestFile('sample.http', text).requests[0]
    const changed = replaceRequestBlock(text, request, { ...request.doc, headers })
    expect(parseRequestFile('sample.http', changed).requests[0].doc.headers).toEqual(headers)
  }
)

it('round trips edited Bruno form fields, including repeated and escaped values', () => {
  const text =
    'meta {\n  name: Form\n}\npost {\n  url: https://example.test\n  body: form-urlencoded\n}\nbody:form-urlencoded {\n  qty: 1\n}\n'
  const request = parseRequestFile('sample.bru', text).requests[0]
  const body = { format: 'form' as const, text: 'qty=2&label=a%2Bb%3Ac&qty=3' }
  const changed = replaceRequestBlock(text, request, { ...request.doc, body })
  expect(parseRequestFile('sample.bru', changed).requests[0].doc.body).toEqual(body)
})

it('releases a conflicted edit only after explicit source resolution', async () => {
  let text = source
  let resolved = false
  const files = new FileCollections({
    list: async () => ['sample.http'],
    read: async () => ({ text, contentId: text }),
    write: async (_path, _base, next) => {
      text = next
    },
    conflict: async () => {},
    resolved: async () => resolved,
    watch: async () => () => {},
  })
  await files.refresh()
  const request = files.collections[0].requests[0]
  files.beginEdit(request.id)
  text += '# external\n'
  await expect(
    files.save(request.id, { ...request.doc, url: 'https://example.test/new' })
  ).rejects.toThrow(/changed/)
  await files.refresh()
  expect(files.isEditing(request.id)).toBe(true)
  resolved = true
  await files.refresh()
  expect(files.isEditing(request.id)).toBe(false)
  files.beginEdit(request.id)
  await files.save(request.id, {
    ...files.get(request.id)!.doc,
    url: 'https://example.test/resolved',
  })
  expect(text).toContain('https://example.test/resolved')
})

it('never routes secret migration through durable file drafts, even with other literals present', async () => {
  const text = JSON.stringify({ dev: { token: 'sample-token', password: 'sample-password' } })
  const write = vi.fn(async () => {})
  const writeSensitive = vi.fn(async () => {
    throw new Error('interrupted')
  })
  const files = new FileCollections({
    list: async () => ['sample.http', 'http-client.env.json'],
    read: async (path) => ({ text: path.endsWith('.json') ? text : source, contentId: path }),
    write,
    writeSensitive,
    watch: async () => () => {},
  })
  await files.refresh()
  await expect(
    files.moveSecret(files.environments[0].id, 'token', async () => 'sample-key')
  ).rejects.toThrow('interrupted')
  expect(write).not.toHaveBeenCalled()
  expect(writeSensitive).toHaveBeenCalledOnce()
})

it('adopts a source-editor resolution instead of replaying a queued request edit', async () => {
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  let text = 'GET https://example.test/original'
  let resolved = false
  const model = new RequestsModel(
    fakeNode().rpc,
    'project-1',
    ports({
      files: {
        list: async () => ['sample.http'],
        read: async () => ({ text, contentId: text }),
        write: async (_path, _base, next) => {
          text = next
        },
        conflict: async () => {},
        resolved: async () => resolved,
        watch: async () => () => {},
      },
    })
  )
  try {
    await model.load()
    const id = model.files!.collections[0].requests[0].id
    await model.open(id)
    model.change(id, { ...model.entry(id).doc!, url: 'https://example.test/local' })
    text = 'GET https://example.test/external'
    await expect(model.flush(id)).rejects.toThrow(/changed/)
    model.change(id, { ...model.entry(id).doc!, url: 'https://example.test/queued' })
    text = 'GET https://example.test/resolved'
    resolved = true
    await model.refreshFiles()
    expect(model.entry(id).doc!.url).toBe('https://example.test/resolved')
    await model.flush(id)
    expect(text).toBe('GET https://example.test/resolved')
    expect(model.entry(id).error).toBeUndefined()
  } finally {
    model.destroy()
  }
})

it.each([
  'label=hello%20',
  '~enabled=yes&qty=2',
  '=value&qty=2',
  '%20label=value',
  'label=value%09',
])('refuses a Bruno form payload it cannot preserve: %s', (payload) => {
  const text =
    'post {\n  url: https://example.test\n  body: form-urlencoded\n}\nbody:form-urlencoded {\n  qty: 1\n}\n'
  const request = parseRequestFile('sample.bru', text).requests[0]
  expect(() =>
    replaceRequestBlock(text, request, { ...request.doc, body: { format: 'form', text: payload } })
  ).toThrow(/cannot be represented/)
})

it('keeps an unrepresentable Bruno form unsaved and exposes the save error', async () => {
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const text =
    'post {\n  url: https://example.test\n  body: form-urlencoded\n}\nbody:form-urlencoded {\n  qty: 1\n}\n'
  const write = vi.fn(async () => {})
  const model = new RequestsModel(
    fakeNode().rpc,
    'project-1',
    ports({
      files: {
        list: async () => ['bruno.json', 'sample.bru'],
        read: async () => ({ text, contentId: 'sample-version' }),
        write,
        watch: async () => () => {},
      },
    })
  )
  try {
    await model.load()
    const id = model.files!.collections[0].requests[0].id
    await model.open(id)
    model.change(id, { ...model.entry(id).doc!, body: { format: 'form', text: 'label=hello%20' } })
    await expect(model.flush(id)).rejects.toThrow(/cannot be represented/)
    expect(model.entry(id).error).toMatch(/Not saved:.*cannot be represented/)
    expect(model.entry(id).doc!.body!.text).toBe('label=hello%20')
    expect(write).not.toHaveBeenCalled()
  } finally {
    model.destroy()
  }
})

describe('writing an edit back into its file', () => {
  const edited = (file: string, text: string, over: (doc: RequestDoc) => Partial<RequestDoc>) => {
    const request = parseRequestFile(file, text).requests[0]
    const next = replaceRequestBlock(text, request, { ...request.doc, ...over(request.doc) })
    return { next, doc: parseRequestFile(file, next).requests[0].doc }
  }
  const bru =
    'get {\n  url: https://example.test/items?page=2\n}\n\nparams:query {\n  page: 2\n  ~debug: 1\n}\n\nassert {\n  res.status: eq 200\n  res.body.id: isDefined\n  ~res.body.name: eq sample\n}\n'

  it('counts a Bruno query once, though the file writes it in the address and in a block', () => {
    const doc = parseRequestFile('sample.bru', bru).requests[0].doc
    expect(addressOf(doc, {})).toBe('https://example.test/items?page=2')
    const plain = parseRequestFile('sample.bru', 'get {\n  url: https://example.test/a?page=2\n}')
    expect(addressOf(plain.requests[0].doc, {})).toBe('https://example.test/a?page=2')
  })
  it('keeps the address and the block of a Bruno query the same after an edit', () => {
    const { next, doc } = edited('sample.bru', bru, () => ({
      params: [{ key: 'page', value: '{{page}}' }],
    }))
    expect(next).toContain('url: https://example.test/items?page={{page}}\n')
    expect(doc.params).toEqual([{ key: 'page', value: '{{page}}' }])
    expect(edited('sample.bru', bru, () => ({ url: 'https://example.test/other' })).next).toBe(
      bru.replace('/items?', '/other?')
    )
  })
  it('keeps the query of a Bruno address as it is written when only the rest changes', () => {
    const text = 'get {\n  url: https://example.test/a?ids=1,2&flag\n}\n'
    const other = () => ({ url: 'https://example.test/b' })
    expect(edited('sample.bru', text, other).next).toBe(text.replace('/a?', '/b?'))
    const listed = `${text}\nparams:query {\n  ids: 1,2\n  flag: \n  ~debug: 1\n}\n`
    expect(edited('sample.bru', listed, other).next).toBe(listed.replace('/a?', '/b?'))
    // A query that did change is written anew.
    expect(
      edited('sample.bru', text, () => ({ params: [{ key: 'ids', value: '3' }] })).next
    ).toContain('url: https://example.test/a?ids=3\n')
  })
  it('keeps Bruno assertions the plugin has no check for', () => {
    const { next, doc } = edited('sample.bru', bru, () => ({ checks: ['status == 201'] }))
    expect(doc.checks).toEqual(['status == 201'])
    expect(next).toContain('res.body.id: isDefined')
    expect(next).toContain('~res.body.name: eq sample')
  })
  it('writes checks above a method in small letters without repeating the request', () => {
    const text = '### Sample\npost https://example.test/a\nX-Sample: value\n\n{}\n'
    const { next } = edited('sample.http', text, () => ({ checks: ['status == 201'] }))
    expect(next).toBe(text.replace('post', '# @check status == 201\npost'))
    const first = 'get https://example.test/a\n'
    expect(
      edited('sample.http', first, () => ({ name: 'Named', checks: ['status == 200'] })).next
    ).toBe('### Named\n# @check status == 200\nget https://example.test/a\n')
  })
  it('keeps a header switched off in the file, as a comment, once', () => {
    const text = 'GET https://example.test/a\n# note\nX-One: 1\nX-Two: 2\n'
    const off = (doc: RequestDoc) => ({
      headers: doc.headers.map((h) => (h.key === 'X-One' ? { ...h, off: true } : h)),
    })
    const { next } = edited('sample.http', text, off)
    expect(next).toBe('GET https://example.test/a\n# note\n# X-One: 1\nX-Two: 2\n')
    const again = parseRequestFile('sample.http', next).requests[0]
    expect(
      replaceRequestBlock(next, again, {
        ...again.doc,
        headers: [
          { key: 'X-One', value: '1', off: true },
          { key: 'X-Two', value: '3' },
        ],
      })
    ).toBe(next.replace('X-Two: 2', 'X-Two: 3'))
  })
  it('tells apart two requests of a file given the same name', () => {
    const text =
      '# @name same\nGET https://example.test/first\n###\n# @name same\nGET https://example.test/second\n'
    const ids = parseRequestFile('sample.http', text).requests.map((r) => r.id)
    expect(new Set(ids).size).toBe(2)
  })
})

it('fills file variables written with each other and with the environment', async () => {
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const contents: Record<string, string> = {
    'sample.http':
      '@base = {{host}}/{{version}}\n@version = v1\n@note = {{password}}\n\nGET {{base}}/items\n',
    'http-client.env.json': '{"dev":{"host":"https://example.test","password":"sample-password"}}',
  }
  const model = new RequestsModel(
    fakeNode().rpc,
    'project-1',
    ports({
      files: {
        list: async () => Object.keys(contents),
        read: async (path) => ({ text: contents[path], contentId: path }),
        write: async () => {},
        watch: async () => () => {},
      },
    })
  )
  await model.load()
  await model.selectEnvironment(model.files!.environments[0].id)
  const id = model.files!.collections[0].requests[0].id
  await model.open(id)
  expect((await model.prepared(id)).url).toBe('https://example.test/v1/items')
  expect(model.vars(model.entry(id).doc).note).toBe('{{password}}')
  model.destroy()
})

it('sends the query of a Bruno file as it is written, its variables filled', async () => {
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const contents: Record<string, string> = {
    'bruno.json': '{}',
    'sample.bru': 'get {\n  url: {{base}}/a?ids=1,2&flag&q={{word}}&once=%2C\n}\n',
    'http-client.env.json': '{"dev":{"base":"https://example.test","word":"a&b"}}',
  }
  const model = new RequestsModel(
    fakeNode().rpc,
    'project-1',
    ports({
      files: {
        list: async () => Object.keys(contents),
        read: async (path) => ({ text: contents[path], contentId: path }),
        write: async () => {},
        watch: async () => () => {},
      },
    })
  )
  await model.load()
  await model.selectEnvironment(model.files!.environments[0].id)
  const id = model.files!.collections[0].requests[0].id
  await model.open(id)
  expect((await model.prepared(id)).url).toBe(
    'https://example.test/a?ids=1,2&flag&q=a%26b&once=%2C'
  )
  const shown = model.entry(id).doc!
  model.entry(id).doc = { ...shown, params: shown.params.filter((p) => p.key !== 'flag') }
  expect((await model.prepared(id)).url).toBe('https://example.test/a?ids=1%2C2&q=a%26b&once=%2C')
  model.destroy()
})
