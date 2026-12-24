/**
 * A comment, from the marker in the note to the file on disk.
 *
 * The two things worth guarding are that a comment stays out of the chat history until
 * someone expands it — it is a margin note, not a conversation anyone browses — and that one
 * file only ever has one session writing it.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { flushPromises as flush } from '@vue/test-utils'
import { nextTick } from 'vue'
import { Notice, TFile } from 'obsidian'
import { CommentService } from '@/ai/CommentService'
import { dispatchCommentsChanged } from '@/editor/CommentPlugin'
import { ChatService, MAX_TABS } from '@/ai/ChatService'
import { ChatSession } from '@/ai/ChatSession'
import { ChatStorage } from '@/ai/ChatStorage'
import { parseChatMetadata, serializeChat } from '@/ai/ChatLog'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { GlobalStore } from '@/stores/GlobalStore'
import { useVault } from '../helpers/testEnv'
import type { FakeApp } from '../helpers/fakeVault'
import { destroyChatsAfterEach } from '../helpers/chatTeardown'

// The editor is not standing up here: `dispatchCommentsChanged` walks the workspace's leaves,
// which a fake vault has none of. What matters to these tests is that it is called.
vi.mock('@/editor/CommentPlugin', () => ({
  dispatchCommentsChanged: vi.fn(),
  setCommentInfoSource: vi.fn(),
}))

const NOTE = 'Before. The selected passage After.\n'
/** Offset of the character just past "The selected passage", where the marker goes. */
const SELECTION_END = NOTE.indexOf(' After.')

let app: FakeApp

const noteFile = () => app.vault.getAbstractFileByPath('Notes/A.md') as TFile
const noteText = async () => (await app.vault.read(noteFile())) as string

destroyChatsAfterEach()

// The next test begins with another vault, and only then closes what this one left open. A chat
// still unsaved there finds its file gone, and what was said in it would be kept in a new one.
afterEach(async () => {
  const { sessions } = ChatService.getInstance() as unknown as {
    sessions: Map<string, ChatSession>
  }
  for (const session of sessions.values()) await session.flush()
})

beforeEach(() => {
  app = useVault([{ path: 'Notes/A.md', content: NOTE }])
  AgentRegistry.destroy()
  ChatStorage.destroy()
  CommentService.getInstance().destroy()
  // Both singletons outlive a test file, and the expansion tests put sessions into this one.
  ChatService.getInstance().destroy()
  AbeleConfig.getInstance().ai = {
    ...DEFAULT_AI_SETTINGS,
    agents: [],
    defaultAgentId: '',
    chatHistory: [],
    commentFolder: 'AI/Comments',
  }
  AbeleConfig.getInstance().saveSettings = vi.fn(async () => {})
  const registry = AgentRegistry.getInstance()
  const fallback = registry.create({ name: 'Default' })
  registry.setDefault(fallback.id)
  AbeleConfig.getInstance().ai.commentAgentId = registry.create({
    name: 'Comment',
    utility: true,
  }).id
  vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
  vi.spyOn(ChatService.getInstance(), 'revealSidebar').mockResolvedValue(undefined)
  // And, once revealed, it is on screen: there is no workspace here to ask.
  vi.spyOn(ChatService.getInstance(), 'sidebarShowing').mockReturnValue(true)
})

describe('guarded discussion presentation', () => {
  it('keeps the opening selection guard valid when a released discussion is adopted again', async () => {
    const comments = CommentService.getInstance()
    const chats = ChatService.getInstance()
    const discussion = await comments.create(noteFile(), SELECTION_END, 'The selected passage')
    await comments.hideFromSidebar(discussion.commentId!)
    const selection = chats.tabSelectionVersion
    const current = () => chats.tabSelectionVersion === selection

    expect(await comments.showInSidebar(discussion.commentId!, current)).toBe(true)
    expect(chats.activeSession.value).toBe(discussion)
    expect(current()).toBe(true)
    // A later explicit choice must still invalidate the guard.
    chats.newTab()
    expect(current()).toBe(false)
  })
})

describe('creating a comment', () => {
  it('writes the marker into the note at the end of the selection', async () => {
    const session = await CommentService.getInstance().create(
      noteFile(),
      SELECTION_END,
      'The selected passage'
    )

    expect(await noteText()).toBe(`Before. The selected passage%%c:${session.commentId}%% After.\n`)
  })

  it('writes a file in the comment folder carrying the anchor', async () => {
    const service = CommentService.getInstance()

    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')

    const file = app.vault.getAbstractFileByPath(service.commentPath(session.commentId!))
    expect(file).toBeInstanceOf(TFile)
    const metadata = parseChatMetadata((await app.vault.read(file as TFile)) as string)
    expect(metadata?.kind).toBe('comment')
    expect(metadata?.anchor).toEqual({ note: 'Notes/A.md', quote: 'The selected passage' })
    expect(metadata?.agentId).toBe(AbeleConfig.getInstance().ai.commentAgentId)
  })

  it('takes the marker back, and nothing else, when the conversation cannot be written', async () => {
    vi.spyOn(app.vault, 'create').mockImplementation(async () => {
      // Typed into the note while the write was failing.
      await app.vault.process(noteFile(), (text) => `${text}Typed meanwhile.\n`)
      throw new Error('sample disk is full')
    })
    const service = CommentService.getInstance()

    await expect(service.create(noteFile(), SELECTION_END, 'The selected passage')).rejects.toThrow(
      'sample disk is full'
    )

    expect(await noteText()).toBe(`${NOTE}Typed meanwhile.\n`)
    expect(service.sessions.size).toBe(0)
  })

  it('leaves a live session behind, on the comment agent, with the note in scope', async () => {
    const service = CommentService.getInstance()

    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')

    expect(service.sessions.get(session.commentId!)).toBe(session)
    expect(session.kind).toBe('comment')
    expect(session.agentId.value).toBe(AbeleConfig.getInstance().ai.commentAgentId)
    expect(session.scopeResolver.isInScope('Notes/A.md')).toBe(true)
  })

  it('stays out of the chat history until somebody expands it', async () => {
    await CommentService.getInstance().create(noteFile(), SELECTION_END, 'The selected passage')

    expect(AbeleConfig.getInstance().ai.chatHistory).toEqual([])
  })

  /**
   * The phone's case, end to end.
   *
   * The marker is an atomic widget, so a second selection dragged as far as the icon ends on
   * the marker's far side rather than at its start. That used to write a second marker beside
   * the first — two icons, one comment each, and no count on either, which is what the phone
   * reported.
   */
  it('appends its id when the second selection ended on the far side of the marker', async () => {
    const service = CommentService.getInstance()
    const first = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const markerEnd = SELECTION_END + `%%c:${first.commentId}%%`.length

    const second = await service.create(noteFile(), markerEnd, 'The selected passage')

    expect(await noteText()).toBe(
      `Before. The selected passage%%c:${first.commentId},${second.commentId}%% After.\n`
    )
  })

  it('appends its id to the marker already there rather than writing a second one', async () => {
    const service = CommentService.getInstance()
    const first = await service.create(noteFile(), SELECTION_END, 'The selected passage')

    const second = await service.create(noteFile(), SELECTION_END, 'The selected passage')

    expect(await noteText()).toBe(
      `Before. The selected passage%%c:${first.commentId},${second.commentId}%% After.\n`
    )
    expect(service.sessions.size).toBe(2)
  })
})

describe('reporting to the editor', () => {
  it('gives the quote and the idle state for a loaded comment', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')

    expect(service.get(session.commentId!)).toEqual({
      quote: 'The selected passage',
      state: 'idle',
      open: false,
      messages: 0,
    })
  })

  /**
   * The digit on the marker: what was said here, questions and answers.
   *
   * Not the tool calls the agent made on the way, not the system lines that record a change of
   * agent, and not a draft — none of those is a message a person counts when they glance at a
   * marker and ask how much is behind it.
   */
  it('counts the questions and the answers, and nothing else', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!

    await session.addUserNote('what about this')
    // The visible list, which is what the card, the title and this all read.
    session.messages.value = [
      ...session.messages.value,
      { id: 'a1', role: 'assistant', content: 'this is what', timestamp: 2 },
      { id: 't1', role: 'tool-call', content: '', toolName: 'read_note', timestamp: 3 },
      { id: 's1', role: 'system', content: 'Agent: Comment', timestamp: 4 },
      { id: 'd1', role: 'user', content: 'a draft', draft: true, timestamp: 5 },
    ] as ChatMessage[]

    expect(service.get(id)?.messages).toBe(2)
  })

  it('knows nothing about an id it has never loaded', () => {
    expect(CommentService.getInstance().get('zzz999')).toBeUndefined()
  })

  it('loads a comment it has not seen, once', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!
    service.destroy()

    const loaded = await CommentService.getInstance().load(id)

    expect(loaded?.anchor.value).toEqual({ note: 'Notes/A.md', quote: 'The selected passage' })
    expect(await CommentService.getInstance().load(id)).toBe(loaded)
  })

  it('returns null for an id with no file', async () => {
    expect(await CommentService.getInstance().load('zzz999')).toBeNull()
  })
})

describe('removing a comment', () => {
  it('takes the id out of the marker, the file off disk and the session out of the map', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!

    await service.remove(id)

    expect(await noteText()).toBe(NOTE)
    expect(app.vault.getAbstractFileByPath(service.commentPath(id))).toBeNull()
    expect(service.sessions.has(id)).toBe(false)
  })

  /**
   * The editor may have started reading the file the moment before the person hit delete.
   * Adopting that read afterwards would put the comment back with no file behind it.
   */
  it('does not adopt a load that was already reading the file', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!
    service.destroy()

    const reloaded = CommentService.getInstance()
    const inFlight = reloaded.load(id)
    await reloaded.remove(id)

    expect(await inFlight).toBeNull()
    expect(reloaded.sessions.has(id)).toBe(false)
    expect(reloaded.get(id)).toBeUndefined()
  })

  it('takes the id out of a marker that stands in the code of a quote', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!
    await app.vault.modify(noteFile(), `> \`\`\`\n> The selected passage%%c:${id}%%\n> \`\`\`\n`)

    await service.remove(id)

    expect(await noteText()).toBe('> ```\n> The selected passage\n> ```\n')
  })

  it('leaves the marker in place while another comment still uses it', async () => {
    const service = CommentService.getInstance()
    const first = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const second = await service.create(noteFile(), SELECTION_END, 'The selected passage')

    await service.remove(first.commentId!)

    expect(await noteText()).toBe(`Before. The selected passage%%c:${second.commentId}%% After.\n`)
  })
})

/**
 * A comment with something in it, since an empty one has nothing to expand into.
 *
 * The message goes into both the whole conversation and the visible path, which is what
 * `appendChatMessage` does for a real turn — the visible one is what the card and the title
 * read from, so setting only the private list would be a fixture nothing else resembles.
 */
async function answeredComment() {
  const service = CommentService.getInstance()
  const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
  const asked = { id: 'm1', role: 'user', content: 'what does this mean?', timestamp: 1 }
  ;(session as unknown as { allChatMessages: unknown[] }).allChatMessages = [asked]
  session.messages.value = [asked as never]
  await session.save()
  return session
}

describe('expanding a comment into a chat', () => {
  it('flips the kind, in memory and in the file', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!

    await service.expand(id)

    expect(session.kind).toBe('chat')
    const file = app.vault.getAbstractFileByPath(service.commentPath(id)) as TFile
    expect(parseChatMetadata((await app.vault.read(file)) as string)?.kind).toBe('chat')
  })

  it('waits for a message whose files are still being read', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const agent = session.agentId.value
    let fail!: (reason: Error) => void
    vi.spyOn(
      session.sending as unknown as { modelMessage(): Promise<never> },
      'modelMessage'
    ).mockReturnValueOnce(new Promise<never>((_, reject) => (fail = reject)))
    const turn = session.sendMessage('Sample question', ['sample-image.png'])
    await Promise.resolve()

    expect(await service.expand(session.commentId!)).toBe('busy')
    expect([session.kind, session.agentId.value]).toEqual(['comment', agent])

    fail(new Error('Sample end'))
    await turn.catch(() => {})
    await service.expand(session.commentId!)
    expect(session.kind).toBe('chat')
  })

  it('keeps the anchor, so the marker still finds the file', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()

    await service.expand(session.commentId!)

    expect(session.anchor.value?.note).toBe('Notes/A.md')
    expect(session.scopeResolver.isInScope('Notes/A.md')).toBe(true)
  })

  it('moves it onto the default agent', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()

    await service.expand(session.commentId!)

    expect(session.agentId.value).toBe(AgentRegistry.getInstance().defaultAgent()?.id)
  })

  it('puts it in the chat history and hands it to the sidebar as a tab', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!

    await service.expand(id)

    expect(AbeleConfig.getInstance().ai.chatHistory.map((e) => e.path)).toEqual([
      service.commentPath(id),
    ])
    expect(ChatService.getInstance().getSessionByFile(service.commentPath(id))).toBe(session)
    expect(ChatService.getInstance().revealSidebar).toHaveBeenCalled()
  })

  it('names the history entry after the question that was asked', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!

    await service.expand(id)

    expect(AbeleConfig.getInstance().ai.chatHistory[0].title).toBe('what does this mean?')
  })

  it('falls back to the id when there is nothing to name it after', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!

    await service.expand(id)

    expect(AbeleConfig.getInstance().ai.chatHistory[0].title).toBe(id)
  })

  it('takes edit_selection away, because it is no longer a comment', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()

    await service.expand(session.commentId!)

    expect(session.toolDefs().map((t) => t.name)).not.toContain('edit_selection')
  })

  it('is still the one session for that id, so nothing loads the file twice', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!

    await service.expand(id)

    expect(service.sessions.has(id)).toBe(false)
    expect(service.get(id)?.state).toBe('idle')
    expect(await service.load(id)).toBe(session)
  })

  /**
   * The card folds when the conversation leaves it.
   *
   * "Open as chat" is pressed on a card that is open, and the conversation goes to the
   * sidebar. A card left open over it is a second, read-only copy of a conversation somebody
   * can already answer in — and the marker, which draws itself open from the same value,
   * would go on saying there is something beside the text.
   */
  it('folds the card it was promoted from', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    service.open.value = id

    await service.expand(id)

    expect(service.open.value).toBeNull()
  })
})

/**
 * The marker of a comment that became a chat.
 *
 * There is no way back to a card any more, and no button on the card offering one: those two
 * were what 1.17.0 left behind, and what the person asking for this called "не понятно зачем
 * нужны". The marker is the way in, and it has to work after the tab has been closed — which
 * is the dead end that came with them.
 */
/**
 * The tab bar is full, and "open as chat" was pressed anyway.
 *
 * `adoptSession` keeps the limit — a phone hides the strip, so tabs piled up past it are tabs
 * nobody can reach — and `expand` used to find that out last: the file already said `chat`,
 * the history already had an entry, and there was no tab. Nothing may move until the sidebar
 * has said it will take it.
 */
describe('a comment promoted with no room left in the tab bar', () => {
  const full = async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    const chats = ChatService.getInstance()
    for (let i = 0; i < MAX_TABS; i++) chats.createTab()
    Notice.shown.length = 0
    return { service, session, id }
  }

  it('says why, and does not say it is the agent fault', async () => {
    const { service, id } = await full()

    expect(await service.expand(id)).toBe('no-room')

    expect(Notice.shown.join(' ')).toContain(`${MAX_TABS} open tabs`)
  })

  it('leaves it a comment: the file, the maps and the history all untouched', async () => {
    const { service, session, id } = await full()

    await service.expand(id)

    expect(session.kind).toBe('comment')
    expect(service.sessions.get(id) === session).toBe(true)
    const file = app.vault.getAbstractFileByPath(service.commentPath(id)) as TFile
    expect(parseChatMetadata((await app.vault.read(file)) as string)?.kind).toBe('comment')
    expect(AbeleConfig.getInstance().ai.chatHistory).toEqual([])
  })

  /** And the marker still opens what it always opened, rather than a chat nothing is holding. */
  it('leaves the marker opening the comment it still is', async () => {
    const { service, session, id } = await full()
    await service.expand(id)
    ChatService.getInstance().dropTab(ChatService.getInstance().getAllSessions()[0].id)

    service.openFrom([id])
    await flush()

    expect(session.kind).toBe('comment')
    expect(ChatService.getInstance().getSession(session.id) === session).toBe(true)
  })
})

describe('a press on the marker of an expanded comment', () => {
  const expanded = async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    await service.expand(id)
    return { service, session, id }
  }

  it('opens the chat it became', async () => {
    const { service, session, id } = await expanded()
    const reveal = vi.spyOn(ChatService.getInstance(), 'revealSidebar')

    service.openFrom([id])
    await flush()

    expect(ChatService.getInstance().getSession(session.id) === session).toBe(true)
    expect(reveal).toHaveBeenCalled()
  })

  /**
   * A marker can carry both at once, and then the press is about the comment: the chat is one
   * tab along in the card's own strip, which sends it to the sidebar itself.
   */
  it('opens the card when the marker carries a comment as well', async () => {
    const { service, id } = await expanded()
    const other = await CommentService.getInstance().create(noteFile(), 6, undefined)
    const otherId = other.commentId!

    service.openFrom([otherId, id])
    await flush()

    expect(service.open.value).toBe(otherId)
    expect(service.isShown(otherId)).toBe(true)
  })

  /** The dead end: closing the tab used to leave the marker pointing at nothing reachable. */
  it('opens it again after its tab has been closed', async () => {
    const { service, session, id } = await expanded()
    ChatService.getInstance().dropTab(session.id)
    expect(ChatService.getInstance().getSession(session.id)).toBeNull()

    service.openFrom([id])
    await flush()

    expect(ChatService.getInstance().getSession(session.id) === session).toBe(true)
  })
})
/**
 * Moving a comment while its agent is still working.
 *
 * Both moves rebind the agent, and rebinding appends a divider and re-syncs the scope — into
 * a request that has already been built from both, and, when a tool call is waiting, between
 * a `tool_use` and the `tool_result` that has to follow it. So both are refused for as long as
 * `addUserNote` refuses a note, and for the same reason. The refusal is a `false`, not a
 * throw: the card and the sidebar say why.
 */
describe('a comment whose agent is mid-turn', () => {
  /** One waiting tool call, as far as anything reading `pendingToolCalls` can tell. */
  const A_TOOL_CALL = [{ id: 'tc1', name: 'read_note', input: {} }] as never

  it('is not promoted while the answer is still arriving', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    session.isStreaming.value = true

    expect(await service.expand(id)).toBe('busy')

    expect(session.kind).toBe('comment')
    expect(session.agentId.value).toBe(AbeleConfig.getInstance().ai.commentAgentId)
    expect(service.sessions.get(id) === session).toBe(true)
    expect(ChatService.getInstance().getSessionByFile(service.commentPath(id))).toBeNull()
    expect(AbeleConfig.getInstance().ai.chatHistory).toEqual([])
  })

  it('is not promoted while a tool call is waiting to be approved', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    session.pendingToolCalls.value = A_TOOL_CALL

    expect(await service.expand(id)).toBe('busy')

    expect(session.kind).toBe('comment')
    expect(service.sessions.get(id) === session).toBe(true)
    expect(AbeleConfig.getInstance().ai.chatHistory).toEqual([])
  })

  it('leaves the conversation untouched when a promotion is refused', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    const before = session.allMessages.value.length
    session.isStreaming.value = true

    await service.expand(id)

    expect(session.allMessages.value).toHaveLength(before)
  })
})

/**
 * A write that fails in the middle of a move.
 *
 * The file is the one thing both sides of a move have to agree with: a session filed as a
 * comment over a file that still says "chat" is loaded twice on the next restart, once by the
 * marker and once by the tab that was restored — two writers on one log. So the persisted
 * change goes first and the moves wait on it, and a save that throws puts back everything it
 * was given.
 */
describe('a move whose save fails', () => {
  const refuseToSave = (session: ChatSession) =>
    vi.spyOn(session, 'save').mockRejectedValue(new Error('disk full'))

  it('leaves the comment a comment when promoting it cannot be written', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    refuseToSave(session)

    await expect(service.expand(id)).rejects.toThrow('disk full')

    expect(session.kind).toBe('comment')
    expect(session.agentId.value).toBe(AbeleConfig.getInstance().ai.commentAgentId)
    expect(service.sessions.get(id) === session).toBe(true)
    expect(ChatService.getInstance().getSessionByFile(service.commentPath(id))).toBeNull()
    expect(AbeleConfig.getInstance().ai.chatHistory).toEqual([])
  })
})

/**
 * Two presses on the same move.
 *
 * A move writes the file and only then moves the maps that answer for the id, so a second one
 * starting inside that gap works from a conversation half of which has already moved: a second
 * history entry, or a session dropped from `sessions` and never filed under `expanded`. The
 * session says it is on its way, and the second press is refused with that.
 */
describe('a comment already being moved', () => {
  /** A save that hangs until it is let go, which is what holds a move open. */
  function hangingSave(session: ChatSession) {
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(session, 'save').mockImplementation(() => held)
    return release
  }

  it('refuses a second promotion while the first is still writing', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    const release = hangingSave(session)

    const first = service.expand(id)
    await nextTick()

    expect(session.moving.value).toBe(true)
    expect(await service.expand(id)).toBe('busy')
    expect(AbeleConfig.getInstance().ai.chatHistory).toEqual([])

    release()
    expect(await first).toBe('moved')
    expect(session.moving.value).toBe(false)
    expect(AbeleConfig.getInstance().ai.chatHistory).toHaveLength(1)
  })
  it('is on its way again once a failed move has let go', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    vi.spyOn(session, 'save').mockRejectedValueOnce(new Error('disk full'))

    await expect(service.expand(id)).rejects.toThrow('disk full')

    expect(session.moving.value).toBe(false)
    expect(await service.expand(id)).toBe('moved')
  })
})

describe('an expanded comment whose tab is closed', () => {
  /**
   * `closeTab` destroys the session. Holding on to the corpse leaves the marker reporting a
   * state nothing updates and unable to open anything, so it is dropped and read again.
   */
  it('is read from the file again rather than answered from the closed session', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    await service.expand(id)

    await ChatService.getInstance().closeTab(session.id)

    expect(service.get(id)).toBeUndefined()
    const reopened = await service.load(id)
    // Compared as a boolean: a failed identity check on a session would have vitest diff two
    // reactive object graphs against each other, which exhausts the heap before it prints.
    expect(reopened === session).toBe(false)
    expect(reopened?.anchor.value?.note).toBe('Notes/A.md')
  })

  it('opens again from the file explorer', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = service.sessions.keys().next().value as string
    await service.expand(id)
    await ChatService.getInstance().closeTab(session.id)

    const file = app.vault.getAbstractFileByPath(service.commentPath(id)) as TFile
    await service.openFile(file)

    expect(ChatService.getInstance().getSessionByFile(service.commentPath(id))).toBeTruthy()
  })

  /** Each reopening expands again, and a history that lists one chat twice is a list nobody trusts. */
  it('is listed in the history once, however often it is reopened', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = service.sessions.keys().next().value as string
    await service.expand(id)
    await ChatService.getInstance().closeTab(session.id)

    const file = app.vault.getAbstractFileByPath(service.commentPath(id)) as TFile
    await service.openFile(file)

    const listed = AbeleConfig.getInstance().ai.chatHistory?.filter((e) => e.path === file.path)
    expect(listed).toHaveLength(1)
  })
})

describe('an expanded comment after a restart', () => {
  /**
   * `restoreTabs` rebuilds it as an ordinary chat tab, and the marker is still in the note —
   * so the first `touch` must find that session rather than build a second one on the file.
   */
  it('is answered from the tab ChatService already restored, not loaded twice', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    await service.expand(id)
    // A restart: CommentService forgets everything, ChatService keeps the tab.
    const restored = ChatService.getInstance().getSessionByFile(service.commentPath(id))
    CommentService.getInstance().destroy()

    const found = await CommentService.getInstance().load(id)

    expect(found === restored).toBe(true)
    expect(CommentService.getInstance().get(id)?.quote).toBe('The selected passage')
  })

  /**
   * And the other order, which is the one that actually happens: the note's editor is up
   * before `onLayoutReady`, so the comment has a session before `restoreTabs` sees the saved
   * layout. Building a second one there would put two log writers on one `.abchat`.
   */
  it('restores a saved tab over a plain comment as the comment it is', async () => {
    const service = CommentService.getInstance()
    const created = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = created.commentId!
    const path = service.commentPath(id)
    app.saveLocalStorage('abele-agent-tabs', { tabs: [{ chatFilePath: path }], activeIndex: 0 })

    // A restart: both singletons are new, and the editor gets there first.
    service.destroy()
    ChatService.getInstance().destroy()
    vi.spyOn(ChatService.getInstance(), 'saveTabs').mockImplementation(() => {})
    const loaded = await CommentService.getInstance().load(id)

    await ChatService.getInstance().restoreTabs()

    expect(ChatService.getInstance().getSessionByFile(path) === loaded).toBe(true)
    expect(CommentService.getInstance().sessionFor(id) === loaded).toBe(true)
    expect(CommentService.getInstance().isShown(id)).toBe(true)
  })
})

describe('a comment whose file will not read', () => {
  // The read is faked on the prototype, so it has to be put back before the next test loads
  // anything. The spies `beforeEach` sets up are made again there.
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is written off rather than left half-built, and is not tried again', async () => {
    const service = CommentService.getInstance()
    const created = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = created.commentId!
    service.destroy()

    vi.spyOn(console, 'error').mockImplementation(() => {})
    const read = vi
      .spyOn(ChatSession.prototype, 'load')
      .mockRejectedValue(new Error('corrupt comment'))
    const fresh = CommentService.getInstance()

    expect(await fresh.load(id)).toBeNull()
    expect(fresh.sessions.size).toBe(0)
    expect((read.mock.instances[0] as ChatSession).isDestroyed).toBe(true)

    // Written off, so the marker repainting does not start the same failing read for ever.
    fresh.touch('Notes/A.md', [id])
    await nextTick()
    expect(read).toHaveBeenCalledTimes(1)
  })
})

describe('opening a comment file by hand', () => {
  it('is recognised by its path', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const file = app.vault.getAbstractFileByPath(service.commentPath(session.commentId!)) as TFile

    expect(service.isCommentFile(file)).toBe(true)
  })

  it('does not claim an ordinary chat file', async () => {
    const file = (await app.vault.create('AI/Chats/Some chat.abchat', '')) as TFile

    expect(CommentService.getInstance().isCommentFile(file)).toBe(false)
  })

  it('expands it into a tab', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    const file = app.vault.getAbstractFileByPath(service.commentPath(id)) as TFile

    await service.openFile(file)

    expect(session.kind).toBe('chat')
    expect(ChatService.getInstance().getSessionByFile(file.path) === session).toBe(true)
    expect(ChatService.getInstance().revealSidebar).toHaveBeenCalled()
  })

  it('just shows the tab when it is already open', async () => {
    const service = CommentService.getInstance()
    const session = await answeredComment()
    const id = session.commentId!
    const file = app.vault.getAbstractFileByPath(service.commentPath(id)) as TFile
    await service.openFile(file)
    const tabs = ChatService.getInstance().getAllSessions().length

    await service.openFile(file)

    expect(ChatService.getInstance().getAllSessions()).toHaveLength(tabs)
  })

  it('does nothing for a comment file with no session and no content', async () => {
    const file = (await app.vault.create('AI/Comments/nope99.abchat', '')) as TFile

    await expect(CommentService.getInstance().openFile(file)).resolves.toBeUndefined()
  })
})

describe('shutting the service down', () => {
  it('lets go of every comment and forgets which card was open', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!
    service.open.value = id

    service.destroy()

    expect(service.sessions.size).toBe(0)
    expect(service.open.value).toBeNull()
    expect(CommentService.getInstance()).not.toBe(service)
  })
})

describe('the note being renamed', () => {
  it('follows it in a comment nobody has open', async () => {
    const service = CommentService.getInstance()
    const session = await CommentService.getInstance().create(
      noteFile(),
      SELECTION_END,
      'The selected passage'
    )
    const id = session.commentId!
    service.destroy()

    await CommentService.getInstance().handleRename('Notes/A.md', 'Notes/B.md')

    const file = app.vault.getAbstractFileByPath(
      CommentService.getInstance().commentPath(id)
    ) as TFile
    expect(parseChatMetadata((await app.vault.read(file)) as string)?.anchor).toEqual({
      note: 'Notes/B.md',
      quote: 'The selected passage',
    })
  })

  it('follows it in a comment already loaded', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')

    await service.handleRename('Notes/A.md', 'Notes/B.md')

    expect(session.anchor.value?.note).toBe('Notes/B.md')
  })

  it('leaves a comment on some other note alone', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')

    await service.handleRename('Notes/Elsewhere.md', 'Notes/Moved.md')

    expect(session.anchor.value?.note).toBe('Notes/A.md')
  })
})

describe('a note renamed with a comment file that cannot be written', () => {
  const NEXT = 'Notes/B.md'
  async function storedComments(count: number) {
    const service = CommentService.getInstance()
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
      ids.push(session.commentId!)
    }
    service.destroy()
    return ids.map(
      (id) => app.vault.getAbstractFileByPath(CommentService.getInstance().commentPath(id)) as TFile
    )
  }
  const anchorOf = async (file: TFile) =>
    parseChatMetadata((await app.vault.read(file)) as string)?.anchor?.note

  it('moves the comments after it, and says that one did not follow', async () => {
    const [bad, healthy, last] = await storedComments(3)
    const storage = ChatStorage.getInstance()
    const transform = storage.transformDiscussion.bind(storage)
    vi.spyOn(storage, 'transformDiscussion').mockImplementation((file, change, check) =>
      file.path === bad.path
        ? Promise.reject(new Error('Two files claim this comment'))
        : transform(file, change, check)
    )

    await expect(CommentService.getInstance().handleRename('Notes/A.md', NEXT)).rejects.toThrow(
      'Two files claim this comment'
    )
    expect(await anchorOf(bad)).toBe('Notes/A.md')
    expect(await anchorOf(healthy)).toBe(NEXT)
    expect(await anchorOf(last)).toBe(NEXT)
  })

  it('does not process comments that never name the note', async () => {
    await storedComments(3)
    const transform = vi.spyOn(ChatStorage.getInstance(), 'transformDiscussion')
    await CommentService.getInstance().handleRename('Notes/Elsewhere.md', 'Notes/Moved.md')
    expect(transform).not.toHaveBeenCalled()
  })
})

describe('a comment file appearing under the folder', () => {
  it('lets a marker that had given up on it find it again', async () => {
    const service = CommentService.getInstance()
    service.touch('Notes/A.md', ['zzz999'])
    await flush()
    const load = vi.spyOn(service, 'load')

    // Written directly, the way a sync or a restore would put it there — not through `create`.
    await app.vault.create(
      service.commentPath('zzz999'),
      serializeChat({
        metadata: {
          type: 'abele-chat',
          kind: 'comment',
          anchor: { note: 'Notes/A.md', quote: 'The selected passage' },
          providerId: 'p1',
          modelId: 'm1',
          created: '2026-09-02',
        },
        messages: [],
        internalMessages: [],
      })
    )

    service.handleFileCreated('zzz999')
    service.touch('Notes/A.md', ['zzz999'])
    await flush()

    expect(load).toHaveBeenCalledWith('zzz999')
    expect(service.sessions.has('zzz999')).toBe(true)
  })

  it('repaints the note of a comment the service already has a session for', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!
    vi.mocked(dispatchCommentsChanged).mockClear()
    // `missing` and a live session do not actually overlap in practice — this pins the branch
    // that repaints when the service already knows the id, in case a stale event ever crosses
    // one with the other.
    ;(service as unknown as { missing: Set<string> }).missing.add(id)

    service.handleFileCreated(id)

    expect(vi.mocked(dispatchCommentsChanged).mock.calls.flat()).toContain('Notes/A.md')
  })

  it('does nothing for an id that was never missing', () => {
    const service = CommentService.getInstance()
    vi.mocked(dispatchCommentsChanged).mockClear()

    service.handleFileCreated('never999')

    expect(vi.mocked(dispatchCommentsChanged)).not.toHaveBeenCalled()
  })
})

describe('a comment file disappearing from under the folder', () => {
  it('forgets the session and repaints the note that showed it', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!
    vi.mocked(dispatchCommentsChanged).mockClear()

    service.handleFileDeleted(id)

    expect(service.sessions.has(id)).toBe(false)
    expect(session.isDestroyed).toBe(true)
    expect(vi.mocked(dispatchCommentsChanged).mock.calls.flat()).toContain('Notes/A.md')
  })

  it('clears the open card if it was the one showing', async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!
    service.open.value = id

    service.handleFileDeleted(id)

    expect(service.open.value).toBeNull()
  })

  it('does nothing for an id nobody was tracking', () => {
    const service = CommentService.getInstance()
    vi.mocked(dispatchCommentsChanged).mockClear()

    service.handleFileDeleted('zzz999')

    expect(vi.mocked(dispatchCommentsChanged)).not.toHaveBeenCalled()
  })
})

/**
 * The passage in the note is painted open only while its comment is actually in front of the
 * person. «Свернул сайдбар, но текст всё также подсвечивается» (2026-09-05, from the phone):
 * the comment was still the sidebar's, but nobody could see it.
 */
describe('the marker over a comment being read in the sidebar', () => {
  const showing = () => vi.spyOn(ChatService.getInstance(), 'sidebarShowing')

  const shown = async () => {
    const service = CommentService.getInstance()
    const session = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const id = session.commentId!
    await service.showInSidebar(id)
    await nextTick()
    vi.mocked(dispatchCommentsChanged).mockClear()
    return { service, session, id }
  }

  it('is painted open while its tab is in front and the sidebar is on screen', async () => {
    showing().mockReturnValue(true)
    const { service, id } = await shown()

    expect(service.get(id)?.open).toBe(true)
  })

  it('is painted closed once the sidebar is collapsed, and the note is told', async () => {
    const sidebar = showing().mockReturnValue(true)
    const { service, id } = await shown()

    sidebar.mockReturnValue(false)
    service.reconsiderOpen()

    expect(service.get(id)?.open).toBe(false)
    expect(vi.mocked(dispatchCommentsChanged)).toHaveBeenCalledWith('Notes/A.md')
  })

  it('is painted open again when the sidebar comes back', async () => {
    const sidebar = showing().mockReturnValue(true)
    const { service, id } = await shown()
    sidebar.mockReturnValue(false)
    service.reconsiderOpen()
    vi.mocked(dispatchCommentsChanged).mockClear()

    sidebar.mockReturnValue(true)
    service.reconsiderOpen()

    expect(service.get(id)?.open).toBe(true)
    expect(vi.mocked(dispatchCommentsChanged)).toHaveBeenCalledWith('Notes/A.md')
  })

  it('is painted closed while another tab is in front', async () => {
    showing().mockReturnValue(true)
    const { service, id } = await shown()

    ChatService.getInstance().activeTabId.value = 'another-tab'
    await nextTick()

    expect(service.get(id)?.open).toBe(false)
    expect(vi.mocked(dispatchCommentsChanged)).toHaveBeenCalledWith('Notes/A.md')
  })

  it('says nothing to the note while nothing about it has changed', async () => {
    showing().mockReturnValue(true)
    const { service } = await shown()

    service.reconsiderOpen()
    service.reconsiderOpen()

    expect(vi.mocked(dispatchCommentsChanged)).not.toHaveBeenCalled()
  })
})

describe('a discussion in a book', () => {
  const BOOK = 'Books/Dune.epub'
  const CFI = 'epubcfi(/6/8!/4/2,/1:0,/1:22)'

  beforeEach(async () => {
    await app.vault.create(BOOK, 'PK-not-a-real-book')
  })

  it('is a comment anchored to the book and the place, shown at once, with nothing written in the book', async () => {
    const service = CommentService.getInstance()
    const book = app.vault.getAbstractFileByPath(BOOK) as TFile
    const id = await service.createOnBook(book, CFI, 'Fear is the mind-killer.')
    expect(id).toMatch(/^[a-z0-9]{6}$/)
    const file = app.vault.getAbstractFileByPath(service.commentPath(id!)) as TFile
    const metadata = parseChatMetadata(await app.vault.read(file))
    expect(metadata?.kind).toBe('comment')
    expect(metadata?.anchor).toEqual({ note: BOOK, quote: 'Fear is the mind-killer.', cfi: CFI })
    expect(await app.vault.read(book)).toBe('PK-not-a-real-book')
    const session = service.sessionFor(id!)!
    expect(session.scopeResolver.isInScope(BOOK)).toBe(true)
    expect(service.open.value).toBe(id)
  })

  it('is opened again by its id, after it has been forgotten, and never gets the tool that rewrites a note', async () => {
    const service = CommentService.getInstance()
    const book = app.vault.getAbstractFileByPath(BOOK) as TFile
    const id = (await service.createOnBook(book, CFI, 'Fear is the mind-killer.'))!
    await service.hideFromSidebar(id)
    // As after a restart: nothing in memory, only the file.
    ;(service as unknown as { forget(id: string): void }).forget(id)
    expect(await service.reveal(id)).toBe(true)
    expect(service.open.value).toBe(id)
    const tools = (
      service.sessionFor(id) as unknown as { getTools(): { name: string }[] }
    ).getTools()
    expect(tools.map((t) => t.name)).not.toContain('edit_selection')
  })

  it('is removed without touching the book', async () => {
    const service = CommentService.getInstance()
    const book = app.vault.getAbstractFileByPath(BOOK) as TFile
    const id = (await service.createOnBook(book, CFI, 'Fear'))!
    await service.remove(id)
    expect(app.vault.getAbstractFileByPath(service.commentPath(id))).toBeNull()
    expect(await app.vault.read(book)).toBe('PK-not-a-real-book')
  })
})

describe('a discussion in a book, read further and asked inside', () => {
  const BOOK = 'Books/Dune.epub'
  const CFI = 'epubcfi(/6/8!/4/2,/1:0,/1:22)'
  const BOOK_TOOLS = ['book_views', 'book_contents', 'book_read', 'book_search', 'book_open']

  beforeEach(async () => {
    await app.vault.create(BOOK, 'PK-not-a-real-book')
  })

  it('comes with the read-only book tools, whatever its agent allows, and needs no approval for them', async () => {
    const service = CommentService.getInstance()
    const book = app.vault.getAbstractFileByPath(BOOK) as TFile
    // The comment agent here has no tool modes at all.
    AgentRegistry.getInstance().get(AbeleConfig.getInstance().ai.commentAgentId!)!.toolModes = {}
    const id = (await service.createOnBook(book, CFI, 'Fear is the mind-killer.'))!
    const session = service.sessionFor(id)!
    const names = (session as unknown as { getTools(): { name: string }[] })
      .getTools()
      .map((t) => t.name)
    for (const tool of BOOK_TOOLS) expect(names).toContain(tool)
    for (const tool of BOOK_TOOLS) expect(session.needsApproval(tool, { book: BOOK })).toBe(false)
    // A note comment does not get them.
    const note = await service.create(noteFile(), SELECTION_END, 'The selected passage')
    const noteTools = (note as unknown as { getTools(): { name: string }[] })
      .getTools()
      .map((t) => t.name)
    expect(noteTools).not.toContain('book_read')
  })

  it('takes an Ask here inside its chat as a nested comment, with the book at the root of the trail', async () => {
    const service = CommentService.getInstance()
    const book = app.vault.getAbstractFileByPath(BOOK) as TFile
    const id = (await service.createOnBook(book, CFI, 'Fear is the mind-killer.'))!
    const parent = service.sessionFor(id)!
    // A question and an answer in the discussion, the way a turn leaves them.
    parent.messages.value = [
      { id: 'u1', role: 'user', content: 'What does it mean?', timestamp: 1 },
      { id: 'a1', role: 'assistant', content: 'Fear stops thought.', timestamp: 2, parentId: 'u1' },
    ] as never
    await parent.save()
    const child = (await service.createOnMessage(parent, 'a1', 'stops thought', 5))!
    expect(child.anchor.value).toEqual({
      note: service.commentPath(id),
      quote: 'stops thought',
      message: 'a1',
    })
    const trail = await service.trail(child)
    expect(trail.map((s) => s.kind)).toEqual(['note', 'comment', 'comment'])
    expect(trail[0].path).toBe(BOOK)
    expect(trail[1].anchor?.cfi).toBe(CFI)
  })
})
