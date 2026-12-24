// The environment's dialog holds what was typed while a script or another device writes the same
// environment: its save takes only what was changed in it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeNode, ports } from '../helpers/requestsFakeNode'
import { forgetRequestSecrets, RequestsModel } from '@/requests/RequestsModel'
import type { RequestFilePort } from '@/requests/FileCollections'
import type { HttpEnvironmentEdit } from '@/components/debugger/http/types'
import type { EnvVar } from '@/requests/wire'

const dialog = vi.hoisted(() => ({
  close: vi.fn(),
  props: undefined as unknown as Record<string, any>,
}))
const notices = vi.hoisted(() => [] as string[])
vi.mock('obsidian', async (original) => ({
  ...(await original<object>()),
  Notice: class {
    constructor(text: string) {
      notices.push(text)
    }
  },
}))
vi.mock('@/modal/componentDialog', () => ({
  openComponentDialog: (_load: unknown, props: Record<string, unknown>) => {
    dialog.props = props
    return { close: dialog.close }
  },
}))
import { editEnvironment } from '@/requests/actions'

beforeEach(() => {
  forgetRequestSecrets()
  dialog.close.mockClear()
  notices.length = 0
})

const base = { key: 'base', value: 'https://one.example.test' }
const setup = async (vars: EnvVar[] = [base, { key: 'path', value: 'a' }]) => {
  const node = fakeNode({ revisions: true })
  node.envs.set('local', { name: 'local', vars })
  const model = new RequestsModel(node.rpc, 'project-1', ports())
  await model.load()
  editEnvironment(model)
  const there = () => node.envs.get('local')!.vars
  const elsewhere = (now: EnvVar[]) => node.envs.set('local', { name: 'local', vars: now })
  return { node, model, there, elsewhere }
}
const save = async (vars: HttpEnvironmentEdit['vars'], stepHeader = false) => {
  dialog.props.onSave({ name: dialog.props.environment.name, vars, stepHeader })
  await new Promise((resolve) => window.setTimeout(resolve, 0))
}

describe('an environment written while its dialog is open', () => {
  it('takes the dialog’s changes beside a token kept meanwhile', async () => {
    const { there, elsewhere, model } = await setup()
    elsewhere([base, { key: 'path', value: 'a' }, { key: 'token', value: 't-1' }])
    await save([base, { key: 'path', value: 'b' }, { key: 'region', value: 'north' }])
    expect(notices).toEqual([])
    expect(dialog.close).toHaveBeenCalledOnce()
    expect(there()).toEqual([
      base,
      { key: 'path', value: 'b' },
      { key: 'token', value: 't-1' },
      { key: 'region', value: 'north' },
    ])
    expect(model.state.env?.vars).toEqual(there())
  })

  it('takes out what the dialog took out, and leaves out what was taken out elsewhere', async () => {
    const { there, elsewhere } = await setup([
      base,
      { key: 'path', value: 'a' },
      { key: 'region', value: 'north' },
    ])
    elsewhere([
      { key: 'path', value: 'a' },
      { key: 'region', value: 'north' },
    ])
    await save([base, { key: 'path', value: 'a' }])
    expect(there()).toEqual([{ key: 'path', value: 'a' }])
  })

  it('names a value changed in both once, and then keeps the dialog’s', async () => {
    const { there, elsewhere } = await setup()
    elsewhere([base, { key: 'path', value: 'theirs' }])
    await save([base, { key: 'path', value: 'mine' }])
    expect(notices).toEqual([expect.stringContaining('path')])
    expect(dialog.close).not.toHaveBeenCalled()
    expect(there()[1].value).toBe('theirs')
    await save([base, { key: 'path', value: 'mine' }])
    expect(dialog.close).toHaveBeenCalledOnce()
    expect(there()[1].value).toBe('mine')
  })

  it('keeps a secret typed in the dialog on this device only', async () => {
    const { there, elsewhere, model } = await setup([base, { key: 'token', secret: true }])
    elsewhere([base, { key: 'token', secret: true }, { key: 'path', value: 'a' }])
    await save([base, { key: 'token', secret: true, value: 'typed-1' }])
    expect(there()).toEqual([base, { key: 'token', secret: true }, { key: 'path', value: 'a' }])
    expect(model.secrets()).toEqual({ token: 'typed-1' })
    expect(dialog.close).toHaveBeenCalledOnce()
  })
})

it('does the same for an environment file of the project', async () => {
  const path = 'http-client.env.json'
  const contents: Record<string, string> = {
    'sample.http': 'GET {{host}}/first',
    [path]: '{"dev":{"host":"https://one.example.test","path":"a"}}',
  }
  const port: RequestFilePort = {
    list: async () => Object.keys(contents),
    read: async (p) => ({ text: contents[p], contentId: contents[p] }),
    write: async (p, _base, text) => void (contents[p] = text),
    watch: async () => () => {},
  }
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'project-1', ports({ files: port }))
  await model.load()
  await model.selectEnvironment(model.files!.environments[0].id)
  editEnvironment(model)
  contents[path] = '{"dev":{"host":"https://two.example.test","path":"a","region":"north"}}'
  await save([
    { key: 'host', value: 'https://one.example.test' },
    { key: 'path', value: 'b' },
  ])
  expect(notices).toEqual([])
  expect(JSON.parse(contents[path])).toEqual({
    dev: { host: 'https://two.example.test', path: 'b', region: 'north' },
  })
})
