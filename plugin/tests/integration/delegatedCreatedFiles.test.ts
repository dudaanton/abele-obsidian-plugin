import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCopyFileTool } from '@/ai/tools/CopyFileTool'
import { createCreateFileTool } from '@/ai/tools/CreateFileTool'
import { createReadFileTool } from '@/ai/tools/ReadFileTool'
import { createLsTool } from '@/ai/tools/LsTool'
import { runSubAgent, subAgentRefusal } from '@/ai/SubAgentRunner'
import { createDownloadImageTool } from '@/ai/tools/DownloadImageTool'
import { createWriteFileTool } from '@/ai/tools/WriteFileTool'
import { createReadImageTool } from '@/ai/tools/ReadImageTool'
import { ScopeResolver } from '@/ai/ScopeResolver'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { boundRunToParent, DelegateRun } from '@/ai/DelegateRun'
import { RunStorage } from '@/ai/RunStorage'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type AiProvider } from '@/ai/types'
import type { Message } from '@/ai/client'
import { useVault } from '../helpers/testEnv'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'

let download: false | 'download_image' | 'download_file' = false
let unattended = false
let readOnly = false
vi.mock('@/helpers/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/helpers/http')>()),
  request: async () => ({
    status: 200,
    headers: { 'content-type': 'image/png' },
    arrayBuffer: Uint8Array.of(137, 80, 78, 71).buffer,
  }),
}))

let destination = 'Project/New.md'
vi.mock('@/ai/client/OpenAIClient', () => ({
  OpenAIClient: class {
    async *stream(_model: unknown, _prompt: string, messages: Message[]) {
      const results = messages.filter((message) => message.role === 'toolResult')
      const calls = readOnly
        ? [{ name: 'read_image', arguments: { path: destination } }]
        : download
          ? [
              {
                name: download,
                arguments: {
                  url: 'https://sample.example/picture.png',
                  filename: 'sample-picture',
                },
              },
              { name: 'read_image', arguments: { path: destination } },
              { name: 'read_image', arguments: { path: 'Attachments/sample-neighbour.png' } },
            ]
          : [
              { name: 'workspace', arguments: {} },
              { name: 'create', arguments: { path: destination, content: 'initial' } },
              { name: 'read', arguments: { path: destination } },
              {
                name: 'edit',
                arguments: { path: destination, old_string: 'initial', new_string: 'updated' },
              },
              { name: 'workspace', arguments: {} },
            ]
      const call = calls[results.length === 2 && unattended ? calls.length : results.length]
      const last = results.at(-1)
      yield {
        type: 'done',
        message: {
          role: 'assistant',
          content: call
            ? [{ type: 'toolCall', id: `sample-${results.length}`, ...call }]
            : [
                {
                  type: 'text',
                  text:
                    last?.role === 'toolResult'
                      ? last.content.map((part) => part.text).join('')
                      : '',
                },
              ],
          model: 'sample-model',
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
          stopReason: call ? 'toolUse' : 'stop',
          timestamp: Date.now(),
        },
      }
    }
  },
}))
const provider: AiProvider = {
  id: 'sample-provider',
  name: 'Sample provider',
  baseUrl: 'https://model.example/v1',
  apiKeyId: '',
  models: [
    {
      id: 'sample-model',
      name: 'Sample model',
      contextWindow: 32000,
      maxTokens: 100,
      supportsReasoning: false,
    },
  ],
}
let app: ReturnType<typeof useVault>
destroyChatsAfterEach()
beforeEach(() => {
  app = useVault([{ path: 'Project/sample-note.md', content: 'existing' }])
  AgentRegistry.destroy()
  RunStorage.destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    providers: [provider],
    agents: [],
    defaultAgentId: '',
  }
  vi.spyOn(AbeleConfig.getInstance(), 'saveSettings').mockResolvedValue(undefined)
  vi.spyOn(RunStorage.getInstance(), 'save').mockResolvedValue(null)
  download = false
  unattended = false
  readOnly = false
  destination = 'Project/New.md'
})
afterEach(() => vi.restoreAllMocks())

async function runWith(targetScope: 'inherit' | 'full' | 'file') {
  const registry = AgentRegistry.getInstance()
  const fields = {
    providerId: provider.id,
    modelId: 'sample-model',
    permissionMode: download ? ('allow-all' as const) : ('allow-edit' as const),
    toolDiscovery: 'all-at-once' as const,
    toolSectionOpening: { web: 'always' as const },
    toolModes: { download_image: 'auto' as const, download_file: 'auto' as const },
  }
  const parentAgent = registry.create({ ...fields, scope: [{ type: 'folder', path: 'Project' }] })
  const target = registry.create({
    ...fields,
    fullVaultAccess: targetScope === 'full',
    scope: targetScope === 'file' ? [{ type: 'file', path: destination }] : [],
  })
  const parent = new ChatSession(ChatService.getInstance(), undefined, { agentId: parentAgent.id })
  vi.spyOn(parent, 'flush').mockResolvedValue(undefined)
  return new DelegateRun({
    agent: target,
    parent,
    task: 'Sample task',
    items: [],
    batchSize: 1,
    parentToolCallId: 'sample-delegate',
  }).run()
}

describe('created files under a cached delegation ceiling', () => {
  it.each(['inherit', 'full', 'file'] as const)(
    'can read and edit the created file with target scope %s',
    async (scope) => {
      const result = await runWith(scope)
      expect(
        result.branches[0].messages.filter((message) => message.toolStatus === 'rejected')
      ).toEqual([])
      const file = app.vault.getAbstractFileByPath(destination)!
      expect(await app.vault.read(file as never)).toBe('updated')
      expect(result.branches[0].result).toContain('New.md')
    }
  )
  it('can read and edit its own new file outside the parent folder', async () => {
    destination = 'Separate/New.md'
    const result = await runWith('full')
    const file = app.vault.getAbstractFileByPath(destination)!
    expect(await app.vault.read(file as never)).toBe('updated')
    expect(
      result.branches[0].messages.filter((message) => message.toolStatus === 'rejected')
    ).toHaveLength(0)
    expect(result.branches[0].result).toContain('Separate')
  })
})

it.each(['download_image', 'download_file'] as const)(
  'reads the output of %s through the delegated dispatcher and denies a neighbour',
  async (tool) => {
    download = tool
    destination = 'Attachments/sample-picture.png'
    await app.vault.createFolder('Attachments')
    await app.vault.createBinary('Attachments/sample-neighbour.png', new ArrayBuffer(4))
    const result = await runWith('inherit')
    const replies = result.branches[0].messages.filter((message) => message.toolStatus)
    expect(app.vault.getAbstractFileByPath(destination), JSON.stringify(replies)).toBeTruthy()
    expect(replies.filter((message) => message.toolStatus === 'rejected')).toHaveLength(1)
    expect(result.branches[0].result).toContain('Attachments/sample-neighbour.png')
  }
)

it('snapshots grants for nested runs and tracks file identity across rename and deletion', async () => {
  const parent = new ScopeResolver()
  const child = new ScopeResolver()
  child.setCeiling(parent.snapshot())
  const file = await app.vault.create('sample-output.md', 'output')
  child.addFile(file.path)
  expect(child.isInScope(file.path)).toBe(false)
  child.grantCreatedFile(file)
  const nested = new ScopeResolver()
  nested.setCeiling(child.snapshot(), true)
  expect(nested.isInScope(file.path)).toBe(true)
  expect(parent.isInScope(file.path)).toBe(false)
  const later = await app.vault.create('sample-later.md', 'output')
  child.grantCreatedFile(later)
  expect(nested.isInScope(later.path)).toBe(false)
  await app.vault.rename(file, 'sample-renamed.md')
  expect(nested.isInScope('sample-renamed.md')).toBe(true)
  await app.vault.delete(file)
  await app.vault.create('sample-renamed.md', 'replacement')
  expect(nested.isInScope('sample-renamed.md')).toBe(false)
  expect(child.isInScope('sample-renamed.md')).toBe(false)
})

it.each(['sample.abchat', 'sample.abcomment'])(
  'keeps %s private even when created by the run',
  async (path) => {
    const scope = new ScopeResolver()
    scope.setCeiling(new ScopeResolver())
    scope.grantCreatedFile(await app.vault.create(path, 'sample'))
    expect(scope.isInScope(path)).toBe(false)
    expect(scope.filterInScope([path])).toEqual([])
  }
)

it('reads its download through the legacy unattended runner', async () => {
  download = 'download_image'
  unattended = true
  destination = 'Attachments/sample-picture.png'
  const agent = AgentRegistry.getInstance().create({
    providerId: provider.id,
    modelId: 'sample-model',
    permissionMode: 'allow-all',
    scope: [{ type: 'folder', path: 'Project' }],
    toolModes: { download_image: 'auto' },
  })
  const ceiling = new ScopeResolver()
  ceiling.addFolder('Project')
  const scope = ceiling.snapshot()
  scope.setCeiling(ceiling)
  const result = await runSubAgent(
    {
      systemPrompt: 'Sample worker',
      userMessage: 'Download and read the picture',
      model: { ...provider.models[0], baseUrl: provider.baseUrl, apiKey: '' },
      tools: [createDownloadImageTool(), createReadImageTool()],
    },
    agent,
    scope
  )
  expect(result).toBe('Image loaded: ' + destination)
})

it('does not grant a pre-existing file that a script overwrote', async () => {
  const path = 'sample-existing.md'
  const file = await app.vault.create(path, 'before')
  const scope = new ScopeResolver()
  scope.setCeiling(new ScopeResolver())
  await createWriteFileTool({ skipScope: true, scriptAuthor: true }).execute(
    'sample-overwrite',
    { path, content: 'after' },
    undefined,
    { scope }
  )
  expect(await app.vault.read(file)).toBe('after')
  expect(scope.isInScope(path)).toBe(false)
})

it("reads the direct caller's download through a nested delegated tool loop", async () => {
  destination = 'Attachments/sample-picture.png'
  const registry = AgentRegistry.getInstance()
  const fields = {
    providerId: provider.id,
    modelId: 'sample-model',
    permissionMode: 'allow-all' as const,
    toolDiscovery: 'all-at-once' as const,
    maxDelegateDepth: 2,
  }
  const rootAgent = registry.create({ ...fields, scope: [{ type: 'folder', path: 'Project' }] })
  const worker = registry.create(fields)
  const service = ChatService.getInstance()
  const root = new ChatSession(service, undefined, { agentId: rootAgent.id })
  const parent = new ChatSession(service, undefined, { agentId: worker.id, kind: 'run', depth: 1 })
  try {
    boundRunToParent(parent, root)
    await createDownloadImageTool().execute(
      'sample-download',
      { url: 'https://sample.example/picture.png', filename: 'sample-picture' },
      undefined,
      { scope: parent.scopeResolver }
    )
    readOnly = true
    vi.spyOn(parent, 'flush').mockResolvedValue(undefined)
    const result = await new DelegateRun({
      agent: worker,
      parent,
      task: 'Read the sample download',
      items: [],
      batchSize: 1,
      parentToolCallId: 'sample-nested',
    }).run()
    expect(result.branches[0].result).toBe('Image loaded: ' + destination)
    expect(root.scopeResolver.isInScope(destination)).toBe(false)
  } finally {
    parent.destroy()
    root.destroy()
  }
})

it('lists only the created file in a folder outside the delegation ceiling', async () => {
  const parent = new ScopeResolver()
  parent.addFolder('Project')
  const scope = parent.snapshot()
  scope.setCeiling(parent)
  const path = 'Sample media'
  await app.vault.createFolder(path)
  await app.vault.create(path + '/sample-neighbour.md', 'unshared')
  scope.grantCreatedFile(await app.vault.create(path + '/sample-output.md', 'output'))
  const result = await createLsTool().execute('sample-list', { path }, undefined, { scope })
  expect(result.content).toEqual([{ type: 'text', text: 'sample-output.md' }])
  const agent = AgentRegistry.getInstance().create({ permissionMode: 'allow-all' })
  expect(subAgentRefusal('ls', { path }, agent, scope)).toBeNull()
  expect(scope.isInScope(path)).toBe(false)
})

it('restores a limited ordinary chat with access to its created note and download', async () => {
  const agent = AgentRegistry.getInstance().create({ scope: [{ type: 'folder', path: 'Project' }] })
  const service = ChatService.getInstance()
  const chat = new ChatSession(service, undefined, { agentId: agent.id })
  const reopened = new ChatSession(service)
  try {
    const note = 'sample-output.md'
    const image = 'Attachments/sample-picture.png'
    const context = { scope: chat.scopeResolver }
    await createCreateFileTool().execute(
      'sample-create',
      { path: note, content: 'sample note' },
      undefined,
      context
    )
    await createDownloadImageTool().execute(
      'sample-download',
      {
        url: 'https://sample.example/picture.png',
        filename: 'sample-picture',
      },
      undefined,
      context
    )
    ;(chat as unknown as { allChatMessages: unknown[] }).allChatMessages = [
      { id: 'sample-root', role: 'user', content: 'Save sample files', timestamp: 1 },
    ]
    await chat.save()
    expect(chat.currentChatFile.value).toBeTruthy()
    await reopened.load(chat.currentChatFile.value!)
    expect(reopened.scopeResolver.fullVaultAccess.value).toBe(false)
    expect(reopened.scopeResolver.getAccessiblePaths()).toEqual([
      image,
      'Project/sample-note.md',
      note,
    ])
    const restored = { scope: reopened.scopeResolver }
    const read = await createReadFileTool().execute(
      'sample-read',
      { path: note },
      undefined,
      restored
    )
    expect(read.content[0].text).toContain('sample note')
    expect(reopened.scopeResolver.isInScope(image)).toBe(true)
    const picture = await createReadImageTool().execute(
      'sample-read-image',
      { path: image },
      undefined,
      restored
    )
    expect(picture.content[0].text).toBe('Image loaded: ' + image)
  } finally {
    reopened.destroy()
    chat.destroy()
  }
})

it('revokes separate own and inherited grants when removing entries or clearing access', async () => {
  const parent = new ScopeResolver()
  const file = await app.vault.create('sample-one.md', 'one')
  const other = await app.vault.create('sample-two.md', 'two')
  parent.grantCreatedFile(file)
  parent.grantCreatedFile(other)
  const child = new ScopeResolver()
  child.setCeiling(parent.snapshot(), true)
  child.remove({ type: 'file', path: file.path })
  expect(child.isInScope(file.path)).toBe(false)
  expect(child.isInScope(other.path)).toBe(true)
  expect(parent.isInScope(file.path)).toBe(true)
  child.clear()
  expect(child.isInScope(other.path)).toBe(false)
  parent.replaceEntries([{ type: 'file', path: other.path }])
  expect(parent.isInScope(file.path)).toBe(false)
  expect(parent.isInScope(other.path)).toBe(true)
  parent.clear()
  expect(parent.isInScope(other.path)).toBe(false)
})

it('denies a replacement inside the parent folder but outside the child folder', async () => {
  const parent = new ScopeResolver()
  parent.addFolder('Project')
  const child = new ScopeResolver()
  child.addFolder('Project/Public')
  child.setCeiling(parent.snapshot())
  const path = 'Project/sample-output.md'
  const file = await app.vault.create(path, 'output')
  child.grantCreatedFile(file)
  expect(child.isInScope(path)).toBe(true)
  await app.vault.delete(file)
  await app.vault.create(path, 'replacement')
  expect(child.isInScope(path)).toBe(false)
})

it('does not grant script copies of out-of-scope sources', async () => {
  const scope = new ScopeResolver()
  const tool = createCopyFileTool({ skipScope: true, scriptAuthor: true })
  await tool.execute(
    'sample-copy',
    { from: 'Project/sample-note.md', to: 'sample-copy.md' },
    undefined,
    { scope }
  )
  expect(scope.isInScope('sample-copy.md')).toBe(false)
  scope.addFolder('Project')
  await tool.execute(
    'allowed-copy',
    { from: 'Project/sample-note.md', to: 'allowed-copy.md' },
    undefined,
    { scope }
  )
  expect(scope.isInScope('allowed-copy.md')).toBe(true)
})

it('bounds identity lookups and reuses the resolved inventory', async () => {
  const scope = new ScopeResolver()
  scope.setCeiling(new ScopeResolver())
  const paths = []
  for (let i = 0; i < 80; i++) {
    const file = await app.vault.create(`sample-${i}.md`, 'output')
    scope.grantCreatedFile(file)
    paths.push(file.path)
  }
  const lookup = vi.spyOn(app.vault, 'getAbstractFileByPath')
  const resolved = scope.resolve()
  lookup.mockClear()
  for (const path of paths) {
    expect(scope.isInScope(path)).toBe(true)
    expect(scope.resolve()).toBe(resolved)
    expect(scope.filterInScope([path])).toEqual([path])
  }
  expect(lookup.mock.calls.length).toBeLessThanOrEqual(paths.length * 2)
  scope.destroy()
})

it('preserves grants on same-chat scope reconciliation and drops them on reset', async () => {
  const chat = new ChatSession(ChatService.getInstance(), undefined, { kind: 'run' })
  const caller = new ScopeResolver()
  try {
    chat.applyRunScope([], false, caller.snapshot(), true)
    const file = await app.vault.create('sample-chat-output.md', 'output')
    chat.scopeResolver.grantCreatedFile(file)
    chat.restoreOverrides({ scope: [], fullVaultAccess: false })
    expect(chat.scopeResolver.isInScope(file.path)).toBe(true)
    await chat.reset()
    expect(chat.scopeResolver.isInScope(file.path)).toBe(false)
  } finally {
    chat.destroy()
    caller.destroy()
  }
})
