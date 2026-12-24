import { beforeEach, expect, it, vi } from 'vitest'
import { forgetRequestSecrets, RequestsModel } from '@/requests/RequestsModel'
import { doc, fakeNode, ports } from '../helpers/requestsFakeNode'

const id = 'Samples/Create sample.http'
beforeEach(() => forgetRequestSecrets())

function deferred() {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  return { held, release }
}

/** Two environments, the read of each held back until its test lets it go. */
async function switching() {
  const node = fakeNode()
  const p = ports()
  p.prefs.set('environment', 'staging')
  const model = new RequestsModel(node.rpc, 'project-1', p)
  await model.load()
  const read = node.rpc.environment.bind(node.rpc)
  const gates = new Map<string, ReturnType<typeof deferred>>()
  const failing = new Set<string>()
  vi.spyOn(node.rpc, 'environment').mockImplementation(async (projectId, name) => {
    await gates.get(name)?.held
    if (failing.has(name)) throw new Error('disconnected')
    return read(projectId, name)
  })
  const hold = (name: string) => {
    const gate = deferred()
    gates.set(name, gate)
    return gate.release
  }
  return { node, model, prefs: p.prefs, hold, failing }
}

it('waits for the environment just picked instead of sending to the previous address', async () => {
  const { node, model, hold } = await switching()
  const release = hold('local')
  const picked = model.selectEnvironment('local')
  const sent = model.send(id, { interactive: true })
  await Promise.resolve()
  expect([model.state.environment, model.state.env?.name]).toEqual(['staging', 'staging'])
  release()
  await Promise.all([picked, sent])
  expect(node.sent).toHaveLength(1)
  expect(node.sent[0]).toMatchObject({
    environment: 'local',
    url: 'http://localhost:4000/samples',
  })
})

it('keeps the environment whole and sends nothing meanwhile when the new one cannot be read', async () => {
  const { node, model, prefs, hold, failing } = await switching()
  const release = hold('local')
  failing.add('local')
  const picked = model.selectEnvironment('local')
  const sent = model.send(id, { interactive: true })
  release()
  await expect(picked).rejects.toThrow('disconnected')
  await expect(sent).rejects.toThrow('disconnected')
  expect(node.sent).toHaveLength(0)
  expect([model.state.environment, model.state.env?.name]).toEqual(['staging', 'staging'])
  expect(prefs.get('environment')).toBe('staging')
  await model.send(id, { interactive: true })
  expect(node.sent[0]).toMatchObject({
    environment: 'staging',
    url: 'https://staging.test/samples',
  })
})

it('the last of two quick switches wins whichever answer comes first', async () => {
  const { model, prefs, hold } = await switching()
  const release = hold('local')
  const first = model.selectEnvironment('local')
  await model.selectEnvironment('staging')
  release()
  await first
  expect([model.state.environment, model.state.env?.name]).toEqual(['staging', 'staging'])
  expect(prefs.get('environment')).toBe('staging')
})

it('a list read again meanwhile does not undo a switch under way', async () => {
  const { model, hold } = await switching()
  const release = hold('local')
  const picked = model.selectEnvironment('local')
  await model.load()
  release()
  await picked
  expect([model.state.environment, model.state.env?.name]).toEqual(['local', 'local'])
})

it('removing the environment in use moves on to the next one with its own values', async () => {
  const { node, model } = await switching()
  vi.spyOn(node.rpc, 'removeEnvironment').mockResolvedValue(undefined)
  await model.removeEnvironment('staging')
  expect([model.state.environment, model.state.env?.name]).toEqual(['local', 'local'])
})

/** A send whose answer is held back while the environment is switched under it. */
async function sentThenSwitched(vars: Record<string, string>) {
  const node = fakeNode()
  node.files.set(id, doc({ scripts: { after: 'Keep values' } }))
  node.envs.set('staging', {
    name: 'staging',
    vars: [
      { key: 'base', value: 'https://staging.test' },
      { key: 'token', secret: true },
      { key: 'cursor', value: 'staging-cursor' },
    ],
  })
  const model = new RequestsModel(
    node.rpc,
    'project-1',
    ports({ scripts: { run: vi.fn(async () => ({ vars })) } })
  )
  await model.load()
  await model.selectEnvironment('staging')
  model.setSecret('token', 'staging-token', 'https://staging.test')
  await model.selectEnvironment('local')
  const status = node.rpc.status.bind(node.rpc)
  const { held, release } = deferred()
  const following = deferred()
  vi.spyOn(node.rpc, 'status').mockImplementation(async (...args) => {
    following.release()
    await held
    return status(...args)
  })
  const sent = model.send(id, { interactive: true })
  await following.held
  await model.selectEnvironment('staging')
  release()
  await sent
  return { node, model }
}

it('keeps what a script took from an answer in the environment the request went in', async () => {
  const { node, model } = await sentThenSwitched({ token: 'local-token', cursor: 'local-cursor' })
  expect(model.state.env?.vars).toContainEqual({ key: 'cursor', value: 'staging-cursor' })
  expect(model.secrets()).toEqual({ token: 'staging-token' })
  expect(node.envs.get('staging')!.vars).toContainEqual({ key: 'cursor', value: 'staging-cursor' })
  expect(node.envs.get('local')!.vars).toContainEqual({ key: 'cursor', value: 'local-cursor' })
  await model.selectEnvironment('local')
  expect(model.secrets()).toEqual({ token: 'local-token' })
})

it('blanks the secrets of the environment a request goes in, not of one picked meanwhile', async () => {
  const node = fakeNode()
  const p = ports()
  const model = new RequestsModel(node.rpc, 'project-1', p)
  await model.load()
  await model.selectEnvironment('local')
  model.setSecret('token', 'local-token', 'http://localhost:4000')
  const prepare = p.keys.prepare
  p.keys.prepare = async (...args) => {
    await model.selectEnvironment('staging')
    return prepare(...args)
  }
  await model.send(id, { interactive: true })
  expect(node.sent[0]).toMatchObject({ environment: 'local' })
  expect(node.sent[0]!.secrets).toContain('local-token')
})

it('a send to a named environment leaves the one in use and its values alone', async () => {
  const { node, model, prefs } = await switching()
  node.files.set(id, doc({ headers: [{ key: 'X-Token', value: '{{token}}' }] }))
  model.setSecret('token', 'staging-token', 'https://staging.test')
  await model.selectEnvironment('local')
  model.setSecret('token', 'local-token', 'http://localhost:4000')
  await model.selectEnvironment('staging')
  await model.send(id, { interactive: false, environment: 'local' })
  expect(node.sent[0]).toMatchObject({
    environment: 'local',
    url: 'http://localhost:4000/samples',
    headers: expect.arrayContaining([{ key: 'X-Token', value: 'local-token' }]),
  })
  expect(node.sent[0]!.secrets).toContain('local-token')
  expect([model.state.environment, model.state.env?.name]).toEqual(['staging', 'staging'])
  expect(prefs.get('environment')).toBe('staging')
})

it('a send stays shown as under way until every send of that request is answered', async () => {
  const { node, model } = await switching()
  const status = node.rpc.status.bind(node.rpc)
  const slow = deferred()
  vi.spyOn(node.rpc, 'status').mockImplementation(async (project, send) => {
    if (send.endsWith('2')) await slow.held
    return status(project, send)
  })
  const first = model.send(id, { interactive: false, environment: 'staging' })
  const second = model.send(id, { interactive: false, environment: 'staging' })
  await first
  expect(model.state.sending).toEqual([id])
  slow.release()
  await second
  expect(model.state.sending).toEqual([])
})

/** Two sends of one request into recordings, each answered with its own body when let go. */
async function twoSends() {
  const { node, model } = await switching()
  const gates = [deferred(), deferred()]
  const status = node.rpc.status.bind(node.rpc)
  vi.spyOn(node.rpc, 'status').mockImplementation(async (project, send) => {
    const nth = Number(send.slice(1))
    if (nth > 2) return status(project, send)
    await gates[nth - 1].held
    const kept = (await status(project, send)).send
    return {
      send: { ...kept, run: { run_id: `run-${nth}` } },
      outcome: {
        state: 'answered',
        response: { status: 200 + nth, ms: 1, bytes: 1, headers: [], body: `answer ${nth}` },
      },
    } as Awaited<ReturnType<typeof status>>
  })
  const first = model.send(id, { interactive: false, environment: 'staging' })
  await vi.waitFor(() => expect(node.sent).toHaveLength(1))
  const second = model.send(id, { interactive: false, environment: 'local' })
  await vi.waitFor(() => expect(node.sent).toHaveLength(2))
  const [one, two] = ['1', '2'].map((n) => `s${n.padStart(26, '0')}`)
  return { node, model, gates, first, second, one, two, entry: model.entry(id) }
}

it('keeps the answer of the later send when the earlier one is answered after it', async () => {
  const { model, gates, first, second, one, two, entry } = await twoSends()
  gates[1].release()
  await expect(second).resolves.toMatchObject({ response: { body: 'answer 2' } })
  gates[0].release()
  // The earlier one still gets its own answer.
  await expect(first).resolves.toMatchObject({ response: { body: 'answer 1' } })
  expect(entry.outcome).toMatchObject({ kind: 'answered', response: { body: 'answer 2' } })
  expect(entry.latestSend).toBe(two)
  expect(entry.history.map((h) => [h.id, h.environment])).toEqual([
    [two, 'local'],
    [one, 'staging'],
  ])
  expect(entry.runs.get(entry.latestSend!)?.runId).toBe('run-2')
  expect(entry.runs.get(one)?.runId).toBe('run-1')
  expect(model.state.sending).toEqual([])
})

it('keeps waiting for the later send when the earlier one is answered first', async () => {
  const { gates, first, second, one, two, entry } = await twoSends()
  gates[0].release()
  await first
  expect(entry.outcome).toEqual({ kind: 'sending' })
  expect(entry.latestSend).toBe(two)
  gates[1].release()
  await second
  expect(entry.outcome).toMatchObject({ response: { body: 'answer 2' } })
  expect(entry.history.map((h) => h.id)).toEqual([two, one])
})

it('goes back to the earlier send when the later one fails', async () => {
  const { node, model, gates, first, second, one, entry } = await twoSends()
  gates[1].release()
  await second
  vi.spyOn(node.rpc, 'send').mockRejectedValueOnce(new Error('disconnected'))
  await expect(model.send(id, { interactive: false, environment: 'local' })).rejects.toThrow()
  // The answered one is the latest that went out; the first is still on its way.
  expect(entry.outcome).toMatchObject({ response: { body: 'answer 2' } })
  gates[0].release()
  await first
  expect(entry.outcome).toMatchObject({ response: { body: 'answer 2' } })
  expect(entry.runs.get(entry.latestSend!)?.runId).toBe('run-2')
  expect(entry.latestSend).not.toBe(one)
})

it('goes back to the send before it when an agent’s later one is stopped', async () => {
  const { node, model, gates, first, second, one, entry } = await twoSends()
  const stop = new AbortController()
  gates[1].release()
  await second
  const third = model.forAgent(stop.signal, () => {})
  vi.spyOn(node.rpc, 'send').mockImplementationOnce(() => new Promise(() => {}))
  const stopped = third.send(id, { interactive: false, environment: 'local', signal: stop.signal })
  await vi.waitFor(() => expect(node.rpc.send).toHaveBeenCalled())
  expect(entry.outcome).toEqual({ kind: 'sending' })
  stop.abort(new Error('Sample stop'))
  await expect(stopped).rejects.toThrow('Sample stop')
  expect(entry.outcome).toMatchObject({ response: { body: 'answer 2' } })
  gates[0].release()
  await first
  expect(entry.outcome).toMatchObject({ response: { body: 'answer 2' } })
  expect(entry.latestSend).not.toBe(one)
  expect(model.state.sending).toEqual([])
})

it('takes the shown answer away on an edit while only an earlier send is out', async () => {
  const { model, gates, first, second, entry } = await twoSends()
  gates[1].release()
  await second
  model.change(id, { ...entry.doc!, name: 'Edited sample' })
  expect(entry.outcome).toBeUndefined()
  gates[0].release()
  await first
  expect(entry.outcome).toBeUndefined()
  await model.flush(id)
})

/** The first of two sends still reads the values of the environment it names. */
async function secondOvertakes() {
  const { node, model, hold, failing } = await switching()
  const release = hold('local')
  const first = model.send(id, { interactive: false, environment: 'local', intoRecording: false })
  const second = await model.send(id, { interactive: false })
  expect(node.sent.map((s) => s.environment)).toEqual(['staging'])
  return { node, model, failing, release, first, second, entry: model.entry(id) }
}

it('keeps the answer of the send pressed last when the one before it was slower to get ready', async () => {
  const { node, model, release, first, second, entry } = await secondOvertakes()
  const shown = entry.latestSend
  release()
  await first
  expect(node.sent.map((s) => s.environment)).toEqual(['staging', 'local'])
  expect(entry.latestSend).toBe(shown)
  expect(entry.outcome).toEqual(second)
  expect(model.state.sending).toEqual([])
})

it('leaves the answer shown alone when a send before it could not get ready', async () => {
  const { node, model, failing, release, first, second, entry } = await secondOvertakes()
  const shown = entry.latestSend
  failing.add('local')
  release()
  await expect(first).rejects.toThrow('disconnected')
  expect([entry.latestSend, entry.outcome]).toEqual([shown, second])
  // Nothing of it is left behind: the next one is shown as ever.
  await model.send(id, { interactive: false })
  expect(node.sent).toHaveLength(2)
  expect(entry.latestSend).not.toBe(shown)
  expect(model.state.sending).toEqual([])
})

it('shows the send under way while one pressed after it is not ready, or never gets so', async () => {
  const { model, hold, failing } = await switching()
  const release = hold('local')
  const first = model.send(id, { interactive: false })
  const second = model.send(id, { interactive: false, environment: 'local' })
  const outcome = await first
  const entry = model.entry(id)
  const shown = entry.latestSend
  expect(shown).toBeDefined()
  expect(entry.outcome).toEqual(outcome)
  failing.add('local')
  release()
  await expect(second).rejects.toThrow('disconnected')
  expect([entry.latestSend, entry.outcome]).toEqual([shown, outcome])
})
