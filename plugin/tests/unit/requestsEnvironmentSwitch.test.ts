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
