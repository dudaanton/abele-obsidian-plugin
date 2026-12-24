import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TFile } from 'obsidian'
import { useVault } from '../helpers/testEnv'
import { contentHash, READ_FIRST } from '@/ai/readGuard'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { NodeObsidianAdapter } from '@/node/NodeObsidianAdapter'
import type { ObsidianInvocation } from '@/node/NodeObsidianExecutor'
import { NodeObsidianExecutor } from '@/node/NodeObsidianExecutor'
import { NodeObsidianDelegate } from '@/node/NodeObsidianDelegate'
import { NodeClientStore } from '@/node/NodeClientStore'
import { allowSecretOrigin } from '@/ai/tools/secretUtils'
import { setRequestTransport } from '@/helpers/http'
import { IDBFactory } from 'fake-indexeddb'
import type { NodeClient } from '@abele/node-client'

let adapter: NodeObsidianAdapter
let agentId: string
beforeEach(() => {
  useVault([{ path: 'sample.md', content: 'Before' }])
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = structuredClone(DEFAULT_AI_SETTINGS)
  agentId = AgentRegistry.getInstance().create({ fullVaultAccess: true }).id
  adapter = new NodeObsidianAdapter(agentId, 'revision-1', async () => [])
})
afterEach(() => adapter.destroy())
const call = (tool_name: string, args: Record<string, unknown>): ObsidianInvocation => ({
  invocation_id: 'sample-invocation',
  session_id: 'sample-session',
  run_id: 'sample-run',
  call_id: 'sample-call',
  installation_id: 'sample-installation',
  vault_id: 'sample-vault',
  agent_id: agentId,
  revision: 'revision-1',
  tool_name,
  arguments: args,
  state: 'ready',
  executor: null,
  created_at: 1,
  action: 'claim',
})
it('uses the session effective mode for action preparation without changing the agent advertisement', async () => {
  adapter.destroy()
  let mode: 'allow-all' | 'confirm-all' = 'allow-all'
  adapter = new NodeObsidianAdapter(
    agentId,
    'revision-1',
    async () => [],
    undefined,
    () => mode
  )
  expect(adapter.tools().find((tool) => tool.name === 'create')?.mode).toBe('ask')
  expect(
    (await adapter.prepare(call('create', { path: 'created.md', content: 'Sample' }))).needsApproval
  ).toBe(false)
  expect(adapter.tools().find((tool) => tool.name === 'fetch')?.mode).toBe('off')
  mode = 'confirm-all'
  expect(
    (await adapter.prepare(call('create', { path: 'created.md', content: 'Sample' }))).needsApproval
  ).toBe(true)
})
it('previews and renames the session bound to the bridge', async () => {
  expect(adapter.tools().some(({ name }) => name === 'rename_chat')).toBe(false)
  adapter.destroy()
  let title = 'Original sample'
  adapter = new NodeObsidianAdapter(
    agentId,
    'revision-1',
    async () => [],
    undefined,
    undefined,
    undefined,
    {
      read: async () => title,
      rename: async (proposed) => {
        title = proposed
      },
    }
  )
  expect(adapter.tools().find(({ name }) => name === 'rename_chat')?.mode).toBe('ask')
  const invocation = call('rename_chat', { title: 'Revised sample' })
  const { preview, needsApproval } = await adapter.prepare(invocation)
  expect(needsApproval).toBe(true)
  expect(preview.diff).toEqual({ old: 'Original sample', new: 'Revised sample' })
  const signal = new AbortController().signal
  await expect(adapter.execute(invocation, false, signal)).rejects.toThrow('approval')
  expect(title).toBe('Original sample')
  await adapter.execute({ ...invocation, preview }, false, signal)
  expect(title).toBe('Revised sample')
})

it('exports ordinary schemas and effective core permissions, including default-Off feature tools', () => {
  const snapshot = adapter.tools()
  expect(snapshot.find((tool) => tool.name === 'read')?.mode).toBe('auto')
  expect(snapshot.find((tool) => tool.name === 'create')?.mode).toBe('ask')
  expect(snapshot.find((tool) => tool.name === 'fetch')?.mode).toBe('off')
  expect(snapshot.find((tool) => tool.name === 'create')?.inputSchema).toMatchObject({
    required: ['path', 'content'],
  })
})
it('does not let write replace words saved after the read guard accepted the call', async () => {
  adapter.destroy()
  AgentRegistry.getInstance().update(agentId, { toolModes: { write: 'auto' } })
  const app = useVault([{ path: 'sample.md', content: 'Before' }])
  adapter = new NodeObsidianAdapter(agentId, 'revision-1', async () => [
    { path: 'sample.md', hash: contentHash('Before'), at: 1, via: 'read' },
  ])
  const process = app.vault.process.bind(app.vault)
  app.vault.process = async (file: TFile, change: (text: string) => string) => {
    await app.vault.modify(file, 'Before\nmine')
    return process(file, change)
  }
  const invocation = call('write', { path: 'sample.md', content: 'After' })
  await expect(adapter.execute(invocation, true, new AbortController().signal)).rejects.toThrow(
    READ_FIRST
  )
  expect(await app.vault.read(app.vault.getAbstractFileByPath('sample.md') as TFile)).toBe(
    'Before\nmine'
  )
})
it('executes ordinary create and read handlers and retains their structured results', async () => {
  const invocation = call('create', { path: 'created.md', content: 'Created text' })
  const prepared = await adapter.prepare(invocation)
  expect(prepared.preview).toMatchObject({ path: 'created.md', content: 'Created text' })
  const result = await adapter.execute(
    { ...invocation, preview: prepared.preview },
    false,
    new AbortController().signal
  )
  expect(result).toMatchObject({
    details: { diff: { old: '', new: 'Created text' }, path: 'created.md' },
  })
})
it('rejects disabled tools even in bypass and rechecks source before an edit', async () => {
  const disabled = call('fetch', { url: 'https://example.invalid' })
  await expect(adapter.execute(disabled, true, new AbortController().signal)).rejects.toThrow(
    /disabled/i
  )
  const edit = call('edit', { path: 'sample.md', old_string: 'Before', new_string: 'After' })
  const prepared = await adapter.prepare(edit)
  await expect(
    adapter.execute({ ...edit, preview: prepared.preview }, false, new AbortController().signal)
  ).rejects.toThrow(/read first/i)
})

it('executes an enabled ordinary questionnaire in its own node conversation', async () => {
  AgentRegistry.getInstance().update(agentId, { toolModes: { questions: 'auto' } })
  const invocation = call('questions', {
    questions: [{ question: 'Choose a sample option', options: ['First', 'Second'] }],
  })
  const methods: string[] = []
  const prepared = await adapter.prepare(invocation)
  const executor = new NodeObsidianExecutor({
    clientId: 'sample-client',
    vaultId: invocation.vault_id,
    request: async (method) => {
      methods.push(method)
      return { execute: true }
    },
    save: async () => {},
    receipt: async () => undefined,
    resolve: async () => adapter,
  })
  await executor.accept({
    ...invocation,
    preview: prepared.preview,
    executor: { installation_id: 'sample-installation', client_id: 'sample-client' },
  })
  expect(methods).toContain('obsidian.tools.v1.questions.open')
  expect(methods).not.toContain('obsidian.tools.v1.complete')
  await executor.destroy()
})
it('refuses a questionnaire outside the node transport bounds before claiming it', async () => {
  AgentRegistry.getInstance().update(agentId, { toolModes: { questions: 'auto' } })
  await expect(adapter.prepare(call('questions', { questions: [] }))).rejects.toThrow(
    /questionnaire/i
  )
})

it('admits an enabled local delegation through the ordinary target resolver', async () => {
  AgentRegistry.getInstance().update(agentId, { toolModes: { delegate: 'auto' } })
  const store = new NodeClientStore('sample-host', new IDBFactory())
  const host = new NodeObsidianDelegate(
    { request: async () => ({ runs: [] }) } as unknown as NodeClient,
    store,
    'sample-client',
    async () => {
      throw new Error('Must resolve a target first')
    }
  )
  try {
    await expect(
      host.handle(
        call('delegate', { agent: 'Missing sample agent', task: 'A sample task' }),
        new AbortController().signal
      )
    ).rejects.toThrow(/not found/i)
  } finally {
    store.close()
  }
})

it('refuses a saved key rebound during node execution preparation', async () => {
  const url = 'https://downloads.sample.example/sample.png'
  const app = useVault([])
  app.secretStorage.setSecret('sample-first', 'fake-first-value')
  app.secretStorage.setSecret('sample-second', 'fake-second-value')
  const config = AbeleConfig.getInstance()
  vi.spyOn(config, 'settingsUnreadable', 'get').mockReturnValue(false)
  vi.spyOn(config, 'saveSettings').mockResolvedValue()
  config.ai.secrets = [{ name: 'sample', keyId: 'sample-first' }]
  await allowSecretOrigin('sample', url)
  const first = config.ai.secrets[0]
  config.ai.secrets = [{ name: 'sample', keyId: 'sample-second' }]
  await allowSecretOrigin('sample', url)
  const second = config.ai.secrets[0]
  config.ai.secrets = [first]
  AgentRegistry.getInstance().update(agentId, { toolModes: { download_image: 'auto' } })
  adapter.destroy()
  adapter = new NodeObsidianAdapter(agentId, 'revision-1', async () => {
    config.ai.secrets = [second]
    return []
  })
  const invocation = call('download_image', {
    url,
    path: 'sample.png',
    headers: { Authorization: 'Bearer ${abele_key:sample}' },
  })
  const { preview } = await adapter.prepare(invocation)
  const send = vi.fn(async () => {
    throw new Error('Unexpected download request')
  })
  setRequestTransport(send)
  try {
    await expect(
      adapter.execute({ ...invocation, preview }, false, new AbortController().signal)
    ).rejects.toThrow(/saved key binding changed/i)
    expect(send).not.toHaveBeenCalled()
  } finally {
    setRequestTransport(undefined)
  }
})
