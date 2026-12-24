import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TFile } from 'obsidian'
import { useVault } from '../helpers/testEnv'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { ChatStorage } from '@/ai/ChatStorage'
import { CommentService } from '@/ai/CommentService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import * as chatLog from '@/ai/ChatLog'
import { captureChatSelection } from '@/selection/anchors'
import { ChatSelectionBindings } from '@/ai/chatBindings'
import { followChatBindingRenames } from '@/ai/chatBindingRenames'
import { NoteRenames, movedPath, type PathRename } from '@/ai/noteRenames'
import * as renderer from '@/ai/replyMarkdown'

const TEXT = 'A lantern beside another lantern.'
const unlinked = (source: string) => source.replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
const plain = async (source: string) => unlinked(source)
const chatPath = (n: number) => `AI/Chats/sample-${n}.abchat`
const chat = (text: string) =>
  chatLog.serializeChat({
    metadata: { type: 'abele-chat', providerId: '', modelId: '', created: '' },
    messages: [{ id: 'reply', role: 'assistant', content: text, timestamp: 1 }],
    internalMessages: [],
  })
let app: ReturnType<typeof useVault>
const fileAt = (path: string) => app.vault.getAbstractFileByPath(path) as TFile
const contentOf = async (path: string) =>
  chatLog.parseChat(await app.vault.read(fileAt(path))).messages[0].content

function vaultOf(count: number) {
  app = useVault([
    { path: 'Cards/One.md', content: 'One' },
    { path: 'Cards/Two.md', content: 'Two' },
    ...Array.from({ length: count }, (_, n) => ({ path: chatPath(n), content: chat(TEXT) })),
  ])
  Object.assign(app.workspace, { iterateAllLeaves: () => {} })
  ChatStorage.destroy()
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = {
    ...structuredClone(DEFAULT_AI_SETTINGS),
    agents: [],
    defaultAgentId: '',
    chatHistory: [],
  }
  AbeleConfig.getInstance().saveSettings = vi.fn(async () => {})
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
}

/** Binds the lantern at `start` of the chat's reply to a card, and closes the chat. */
async function bind(path: string, start: number, card: string) {
  let id = 0
  const session = new ChatSession(ChatService.getInstance())
  await session.load(fileAt(path))
  const ports = {
    nextId: () => `${path}-${start}-${++id}`,
    project: (text: string) => ({ version: 'plain-v1' as const, text: unlinked(text) }),
  }
  const snapshot = captureChatSelection({
    revision: await session.ensureSelectionRevision('reply', ports),
    range: { space: 'rendered', start, end: start + 7 },
    role: 'assistant',
    author: 'Sample agent',
    sentence: TEXT,
    title: 'Sample chat',
    pathHint: path,
  })
  const anchor = await session.ensureChatAnchor(snapshot, ports.nextId)
  const result = await new ChatSelectionBindings(session, plain).bind(snapshot, anchor.id, card)
  expect(result.status).toBe('applied')
  session.destroy()
}

beforeEach(() => {
  vi.spyOn(renderer, 'replyMarkdownText').mockImplementation(plain)
})
afterEach(() => {
  CommentService.getInstance().destroy()
  vi.restoreAllMocks()
})

describe('cards bound in chats', () => {
  it('reads each chat once for a moved folder and parses none that hold no moved card', async () => {
    vaultOf(50)
    // A chat may say the path without holding a card of it.
    await app.vault.modify(fileAt(chatPath(3)), chat('Look in Notes/n1.md and "Notes/n1.md".'))
    const parse = vi.spyOn(chatLog, 'parseChat')
    const parseLater = vi.spyOn(chatLog, 'parseChatCooperatively')
    app.resetStats()
    await followChatBindingRenames(
      Array.from({ length: 20 }, (_, n) => [`Notes/n${n}.md`, `Moved/n${n}.md`] as const)
    )
    expect(app.stats.read).toBe(50)
    expect(parse).not.toHaveBeenCalled()
    expect(parseLater).not.toHaveBeenCalled()
  })

  it('follows several cards of one chat, and one moved twice, in one write', async () => {
    vaultOf(1)
    await bind(chatPath(0), 25, 'Cards/One.md')
    await bind(chatPath(0), 2, 'Cards/Two.md')
    const process = vi.spyOn(app.vault, 'process')
    await followChatBindingRenames([
      ['Cards/One.md', 'Cards/Between.md'],
      ['Cards/Two.md', 'Cards/One.md'],
      ['Cards/Between.md', 'Cards/Two.md'],
    ])
    expect(await contentOf(chatPath(0))).toBe(
      'A [[Cards/One|lantern]] beside another [[Cards/Two|lantern]].'
    )
    expect(process).toHaveBeenCalledOnce()
  })
})

describe('comments and links', () => {
  it('reads each comment once for a moved folder', async () => {
    vaultOf(0)
    const notes = [1, 2, 3].map((n) => `Notes/n${n}.md`)
    for (const [n, note] of notes.entries())
      await app.vault.create(
        `${ChatStorage.commentsFolder()}/sample-${n}.abchat`,
        chatLog.serializeChat({
          metadata: {
            type: 'abele-chat',
            kind: 'comment',
            commentId: `sample-${n}`,
            commentLocation: `${ChatStorage.commentsFolder()}/sample-${n}.abchat`,
            anchor: { note, quote: 'sample' },
            providerId: '',
            modelId: '',
            created: '',
          },
          messages: [],
          internalMessages: [],
        })
      )
    const files = app.vault.getFiles().filter((f) => f.extension === 'abchat')
    // The first pass also learns which chats are discussions.
    await CommentService.getInstance().handleRename('Notes/none.md', 'Notes/other.md')
    app.resetStats()
    await CommentService.getInstance().handleRenames(
      Array.from({ length: 20 }, (_, n) => [`Other/n${n}.md`, `Moved/n${n}.md`] as const)
    )
    expect(app.stats.read).toBe(files.length)

    await CommentService.getInstance().handleRenames(
      notes.map((note) => [note, note.replace('Notes/', 'Moved/')] as const)
    )
    const anchors = await Promise.all(
      files.map(async (f) => chatLog.parseChatMetadata(await app.vault.read(f))?.anchor?.note)
    )
    expect(anchors).toEqual(['Moved/n1.md', 'Moved/n2.md', 'Moved/n3.md'])
  })

  it('brings the links of the chats after one that cannot be written, and saves the index', async () => {
    vaultOf(3)
    const storage = ChatStorage.getInstance()
    const touched = [{ path: 'Notes/a.md', at: 'then' }]
    for (let n = 0; n < 3; n++) {
      await app.vault.modify(
        fileAt(chatPath(n)),
        chatLog.serializeChat({
          metadata: { type: 'abele-chat', providerId: '', modelId: '', created: '', touched },
          messages: [],
          internalMessages: [],
        })
      )
      storage.addHistoryEntry({ path: chatPath(n), title: `s${n}`, created: '', notes: touched })
    }
    const save = vi.spyOn(AbeleConfig.getInstance(), 'saveChatIndex').mockResolvedValue(undefined)
    const transform = storage.transformDiscussion.bind(storage)
    vi.spyOn(storage, 'transformDiscussion').mockImplementation((file, ...rest) =>
      file.path === chatPath(1)
        ? Promise.reject(new Error('sample write failure'))
        : transform(file, ...rest)
    )
    await expect(storage.handleNoteRenames([['Notes/a.md', 'Notes/b.md']])).rejects.toThrow(
      'sample write failure'
    )
    const saved = async (n: number) =>
      chatLog.parseChatMetadata(await app.vault.read(fileAt(chatPath(n))))?.touched?.[0].path
    expect([await saved(0), await saved(1), await saved(2)]).toEqual([
      'Notes/b.md',
      'Notes/a.md',
      'Notes/b.md',
    ])
    expect(save).toHaveBeenCalledOnce()
  })
})

describe('the renames still to follow', () => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
  }
  function setup(saved: unknown = null) {
    const passes: { step: string; renames: PathRename[] }[] = []
    let release: () => void = () => {}
    let gate: Promise<void> = Promise.resolve()
    const store = { load: vi.fn(() => saved), save: vi.fn() }
    const failed = vi.fn()
    const renames = new NoteRenames(
      {
        records: async (moved) => void passes.push({ step: 'records', renames: [...moved] }),
        bindings: async (moved) => {
          passes.push({ step: 'bindings', renames: [...moved] })
          await gate
        },
      },
      store,
      failed
    )
    return {
      renames,
      passes,
      store,
      failed,
      hold: () => (gate = new Promise((resolve) => (release = resolve))),
      release: () => release(),
    }
  }
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('follows a folder of notes in one pass, and those that come meanwhile in one more', async () => {
    const { renames, passes, store, hold, release } = setup()
    hold()
    for (let n = 0; n < 20; n++) renames.follow(`a/${n}.md`, `b/${n}.md`)
    await settle()
    expect(passes.map(({ step, renames: r }) => [step, r.length])).toEqual([
      ['records', 20],
      ['bindings', 20],
    ])
    for (let n = 20; n < 40; n++) {
      renames.follow(`a/${n}.md`, `b/${n}.md`)
      await settle()
    }
    expect(passes.filter(({ step }) => step === 'bindings')).toHaveLength(1)
    // What is unfinished is written down once for the burst.
    await vi.advanceTimersByTimeAsync(500)
    expect(store.save).toHaveBeenCalledOnce()
    expect(store.save.mock.lastCall![0]).toHaveLength(40)
    release()
    await settle()
    expect(passes.at(-1)).toMatchObject({ step: 'bindings', renames: { length: 20 } })
    await vi.advanceTimersByTimeAsync(500)
    expect(store.save).toHaveBeenLastCalledWith(null)
  })

  it('reads no chat for a chat that got its title, and still tells its comments', async () => {
    vaultOf(50)
    const records = vi.fn(async (_moved: readonly PathRename[]) => {})
    const failed = vi.fn()
    const renames = new NoteRenames(
      { records, bindings: followChatBindingRenames },
      { load: () => null, save: () => {} },
      failed
    )
    app.resetStats()
    renames.follow(chatPath(0), 'AI/Chats/sample-title.abchat')
    await vi.advanceTimersByTimeAsync(1000)
    expect(records).toHaveBeenCalledExactlyOnceWith([[chatPath(0), 'AI/Chats/sample-title.abchat']])
    expect(app.stats.read).toBe(0)
    expect(failed).not.toHaveBeenCalled()
  })

  it('looks for the cards of notes alone, among whatever else moved with them', async () => {
    const { renames, passes } = setup()
    renames.follow('a/chat.abchat', 'b/chat.abchat')
    renames.follow('a/One.MD', 'b/One.MD')
    renames.follow('a/two.md', 'b/two.md')
    renames.follow('a/three.txt', 'b/three.md')
    await settle()
    expect(passes).toMatchObject([
      { step: 'records', renames: { length: 4 } },
      {
        step: 'bindings',
        renames: [
          ['a/One.MD', 'b/One.MD'],
          ['a/two.md', 'b/two.md'],
        ],
      },
    ])
  })

  it('forgets a chat rename it wrote down once its comments have followed', async () => {
    let done: () => void = () => {}
    const save = vi.fn()
    const bindings = vi.fn(async () => {})
    const renames = new NoteRenames(
      { records: () => new Promise((resolve) => (done = resolve)), bindings },
      { load: () => null, save },
      vi.fn()
    )
    renames.follow('a.abchat', 'b.abchat')
    await vi.advanceTimersByTimeAsync(500)
    expect(save).toHaveBeenLastCalledWith([['a.abchat', 'b.abchat']])
    done()
    await vi.advanceTimersByTimeAsync(500)
    expect(save).toHaveBeenLastCalledWith(null)
    expect(bindings).not.toHaveBeenCalled()
  })

  it('writes nothing for a rename followed at once', async () => {
    const { renames, store } = setup()
    renames.follow('a.md', 'b.md')
    await vi.advanceTimersByTimeAsync(1000)
    expect(store.save).not.toHaveBeenCalled()
  })

  it('goes on to the cards after comments that could not follow', async () => {
    const failed = vi.fn()
    const bindings = vi.fn(async () => {})
    const error = new Error('sample')
    const renames = new NoteRenames(
      { records: () => Promise.reject(error), bindings },
      { load: () => null, save: () => {} },
      failed
    )
    renames.follow('a.md', 'b.md')
    await settle()
    expect(failed).toHaveBeenCalledExactlyOnceWith(error)
    expect(bindings).toHaveBeenCalledOnce()
  })

  it('leaves the unfinished ones for the next start, which catches them up', async () => {
    const first = setup()
    first.hold()
    first.renames.follow('a.md', 'b.md')
    first.renames.follow('b.md', 'c.md')
    first.renames.follow('taken.md', 'moved.md')
    first.renames.follow('gone.md', 'lost.md')
    await settle()
    first.renames.stop()
    const left = first.store.save.mock.lastCall![0] as PathRename[]
    expect(left).toHaveLength(4)
    first.release()
    await vi.advanceTimersByTimeAsync(1000)
    expect(first.store.save).toHaveBeenCalledOnce()

    const next = setup(left)
    next.renames.resume((path) => ['c.md', 'taken.md', 'moved.md'].includes(path))
    await settle()
    // Another file took the old name, or nothing is at the new one: neither is guessed at.
    expect(next.passes[0]).toEqual({
      step: 'records',
      renames: [
        ['a.md', 'b.md'],
        ['b.md', 'c.md'],
      ],
    })
    await vi.advanceTimersByTimeAsync(500)
    expect(next.store.save).toHaveBeenLastCalledWith(null)
  })

  it('keeps following when the device has no room for the list', async () => {
    const { renames, store, passes, hold } = setup()
    store.save.mockImplementation(() => {
      throw new Error('sample storage full')
    })
    hold()
    renames.follow('a.md', 'b.md')
    await vi.advanceTimersByTimeAsync(500)
    expect(passes).toHaveLength(2)
  })

  it('takes a path through its renames in order', () => {
    const swap: PathRename[] = [
      ['a', 'x'],
      ['b', 'a'],
      ['x', 'b'],
    ]
    expect(['a', 'b', 'c'].map((path) => movedPath(path, swap))).toEqual(['b', 'a', 'c'])
  })
})
