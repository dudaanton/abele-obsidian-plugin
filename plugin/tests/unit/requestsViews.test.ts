import { beforeEach, expect, it, vi } from 'vitest'
import { Notice, type App, type WorkspaceLeaf } from 'obsidian'
import { RequestsModel } from '@/requests/RequestsModel'
import { doc, fakeNode, ports } from '../helpers/requestsFakeNode'
import { useVault } from '../helpers/testEnv'

const host = vi.hoisted(() => ({ model: undefined as unknown }))
vi.mock('@/requests/RequestsService', async () => {
  const { z } = await import('zod')
  return {
    keyPort: { has: () => true },
    RequestsContextSchema: z.object({
      registrationId: z.string(),
      projectId: z.string(),
      worktreeId: z.string().optional(),
    }),
    RequestsService: {
      instance: () => ({
        model: () => host.model,
        openRequest: {},
        context: { value: { registrationId: 'node-1', projectId: 'project-1' } },
      }),
    },
  }
})
vi.mock('@/views/revealSidebarView', () => ({ revealSidebarView: vi.fn(async () => {}) }))
import { RequestTab, openRequestsView, importFromClipboard } from '@/requests/views'
import { flushPromises } from '@vue/test-utils'

beforeEach(() => useVault([]))

it('shows a restored request read failure and retries when the same tab is opened again', async () => {
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'project-1', ports())
  host.model = model
  vi.spyOn(model, 'load').mockRejectedValueOnce(new Error('outcome_unknown'))
  const tab = new RequestTab({} as WorkspaceLeaf)
  const state = {
    registrationId: 'node-1',
    projectId: 'project-1',
    id: 'Samples/Create sample.http',
  }
  await tab.setState(state, {} as never)
  await flushPromises()
  expect(model.entry(state.id).error).toContain('outcome_unknown')
  await tab.setState(state, {} as never)
  await flushPromises()
  expect(model.entry(state.id).doc?.name).toBe('Create sample')
})

it('shows import progress immediately and prevents a second import until it finishes', async () => {
  let finish!: (value: string) => void
  const readText = vi
    .fn(async () => 'invalid sample')
    .mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve
        })
    )
  vi.stubGlobal('navigator', { clipboard: { readText } })
  const pending = importFromClipboard()
  try {
    await importFromClipboard()
    expect(readText).toHaveBeenCalledOnce()
    expect(Notice.shown.at(-1)).toBe('Importing requests…')
  } finally {
    finish('invalid sample')
    await pending
    vi.unstubAllGlobals()
  }
})

it('includes the collection in otherwise identical request tab titles', async () => {
  const node = fakeNode()
  node.files.set('First/Read.http', doc({ name: 'Read' }))
  node.files.set('Second/Read.http', doc({ name: 'Read' }))
  const model = new RequestsModel(node.rpc, 'project-1', ports())
  host.model = model
  await model.load()
  const titles: string[] = []
  for (const collection of ['First', 'Second']) {
    const id = `${collection}/Read.http`
    await model.open(id)
    const tab = new RequestTab({} as WorkspaceLeaf)
    await tab.setState({ registrationId: 'node-1', projectId: 'project-1', id }, {})
    titles.push(tab.getDisplayText())
  }
  expect(titles).toEqual(['Read · First', 'Read · Second'])
})

it('loads the remembered project when revealing an already restored Requests view', async () => {
  const node = fakeNode()
  const model = new RequestsModel(node.rpc, 'project-1', ports())
  host.model = model
  const leaf = { getViewState: () => ({ type: 'abele-requests' }) }
  const app = { workspace: { getLeavesOfType: () => [leaf] } } as unknown as App
  await openRequestsView(app, false)
  expect(model.state.collections[0]?.requests[0]?.id).toBe('Samples/Create sample.http')
  expect(model.state.environment).toBe('local')
})

it('shows file variables in the request tab while masking file environment secrets', async () => {
  const { shownVars } = await import('@/requests/views')
  const { RequestsModel } = await import('@/requests/RequestsModel')
  const { fakeNode, ports } = await import('../helpers/requestsFakeNode')
  const contents: Record<string, string> = {
    'sample.http': '@base = https://example.test\nGET {{base}}/samples?token={{token}}',
    'http-client.env.json': '{"dev":{"token":"sample-private-value"}}',
  }
  const model = new RequestsModel(
    fakeNode().rpc,
    'sample-project',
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
  const values = shownVars(model, model.entry(id).doc!)
  expect(values).toContainEqual({ key: 'base', value: 'https://example.test' })
  expect(JSON.stringify(values)).not.toContain('sample-private-value')
  expect(values.find((v) => v.key === 'token')?.secret).toBe(true)
})

it.each(['sample-private-value', 'sample-private-value${abele_key:sample-key}'])(
  'masks and redacts file environment secret %s for saved requests too',
  async (secret) => {
    const { shownVars } = await import('@/requests/views')
    const node = fakeNode()
    const id = 'Samples/Create sample.http'
    node.files.set(
      id,
      doc({ url: 'https://example.test/{{token}}', headers: [], params: [], body: undefined })
    )
    const model = new RequestsModel(
      node.rpc,
      'project-1',
      ports({
        files: {
          list: async () => ['sample.http', 'http-client.env.json'],
          read: async (path) => ({
            text: path.endsWith('.json')
              ? JSON.stringify({ dev: { token: secret } })
              : 'GET https://example.test',
            contentId: path,
          }),
          write: async () => {},
          watch: async () => () => {},
        },
      })
    )
    await model.load()
    await model.selectEnvironment(model.files!.environments[0].id)
    await model.open(id)
    expect(JSON.stringify(shownVars(model, model.entry(id).doc!))).not.toContain(
      'sample-private-value'
    )
    await model.send(id, { interactive: true })
    expect(node.sent[0].secrets).toContain('sample-private-value')
  }
)

/** A project whose request files cannot be found in time, its saved requests at hand. */
function withoutFiles(node = fakeNode()) {
  const model = new RequestsModel(
    node.rpc,
    'project-1',
    ports({
      files: {
        list: async () => {
          throw new Error('Request file discovery did not finish within 5 seconds.')
        },
        read: async () => ({ text: '', contentId: '' }),
        write: async () => {},
        watch: async () => () => {},
      },
    })
  )
  host.model = model
  return { node, model }
}

it('opens a saved request while the files of its project cannot be listed', async () => {
  const { model } = withoutFiles()
  const id = 'Samples/Create sample.http'
  const tab = new RequestTab({} as WorkspaceLeaf)
  await tab.setState({ registrationId: 'node-1', projectId: 'project-1', id }, {} as never)
  await flushPromises()
  expect(model.entry(id).doc?.name).toBe('Create sample')
  expect(model.entry(id).error).toBeUndefined()
  // The list still says that the files are missing from it.
  expect(model.state.error).toContain('5 seconds')
  await expect(model.load()).rejects.toThrow('5 seconds')
})

it('finishes an import while the files of its project cannot be listed', async () => {
  const { importInto } = await import('@/requests/importInto')
  const { node, model } = withoutFiles()
  const { importRequests } = await import('@/requests/importers')
  const outcome = await importInto(
    model,
    importRequests('@port = 4000\n### Ping\nGET https://example.test/ping')
  )
  expect(outcome).toMatchObject({ made: ['Imported/Ping.http'], vars: ['port'] })
  expect(node.envs.get('local')!.vars).toContainEqual({ key: 'port', value: '4000' })
})

it('opens the recording of the answer shown, not of the row that is first in the history', async () => {
  const { answerShown } = await import('@/requests/views')
  const entry = {
    history: [{ id: 'sample-other' }, { id: 'sample-latest' }],
    latestSend: 'sample-latest',
    runs: new Map(),
  } as never as Parameters<typeof answerShown>[0]
  expect(answerShown(entry)).toBe('sample-latest')
  expect(answerShown({ ...entry, shown: 'sample-other' })).toBe('sample-other')
  expect(answerShown({ ...entry, latestSend: undefined })).toBe('sample-other')
})
