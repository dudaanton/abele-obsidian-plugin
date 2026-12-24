import { beforeEach, expect, it, vi } from 'vitest'
import { useVault } from '../helpers/testEnv'
import { doc, fakeNode, ports } from '../helpers/requestsFakeNode'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { allowSecretOrigin } from '@/ai/tools/secretUtils'
import { RequestsModel, forgetRequestSecrets } from '@/requests/RequestsModel'
import { keyPort } from '@/requests/RequestsService'
import { initializeDestinations } from '@/secrets/destinations'
import type { RequestDoc } from '@/requests/wire'

const id = 'Samples/Create sample.http'
const KEYS: Record<string, string> = {
  'sample-key': 'a&b+c',
  'sample&key=two': 'x y',
  'sample-encoded': 'red%20shoes',
}

beforeEach(async () => {
  forgetRequestSecrets()
  const app = useVault([])
  const names = Object.keys(KEYS)
  names.forEach((name, i) => app.secretStorage.setSecret(`key-${i}`, KEYS[name]))
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    secrets: names.map((name, i) => ({ name, keyId: `key-${i}` })),
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue()
  initializeDestinations(AbeleConfig.getInstance())
  for (const name of names) await allowSecretOrigin(name, 'https://staging.test')
})

/** What leaves for the node, the keys put in by the real key store. */
async function sent(over: Partial<RequestDoc>, run?: ReturnType<typeof ports>['scripts']['run']) {
  const node = fakeNode()
  node.envs.set('staging', {
    name: 'staging',
    vars: [
      { key: 'base', value: 'https://staging.test' },
      { key: 'password', value: '${abele_key:sample-key}' },
    ],
  })
  node.files.set(id, doc({ headers: [], checks: [], ...over }))
  const model = new RequestsModel(
    node.rpc,
    'sample-project',
    ports({ keys: keyPort, ...(run ? { scripts: { run } } : {}) })
  )
  await model.load()
  await model.send(id, { interactive: false, environment: 'staging' })
  return node.sent[0]
}
const form = (text: string) => ({ body: { format: 'form' as const, text } })

it('puts a saved key into a form as one field, through a variable or by its name', async () => {
  const out = await sent(form('password={{password}}&again=${abele_key:sample-key}&last=1'))
  expect([...new URLSearchParams(out.body)]).toEqual([
    ['password', 'a&b+c'],
    ['again', 'a&b+c'],
    ['last', '1'],
  ])
  expect(out.secrets).toContain('a&b+c')
})

it('reads a key name with the marks of a form in it as one name', async () => {
  expect((await sent(form('first=1&token=${abele_key:sample&key=two}'))).body).toBe(
    'first=1&token=x%20y'
  )
})

it('leaves a key that is encoded already, or stands for whole fields, as it is', async () => {
  expect((await sent(form('q=${abele_key:sample-encoded}'))).body).toBe('q=red%20shoes')
  expect((await sent(form('q=1&${abele_key:sample-key}'))).body).toBe('q=1&a&b+c')
})

it('puts a key into any other body, a header and a form a script made into another as it is', async () => {
  const json = await sent({
    headers: [{ key: 'X-Key', value: '${abele_key:sample-key}' }],
    body: { format: 'json', text: '{"k":"${abele_key:sample-key}"}' },
  })
  expect(json.body).toBe('{"k":"a&b+c"}')
  expect(json.headers).toContainEqual({ key: 'X-Key', value: 'a&b+c' })
  const typed = {
    ...form('k=${abele_key:sample-key}'),
    headers: [{ key: 'content-type', value: 'text/plain' }],
  }
  expect((await sent(typed)).body).toBe('k=a&b+c')
  const made = await sent({ ...form('k=1'), scripts: { before: 'Sample script' } }, async () => ({
    request: {
      headers: { 'Content-Type': 'application/json' },
      body: '{"k":"=${abele_key:sample-key}"}',
    },
  }))
  expect(made.body).toBe('{"k":"=a&b+c"}')
})

it('puts a key as one field into a form that a script made of another body', async () => {
  for (const body of [
    { format: 'json' as const, text: '{"qty":2}' },
    { format: 'text' as const, text: 'Sample' },
  ]) {
    const made = await sent({ body, scripts: { before: 'Sample script' } }, async () => ({
      request: {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'password=${abele_key:sample-key}&last=1',
      },
    }))
    expect(made.body).toBe('password=a%26b%2Bc&last=1')
  }
})

it('puts a key and a value into a body as one field when its header alone says it is a form', async () => {
  const out = await sent({
    headers: [{ key: 'content-type', value: 'application/x-www-form-urlencoded; charset=utf-8' }],
    body: { format: 'text', text: 'password={{password}}&again=${abele_key:sample-key}' },
  })
  expect(out.body).toBe('password=a%26b%2Bc&again=a%26b%2Bc')
})
