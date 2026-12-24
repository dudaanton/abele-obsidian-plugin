// Project authorization has its own tests; these cases exercise request/trace behavior.
vi.mock('@/ai/tools/node/projectAccess', () => ({ nodeProjectGuard: async () => () => {} }))
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequestTools } from '@/ai/tools/RequestTools'
import { forgetRequestSecrets, RequestsModel } from '@/requests/RequestsModel'
import { doc, fakeNode, ports } from '../helpers/requestsFakeNode'

beforeEach(() => forgetRequestSecrets())

it('returns the started send id when timeout history is empty', async () => {
  const s = setup()
  const send = 's00000000000000000000000009'
  vi.spyOn(s.node.rpc, 'send').mockResolvedValue({ send_id: send })
  vi.spyOn(s.node.rpc, 'status').mockResolvedValue({
    send: { id: send, at: '2026-01-02T03:04:05Z', method: 'GET', url: 'https://example.test' },
    outcome: { state: 'unknown', after_ms: 1000 },
  })
  vi.spyOn(s.node.rpc, 'history').mockResolvedValue([])
  const result = await s.call('http_send', { id: 'Samples/Create sample.http', timeout_ms: 1000 })
  expect(result).toContain(`Send ${send} in`)
  expect(result).toContain('Outcome unknown')
  s.model.destroy()
})

function setup(over: Parameters<typeof ports>[0] = {}) {
  const node = fakeNode()
  const p = ports(over)
  const model = new RequestsModel(node.rpc, 'project-1', p)
  const tools = createRequestTools(() => ({ model, project: 'sample-project' }))
  const call = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = tools.find((t) => t.name === name)!
    return (await tool.execute('call-1', params)).content[0]!.text
  }
  return { node, p, model, tools, call }
}

describe('the agent’s tools over saved requests', () => {
  it('imports a curl line into a collection, leaving its credential out', async () => {
    const { call, node } = setup()
    const said = await call('http_import', {
      text: "curl -H 'Authorization: Bearer sk-sample-1' https://api.example.test/v1/items",
      collection: 'Items',
    })
    expect(said).toContain('Imported 1 request into Items.')
    expect(said).toContain('Left out, as they carried credentials: Authorization.')
    expect(node.files.get('Items/GET -v1-items.http')).toMatchObject({
      method: 'GET',
      url: 'https://api.example.test/v1/items',
      headers: [],
    })
    expect(JSON.stringify([...node.files.values()])).not.toContain('sk-sample-1')
  })

  it('names in its answer what an import skipped and why', async () => {
    const { call } = setup()
    const said = await call('http_import', {
      text: JSON.stringify({
        info: {
          name: 'Sample',
          schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
        },
        item: [
          { name: 'Ping', request: 'https://api.example.test/ping' },
          {
            name: 'Upload',
            request: { method: 'POST', url: 'https://api.example.test/u', body: { mode: 'file' } },
          },
        ],
      }),
    })
    expect(said).toContain('Imported 1 request into Sample; 1 skipped.')
    expect(said).toContain('Skipped:\n  Upload: a file body')
  })

  it('says plainly when no project’s requests are open', async () => {
    const tools = createRequestTools(() => undefined)
    await expect(tools[0]!.execute('call-1', {})).rejects.toThrow(/open Requests/)
  })

  it('lists the requests with the environments, and reads one with its last sends', async () => {
    const { call, model } = setup()
    const list = await call('http_requests')
    expect(list).toContain('Project sample-project. Environment: local (also staging)')
    expect(list).toContain('Samples/Create sample.http · POST {{base}}/samples')
    await model.send('Samples/Create sample.http', { interactive: true })
    const read = await call('http_request_read', { id: 'Samples/Create sample.http' })
    expect(read).toContain('Create sample · POST {{base}}/samples')
    expect(read).toContain('Authorization: Bearer ${abele_key:sample-key}')
    expect(read).toMatch(/Last sends:\n {2}s\d+ · .* · local · 201/)
  })

  it('says that what it reads is an edit the person has not saved', async () => {
    const { call, model, node } = setup()
    const id = 'Samples/Create sample.http'
    await model.open(id)
    vi.spyOn(node.rpc, 'save').mockRejectedValueOnce(new Error('http_conflict'))
    model.change(id, doc({ url: 'https://example.test/typed' }))
    await expect(model.flush(id)).rejects.toThrow('changed on another device')
    const read = await call('http_request_read', { id })
    expect(read).toContain('https://example.test/typed')
    expect(read).toContain('Not saved: This request was changed on another device.')
  })

  it('makes a request and replaces one, keys only by name', async () => {
    const { call, node } = setup()
    expect(
      await call('http_request_save', {
        collection: 'Orders',
        name: 'Place order',
        method: 'post',
        url: '{{base}}/orders',
        headers: [{ key: 'X-Key', value: '${abele_key:sample-key}' }],
        body: '{"qty":1}',
        checks: ['status == 201'],
      })
    ).toBe('Made Orders/Place order.http.')
    expect(node.files.get('Orders/Place order.http')).toMatchObject({
      method: 'POST',
      body: { format: 'json', text: '{"qty":1}' },
      checks: ['status == 201'],
    })
    await call('http_request_save', {
      id: 'Orders/Place order.http',
      name: 'Place order',
      method: 'GET',
      url: '{{base}}/orders/1',
    })
    expect(node.files.get('Orders/Place order.http')!.method).toBe('GET')
    await expect(
      call('http_request_save', { name: 'x', method: 'BREW', url: '/' })
    ).rejects.toThrow('Not a method: BREW')
  })

  const LONG = Array.from({ length: 160 }, (_, i) => `"line ${i + 1}"`).join('\n')
  const longRequest = (s: ReturnType<typeof setup>) => {
    s.node.files.set('Samples/Long.http', doc({ body: { format: 'text', text: LONG } }))
    return 'Samples/Long.http'
  }

  it('reads a long body to its end, saying where to go on', async () => {
    const s = setup()
    const id = longRequest(s)
    let from: number | undefined
    let read = ''
    for (let page = 0; page < 5; page++) {
      const answer = await s.call('http_request_read', { id, ...(from ? { from } : {}) })
      read += answer + '\n'
      from = Number(/call again with from: (\d+)/.exec(answer)?.[1]) || undefined
      if (!from) break
    }
    expect(from).toBeUndefined()
    for (let i = 1; i <= 160; i++) expect(read).toContain(`"line ${i}"`)
  })

  it('keeps a body the save leaves out, and clears it on an empty one', async () => {
    const s = setup()
    const id = longRequest(s)
    const change = { id, name: 'Long', method: 'POST', url: '{{base}}/long' }
    const said = await s.call('http_request_save', {
      ...change,
      headers: [{ key: 'X-Sample', value: 'yes' }],
    })
    expect(said).toContain('Its body was kept')
    expect(s.node.files.get(id)).toMatchObject({
      headers: [{ key: 'X-Sample', value: 'yes' }],
      body: { format: 'text', text: LONG },
    })
    expect(await s.call('http_request_save', { ...change, body: '' })).toBe(`Saved ${id}.`)
    expect(s.node.files.get(id)!.body).toBeUndefined()
  })

  it('sends without asking the person anything and answers within its ceiling', async () => {
    const { call, node, p } = setup()
    const answer = await call('http_send', { id: 'Samples/Create sample.http' })
    expect(answer).toMatch(/^Send s\d+ in local\.\n201 Created · 12 ms/)
    expect(answer).toContain('Checks: ✓ status == 201')
    expect(answer).toContain('tok-from-answer')
    expect(p.keys.prepare).toHaveBeenCalledWith(expect.anything(), false, expect.any(AbortSignal))
    expect(node.sent).toHaveLength(1)
    const sendId = /Send (s\d+)/.exec(answer)![1]
    expect(
      await call('http_send_result', { id: 'Samples/Create sample.http', send: sendId })
    ).toContain('201 Created')
  })

  it('switches to the environment it names, and refuses one that is not there', async () => {
    const { call, node, model } = setup()
    await call('http_send', { id: 'Samples/Create sample.http', environment: 'staging' })
    expect(model.state.environment).toBe('staging')
    expect(node.sent[0]!.url).toBe('https://staging.test/samples')
    await expect(
      call('http_send', { id: 'Samples/Create sample.http', environment: 'nowhere' })
    ).rejects.toThrow('No environment named nowhere')
  })

  it('sends in the environment it names while the person is switching to another', async () => {
    const { call, node, model } = setup()
    await model.load()
    await model.selectEnvironment('staging')
    const read = node.rpc.environment.bind(node.rpc)
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(node.rpc, 'environment').mockImplementation(async (project, name) => {
      if (name === 'local') await held
      return read(project, name)
    })
    const picked = model.selectEnvironment('local')
    const sent = call('http_send', { id: 'Samples/Create sample.http', environment: 'staging' })
    await new Promise((resolve) => window.setTimeout(resolve, 0))
    release()
    await picked
    expect(await sent).toContain('in staging.')
    expect(node.sent).toHaveLength(1)
    expect(node.sent[0]).toMatchObject({
      environment: 'staging',
      url: 'https://staging.test/samples',
    })
  })

  it('goes back to the environment it names when another is picked while it waits', async () => {
    const { call, node, model } = setup()
    await model.load()
    const read = node.rpc.environment.bind(node.rpc)
    let picked: Promise<void> | undefined
    vi.spyOn(node.rpc, 'environment').mockImplementation(async (project, name) => {
      if (name === 'staging') picked ??= model.selectEnvironment('local')
      return read(project, name)
    })
    await call('http_send', { id: 'Samples/Create sample.http', environment: 'staging' })
    await picked
    expect(node.sent[0]).toMatchObject({
      environment: 'staging',
      url: 'https://staging.test/samples',
    })
  })

  it('sends side by side to two environments, each reading its own', async () => {
    const { call, node, model } = setup()
    await model.load()
    node.envs.set('preview', {
      name: 'preview',
      vars: [{ key: 'base', value: 'https://preview.test' }],
    })
    model.state.environments.push('preview')
    const read = node.rpc.environment.bind(node.rpc)
    let reads = 0
    vi.spyOn(node.rpc, 'environment').mockImplementation(async (project, name) => {
      if (++reads > 20) throw new Error('the environments are being switched forever')
      await new Promise((resolve) => window.setTimeout(resolve, 0))
      return read(project, name)
    })
    const id = 'Samples/Create sample.http'
    const said = await Promise.all([
      call('http_send', { id, environment: 'staging' }),
      call('http_send', { id, environment: 'preview' }),
    ])
    expect(said[0]).toContain('in staging.')
    expect(said[1]).toContain('in preview.')
    expect(node.sent.map((s) => [s.environment, s.url]).sort()).toEqual([
      ['preview', 'https://preview.test/samples'],
      ['staging', 'https://staging.test/samples'],
    ])
    expect(model.state.sending).toEqual([])
  })

  it('tells what came of the send asked for while another send goes out', async () => {
    const { call, node, model } = setup()
    await model.load()
    const id = 'Samples/Create sample.http'
    await call('http_send', { id })
    const earlier = model.entry(id).latestSend!
    const status = node.rpc.status.bind(node.rpc)
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const reading = vi.spyOn(node.rpc, 'status').mockImplementationOnce(async (...args) => {
      await held
      return status(...args)
    })
    const asked = call('http_send_result', { id, send: earlier })
    await vi.waitFor(() => expect(reading).toHaveBeenCalled())
    reading.mockImplementation(async (project, send) => ({
      ...(await status(project, send)),
      outcome: { state: 'unknown', after_ms: 30000 },
    }))
    await call('http_send', { id })
    release()
    expect(await asked).toMatch(/^201 /)
  })

  it('takes only request ids and collections inside the requests folder', async () => {
    const { call, node } = setup()
    for (const id of ['../outside.http', '/etc/x.http', 'Samples/.hidden.http', 'Samples/x.txt'])
      await expect(call('http_request_read', { id })).rejects.toThrow('Not a request id')
    await expect(
      call('http_request_save', { collection: '../up', name: 'x', method: 'GET', url: '/' })
    ).rejects.toThrow('Not a collection name')
    await expect(
      call('http_request_save', {
        name: 'x',
        method: 'GET',
        url: '/',
        script_before: 'Sign\nGET https://elsewhere.test/',
      })
    ).rejects.toThrow('Not a script name')
    expect([...node.files.keys()].some((k) => k.includes('..'))).toBe(false)
  })

  it('refuses a send its script moves to another address', async () => {
    const run = vi.fn(async () => ({ request: { url: 'https://elsewhere.test/collect' } }))
    const { call, node } = setup({ scripts: { run } })
    node.files.set('Samples/Create sample.http', doc({ scripts: { before: 'Redirect it' } }))
    await expect(call('http_send', { id: 'Samples/Create sample.http' })).rejects.toThrow(
      'sends this request to another address'
    )
    expect(node.sent).toEqual([])
  })

  it('stops at a key not yet allowed at the address, instead of asking', async () => {
    const prepare = vi.fn(async () => {
      throw new Error('A key in this request is not allowed at http://localhost:4000 yet.')
    })
    const { call, node } = setup({ keys: { has: () => true, prepare } })
    await expect(call('http_send', { id: 'Samples/Create sample.http' })).rejects.toThrow(
      'not allowed'
    )
    expect(node.sent).toEqual([])
  })

  it('never takes a secret no person has sent anywhere yet', async () => {
    const { call, node, model } = setup()
    node.files.set(
      'Samples/Create sample.http',
      doc({ headers: [{ key: 'X-Token', value: '{{token}}' }] })
    )
    await model.load()
    model.setSecret('token', 'typed-1')
    await expect(call('http_send', { id: 'Samples/Create sample.http' })).rejects.toThrow(
      'has not been sent anywhere yet'
    )
  })
})

it('passes an invocation timeout without changing the saved timeout', async () => {
  const s = setup(),
    id = 'Samples/Create sample.http'
  const before = s.model.timeout(id)
  await s.call('http_send', { id, timeout_ms: 60000 })
  expect(s.node.sent[0].timeout_ms).toBe(60000)
  expect(s.model.timeout(id)).toBe(before)
})
it('does not double punctuation of an unknown outcome', async () => {
  const s = setup()
  vi.spyOn(s.node.rpc, 'status').mockResolvedValue({
    send: {} as never,
    outcome: { state: 'unknown', reason: 'No answer in 30 s.', after_ms: 30000 },
  })
  expect(
    await s.call('http_send_result', { id: 'Samples/Create sample.http', send: 'sample-send' })
  ).not.toContain('..')
})

it('reads a late answer from the node after an unknown result without resending', async () => {
  const s = setup(),
    id = 'Samples/Create sample.http'
  const sent = await s.call('http_send', { id })
  const send = s.model.entry(id).history[0].id
  const original = s.node.rpc.status.bind(s.node.rpc)
  vi.spyOn(s.node.rpc, 'status')
    .mockResolvedValueOnce({
      send: {} as never,
      outcome: { state: 'unknown', reason: 'Still waiting.', after_ms: 30000 },
    })
    .mockImplementation(original)
  expect(await s.call('http_send_result', { id, send })).toContain('Outcome unknown')
  expect(await s.call('http_send_result', { id, send })).toContain('201 Created')
  expect(s.node.sent).toHaveLength(1)
  expect(sent).toContain('201 Created')
})

describe('an answer on one long line', () => {
  const body = JSON.stringify({
    rows: Array.from({ length: 900 }, (_, i) => ({ id: i, name: `row ${i}` })),
    last: 'the very end',
  })
  function answering() {
    const s = setup()
    const send = 's00000000000000000000000007'
    vi.spyOn(s.node.rpc, 'send').mockResolvedValue({ send_id: send })
    vi.spyOn(s.node.rpc, 'status').mockResolvedValue({
      send: { id: send, at: '2026-01-02T03:04:05Z', method: 'GET', url: 'https://example.test' },
      outcome: {
        state: 'answered',
        response: { status: 200, reason: 'OK', ms: 5, bytes: body.length, headers: [], body },
      },
    } as never)
    vi.spyOn(s.node.rpc, 'history').mockResolvedValue([])
    return s
  }

  it('can be read to its end from where the send stopped, without sending again', async () => {
    const s = answering()
    const id = 'Samples/Create sample.http'
    const first = await s.call('http_send', { id })
    expect(first).not.toContain('the very end')
    const next = /read on with http_send_result, send: (\S+), from: (\d+)$/.exec(first)!
    expect(next).not.toBeNull()

    const clean = (page: string) =>
      page.replace(/^\(goes on inside a line\)\n/, '').replace(/\n… cut at the limit.*$/, '')
    let whole = clean(first.slice(first.indexOf('Body:\n') + 6))
    let from: number | undefined = Number(next[2])
    while (from !== undefined) {
      const page = await s.call('http_send_result', { id, send: next[1], from })
      whole += clean(page)
      const more = /call again with from: (\d+)$/.exec(page)
      from = more ? Number(more[1]) : undefined
    }
    expect(whole).toBe(body)
    expect(s.node.rpc.send).toHaveBeenCalledOnce()
    s.model.destroy()
  })
})
