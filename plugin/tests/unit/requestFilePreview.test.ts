import { expect, it, vi } from 'vitest'
import { RequestsModel } from '@/requests/RequestsModel'
import { fakeNode, doc, ports } from '../helpers/requestsFakeNode'
const context = vi.hoisted(() => ({ model: undefined as unknown }))
vi.mock('@/requests/RequestsService', () => ({
  RequestsService: {
    instance: () => ({
      context: { value: { registrationId: 'sample-node', projectId: 'sample-project' } },
      model: () => context.model,
    }),
  },
}))
import { sendPreview } from '@/requests/agentContext'

it.each([false, true])(
  'previews a file environment without exposing its secret, selected=%s',
  async (selected) => {
    const node = fakeNode()
    const id = 'Samples/Authorized.http'
    node.files.set(
      id,
      doc({
        url: '{{base}}/samples',
        headers: [{ key: 'Authorization', value: 'Bearer {{token}}' }],
      })
    )
    const model = new RequestsModel(
      node.rpc,
      'sample-project',
      ports({
        files: {
          list: async () => ['sample.http', 'http-client.env.json'],
          read: async (path) => ({
            text: path.endsWith('.json')
              ? '{"dev":{"base":"https://example.test","token":"sample-private-value"}}'
              : 'GET https://example.test',
            contentId: path,
          }),
          write: async () => {},
          watch: async () => () => {},
        },
      })
    )
    context.model = model
    await model.load()
    const name = model.files!.environments[0].id
    if (selected) await model.selectEnvironment(name)
    const preview = await sendPreview(id, name)
    expect(preview?.text).toContain('https://example.test/samples')
    expect(preview?.text).not.toContain('sample-private-value')
  }
)

it.each(['the curl line', "the agent's card"])(
  'keeps a secret of an earlier answer by name in %s, whatever variable holds it',
  async (place) => {
    const text = [
      '@bearer = {{login.response.body.$.access_token}}',
      '@outer = {{bearer}}',
      '@item = {{login.response.body.$.id}}',
      '### Login',
      '# @name login',
      'POST https://example.test/login',
      '',
      '### Read',
      'GET https://example.test/items/{{item}}',
      'Authorization: Bearer {{bearer}}',
      'X-Outer: {{outer}}',
      'X-Inline: {{login.response.body.$.access_token}}',
    ].join('\n')
    const model = new RequestsModel(
      fakeNode().rpc,
      'sample-project',
      ports({
        files: {
          list: async () => ['sample.http'],
          read: async (path) => ({ text, contentId: path }),
          write: async () => {},
          watch: async () => () => {},
        },
      })
    )
    context.model = model
    await model.load()
    const [login, read] = model.files!.collections[0].requests
    await model.open(read.id)
    model.files!.capture(login.id, {
      status: 200,
      headers: [],
      body: '{"access_token":"sample-private-value","id":"sample-42"}',
    })
    const shown =
      place === 'the curl line'
        ? JSON.stringify(await model.prepared(read.id))
        : (await sendPreview(read.id))!.text
    expect(shown).not.toContain('sample-private-value')
    expect(shown.split('Bearer {{login.response.body.$.access_token}}')).toHaveLength(2)
    expect(shown).toContain('https://example.test/items/sample-42')
    // What is sent still has it.
    expect(model.vars(model.entry(read.id).doc).bearer).toBe('sample-private-value')
    model.destroy()
  }
)
