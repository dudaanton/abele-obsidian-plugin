/**
 * What a chat may reach goes with a note that is renamed.
 *
 * Access names files by path, so a rename used to leave the chat holding a name nobody has: the
 * note it was about needed approval again, and a new note under the old name was open to it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Notice, TFile, type TFolder } from 'obsidian'
import { sha256 } from '@abele/sync-sdk/core'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { CommentService } from '@/ai/CommentService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { boundRunToParent } from '@/ai/DelegateRun'
import { parseChatMetadata, serializeChat, serializeMetadata } from '@/ai/ChatLog'
import { followScopeRename } from '@/ai/scopeRenames'
import { forgetAccessRenames } from '@/ai/accessRenames'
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
  Notice.shown.length = 0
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
const files = (...paths: string[]) => paths.map((path) => ({ type: 'file' as const, path }))

/** Opens a saved chat, as a tab does. */
async function open(file: TFile): Promise<ChatSession> {
  const session = newSession()
  await session.load(file)
  return session
}
/** Saves a chat that may reach `paths` through a real session, so it carries this device's mark. */
async function savedWith(name: string, ...paths: string[]): Promise<TFile> {
  const file = await seed(name, { overrides: { scope: files(...paths) } })
  const session = await open(file)
  session.recap.value = 'used'
  await session.save()
  session.destroy()
  return file
}
/** As if the chat had last been saved elsewhere: its marks name a device this one does not know. */
async function fromAnotherDevice(file: TFile): Promise<void> {
  const text = await app.vault.read(file)
  const { at, of } = (await metadataOf(file))!.scopeMarks!
  const own = Object.keys(at)[0]
  expect(of).toBeTruthy()
  await app.vault.modify(file, text.replaceAll(own, 'another-device'))
}
const scopeOf = (session: ChatSession) => session.overrides.value.scope?.map((entry) => entry.path)

describe('a saved chat', () => {
  it('follows when it is opened, and no rename reads or writes it before', async () => {
    const file = await savedWith('Reads', A)
    const before = await app.vault.read(file)
    const read = vi.spyOn(app.vault, 'read')
    const append = vi.spyOn(app.vault, 'append')
    await rename(A, B)
    expect(read).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
    expect(await app.vault.read(file)).toBe(before)

    const session = await open(file)
    expect(session.scopeResolver.isInScope(B)).toBe(true)
    expect(session.scopeResolver.isInScope(A)).toBe(false)
    await session.save()
    expect((await metadataOf(file))?.overrides?.scope).toEqual(files(B))
    // What was applied is not applied to the next file under that name.
    await rename('Notes/Other.md', A)
    expect(scopeOf(await open(file))).toEqual([B])
  })

  it('is not misled by another file that took the old name', async () => {
    const first = await savedWith('First', A)
    await rename(A, B)
    const later = await savedWith('Later', 'Notes/Other.md')
    await rename('Notes/Other.md', A)
    expect(scopeOf(await open(first))).toEqual([B])
    expect(scopeOf(await open(later))).toEqual([A])
  })

  it('follows a note there and back, and a folder over it', async () => {
    const file = await savedWith('Reads', A)
    await rename(A, B)
    await rename(B, A)
    await rename(A, B)
    expect(scopeOf(await open(file))).toEqual([B])
    followScopeRename('Notes', 'Archive')
    followScopeRename(B, 'Archive/B.md')
    followScopeRename('Archive/B.md', 'Archive/C.md')
    expect(scopeOf(await open(file))).toEqual(['Archive/C.md'])
  })

  it('keeps one record for a folder and everything in it', async () => {
    followScopeRename('Pile', 'Heap')
    const save = vi.spyOn(app, 'saveLocalStorage')
    followScopeRename('Notes', 'Archive')
    for (let i = 0; i < 2000; i++) followScopeRename(`Notes/${i}.png`, `Archive/${i}.png`)
    expect(save).toHaveBeenCalledOnce()
  })

  it('follows a rename that came while it was loading', async () => {
    const file = await savedWith('Reads', A)
    const load = ChatStorage.getInstance().loadChat.bind(ChatStorage.getInstance())
    vi.spyOn(ChatStorage.getInstance(), 'loadChat').mockImplementation(async (...args) => {
      const result = await load(...args)
      await rename(A, B)
      return result
    })
    expect(scopeOf(await open(file))).toEqual([B])
  })

  it('follows after the plugin was restarted', async () => {
    const file = await savedWith('Reads', A)
    await rename(A, B)
    forgetAccessRenames()
    expect(scopeOf(await open(file))).toEqual([B])
  })

  it('is not written just to move its mark', async () => {
    const file = await savedWith('Reads', A)
    await rename('Notes/Other.md', 'Notes/Else.md')
    const session = await open(file)
    const append = vi.spyOn(app.vault, 'append')
    await session.save()
    expect(append).not.toHaveBeenCalled()
  })

  it('passes its access and its mark to a copy of it', async () => {
    const file = await savedWith('Reads', A)
    const copy = (await open(file)).cloneSnapshot('m1')!
    expect(copy.metadata.scopeMarks).toEqual((await metadataOf(file))!.scopeMarks)
  })
})

describe('a chat saved before it carried a mark', () => {
  it('follows, in the older form of the access too', async () => {
    const file = await seed('Reads', { overrides: { scope: files(A) } })
    const old = await seed('Older', { scopeEntries: files(A) })
    await rename(A, B)
    expect(scopeOf(await open(file))).toEqual([B])
    expect(scopeOf(await open(old))).toEqual([B])
    expect(Notice.shown).toEqual([])
  })

  it('loses a note whose name another file has now, without a notice', async () => {
    const file = await seed('Reads', { overrides: { scope: files(A) } })
    await rename(A, B)
    await rename('Notes/Other.md', A)
    const session = await open(file)
    expect(scopeOf(session)).toEqual([])
    expect(session.unsureScope.value).toEqual(files(A))
    expect(Notice.shown).toEqual([])
  })
})

describe('a chat last saved on another device', () => {
  it('persists withheld access until it is dismissed or granted again', async () => {
    const file = await savedWith('Reads', A)
    await fromAnotherDevice(file)
    await rename(A, B)
    const session = await open(file)
    session.markDirty()
    await session.save()

    const reopened = await open(file)
    expect(reopened.unsureScope.value).toEqual(files(A))
    expect(scopeOf(reopened)).toEqual([])
    expect(reopened.scopeResolver.isInScope(B)).toBe(false)
    reopened.dismissUnsureScope(reopened.unsureScope.value[0])
    await reopened.save()
    expect((await open(file)).unsureScope.value).toEqual([])

    const again = await savedWith('Reads again', B)
    await fromAnotherDevice(again)
    await rename(B, A)
    const regrant = await open(again)
    expect(regrant.unsureScope.value).toEqual(files(B))
    await app.vault.create(B, 'replacement')
    regrant.scopeResolver.addFile(B)
    regrant.markDirty()
    await regrant.save()
    const granted = await open(again)
    expect(granted.unsureScope.value).toEqual([])
    expect(scopeOf(granted)).toEqual([B])
  })

  it('loses only what a rename here touched, without a notice', async () => {
    const file = await savedWith('Reads', A, 'Notes/Other.md')
    await fromAnotherDevice(file)
    await rename(A, B)
    const session = await open(file)
    expect(scopeOf(session)).toEqual(['Notes/Other.md'])
    expect(session.scopeResolver.isInScope(A)).toBe(false)
    expect(session.scopeResolver.isInScope(B)).toBe(false)
    expect(Notice.shown).toEqual([])
  })

  it('follows when that device left the access as this one had it', async () => {
    const file = await savedWith('Reads', A)
    const { at, of } = (await metadataOf(file))!.scopeMarks!
    const metadata = (await metadataOf(file))!
    await app.vault.append(
      file,
      serializeMetadata({ ...metadata, scopeMarks: { of, at: { ...at, elsewhere: 5 } } }, metadata)
    )
    await rename(A, B)
    expect(scopeOf(await open(file))).toEqual([B])
  })

  it('does not take this device’s mark for access that was changed since', async () => {
    const file = await savedWith('Reads', A)
    const metadata = (await metadataOf(file))!
    await app.vault.append(
      file,
      serializeMetadata({ ...metadata, overrides: { scope: files('Notes/Other.md') } }, metadata)
    )
    await rename('Notes/Other.md', 'Notes/Else.md')
    expect(scopeOf(await open(file))).toEqual([])
    expect(Notice.shown).toEqual([])
  })

  it('keeps missing access without a notice on either open', async () => {
    const file = await savedWith('Reads', A)
    // How a rename made elsewhere arrives: the old file goes, a new one comes, no rename.
    await app.vault.delete(app.vault.getAbstractFileByPath(A)!)
    await app.vault.create(B, 'alpha content\n')
    const session = await open(file)
    expect(scopeOf(session)).toEqual([A])
    expect(session.scopeResolver.isInScope(B)).toBe(false)
    expect(Notice.shown).toEqual([])
    session.recap.value = 'used again'
    await session.save()
    expect((await metadataOf(file))?.scopeMarks?.told).toBeUndefined()
    await open(file)
    expect(Notice.shown).toEqual([])
  })
})

describe('a chat older than the record', () => {
  const others = (count: number) => {
    for (let i = 0; i < count; i++) followScopeRename(`Pile/${i}.md`, `Heap/${i}.md`)
  }

  it('keeps what no forgotten rename touched, and still follows the newer ones', async () => {
    const file = await savedWith('Reads', A)
    others(700)
    await rename(A, B)
    expect(scopeOf(await open(file))).toEqual([B])
    expect(Notice.shown).toEqual([])
  })

  it('loses what a forgotten rename touched, without a notice', async () => {
    const file = await savedWith('Reads', A, 'Notes/Other.md')
    await rename(A, B)
    others(700)
    forgetAccessRenames()
    expect(scopeOf(await open(file))).toEqual(['Notes/Other.md'])
    expect(Notice.shown).toEqual([])
  })

  it('takes a bounded amount of space however many files are renamed', () => {
    others(5000)
    const kept = JSON.stringify(app.loadLocalStorage('abele-access-renames-v1'))
    expect(kept.length).toBeLessThan(60_000)
  })
})

describe('the plugin’s rename listener', () => {
  const register = () => {
    Object.assign(app.workspace, { on: () => ({}), onLayoutReady: () => {} })
    const plugin = {
      app,
      addCommand: vi.fn(),
      addRibbonIcon: () => document.createElement('div'),
      register: vi.fn(),
      registerEvent: vi.fn(),
    }
    registerAiFeatures(plugin as never, () => {})
    return () => {
      for (const [watcher] of plugin.register.mock.calls) (watcher as () => void)()
    }
  }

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
    const file = await savedWith('Reads', held)
    const session = newSession()
    session.scopeResolver.addFile(held)
    const stop = register()

    const renamed = app.vault.getAbstractFileByPath(from)!
    await app.vault.rename(renamed, to)
    app.emit('vault', 'rename', renamed, from)

    // At once for the open chat: the agent's next call may already be waiting.
    expect(session.overrides.value.scope).toEqual([{ type: 'file', path: ends }])
    expect(scopeOf(await open(file))).toEqual([ends])
    stop()
  })

  it('has links and access follow a moved folder without reading a chat for access', async () => {
    const wrote = await savedWith('Wrote', A)
    const writer = await open(wrote)
    writer.touched.value = [{ path: A, at: 1 }]
    await writer.save()
    writer.destroy()
    const marks = (await metadataOf(wrote))!.scopeMarks
    const others = [await savedWith('Reads 1', A), await savedWith('Reads 2', 'Notes/Other.md')]
    const stop = register()
    const read = vi.spyOn(app.vault, 'read')
    const reads = (file: TFile) => read.mock.calls.filter(([one]) => one === file).length

    // The folder is told of first, then everything in it.
    const folder = app.vault.getAbstractFileByPath('Notes') as TFolder
    const inside = folder.children.map((file) => [file, file.path] as const)
    await app.vault.rename(folder, 'Archive')
    app.emit('vault', 'rename', folder, 'Notes')
    for (const [file, from] of inside) app.emit('vault', 'rename', file, from)

    await vi.waitFor(() => expect(others.map(reads)).toEqual([1, 1]))
    // Long enough for a second pass, had anything asked for one.
    await new Promise((resolve) => window.setTimeout(resolve, 50))
    // The one read is the search for bound cards; access has none of its own.
    expect(others.map(reads)).toEqual([1, 1])
    read.mockRestore()

    // The links were written into the file, and the access there still waits with its mark.
    const saved = (await metadataOf(wrote))!
    expect(saved.touched).toEqual([{ path: 'Archive/A.md', at: 1 }])
    expect(saved.overrides?.scope).toEqual(files(A))
    expect(saved.scopeMarks).toEqual(marks)
    for (const [file, ends] of [
      [wrote, 'Archive/A.md'],
      [others[0], 'Archive/A.md'],
      [others[1], 'Archive/Other.md'],
    ] as const)
      expect(scopeOf(await open(file))).toEqual([ends])
    stop()
  })

  it('stays with a note that sync sets aside to put its new version in place', async () => {
    const file = await savedWith('Reads', A)
    const session = newSession()
    session.scopeResolver.addFile(A)
    const stop = register()
    const aside: string[] = []
    // A host that reports every move on disk as a rename, private folders included.
    const move = app.vault.adapter.rename.bind(app.vault.adapter)
    app.vault.adapter.rename = async (from: string, to: string) => {
      await move(from, to)
      if (from === A) aside.push(to)
      const moved = Object.assign(new TFile(), { path: to, extension: to.split('.').at(-1) })
      app.emit('vault', 'rename', moved, from)
    }
    const bytes = (text: string) => new TextEncoder().encode(text)
    await app.vault.adapter.writeBinary(A, bytes('before').buffer, { mtime: 1000 })
    const disk = new ObsidianFileSystem(app as never)
    expect(
      await disk.conditionalFile({
        path: A,
        expected: { size: 6, mtime: 1000, sha: await sha256(bytes('before')) },
        effect: { kind: 'write', bytes: bytes('after'), mtime: 2000 },
      })
    ).toBe(true)
    expect(aside).toHaveLength(1)
    expect(aside[0].split('/').some((part) => part.startsWith('.'))).toBe(true)
    expect(scopeOf(session)).toEqual([A])
    expect(scopeOf(await open(file))).toEqual([A])
    stop()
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
