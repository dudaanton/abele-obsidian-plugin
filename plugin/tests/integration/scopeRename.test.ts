/**
 * What a chat may reach goes with a note that is renamed.
 *
 * Access names files by path, so a rename used to leave the chat holding a name nobody has: the
 * note it was about needed approval again, and a new note under the old name was open to it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TFile } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { CommentService } from '@/ai/CommentService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { boundRunToParent } from '@/ai/DelegateRun'
import { parseChatMetadata, serializeChat } from '@/ai/ChatLog'
import { followSavedScopeRename, followScopeRename } from '@/ai/scopeRenames'
import { registerAiFeatures } from '@/startup/registerAiFeatures'
import { DEFAULT_AI_SETTINGS, type ChatMessage, type ChatMetadata } from '@/ai/types'
import type { AgentTool } from '@/ai/client'
import { useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'

vi.mock('@/editor/CommentPlugin', () => ({
  dispatchCommentsChanged: vi.fn(),
  setCommentInfoSource: vi.fn(),
  setCommentClickHandler: vi.fn(),
}))

const A = 'Notes/A.md'
const B = 'Notes/B.md'
let app: FakeApp

destroyChatsAfterEach()

beforeEach(() => {
  app = useVault([
    { path: A, content: 'alpha content\n' },
    { path: 'Notes/Other.md', content: 'other\n' },
  ])
  AgentRegistry.destroy()
  ChatStorage.destroy()
  CommentService.getInstance().destroy()
  ChatService.getInstance().destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    agents: [],
    defaultAgentId: '',
    chatHistory: [],
    chatFolder: 'AI/Chats/{{name}}',
    commentFolder: 'AI/Comments',
  }
  AbeleConfig.getInstance().saveSettings = vi.fn(async () => {})
  const registry = AgentRegistry.getInstance()
  registry.setDefault(registry.create({ toolDiscovery: 'all-at-once', name: 'D' }).id)
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
})

const newSession = (kind: 'chat' | 'run' = 'chat') =>
  new ChatSession(ChatService.getInstance(), undefined, { kind })

/** Renames in the vault, then tells the plugin, as its rename listener does. */
async function rename(from: string, to: string): Promise<void> {
  await app.vault.rename(app.vault.getAbstractFileByPath(from)!, to)
  followScopeRename(from, to)
}

describe('an open chat', () => {
  it('keeps the renamed note, and does not take a new one under the old name', async () => {
    const session = newSession()
    session.scopeResolver.addFile(A)
    await rename(A, B)
    expect(session.scopeResolver.isInScope(B)).toBe(true)
    expect(session.scopeResolver.isInScope(A)).toBe(false)
    expect(session.overrides.value.scope).toEqual([{ type: 'file', path: B }])
  })

  it('keeps a folder, and what is named inside it', async () => {
    const session = newSession()
    session.scopeResolver.addFolder('Notes')
    session.scopeResolver.addFile(A)
    session.scopeResolver.addPattern('Notes/*.md')
    await rename('Notes', 'Archive/Notes')
    expect(session.overrides.value.scope).toEqual([
      { type: 'folder', path: 'Archive/Notes' },
      { type: 'file', path: 'Archive/Notes/A.md' },
      { type: 'pattern', path: 'Notes/*.md' },
    ])
    expect(session.scopeResolver.isInScope('Archive/Notes/Other.md')).toBe(true)
  })

  it('goes on mirroring its agent, whose own access follows and is saved', async () => {
    const agent = AgentRegistry.getInstance().defaultAgent()!
    agent.scope = [{ type: 'file', path: A }]
    const session = newSession()
    await rename(A, B)
    expect(agent.scope).toEqual([{ type: 'file', path: B }])
    expect(AbeleConfig.getInstance().saveSettings).toHaveBeenCalledOnce()
    expect(session.overrides.value.scope).toBeUndefined()
    expect(session.scopeResolver.isInScope(B)).toBe(true)
    agent.scope = []
    expect(session.scopeResolver.isInScope(B)).toBe(false)
  })

  it('keeps the note for a delegate at work, under the limits it was given', async () => {
    const parent = newSession()
    parent.scopeResolver.addFile(A)
    const run = newSession('run')
    boundRunToParent(run, parent)
    expect(run.scopeResolver.isInScope(A)).toBe(true)
    await rename(A, B)
    expect(run.scopeResolver.isInScope(B)).toBe(true)
    expect(run.scopeResolver.isInScope(A)).toBe(false)
    expect(run.scopeResolver.isInScope('Notes/Other.md')).toBe(false)
  })

  it('has one entry for a note the agent moved itself', async () => {
    const session = newSession()
    session.scopeResolver.addFile(A)
    session.permissionMode.value = 'allow-all'
    const original = app.fileManager.renameFile.bind(app.fileManager)
    vi.spyOn(app.fileManager, 'renameFile').mockImplementation(async (file, to) => {
      const from = file.path
      await original(file, to)
      followScopeRename(from, to)
    })
    const tools = (session as unknown as { getTools(): AgentTool[] }).getTools()
    await tools.find((tool) => tool.name === 'mv')!.execute('c1', { from: A, to: B })
    expect(session.overrides.value.scope).toEqual([{ type: 'file', path: B }])
  })

  it.each(['mv', 'replace'])('goes on mirroring its agent after %s moves a note', async (name) => {
    const agent = AgentRegistry.getInstance().defaultAgent()!
    agent.fullVaultAccess = true
    const session = newSession()
    session.permissionMode.value = 'allow-all'
    const tools = (session as unknown as { getTools(): AgentTool[] }).getTools()
    const params =
      name === 'mv'
        ? { from: A, to: B }
        : { path: A, actions: [{ type: 'move', directory: 'Moved' }] }
    await tools.find((tool) => tool.name === name)!.execute('c1', params)
    expect(app.vault.getAbstractFileByPath(A)).toBeNull()
    expect(session.overrides.value.scope).toBeUndefined()
    agent.fullVaultAccess = false
    agent.scope = [{ type: 'folder', path: 'Elsewhere' }]
    expect(session.scopeResolver.isInScope('Notes/Other.md')).toBe(false)
  })

  it('is not written to once it is closed', async () => {
    const session = newSession()
    session.scopeResolver.addFile(A)
    session.destroy()
    const before = session.overrides.value.scope
    await rename(A, B)
    expect(session.overrides.value.scope).toBe(before)
  })
})

async function seed(name: string, metadata: Partial<ChatMetadata>): Promise<TFile> {
  const path = `AI/Chats/${name}.abchat`
  const messages: ChatMessage[] = [{ id: 'm1', role: 'user', content: 'hello', timestamp: 1 }]
  await app.vault.create(
    path,
    serializeChat({
      metadata: {
        type: 'abele-chat',
        providerId: 'p',
        modelId: 'm',
        created: '2030-01-01',
        title: name,
        ...metadata,
      },
      messages,
      internalMessages: [],
    })
  )
  return app.vault.getAbstractFileByPath(path) as TFile
}
const metadataOf = async (file: TFile) => parseChatMetadata(await app.vault.read(file))

describe('a saved chat', () => {
  it('follows without having written to the note, and is otherwise left as it was', async () => {
    const scope = [{ type: 'file' as const, path: A }]
    const file = await seed('Reads', { overrides: { scope, permissionMode: 'allow-edit' } })
    const old = await seed('Older', { scopeEntries: scope })
    const apart = await seed('Apart', { overrides: { scope: [{ type: 'folder', path: 'X' }] } })
    const untouched = await app.vault.read(apart)

    await followSavedScopeRename(A, B)

    expect((await metadataOf(file))?.overrides).toEqual({
      scope: [{ type: 'file', path: B }],
      permissionMode: 'allow-edit',
    })
    expect(await app.vault.read(file)).toContain('hello')
    expect((await metadataOf(old))?.scopeEntries).toEqual([{ type: 'file', path: B }])
    expect(await app.vault.read(apart)).toBe(untouched)
  })

  it('follows several renames that come at once, in order', async () => {
    const file = await seed('Reads', { overrides: { scope: [{ type: 'file', path: A }] } })
    await Promise.all([
      followSavedScopeRename(A, B),
      followSavedScopeRename(B, 'Notes/C.md'),
      followSavedScopeRename('Notes', 'Archive'),
      followSavedScopeRename('Notes/C.md', 'Archive/C.md'),
    ])
    expect((await metadataOf(file))?.overrides?.scope).toEqual([
      { type: 'file', path: 'Archive/C.md' },
    ])
  })

  it('ends where the last rename left the note when it went back and forth', async () => {
    const file = await seed('Reads', { overrides: { scope: [{ type: 'file', path: A }] } })
    await Promise.all([
      followSavedScopeRename('Notes/Other.md', 'Notes/Else.md'),
      followSavedScopeRename(A, B),
      followSavedScopeRename(B, A),
      followSavedScopeRename(A, B),
    ])
    expect((await metadataOf(file))?.overrides?.scope).toEqual([{ type: 'file', path: B }])
  })
})

describe('the plugin’s rename listener', () => {
  it.each([
    ['a note', A, B, A, B],
    [
      'an attachment',
      'Notes/sample.png',
      'Notes/renamed.png',
      'Notes/sample.png',
      'Notes/renamed.png',
    ],
    ['a folder', 'Notes', 'Archive', A, 'Archive/A.md'],
  ])('brings open and saved chats along with %s', async (_what, from, to, held, ends) => {
    await app.vault.createBinary('Notes/sample.png', new Uint8Array([1]).buffer)
    const file = await seed('Reads', { overrides: { scope: [{ type: 'file', path: held }] } })
    const session = newSession()
    session.scopeResolver.addFile(held)
    Object.assign(app.workspace, { on: () => ({}), onLayoutReady: () => {} })
    const plugin = {
      app,
      addCommand: vi.fn(),
      addRibbonIcon: () => document.createElement('div'),
      register: vi.fn(),
      registerEvent: vi.fn(),
    }
    registerAiFeatures(plugin as never, () => {})

    const renamed = app.vault.getAbstractFileByPath(from)!
    await app.vault.rename(renamed, to)
    app.emit('vault', 'rename', renamed, from)

    // At once for the open chat: the agent's next call may already be waiting.
    expect(session.overrides.value.scope).toEqual([{ type: 'file', path: ends }])
    await vi.waitFor(async () =>
      expect((await metadataOf(file))?.overrides?.scope).toEqual([{ type: 'file', path: ends }])
    )
    for (const [watcher] of plugin.register.mock.calls) (watcher as () => void)()
  })
})

describe('a comment on a note', () => {
  it('reaches the note under its new name', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(app.vault.getAbstractFileByPath(A) as TFile, 5, 'alpha')
    session.scopeResolver.addFile('Notes/Other.md')
    await rename(A, B)
    await service.handleRename(A, B)
    expect(session.scopeResolver.isInScope(B)).toBe(true)
    expect(session.scopeResolver.isInScope(A)).toBe(false)
  })
})
