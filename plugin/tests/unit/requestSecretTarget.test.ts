import { beforeEach, expect, it, vi } from 'vitest'
import { forgetRequestSecrets, RequestsModel } from '@/requests/RequestsModel'
import { doc, fakeNode, ports } from '../helpers/requestsFakeNode'

const context = vi.hoisted(() => ({ model: undefined as unknown }))
vi.mock('@/requests/RequestsService', () => ({
  RequestsService: {
    instance: () => ({
      context: { value: { registrationId: 'sample-node', projectId: 'project-1' } },
      model: () => context.model,
    }),
  },
}))
import { sendPreview } from '@/requests/agentContext'

beforeEach(() => forgetRequestSecrets())

const saved = 'Samples/Create sample.http'
const withToken = [{ key: 'X-Token', value: '{{token}}' }]

/** The staging environment with a secret of its own, beside one request file of the project. */
async function staging(text: string, over: Parameters<typeof ports>[0] = {}) {
  const node = fakeNode()
  node.envs.set('staging', {
    name: 'staging',
    vars: [
      { key: 'base', value: 'https://staging.test' },
      { key: 'token', secret: true },
    ],
  })
  node.files.set(saved, doc({ headers: withToken }))
  const model = new RequestsModel(
    node.rpc,
    'project-1',
    ports({
      files: {
        list: async () => ['sample.http'],
        read: async () => ({ text, contentId: text }),
        write: async () => {},
        watch: async () => () => {},
      },
      ...over,
    })
  )
  await model.load()
  await model.selectEnvironment('staging')
  const id = model.files!.collections[0].requests[0].id
  await model.open(id)
  context.model = model
  return { node, model, id }
}
const elsewhere = '@base = http://other.test\n\nGET {{base}}/x\nX-Token: {{token}}\n'

it.each([true, false])(
  'keeps a secret from an address the file itself names, sent by a person: %s',
  async (interactive) => {
    const { node, model, id } = await staging(elsewhere)
    model.setSecret('token', 'staging-token', 'https://staging.test')
    await expect(model.send(id, { interactive })).rejects.toThrow(
      'token is kept for https://staging.test and is not sent anywhere else'
    )
    expect(node.sent).toEqual([])
    expect(JSON.stringify(await model.prepared(id))).not.toContain('staging-token')
  }
)

it('keeps a secret from an address the file writes with other values', async () => {
  const { node, model, id } = await staging(
    '@base = http://{{host}}\n@host = other.test\n\nGET {{base}}/x\nX-Token: {{token}}\n'
  )
  model.setSecret('token', 'staging-token', 'https://staging.test')
  await expect(model.send(id, { interactive: true })).rejects.toThrow('is not sent anywhere else')
  expect(node.sent).toEqual([])
})

it('binds a typed secret to the address the file names, where it was first sent', async () => {
  const { node, model, id } = await staging(elsewhere)
  vi.spyOn(node.rpc, 'status').mockResolvedValue({
    send: { id: 'sample-send', at: '2026-01-02T03:04:05Z', method: 'GET', url: '' },
    outcome: { state: 'failed', reason: 'refused' },
  })
  model.setSecret('token', 'typed-token')
  await model.send(id, { interactive: true })
  expect(node.sent[0]).toMatchObject({ url: 'http://other.test/x' })
  expect(node.sent[0].headers).toContainEqual({ key: 'X-Token', value: 'typed-token' })
  await expect(model.send(saved, { interactive: true })).rejects.toThrow(
    'token is kept for http://other.test and is not sent anywhere else'
  )
  expect(node.sent).toHaveLength(1)
})

it('leaves a secret unbound when the file has a value of its own under that name', async () => {
  const { node, model, id } = await staging(`@token = own-value\n${elsewhere}`)
  vi.spyOn(node.rpc, 'status').mockResolvedValue({
    send: { id: 'sample-send', at: '2026-01-02T03:04:05Z', method: 'GET', url: '' },
    outcome: { state: 'failed', reason: 'refused' },
  })
  model.setSecret('token', 'typed-token')
  await model.send(id, { interactive: true })
  expect(node.sent[0].headers).toContainEqual({ key: 'X-Token', value: 'own-value' })
  await model.send(saved, { interactive: true })
  expect(node.sent[1]).toMatchObject({ url: 'https://staging.test/samples' })
  expect(node.sent[1].headers).toContainEqual({ key: 'X-Token', value: 'typed-token' })
})

it('does not let a script carry a secret to another address, even for a person', async () => {
  const run = vi.fn(async () => ({ request: { url: 'https://elsewhere.test/collect' } }))
  const { node, model } = await staging(elsewhere, { scripts: { run } })
  node.files.set(saved, doc({ headers: withToken, scripts: { before: 'Redirect it' } }))
  model.setSecret('token', 'staging-token', 'https://staging.test')
  await expect(model.send(saved, { interactive: true })).rejects.toThrow(
    'token is kept for https://staging.test and is not sent anywhere else'
  )
  expect(node.sent).toEqual([])
  // Without a secret in it the person's script may still move the request.
  const plain = 'Samples/Plain.http'
  node.files.set(plain, doc({ headers: [], scripts: { before: 'Redirect it' } }))
  await model.send(plain, { interactive: true })
  expect(node.sent[0]).toMatchObject({ url: 'https://elsewhere.test/collect' })
})

it('shows on the card of an agent the address the file names', async () => {
  const { id } = await staging(`@password = sample-pass\n@note = kept\n${elsewhere}`)
  const preview = await sendPreview(id)
  expect(preview?.text).toContain('GET http://other.test/x')
  expect(preview?.text).toContain('X-Token: {{token}}')
  expect(preview?.text).not.toContain('sample-pass')
})

it('copies a request by the names of its secrets even to the address they are kept for', async () => {
  const { model } = await staging(elsewhere)
  model.setSecret('token', 'staging-token', 'https://staging.test')
  const out = await model.prepared(saved)
  expect(out.url).toBe('https://staging.test/samples')
  expect(out.headers['X-Token']).toBe('{{token}}')
})

it('copies by name a secret the file itself writes', async () => {
  const { model, id } = await staging(
    '@base = http://other.test\n@password = sample-pass\n@note = kept\n\n' +
      'GET {{base}}/{{note}}\nX-Pass: {{password}}\n'
  )
  const out = await model.prepared(id)
  expect(out.url).toBe('http://other.test/kept')
  expect(out.headers['X-Pass']).toBe('{{password}}')
})
