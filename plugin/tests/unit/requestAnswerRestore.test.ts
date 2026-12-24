import { expect, it, vi } from 'vitest'
import { RequestsModel } from '@/requests/RequestsModel'
import { doc, fakeNode, ports } from '../helpers/requestsFakeNode'

it('restores a late answer and its summary when the history list is still empty', async () => {
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'sample-project', ports())
  const id = 'Samples/Create sample.http'
  await model.load()
  await model.send(id, { interactive: true })
  const sendId = model.entry(id).latestSend!
  vi.spyOn(node.rpc, 'history').mockResolvedValue([])
  model.entry(id).outcome = { kind: 'unknown', after: '1 s' }
  await model.open(id)
  expect(model.entry(id).outcome?.kind).toBe('answered')
  expect(model.entry(id).history).toMatchObject([{ id: sendId, status: 201 }])
  expect(node.sent).toHaveLength(1)
  model.destroy()
})

it('does not let an older history read erase a send published while reopening', async () => {
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'sample-project', ports())
  const id = 'Samples/Create sample.http'
  await model.load()
  await model.open(id)
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const reading = vi.spyOn(node.rpc, 'history').mockImplementationOnce(async () => {
    await held
    return []
  })
  const opening = model.open(id)
  await vi.waitFor(() => expect(reading).toHaveBeenCalled())
  await model.send(id, { interactive: true })
  release()
  await opening
  expect(model.entry(id).outcome?.kind).toBe('answered')
  expect(model.entry(id).history).toMatchObject([{ status: 201 }])
  model.destroy()
})

it('publishes the send history before exposing the answer to an open tab', async () => {
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'sample-project', ports({ wait: async () => {} }))
  const id = 'Samples/Create sample.http'
  await model.load()
  await model.open(id)
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const history = node.rpc.history.bind(node.rpc)
  let reading = false
  vi.spyOn(node.rpc, 'history').mockImplementation(async (...args) => {
    reading = true
    await held
    return history(...args)
  })
  const sending = model.send(id, { interactive: true })
  try {
    await vi.waitFor(() => expect(reading).toBe(true))
    // The status reply has the history summary already: showing it need not wait for a list read.
    expect(model.entry(id).outcome?.kind).toBe('answered')
    expect(model.entry(id).history[0]).toMatchObject({ status: 201 })
    release()
    await sending
    expect(model.entry(id).outcome?.kind).toBe('answered')
    expect(model.entry(id).history[0]).toMatchObject({ status: 201 })
  } finally {
    release()
    await sending
    model.destroy()
  }
})

it('shares one polling loop between the sidebar and request tabs until the last closes', async () => {
  vi.useFakeTimers()
  const node = fakeNode()
  const list = vi.spyOn(node.rpc, 'list')
  const model = new RequestsModel(node.rpc, 'sample-project', ports())
  const sidebar = model.followList(() => true)
  const first = model.followList(() => true)
  const second = model.followList(() => true)
  try {
    await vi.advanceTimersByTimeAsync(5000)
    expect(list).toHaveBeenCalledTimes(1)
    sidebar()
    first()
    await vi.advanceTimersByTimeAsync(5000)
    expect(list).toHaveBeenCalledTimes(2)
    second()
    await vi.advanceTimersByTimeAsync(10000)
    expect(list).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    sidebar()
    first()
    second()
    model.destroy()
    vi.useRealTimers()
  }
})

it('updates a project-file send and its history row when a late answer arrives', async () => {
  vi.useFakeTimers()
  const node = fakeNode()
  const send = {
    id: 'sample-file-send',
    at: '2026-01-02T03:04:05Z',
    method: 'GET',
    url: 'https://example.test',
  }
  vi.spyOn(node.rpc, 'send').mockResolvedValue({ send_id: send.id })
  const status = vi
    .spyOn(node.rpc, 'status')
    .mockResolvedValue({ send, outcome: { state: 'unknown', after_ms: 30000 } })
  const model = new RequestsModel(
    node.rpc,
    'sample-project',
    ports({
      files: {
        list: async () => ['sample.http'],
        read: async () => ({ text: 'GET https://example.test', contentId: 'sample-v1' }),
        write: async () => {},
        watch: async () => () => {},
      },
    })
  )
  await model.load()
  const id = model.files!.collections[0].requests[0].id
  await model.send(id, { interactive: true })
  const stop = model.followList(() => true)
  try {
    status.mockResolvedValue({
      send,
      outcome: {
        state: 'answered',
        response: {
          status: 200,
          ms: 45000,
          bytes: 4,
          headers: [],
          body: 'late',
        },
      },
    })
    await vi.advanceTimersByTimeAsync(5000)
    expect(model.entry(id).outcome).toMatchObject({ kind: 'answered', response: { body: 'late' } })
    expect(model.entry(id).history[0]).toMatchObject({ id: send.id, status: 200, failed: false })
    expect(node.rpc.send).toHaveBeenCalledOnce()
  } finally {
    stop()
    model.destroy()
    vi.useRealTimers()
  }
})

it('refreshes an unknown answer while open and after reopening without resending', async () => {
  vi.useFakeTimers()
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'sample-project', ports())
  const id = 'Samples/Create sample.http'
  const send = {
    id: 'sample-send',
    at: '2026-01-02T03:04:05Z',
    method: 'GET',
    url: 'https://example.test',
  }
  const status = vi.spyOn(node.rpc, 'status').mockResolvedValue({
    send,
    outcome: { state: 'unknown', after_ms: 30000 },
  })
  const history = vi.spyOn(node.rpc, 'history').mockResolvedValue([send])
  await model.load()
  await model.open(id)
  expect(model.entry(id).outcome?.kind).toBe('unknown')
  const stop = model.followList(() => true)
  try {
    status.mockResolvedValue({
      send,
      outcome: {
        state: 'answered',
        response: {
          status: 200,
          ms: 45000,
          bytes: 4,
          headers: [],
          body: 'late',
        },
      },
    })
    history.mockResolvedValue([{ ...send, status: 200, ms: 45000 }])
    await vi.advanceTimersByTimeAsync(5000)
    expect(model.entry(id).outcome).toMatchObject({ kind: 'answered', response: { body: 'late' } })
    expect(model.entry(id).history[0].status).toBe(200)
    model.entry(id).outcome = { kind: 'unknown', after: '30 s' }
    await model.open(id)
    expect(model.entry(id).outcome?.kind).toBe('answered')
    expect(node.sent).toHaveLength(0)
  } finally {
    stop()
    model.destroy()
    vi.useRealTimers()
  }
})

it('restores a project-file request answer by send identity without storing its body or sending again', async () => {
  const node = fakeNode()
  const sendId = 's00000000000000000000000001'
  vi.spyOn(node.rpc, 'send').mockResolvedValue({ send_id: sendId })
  vi.spyOn(node.rpc, 'status').mockResolvedValue({
    send: {
      id: sendId,
      at: '2026-01-02T03:04:05.000Z',
      method: 'GET',
      url: 'https://example.test/items',
    },
    outcome: {
      state: 'answered',
      response: { status: 200, ms: 12, bytes: 13, headers: [], body: 'sample answer' },
    },
  })
  const shared = ports({
    files: {
      list: async () => ['sample.http'],
      read: async () => ({ text: 'GET https://example.test/items', contentId: 'sample-v1' }),
      write: async () => {},
      watch: async () => () => {},
    },
  })
  const first = new RequestsModel(node.rpc, 'sample-project', shared)
  await first.load()
  const id = first.files!.collections[0].requests[0].id
  await first.send(id, { interactive: true })
  first.destroy()
  const restored = new RequestsModel(node.rpc, 'sample-project', shared)
  try {
    await restored.open(id)
    expect(restored.entry(id).outcome).toMatchObject({
      kind: 'answered',
      response: { body: 'sample answer' },
    })
    expect(restored.entry(id).history).toMatchObject([{ id: sendId, status: 200 }])
    expect(shared.prefs.get(`answer:${id}`)).toBe(sendId)
    expect(node.rpc.send).toHaveBeenCalledOnce()
  } finally {
    restored.destroy()
  }
})

it('restores saved request answers from node history after a new model is created', async () => {
  const node = fakeNode()
  const first = new RequestsModel(node.rpc, 'sample-project', ports())
  const id = 'Samples/Create sample.http'
  await first.load()
  await first.send(id, { interactive: true })
  first.destroy()
  const restored = new RequestsModel(node.rpc, 'sample-project', ports())
  try {
    await restored.open(id)
    expect(restored.entry(id).outcome).toMatchObject({
      kind: 'answered',
      response: { status: 201 },
    })
    expect(node.sent).toHaveLength(1)
  } finally {
    restored.destroy()
  }
})

it('shows the answer of a send whose script values could not be saved, and says so', async () => {
  const node = fakeNode()
  const id = 'Samples/Create sample.http'
  node.files.set(id, doc({ scripts: { after: 'Keep values' } }))
  const run = vi.fn(async () => ({ vars: { cursor: 'next' } }))
  const model = new RequestsModel(node.rpc, 'sample-project', ports({ scripts: { run } }))
  await model.load()
  vi.spyOn(node.rpc, 'saveEnvironment').mockRejectedValue(new Error('disconnected'))
  await expect(model.send(id, { interactive: true })).rejects.toThrow(
    'Sent and answered, but the values from its script were not kept: disconnected'
  )
  expect(node.sent).toHaveLength(1)
  expect(model.entry(id).outcome).toMatchObject({ kind: 'answered', response: { status: 201 } })
  expect(model.entry(id).history).toHaveLength(1)
  expect(model.state.sending).toEqual([])
  model.destroy()
})

/** An answer longer than what travels with a status: its start there, the rest in pages. */
function longAnswer(node: ReturnType<typeof fakeNode>) {
  const body = JSON.stringify({ rows: ['a'.repeat(200)], last: 'sample-end' })
  const status = node.rpc.status.bind(node.rpc)
  vi.spyOn(node.rpc, 'status').mockImplementation(async (...args) => {
    const s = await status(...args)
    if (s.outcome.state === 'answered')
      Object.assign(s.outcome.response, { body: body.slice(0, 50), more: true })
    return s
  })
  vi.spyOn(node.rpc, 'body').mockImplementation(async (_project, _send, from = 0) => ({
    text: body.slice(from, from + 100),
    bytes: body.length,
    ...(from + 100 < body.length ? { next: from + 100 } : {}),
  }))
  return body
}

it('reads a long answer whole before its script, its checks and the tab see it', async () => {
  const node = fakeNode()
  const id = 'Samples/Create sample.http'
  node.files.set(
    id,
    doc({ scripts: { after: 'Read answer' }, checks: ['body.last == "sample-end"'] })
  )
  const run = vi.fn(async () => undefined)
  const model = new RequestsModel(node.rpc, 'sample-project', ports({ scripts: { run } }))
  await model.load()
  const body = longAnswer(node)
  const outcome = await model.send(id, { interactive: true })
  expect(outcome).toMatchObject({
    response: { body, checks: [{ text: 'body.last == "sample-end"', passed: true }] },
  })
  expect(run).toHaveBeenCalledWith(
    'Read answer',
    expect.objectContaining({ response: expect.objectContaining({ body }) }),
    true,
    undefined
  )
  model.destroy()
})

it('still shows the start of a long answer whose rest cannot be read', async () => {
  const node = fakeNode()
  const id = 'Samples/Create sample.http'
  const model = new RequestsModel(node.rpc, 'sample-project', ports())
  await model.load()
  const body = longAnswer(node)
  vi.spyOn(node.rpc, 'body').mockRejectedValue(new Error('disconnected'))
  await expect(model.send(id, { interactive: true })).resolves.toMatchObject({
    response: { status: 201, body: body.slice(0, 50), cut: true },
  })
  model.destroy()
})

it('marks the new answer as the one shown when an earlier one was opened meanwhile', async () => {
  const node = fakeNode()
  const id = 'Samples/Create sample.http'
  const model = new RequestsModel(node.rpc, 'sample-project', ports())
  await model.load()
  await model.send(id, { interactive: true })
  const earlier = model.entry(id).latestSend!
  const status = node.rpc.status.bind(node.rpc)
  vi.spyOn(node.rpc, 'status').mockImplementation(async (project, sendId) => {
    if (sendId !== earlier && model.entry(id).shown !== earlier) await model.showSend(id, earlier)
    return status(project, sendId)
  })
  const outcome = await model.send(id, { interactive: true })
  expect(model.entry(id).outcome).toEqual(outcome)
  expect(model.entry(id).shown).toBeUndefined()
  model.destroy()
})

it('compares with the answer picked last, and stays closed once closed', async () => {
  const node = fakeNode()
  const id = 'Samples/Create sample.http'
  const model = new RequestsModel(node.rpc, 'sample-project', ports())
  await model.load()
  await model.send(id, { interactive: true })
  await model.send(id, { interactive: true })
  const [latest, first] = model.entry(id).history
  const body = node.rpc.body.bind(node.rpc)
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(node.rpc, 'body').mockImplementation(async (project, sendId, from) => {
    if (sendId === first.id) await held
    return body(project, sendId, from)
  })
  const slow = model.compare(id, first.id)
  await model.compare(id, latest.id)
  const closed = model.compare(id, first.id)
  expect(model.entry(id).compare?.id).toBe(latest.id)
  await model.compare(id, undefined)
  release()
  await Promise.all([slow, closed])
  expect(model.entry(id).compare).toBeUndefined()
  model.destroy()
})

/** An answer of the history picked while a send is out, its read slower than that send. */
async function slowlyPicked(slow?: Promise<void>) {
  const node = fakeNode()
  const id = 'Samples/Create sample.http'
  const model = new RequestsModel(node.rpc, 'sample-project', ports())
  await model.load()
  await model.send(id, { interactive: true })
  const picked = model.entry(id).latestSend!
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const status = node.rpc.status.bind(node.rpc)
  let picking: Promise<unknown> | undefined
  vi.spyOn(node.rpc, 'status').mockImplementation(async (project, sendId) => {
    if (sendId === picked) await held
    // Only once it is under way, so that starting it is not what drops the picked one.
    else if (slow) await slow
    else picking ??= model.showSend(id, picked)
    return status(project, sendId)
  })
  return { node, model, id, picked, release, picking: () => picking }
}

it('keeps the new answer when one of the history picked meanwhile is read after it', async () => {
  const { model, id, picked, release, picking } = await slowlyPicked()
  const outcome = await model.send(id, { interactive: true })
  const latest = model.entry(id).latestSend
  release()
  // Whoever asked for the earlier one still gets it.
  await expect(picking()).resolves.toMatchObject({ kind: 'answered' })
  expect(latest).not.toBe(picked)
  expect(model.entry(id)).toMatchObject({ latestSend: latest, outcome })
  expect(model.entry(id).shown).toBeUndefined()
  model.destroy()
})

it('keeps the answer gone back to after a failed send, too', async () => {
  let answer!: () => void
  const slow = new Promise<void>((resolve) => {
    answer = resolve
  })
  const { node, model, id, picked, release } = await slowlyPicked(slow)
  const first = model.send(id, { interactive: true })
  await vi.waitFor(() => expect(node.sent).toHaveLength(2))
  let reading: Promise<unknown> | undefined
  vi.spyOn(node.rpc, 'send').mockImplementationOnce(async () => {
    reading = model.showSend(id, picked)
    throw new Error('disconnected')
  })
  await expect(model.send(id, { interactive: true })).rejects.toThrow('disconnected')
  release()
  await reading
  expect(model.entry(id).outcome).toEqual({ kind: 'sending' })
  expect(model.entry(id).shown).toBeUndefined()
  answer()
  await first
  model.destroy()
})
