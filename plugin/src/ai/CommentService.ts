import { pageOpenChat, requireSmallChat } from './chatReadPolicy'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { t } from '@/i18n'
import { ref, shallowReactive, watch, type Ref, type WatchStopHandle } from 'vue'
import { Notice, Platform, TFile, TFolder } from 'obsidian'
import dayjs from 'dayjs'
import { GlobalStore } from '@/stores/GlobalStore'
import { AbeleConfig } from '@/services/AbeleConfig'
import { insertMarker, newCommentId, removeMarkerId } from '@/editor/commentMarkers'
import {
  dispatchCommentsChanged,
  type CommentInfo,
  type CommentInfoSource,
} from '@/editor/CommentPlugin'
import { ChatSession } from './ChatSession'
import { ChatService } from './ChatService'
import { ChatStorage } from './ChatStorage'
import { AgentRegistry } from './agents/AgentRegistry'
import { parseChat, parseChatMetadata, serializeChat, serializeMetadata } from './ChatLog'
import { deferChat, deferRecovery, inspectChat, mayMention, transformChat } from './chatCopy'
import { navigationPath } from './chatNavigation'
import { acceptRevision, compatibleReplyHistory, type ReplyProposal } from './replyAnnotations'
import { firstQuestion } from './chatText'
import { baseName, commentLineage, commentName, commentTrail, type TrailStep } from './commentTrail'
import { type ChatMessage, type ChatMetadata, type CommentAnchor } from './types'
import { hasNodeScope, NodeScopeEntriesSchema } from './nodeScope'
import { inheritObsidianChatNodeAccess } from './tools/node/owner'

/**
 * What became of a comment somebody asked to open as a chat.
 *
 * `busy` is a turn it may not be taken out of, or a move already running; `no-room` is a tab
 * bar that is full, which is said out loud where it is found. The two read differently to a
 * person and neither of them is the other.
 */
export type CommentMoveResult = 'moved' | 'busy' | 'no-room'

export type { TrailStep } from './commentTrail'

/**
 * The comments of this vault: their files, their sessions, and the markers that point at them.
 *
 * It owns comment sessions the way `ChatService` owns tabs, and for the same reason — one
 * session per file, so two writers never interleave records in one log. The editor reads it
 * synchronously through `CommentInfoSource`; everything slow is a load it starts and reports
 * back with `dispatchCommentsChanged`.
 */
export class CommentService implements CommentInfoSource {
  private static instance: CommentService | null = null

  static getInstance(): CommentService {
    if (!CommentService.instance) CommentService.instance = new CommentService()
    return CommentService.instance
  }

  /** Live comments, by id. Reactive so a card re-renders when one arrives. */
  readonly sessions = shallowReactive(new Map<string, ChatSession>())

  /**
   * Which comment the sidebar is showing, if any. One at a time; the rest are icons.
   *
   * The marker in the text paints itself from this, so the icon over the passage a person is
   * answering is the one that looks open.
   */
  readonly open: Ref<string | null> = ref(null)

  /**
   * A press on a marker: the comment opens as a tab in the chat sidebar.
   *
   * There is one host and it is that one. A card in the margin was tried for three releases
   * and taken out again — «контекстный сайдбар виден только на очень большом экране и только
   * добавляет проблем» — so what a marker leads to now is a chat like any other, with the
   * whole composer, the approvals, the settings and one thing of its own: the note button.
   */
  openFrom(ids: string[]): void {
    // A comment that has become a chat is a chat: the marker is a way back into it and not a
    // card any more. Wherever the pane is wide or narrow, that way leads to the sidebar, which
    // is where the conversation went — and it leads there again after the tab has been closed,
    // which is the dead end the card's two buttons used to leave behind.
    //
    // Only the first, because that is the one a press opens. A marker can carry a comment and
    // a chat at once, and then the press is about the comment; the chat is one tab along in
    // the card's own strip, which sends it here itself.
    const first = ids[0]
    if (first && this.expanded.has(first)) {
      void this.revealChat(first)
      return
    }

    const id = ids[0]
    if (id) void this.showInSidebar(id)
  }

  /**
   * Puts the chat an expanded comment became in front of the person.
   *
   * `adoptSession` rather than `switchTab`: the tab may have been closed since, and a session
   * `ChatService` is not holding is one `switchTab` does nothing for. It is held either way —
   * `expand` moved it into `expanded`, and it is destroyed only with the comment itself.
   */
  async revealChat(id: string): Promise<void> {
    const chats = ChatService.getInstance()
    const current = chats.contextualOpenGuard(this.presentationTarget(id))
    const session = await this.load(id)
    if (!session || !current() || !this.expanded.has(session.commentId ?? id)) return
    if (!chats.adoptSession(session, current)) return
    await chats.revealSidebar({ current })
  }

  private presentationTarget(id: string): string {
    return (
      (this.sessions.get(id) ?? this.expanded.get(id))?.currentChatFile.value?.path ??
      ChatStorage.getInstance().discussionPathFor(id) ??
      `discussion:${id}`
    )
  }

  /**
   * The marker draws itself open from the same value the card does, so both notes have to be
   * told: the one that lost the open card and the one that gained it. They are usually the
   * same note, which is what the set is for.
   */
  private readonly openWatcher = watch(
    this.open,
    (id, previous) => {
      this.lastOnScreen = this.onScreen(id)
      const notes = new Set<string>()
      for (const which of [previous, id]) {
        const note = which ? this.sessionFor(which)?.anchor.value?.note : null
        if (note) notes.add(note)
      }
      for (const note of notes) dispatchCommentsChanged(note)
    },
    { flush: 'sync' }
  )

  /**
   * Whether the open comment is actually in front of the person: its tab is the active one and
   * the sidebar is on screen. `open` says which comment the sidebar holds; this says whether
   * anyone can see it, which is what the passage in the note should be painted from — a
   * comment behind another tab, or in a sidebar swiped away on a phone, is not being read,
   * and its passage stayed highlighted as if it were (2026-09-05, from the phone).
   */
  private onScreen(id: string | null): boolean {
    if (id) id = this.canonicalId(id)
    if (!id || this.open.value !== id) return false
    const session = this.sessionFor(id)
    const chatService = ChatService.getInstance()
    return !!session && chatService.activeTabId.value === session.id && chatService.sidebarShowing()
  }

  /** What `onScreen` last said, so a change of it — and only a change — reaches the note. */
  private lastOnScreen = false

  /**
   * Repaints the open comment's marker if it has come on screen or gone off it.
   *
   * Called when the workspace resizes — which is what a sidebar collapsing is — when the active
   * leaf changes, and when another chat tab comes forward. None of those is a change the
   * editor hears about by itself.
   */
  reconsiderOpen(): void {
    const id = this.open.value
    const now = this.onScreen(id)
    if (now === this.lastOnScreen) return
    this.lastOnScreen = now
    const note = id ? this.sessionFor(id)?.anchor.value?.note : null
    if (note) dispatchCommentsChanged(note)
  }

  // Synchronous: the marker is repainted in the same tick the tab changes, and nothing is
  // left pending for after the service is gone.
  private readonly tabWatcher = watch(
    ChatService.getInstance().activeTabId,
    () => this.reconsiderOpen(),
    { flush: 'sync' }
  )

  /**
   * Comments promoted into full chats.
   *
   * `ChatService` owns these now, but the marker is still in the note and the editor still
   * asks about the id — so they are kept here to be answered with, and above all so `touch`
   * never loads the same file into a second session.
   */
  private readonly expanded = new Map<string, ChatSession>()

  /**
   * Comments being read in a sidebar tab while still being comments.
   *
   * Not a second map but a mark on the first: a comment in a tab has not become anything, and
   * the session stays in `sessions` where `sessionFor`, `get`, `touch` and `remove` all go on
   * finding it. What the mark records is that `ChatService` is also showing it — so closing
   * that tab hands the session back rather than destroying it, and deleting the comment takes
   * the tab down with it.
   */
  private readonly shown = shallowReactive(new Set<string>())

  /** True for a comment `ChatService` is showing as a tab without owning it. */
  isShown(id: string): boolean {
    return this.shown.has(this.canonicalId(id))
  }

  /**
   * Shows a comment in the chat sidebar, which is the only place a comment is read.
   *
   * Nothing about the conversation changes — not the kind, not the agent, not the file, and
   * nothing joins the chat history; the session is only registered as a tab so the sidebar's
   * own view can draw it.
   *
   * A turn in flight is *not* a reason to refuse, and this is where it differs from `expand`.
   * That one rewrites what the file says the conversation is and rebinds its agent, neither of
   * which may happen between a `tool_use` and its result; this one moves bookkeeping and
   * nothing else. A marker pressed while the agent is working is somebody who wants to watch
   * the answer arrive.
   *
   * A move already running is a reason: `expand` is halfway through the very maps this would
   * write to, and a tab adopted inside that gap belongs to neither end of it.
   *
   * Returns whether the comment reached the sidebar, so a caller can say why it did not.
   */
  async showInSidebar(id: string, selectionReturn?: () => boolean): Promise<boolean> {
    const chats = ChatService.getInstance()
    const current = chats.contextualOpenGuard(this.presentationTarget(id), selectionReturn)
    const session = await this.load(id)
    if (!session || !current() || session.moving.value) return false
    const shown = await chats.presentContextualSession(session, current)
    if (!shown) return false
    await chats.revealSidebar({ current })
    return current()
  }

  /** Called only by the ChatService serial presentation transaction, never during I/O. */
  showPresentationNow(session: ChatSession, selected = true): void {
    const id = session.commentId
    if (!id) return
    if (session.kind === 'chat') {
      this.sessions.delete(id)
      this.shown.delete(id)
      this.expanded.set(id, session)
      this.watchState(id, session)
      if (this.open.value === id) this.open.value = null
      return
    }
    if (!this.sessions.has(id)) this.adopt(id, session)
    this.shown.add(id)
    if (selected) this.open.value = id
    this.lastOnScreen = this.onScreen(id)
    const note = session.anchor.value?.note
    if (note) dispatchCommentsChanged(note)
  }

  releasePresentationNow(session: ChatSession): void {
    const id = session.commentId
    if (!id) return
    this.shown.delete(id)
    if (this.open.value === id) this.open.value = null
    const note = session.anchor.value?.note
    if (note) dispatchCommentsChanged(note)
  }

  /** Returns from the attention list without replacing any other discussion tab. */
  async revealForAttention(file: TFile, presentationCurrent?: () => boolean): Promise<boolean> {
    const chats = ChatService.getInstance()
    // Every chat-file opener shares one reservation and hands comment files to this owner.
    const current = presentationCurrent ?? chats.fileOpenGuard(file)
    await chats.openChatFile(file, current)
    const session = chats.activeSession.value
    if (
      !chats.isForegroundPresentation(current) ||
      session?.currentChatFile.value?.path !== file.path
    )
      return false
    await chats.revealSidebar({ focus: false, current })
    return chats.isForegroundPresentation(current) && chats.activeSession.value === session
  }

  /**
   * The way back out of the sidebar: the tab goes, the conversation stays.
   *
   * Released rather than closed — `closeTab` destroys, and a comment is not finished with when
   * its tab is: the session goes on writing the same file and the marker goes on painting its
   * state. Called by `ChatService.closeTab` for the tab's × as well, so both ends of the same
   * act agree.
   */
  async hideFromSidebar(id: string, isCurrent?: () => boolean): Promise<boolean> {
    id = this.canonicalId(id)
    const session = this.sessions.get(id)
    if (isCurrent && !isCurrent()) return false
    if (!this.shown.has(id) || !session) return true

    const chats = ChatService.getInstance()
    // A loaded-but-never-adopted contextual holder has no tab to release. Otherwise a
    // refused release is terminal for its caller, not permission to retry with a new token.
    if (chats.getSession(session.id)) return chats.releaseSession(session.id, isCurrent)
    // A holder without a tab can only clear its mark inside the same queue as a reopen.
    return (
      chats.mutatePresentation(() => {
        if ((isCurrent && !isCurrent()) || chats.getSession(session.id)) return false
        this.releasePresentationNow(session)
        return true
      }) ?? false
    )
  }

  /** True for a comment that has been opened as a chat: `ChatService` owns it now. */
  isExpanded(id: string): boolean {
    return this.expanded.has(this.canonicalId(id))
  }

  /** Stops the state watcher of each session, so a removed comment stops repainting. */
  private readonly watchers = new Map<string, WatchStopHandle>()

  /** Loads in flight: a field that repaints twice must not start two of them. */
  private readonly loading = new Map<string, Promise<ChatSession | null>>()

  /**
   * Ids with no file behind them.
   *
   * Without this a marker whose comment has been deleted by hand livelocks the editor: the
   * load finds nothing, the answer repaints the field, the field touches the id again. They
   * are forgotten whenever the folder's contents may have changed under us.
   */
  private readonly missing = shallowReactive(new Set<string>())

  /** True once an id has been written off, which is what a card says instead of "reading…". */
  isMissing(id: string): boolean {
    return this.missing.has(this.canonicalId(id))
  }

  /**
   * Bumped when a comment is removed, so a load already reading that file does not adopt it
   * afterwards and quietly resurrect a comment the person deleted.
   */
  private readonly generations = new Map<string, number>()

  /** Loads started since the last repaint, and the notes waiting to hear about them. */
  private readonly batch: Promise<ChatSession | null>[] = []
  private readonly pendingNotes = new Set<string>()
  private settling = false

  private folder(): string {
    return ChatStorage.commentsFolder()
  }

  private canonicalId(id: string): string {
    // IDs are exact persisted identities. There are no implicit basename aliases.
    return id
  }

  /** Discovery and load/migration use the same path binding, never a basename cache claim. */
  rememberFile(file: TFile, metadata: ChatMetadata): string | undefined {
    const id = ChatStorage.getInstance().discussionIdAt(file.path)
    if (
      id &&
      this.missing.delete(id) &&
      metadata.anchor?.note &&
      GlobalStore.getInstance().app.workspace
    )
      dispatchCommentsChanged(metadata.anchor.note)
    return id
  }

  async handleConversationRename(file: TFile, oldPath: string): Promise<void> {
    ChatStorage.getInstance().noteDiscussionRename(file, oldPath)
    // Only the actual old/new path can select an owner. A matching basename is unrelated.
    const owner = this.sessionOnFile(file.path) ?? this.sessionOnFile(oldPath)
    const pending = this.loading.get(oldPath)
    if (pending) {
      this.loading.set(file.path, pending)
      this.loading.delete(oldPath)
    }
    const session = owner ?? (pending ? await pending : null)
    if (
      pageOpenChat(file) ||
      (!session && (await deferRecovery(GlobalStore.getInstance().app, file)))
    )
      return
    const prepared = await ChatStorage.getInstance().prepareDiscussion(file, oldPath)
    const id = prepared.identity
    if (!id) return
    if (session) {
      const oldId = session.commentId
      session.bindCommentIdentity(id, file.path)
      if (oldId && oldId !== id) this.forget(oldId)
      this.adopt(id, session)
    }
    ChatService.getInstance().saveTabs()
  }

  commentPath(id: string): string {
    id = this.canonicalId(id)
    // A missing UI hint is not authority to open/delete this conventional path.
    return ChatStorage.getInstance().discussionPathFor(id) ?? `${this.folder()}/${id}.abchat`
  }

  /**
   * Forgets every id that failed to load.
   *
   * Called when `commentFolder` changes in settings: an id written off under the old folder
   * would otherwise never be asked for again, even though the new folder may hold its file.
   */
  resetMissing(): void {
    this.missing.clear()
    ChatStorage.getInstance().invalidateDiscussion()
  }

  /** True for a file this service owns. A path join, because the name *is* the id. */
  isCommentFile(file: TFile): boolean {
    return (
      ChatStorage.getInstance().discussionIdAt(file.path) !== undefined ||
      file.path === `${this.folder()}/${file.basename}.abchat`
    )
  }

  /**
   * The session answering for this id, whoever is holding it.
   *
   * Two things are reconciled here rather than at every call site. A session whose tab was
   * closed has been destroyed and reports state nothing updates any more, so it is dropped
   * and the comment is read again from its file. And after a restart an expanded comment
   * comes back as one of `ChatService`'s tabs, which this adopts — otherwise the first
   * `touch` would build a second session on a file that already has one writing it.
   *
   * Public because the card needs it: after "open as chat" a session leaves `sessions` for
   * `expanded`, and the card still has to render it — read-only, with its first exchange and
   * a way into the sidebar.
   */
  sessionFor(id: string): ChatSession | null {
    id = this.canonicalId(id)
    const ownerPath = ChatStorage.getInstance().discussionPathFor(id)
    const known = this.sessions.get(id) ?? this.expanded.get(id) ?? null
    if (known) {
      if (
        !known.isDestroyed &&
        ownerPath &&
        known.commentId === id &&
        known.currentChatFile.value?.path === ownerPath
      )
        return known
      if (known.isDestroyed) this.forget(id)
      else return null // Missing/conflicted/transient caches never grant ownership.
    }

    const restored = ownerPath ? ChatService.getInstance().getSessionByFile(ownerPath) : null
    if (!restored) return null

    this.expanded.set(id, restored)
    // Watched like any other: a comment that came back as a tab is still drawn as an icon in
    // the note, and an unwatched session leaves that icon frozen on whatever it last showed.
    this.watchState(id, restored)
    return restored
  }

  /** Drops every trace of a session without touching the file it was read from. */
  private forget(id: string): void {
    ChatService.getInstance().mutatePresentation(() => this.forgetNow(id))
  }

  private forgetNow(id: string): void {
    this.watchers.get(id)?.()
    this.watchers.delete(id)
    this.sessions.delete(id)
    this.expanded.delete(id)
    this.shown.delete(id)
  }

  // ── Making one ────────────────────────────────────────────────

  /**
   * A new comment at `pos`: the marker into the note, the file into the comment folder, and a
   * session on top of the file.
   *
   * The file is written here rather than left to the session, because a session with no
   * messages writes nothing — and the marker would then point at a file that does not exist.
   *
   * `from` is where the selection started; it defaults to `pos`, which is what a caret is.
   * Both ends travel because a marker the selection covered is one this comment is about, and
   * `insertMarker` merges into it instead of writing a second icon beside it.
   */
  async create(
    note: TFile,
    pos: number,
    quote: string | undefined,
    from: number = pos
  ): Promise<ChatSession> {
    const { app } = GlobalStore.getInstance()
    const id = newCommentId()

    await app.vault.process(note, (text) => insertMarker(text, pos, id, from).text)

    const session = await this.startComment(id, { note: note.path, quote })
    dispatchCommentsChanged(note.path)
    return session
  }

  /**
   * A new comment on a passage of an answer in a chat: the passage into the chat's metadata,
   * the file into the comment folder, a session on top of it — and, as "Ask here" does in a
   * note, in front at once.
   *
   * On the chat's own agent, not the comment agent a note uses — the owner's call, 2026-09-24.
   * The chat file is not in its scope; it is told about the chat in its prompt. Any message the
   * person and the agent wrote can carry one, their own as well as the agent's answers.
   *
   * `null` when the chat has no file yet — there is nowhere to keep where the passage is — and
   * the person is told why. No quote is a comment on the whole answer.
   */
  async createOnMessage(
    parent: ChatSession,
    messageId: string,
    quote?: string,
    start?: number,
    code?: boolean
  ): Promise<ChatSession | null> {
    const chat = parent.currentChatFile.value
    if (!chat) {
      new Notice(t('streamB.sendSomethingInThisChatFirstIt.fc7c43'))
      return null
    }

    const id = newCommentId()
    await parent.addMessageComment({
      id,
      message: messageId,
      ...(quote ? { quote, start: start ?? 0 } : {}),
    })

    const session = await this.startComment(
      id,
      {
        note: chat.path,
        ...(quote ? { quote } : {}),
        ...(code ? { code: true } : {}),
        message: messageId,
      },
      // The chat's own agent answers: the comment is a side question inside its conversation,
      // asked of the agent that was having it — with that agent's scope, not the comment agent's.
      parent.agentId.value
    )

    if (await this.showInSidebar(id)) ChatService.getInstance().focusRequest.value++
    return session
  }

  /**
   * A new discussion on words in a book or PDF — "Ask here" in the reader. The comment agent
   * answers, as in a note; the book is in its scope, and where the words are is read out of the
   * book for its prompt. Nothing is written into the book: the reader lists the discussion in
   * the book's highlights note, by this id.
   */
  async createOnBook(book: TFile, cfi: string, quote: string): Promise<string | null> {
    const id = newCommentId()
    await this.startComment(id, { note: book.path, quote, cfi })
    if (await this.showInSidebar(id)) ChatService.getInstance().focusRequest.value++
    return id
  }

  /** Opens a comment wherever it now lives: its chat if it became one, the sidebar otherwise. */
  async reveal(id: string): Promise<boolean> {
    // Admit before loading; a delayed return must never become a fresh user action.
    return this.showInSidebar(id)
  }

  /**
   * The file and the session of a new comment, whatever it is anchored to. `agentId` names the
   * agent that answers it; without one it is the comment agent, which is what a note gets.
   */
  private async startComment(
    id: string,
    anchor: CommentAnchor,
    agentId?: string
  ): Promise<ChatSession> {
    const { app } = GlobalStore.getInstance()

    // The folder has a new file in it, so what was known to be absent may not be any more.
    this.missing.clear()

    const config = AbeleConfig.getInstance().ai
    const registry = AgentRegistry.getInstance()
    const agent =
      (agentId && registry.get(agentId)) ||
      registry.get(config.commentAgentId ?? '') ||
      registry.defaultAgent()
    const directory = this.folder()
    const path = `${directory}/${id}.abchat`

    const metadata: ChatMetadata = {
      type: 'abele-chat',
      kind: 'comment',
      anchor,
      agentId: agent?.id,
      providerId: agent?.providerId || config.activeProviderId,
      modelId: agent?.modelId || config.activeModelId,
      created: dayjs().format('YYYY-MM-DD'),
      commentId: id,
      commentLocation: path,
    }

    await ChatStorage.getInstance().ensureFolder(directory)
    const file = await app.vault.create(
      path,
      serializeChat({ metadata, messages: [], internalMessages: [] })
    )

    // Publishing the file can wake a marker's reader before creation resumes. Acquire its
    // shared load instead of constructing a second writer with an independent checkpoint.
    const session = await this.load(id, file)
    if (!session) throw new UiError(uiMessage('streamBError.963ca9ee5b'))
    return session
  }

  /** Files it and starts watching its state, so the icon follows the conversation. */
  private adopt(id: string, session: ChatSession): void {
    const path = session.currentChatFile.value?.path
    const storage = ChatStorage.getInstance()
    if (!path || storage.discussionIdAt(path) !== id || storage.discussionPathFor(id) !== path)
      throw new UiError(uiMessage('streamBError.73cf5550f9'))
    this.sessions.set(id, session)
    this.missing.delete(id)
    this.watchState(id, session)
  }

  /**
   * The one thing that makes a marker say what its conversation is doing.
   *
   * Streaming, running a tool, waiting on an approval, failed — all of it is `commentState`,
   * and the icon is redrawn by dispatching into every editor showing the note. It holds for
   * both hosts, because both show the same session: a card in the margin, and the sidebar tab
   * a phone opens instead.
   */
  private watchState(id: string, session: ChatSession): void {
    if (this.watchers.has(id)) return

    this.watchers.set(
      id,
      // The messages ride along with the state: the marker's digit counts them, so an answer
      // arriving has to repaint every editor showing the note.
      watch([session.commentState, session.messages], () => {
        const note = session.anchor.value?.note
        if (note) dispatchCommentsChanged(note)
      })
    )
  }

  // ── CommentInfoSource ─────────────────────────────────────────

  get(id: string): CommentInfo | undefined {
    const session = this.sessionFor(id)
    if (!session) return undefined

    return {
      quote: session.anchor.value?.quote,
      state: session.commentState.value,
      open: this.onScreen(id),
      // What was said, which is what the marker's digit counts: the questions and the answers.
      // A tool call is the agent working rather than talking, a system line is scaffolding and
      // a draft belongs to the interceptor — none of the three is a message anybody counts.
      messages: session.messages.value.filter(
        (message) =>
          !message.draft &&
          (message.role === 'user' || message.role === 'assistant') &&
          !!message.content
      ).length,
    }
  }

  touch(notePath: string, ids: string[]): void {
    ids = ids.map((id) => this.canonicalId(id))
    const unseen = ids.filter(
      (id) =>
        !this.sessionFor(id) && !this.loading.has(this.commentPath(id)) && !this.missing.has(id)
    )
    if (!unseen.length) return

    for (const id of unseen)
      this.batch.push(Platform.isPhone ? this.load(id, undefined, true) : this.load(id))
    this.pendingNotes.add(notePath)
    this.scheduleRepaint()
  }

  /**
   * One repaint per batch of loads, once they have all settled.
   *
   * The field calls `touch` once per marker inside a single synchronous rebuild, so answering
   * each one separately would repaint a note with five comments five times, and every repaint
   * asks again. The microtask is what collects that whole rebuild into one answer; nothing is
   * dispatched at all unless a load actually produced a session, which is what keeps a marker
   * with no file from starting the cycle over.
   */
  private scheduleRepaint(): void {
    if (this.settling) return
    this.settling = true

    void Promise.resolve().then(async () => {
      let produced = false

      // A load may adopt a session whose watcher starts another; draining rather than
      // awaiting once keeps those in the same batch instead of giving them a repaint each.
      while (this.batch.length) {
        const wave = this.batch.splice(0)
        const results = await Promise.allSettled(wave)
        produced ||= results.some((r) => r.status === 'fulfilled' && r.value !== null)
      }

      const notes = [...this.pendingNotes]
      this.pendingNotes.clear()
      this.settling = false

      if (!produced) return
      for (const note of notes) dispatchCommentsChanged(note)
    })
  }

  /** Contents-list inspection must not create a writer, migrate a file or repair a safety copy. */
  async navigationPreview(
    id: string
  ): Promise<
    | (Pick<ChatSession, 'messages' | 'messageComments' | 'isDestroyed'> &
        Partial<Pick<ChatSession, 'allMessages'>>)
    | null
  > {
    const known = this.sessionFor(id)
    if (known) return known
    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(this.commentPath(id))
    if (!(file instanceof TFile)) return null
    if (await deferRecovery(app, file)) return null
    const parsed = await inspectChat(app, file)
    if (parsed.metadata?.type !== 'abele-chat') return null
    // A real session may have opened during the read; prefer its live selected path.
    const opened = this.sessionFor(id)
    if (opened) return opened
    return {
      messages: ref(navigationPath(parsed.messages, parsed.metadata.activeLeafId)),
      allMessages: ref(parsed.messages),
      messageComments: ref(parsed.metadata.comments ?? []),
      isDestroyed: false,
    }
  }

  async load(
    id: string,
    sourceFile?: TFile,
    passive = false,
    prepared?: Awaited<ReturnType<ChatStorage['prepareDiscussion']>>
  ): Promise<ChatSession | null> {
    id = this.canonicalId(id)
    const generation = this.generations.get(id) ?? 0
    const validated =
      sourceFile ??
      (await ChatStorage.getInstance().findDiscussion(id, passive, (value) => {
        prepared = value
      }))
    if (!validated) {
      this.missing.add(id)
      return null
    }
    if ((this.generations.get(id) ?? 0) !== generation) return null
    const path = validated.path
    const known = this.sessionOnFile(path)
    if (known) {
      try {
        await known.reconcileForSelectionReturn()
      } catch {
        return null
      }
      const committedId = known.commentId
      if (!committedId || (!sourceFile && committedId !== id)) return null
      for (const [key, owner] of [...this.sessions, ...this.expanded])
        if (owner === known && key !== committedId) this.forget(key)
      if (!this.sessions.has(committedId) && !this.expanded.has(committedId))
        this.adopt(committedId, known)
      return known
    }

    const pending = this.loading.get(path)
    if (pending !== undefined) return pending

    const task = (async (): Promise<ChatSession | null> => {
      const { app } = GlobalStore.getInstance()
      const file = validated
      if (!(file instanceof TFile)) {
        this.missing.add(id)
        return null
      }

      const session = new ChatSession(ChatService.getInstance(), undefined, { kind: 'comment' })
      let resolvedId: string | undefined
      try {
        await session.load(file, prepared)
        resolvedId = session.commentId ?? undefined
      } catch (e) {
        // A file that will not parse is a file no repeat will fix, and the marker asks again
        // every repaint — so it is written off here rather than retried for ever, and the
        // half-built session goes with it.
        console.error(`[Abele] Failed to read comment ${id}:`, e)
        session.destroy()
        this.missing.add(id)
        return null
      }

      if ((this.generations.get(id) ?? 0) !== generation) {
        // Removed while this was reading it. Filing it now would put a deleted comment back.
        session.destroy()
        return null
      }

      if (
        !resolvedId ||
        (!sourceFile && resolvedId !== id) ||
        app.vault.getAbstractFileByPath(file.path) !== file
      ) {
        session.destroy()
        return null
      }
      this.adopt(session.commentId ?? id, session)
      return session
    })()

    this.loading.set(path, task)
    try {
      return await task
    } finally {
      for (const [key, pending] of this.loading) if (pending === task) this.loading.delete(key)
    }
  }

  /**
   * Obtains the shared writer for a discussion file. Loading a second writer during tab
   * restoration would race the editor's early load; actual presentation is a separate commit.
   */
  async handOverToTab(id: string, file?: TFile): Promise<ChatSession | null> {
    // Ownership preparation only. Tab registration and shown/expanded decisions belong to
    // ChatService's commit, not to the completion of a shared file read.
    return this.load(id, file)
  }

  // ── Becoming a chat ───────────────────────────────────────────

  /**
   * Promotes a comment into a full chat, spec §3.
   *
   * The file does not move and the anchor is not dropped: the marker keeps resolving, and a
   * press on it opens the chat this became rather than a card. What changes is who the
   * conversation is for — the default agent, a tab, and a place in the history.
   *
   * Answers with what happened, so a caller can say why it did not move: a turn it may not be
   * taken out of, or a tab bar with no room in it.
   */
  async expand(id: string, presentationCurrent?: () => boolean): Promise<CommentMoveResult> {
    id = this.canonicalId(id)
    const session = this.sessions.get(id)
    if (!session) return 'busy'

    // Not into the middle of a turn: the kind, the agent and the scope are all read by a
    // request already in flight, and the switch would append a divider between a `tool_use`
    // and its `tool_result`. The same refusal `addUserNote` makes, for the same reason.
    // And not twice at once — see `ChatSession.moving`.
    if (session.isMidTurn || session.moving.value) return 'busy'

    // Before anything moves. The sidebar keeps a limit on its tabs, and it used to be asked
    // last: the file already said "chat", the history already had an entry, and the answer was
    // no — a conversation filed as a chat that nothing was holding, with no way back.
    const chats = ChatService.getInstance()
    const current = chats.contextualOpenGuard(session, presentationCurrent)
    if (!current()) return 'busy'
    const releaseRoom = chats.reserveTab(session)
    if (!releaseRoom) {
      new Notice(ChatService.TABS_FULL)
      return 'no-room'
    }

    // Read before anything is touched: the name wanted here is the question that started the
    // comment, and `titleFor` reads the visible path a divider would recompute.
    const title = session.chatTitle.value || CommentService.titleFor(session) || id

    const previousKind = session.kind
    const previousAgentId = session.agentId.value
    const previousOverrides = session.overrides.value
    const previousTitle = session.chatTitle.value

    session.moving.value = true
    try {
      session.kind = 'chat'

      const fallback = AgentRegistry.getInstance().defaultAgent()
      // Bound rather than switched: nothing is said about the move until the file has taken it.
      // The binding re-syncs the scope, and the anchored note survives that — `applyScope` puts
      // it back. Agent overrides are dropped; node access belongs to this conversation.
      const switched = fallback ? session.bindAgent(fallback.id, { keepNodeScope: true }) : false

      const file = session.currentChatFile.value
      // Named before it is saved, not after: `saveChat` pushes the snapshot's title back over
      // the history entry, and an unnamed chat falls back to "<date> Chat" — which tells a
      // person browsing the list rather less than the question they asked does.
      if (file) session.chatTitle.value = title

      try {
        await session.saveForRelease()
      } catch (e) {
        // A failed confirmation read can follow a successful write. Inspect current source,
        // never publish a memory-only rollback over a discussion that already became a chat.
        let recovered: Awaited<ReturnType<ChatSession['reconcileFailedExpansion']>>
        try {
          recovered = await session.reconcileFailedExpansion()
        } catch (confirmationError) {
          // Unknown is not permission to retry an irreversible promotion behind the person's
          // back. Restore the requested binding in memory, but leave the writer's pending
          // state alone; only an explicit new action may attempt another write.
          session.kind = previousKind
          session.chatTitle.value = previousTitle
          session.bindAgent(previousAgentId, { keepNodeScope: true })
          session.restoreOverrides(previousOverrides)
          throw new Error(
            'The expansion could not be confirmed. Check the saved conversation before retrying.',
            { cause: confirmationError }
          )
        }
        if (recovered.metadata.kind !== 'chat') {
          if (recovered.unchanged) {
            session.kind = previousKind
            session.chatTitle.value = previousTitle
            session.bindAgent(previousAgentId, { keepNodeScope: true })
            session.restoreOverrides(previousOverrides)
          }
          throw e
        }
      }

      // Persisted, so it can be said out loud — and only if there was a switch to speak of.
      // A vault whose comment agent *is* the default agent switches nothing here, and a
      // divider for that is a line about something that did not happen.
      if (switched && session.agentId.value !== previousAgentId)
        session.noteAgentSwitch(session.agentId.value)

      if (file) {
        // Explicit, because `refreshHistory` only ever scans the chat folder. Known entries are
        // kept whatever folder they are in, so this one stays.
        ChatStorage.getInstance().addHistoryEntry({
          path: file.path,
          title,
          created: dayjs().format('YYYY-MM-DD'),
        })
        // A comment records the notes it wrote to but has no entry to mirror them into; now
        // that it has one, the chat arrives carrying the work it already did — including the
        // one recap it never paid for while it was on the margin.
        session.mirrorNoteLinks()
        session.recapIfMissing()
      }

      // File ownership follows the persisted kind even if a newer action superseded its UI.
      // Completion cannot manufacture an adoption/reveal intent and steal that selection.
      chats.mutatePresentation(() => this.showPresentationNow(session, false))
      if (chats.adoptSession(session, current)) await chats.revealSidebar({ current })

      const note = session.anchor.value?.note
      if (note) dispatchCommentsChanged(note)
      return 'moved'
    } finally {
      session.moving.value = false
      releaseRoom()
    }
  }

  /**
   * What to call a comment where a chat would show its title: the history list it joins on
   * promotion, and the tab strip while it is being read in the sidebar.
   *
   * A comment has no title of its own — title generation is gated on `kind === 'chat'` — and
   * the file name is a random six characters, which tells a person browsing nothing. The
   * question that was asked does. Static because the tab strip has a session and no id.
   */
  static titleFor(session: ChatSession): string {
    return firstQuestion(session.messages.value)
  }

  /** What a comment is called on a trail — see `commentName`. */
  static nameOf(session: ChatSession): string {
    return commentName(session)
  }

  /**
   * A comment file opened in a leaf by hand.
   *
   * The sidebar can only show a chat, so this is taken as asking for one — the same move the
   * card's "open as chat" makes. Going through `expand` is what keeps a single session on the
   * file; `ChatService.openChatFile` would have built a second one on top of it.
   */
  async openFile(file: TFile): Promise<void> {
    const chats = ChatService.getInstance()
    const current = chats.contextualOpenGuard(file.path)
    const already = chats.getSessionByFile(file.path)
    if (already) {
      if (chats.adoptSession(already, current)) await chats.revealSidebar({ current })
      return
    }

    const id = file.basename
    const session = await this.load(id, file)
    if (!session || !current()) return
    await this.expand(session.commentId ?? id, current)
  }

  // ── Following the note ────────────────────────────────────────

  /**
   * Rewrites `anchor.note` in every comment that pointed at `oldPath`.
   *
   * A discussion can live in a chat folder; the storage inventory also finds those files.
   */
  async handleRename(oldPath: string, newPath: string): Promise<void> {
    // Every comment file is about to be read anyway; an id written off earlier deserves
    // another look rather than staying blank for the rest of the session.
    this.missing.clear()

    const { app } = GlobalStore.getInstance()
    const folder = app.vault.getAbstractFileByPath(this.folder())
    const files = new Set([
      ...(folder instanceof TFolder ? folder.children : []),
      ...(await ChatStorage.getInstance().discussionFiles()),
    ])
    // One file that cannot be written must not keep the comments after it on the old path: it is
    // passed over, and told of once the rest have followed.
    const failures: unknown[] = []
    const passOver = (file: TFile) => (error: unknown) => {
      console.error('[Abele] Comment did not follow a rename', file.path, error)
      failures.push(error)
    }
    for (const child of files) {
      if (!(child instanceof TFile) || child.extension !== 'abchat') continue

      // Either condition, not just the anchor: a comment can write to a note it is not
      // anchored in, and its own file is the only copy of those links until it is expanded.
      const loaded = this.sessionOnFile(child.path)
      if (loaded) {
        const anchor = loaded.anchor.value
        const anchored = anchor?.note === oldPath
        const wrote = loaded.touched.value.some((note) => note.path === oldPath)
        const proposed = loaded.followReplyProposalRename(oldPath, newPath)
        if (!anchored && !wrote && !proposed) continue
        if (anchored && anchor) loaded.anchor.value = { ...anchor, note: newPath }
        if (wrote) {
          loaded.touched.value = ChatStorage.renamedNotes(loaded.touched.value, oldPath, newPath)
        }
        // The session owns this file; letting it write keeps its log writer in step.
        await loaded.save().catch(passOver(child))
        continue
      }

      if (await deferRecovery(app, child)) continue
      if (!(await mayMention(app, child, oldPath).catch(passOver(child)))) continue
      const following = ChatStorage.getInstance().transformDiscussion(
        child,
        (content) => {
          const parsed = parseChat(content)
          const metadata = parsed.metadata
          if (!metadata) return content
          const anchored = metadata.anchor?.note === oldPath
          const wrote = metadata.touched?.some((note) => note.path === oldPath) ?? false
          const proposed = parsed.messages.some(
            (message) => message.replyProposal?.parent === oldPath
          )
          if (!anchored && !wrote && !proposed) return content
          return serializeChat({
            ...parsed,
            metadata: {
              ...metadata,
              anchor:
                anchored && metadata.anchor
                  ? { ...metadata.anchor, note: newPath }
                  : metadata.anchor,
              touched: metadata.touched
                ? ChatStorage.renamedNotes(metadata.touched, oldPath, newPath)
                : undefined,
            },
            messages: parsed.messages.map((message) =>
              message.replyProposal?.parent === oldPath
                ? { ...message, replyProposal: { ...message.replyProposal, parent: newPath } }
                : message
            ),
          })
        },
        () => {
          if (this.sessionOnFile(child.path))
            throw new UiError(uiMessage('streamBError.1fa876b018'))
        }
      )
      await following.catch(passOver(child))
    }

    dispatchCommentsChanged(newPath)
    if (failures.length) throw failures[0]
  }

  // ── Following the folder ──────────────────────────────────────

  /**
   * A `.abchat` file appeared under the comments folder — sync, a restore, or a device catching
   * up on a comment made elsewhere. Only `missing` needs correcting: an id that was never
   * written off has nothing to clear, and a session already loaded is not re-read here, only
   * on the next `touch`.
   */
  handleFileCreated(id: string): void {
    id = this.canonicalId(id)
    if (!this.missing.delete(id)) return

    const note = this.sessionFor(id)?.anchor.value?.note
    if (note) dispatchCommentsChanged(note)
  }

  /**
   * A `.abchat` file vanished from under the comments folder — sync, a restore going the other
   * way, or somebody deleting it by hand outside the plugin. The marker is not touched; forgets
   * whatever session was reading the file, so the next `touch` reads it again rather than one
   * that no longer matches what is on disk.
   */
  handleFileDeleted(deleted: string): void {
    // Older direct callers name a marker; vault notifications carry the exact path.
    const path = deleted.endsWith('.abchat') ? deleted : this.commentPath(deleted)
    const storedId = ChatStorage.getInstance().discussionIdAt(path)
    const ids = new Set(storedId ? [storedId] : [])
    ChatStorage.getInstance().invalidateDiscussion(path)
    for (const [id, session] of [...this.sessions, ...this.expanded]) {
      if (session.currentChatFile.value?.path === path) ids.add(id)
    }
    const chats = ChatService.getInstance()
    chats.mutatePresentation(() => {
      for (const id of ids) {
        const owner = this.sessions.get(id) ?? this.expanded.get(id) ?? null
        // A colliding basename is never enough to destroy an owner of another file.
        if (owner?.currentChatFile.value && owner.currentChatFile.value.path !== path) continue
        this.generations.set(id, (this.generations.get(id) ?? 0) + 1)
        const note = owner?.anchor.value?.note
        this.forgetNow(id)
        if (owner) {
          // Deletion is not a close/save: never write the deleted conversation back.
          chats.dropTab(owner.id)
          owner.destroy()
        }
        this.missing.add(id)
        if (this.open.value === id) this.open.value = null
        if (note) dispatchCommentsChanged(note)
      }
    })
  }

  // ── Removing one ──────────────────────────────────────────────

  /**
   * Deletes a comment: its id out of the marker, the marker itself when it was the last id,
   * and the file. A marker deleted by hand leaves the file behind; orphans are not collected.
   */
  async remove(id: string, options: { chatGoing?: boolean } = {}): Promise<void> {
    id = this.canonicalId(id)
    // Before the first await: a load already reading this file checks it after, and a marker
    // the person left behind must not fetch the file back.
    this.generations.set(id, (this.generations.get(id) ?? 0) + 1)
    this.missing.add(id)
    const passive = !this.sessionFor(id)
    const validated = await ChatStorage.getInstance().findDiscussion(id, passive)
    if (!validated) return

    const session = this.sessionFor(id)
    const anchor = session?.anchor.value ?? (await this.anchorOnDisk(id))
    const notePath = anchor?.note ?? null

    // Asked on this comment's own messages, and on theirs: reachable only through it, so they
    // go with it, deepest first, while it can still say which they are.
    await this.removeCommentsOn(validated.path)

    if (anchor?.cfi) {
      // In a book: the book is never written to, and its highlights note is the reader's.
    } else if (anchor?.message) {
      // On an answer in a chat: the chat's own list of its comments, unless the chat is going.
      if (!options.chatGoing) await this.dropFromChat(anchor.note, id)
    } else if (notePath) {
      const { app } = GlobalStore.getInstance()
      const note = app.vault.getAbstractFileByPath(notePath)
      if (note instanceof TFile) {
        await app.vault.process(note, (text) => removeMarkerId(text, id))
      }
    }

    // Deletion is terminal file ownership, not a cancellable close intent. A tab reselected
    // during saving must still stop writing before the conversation file is deleted.
    if (session && this.expanded.has(id)) await session.save()
    const chats = ChatService.getInstance()
    chats.mutatePresentation(() => {
      const owner = this.sessionOnFile(validated.path) ?? session
      this.forgetNow(id)
      if (owner) {
        chats.dropTab(owner.id)
        owner.destroy()
      }
      if (this.open.value === id) this.open.value = null
    })

    // Revalidate immediately before deletion too: a sync arrival may have changed ownership.
    if ((await ChatStorage.getInstance().findDiscussion(id, passive)) === validated)
      await ChatStorage.getInstance().deleteChat(validated.path, passive ? undefined : validated)
    if (notePath) dispatchCommentsChanged(notePath)
  }

  /**
   * Takes a comment off the chat it was asked in. The chat's session writes it when one has
   * it open — one writer per file — and otherwise the metadata is appended, as a rename does.
   */
  private async dropFromChat(chatPath: string, id: string): Promise<void> {
    const open = this.sessionOnFile(chatPath)
    if (open) {
      await open.removeMessageComment(id)
      return
    }

    const { app } = GlobalStore.getInstance()
    const chat = app.vault.getAbstractFileByPath(chatPath)
    if (!(chat instanceof TFile)) return
    await ChatStorage.getInstance().transformDiscussion(chat, (content) => {
      const metadata = parseChatMetadata(content)
      if (!metadata?.comments?.some((comment) => comment.id === id)) return content
      const comments = metadata.comments.filter((comment) => comment.id !== id)
      return (
        content +
        serializeMetadata(
          { ...metadata, comments: comments.length ? comments : undefined },
          metadata
        )
      )
    })
  }

  /**
   * Deletes every comment asked on a chat's answers — the chat is being deleted, and there is
   * no other way into them. Called before the chat's file goes, so its list can still be read.
   */
  async removeCommentsOn(chatPath: string): Promise<void> {
    const open = this.sessionOnFile(chatPath)
    let comments = open?.messageComments.value
    if (!comments) {
      const { app } = GlobalStore.getInstance()
      const chat = app.vault.getAbstractFileByPath(chatPath)
      if (chat instanceof TFile) requireSmallChat(chat)
      comments =
        chat instanceof TFile ? (parseChatMetadata(await app.vault.read(chat))?.comments ?? []) : []
    }
    for (const comment of comments) await this.remove(comment.id, { chatGoing: true })
  }

  /**
   * The live session writing a chat file, whoever holds it: a tab, or this service — a comment
   * nobody is reading still has a session, and writing its file behind that session's back
   * would be undone by its next save.
   */
  /** Exact live presentation lookup; this does not resolve or grant a marker identity. */
  getSessionByFile(path: string): ChatSession | null {
    return this.sessionOnFile(path)
  }

  /** Fill only an unset child scope. Read ancestors without creating additional writers. */
  async inheritNodeScope(session: ChatSession): Promise<void> {
    if (
      hasNodeScope(session) ||
      session.isMidTurn ||
      session.isExecutingTool.value ||
      session.retrying.value !== null ||
      session.moving.value
    )
      return
    const own = session.currentChatFile.value
    const anchor = session.anchor.value
    const version = session.conversationVersion.value
    if (!own || !anchor) return
    const { app } = GlobalStore.getInstance()
    const seen = new Set([own.path])
    let path = anchor.note
    for (let depth = 0; depth < 32 && !seen.has(path); depth++) {
      seen.add(path)
      const live = this.sessionOnFile(path)
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile) || file.extension !== 'abchat') return
      if (!live && deferChat(file)) return
      const metadata = live ? undefined : parseChatMetadata(await app.vault.read(file))
      if (!live && metadata?.type !== 'abele-chat') return
      const overrides = live?.overrides.value ?? metadata?.overrides
      if (overrides && Object.hasOwn(overrides, 'nodeScope')) {
        const parsed = NodeScopeEntriesSchema.safeParse(overrides.nodeScope)
        if (!parsed.success) return
        const scope = parsed.data
        if (!scope.length) return
        if (
          session.isDestroyed ||
          session.currentChatFile.value !== own ||
          session.anchor.value !== anchor ||
          session.conversationVersion.value !== version ||
          hasNodeScope(session) ||
          session.isExecutingTool.value ||
          session.retrying.value !== null ||
          session.isMidTurn ||
          session.moving.value
        )
          return
        session.overrides.value = { ...session.overrides.value, nodeScope: scope }
        await session.saveForRelease()
        const parentIdentity = live?.nodeScopeIdentity ?? metadata?.chatId
        if (parentIdentity && scope.length)
          await inheritObsidianChatNodeAccess(session, parentIdentity)
        return
      }
      const parent = live?.anchor.value ?? metadata?.anchor
      if (!parent) return
      path = parent.note
    }
  }

  private sessionOnFile(path: string): ChatSession | null {
    const tab = ChatService.getInstance().getSessionByFile(path)
    if (tab) return tab
    for (const session of [...this.sessions.values(), ...this.expanded.values()])
      if (!session.isDestroyed && session.currentChatFile.value?.path === path) return session
    return null
  }

  /** True for a path in the comment folder, which is what a comment on a comment hangs from. */
  isCommentPath(path: string): boolean {
    return path === this.commentPath(idOf(path))
  }

  /** Read through the owner when open; never create a second writer on a parent file. */
  async readReply(path: string, id: string): Promise<ChatMessage> {
    const live = this.sessionOnFile(path)
    if (live) {
      const message = live.allMessages.value.find((m) => m.id === id)
      if (message) return message
    }
    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile) || file.extension !== 'abchat')
      throw new UiError(uiMessage('streamBError.774edb1289'))
    requireSmallChat(file)
    const parsed = parseChat(await app.vault.read(file))
    const message =
      parsed.metadata?.type === 'abele-chat' && parsed.messages.find((m) => m.id === id)
    if (!message) throw new UiError(uiMessage('streamBError.d7e135b1f7'))
    return message
  }

  /** The selection offset lives in the parent, beside the comment's message id. */
  async replyCommentStart(path: string, commentId: string): Promise<number> {
    const live = this.sessionOnFile(path)
    let comments = live?.messageComments.value
    if (!comments) {
      const { app } = GlobalStore.getInstance()
      const file = app.vault.getAbstractFileByPath(path)
      if (file instanceof TFile) requireSmallChat(file)
      if (file instanceof TFile) comments = parseChatMetadata(await app.vault.read(file))?.comments
    }
    const start = comments?.find((comment) => comment.id === commentId)?.start
    if (start === undefined) throw new UiError(uiMessage('streamBError.7190d9a20e'))
    return start
  }

  /** Owner action only. The proposal tool has no path into this method. */
  async acceptReplyProposal(proposal: ReplyProposal): Promise<void> {
    const change = (message: ChatMessage): ChatMessage => {
      // Recovery after a parent write succeeded but recording the child decision failed.
      // An accepted version stays accepted even after undo; replay must never reapply it.
      if (message.revisions?.some((revision) => revision.proposal === proposal.id)) return message
      return acceptRevision(message, proposal, Date.now())
    }
    const live = this.sessionOnFile(proposal.parent)
    if (live) {
      await live.changeReply(proposal.message, change)
      return
    }
    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(proposal.parent)
    if (!(file instanceof TFile) || file.extension !== 'abchat')
      throw new UiError(uiMessage('streamBError.774edb1289'))
    const checkOwner = () => {
      // A tab opened during the read: it owns this file now. Retrying goes through that owner.
      if (this.sessionOnFile(proposal.parent))
        throw new UiError(uiMessage('streamBError.e5ad2cbf8c'))
    }
    await ChatStorage.getInstance().transformDiscussion(
      file,
      (content) => {
        const parsed = parseChat(content)
        if (parsed.metadata?.type !== 'abele-chat')
          throw new UiError(uiMessage('streamBError.774edb1289'))
        const message = parsed.messages.find((m) => m.id === proposal.message)
        if (!message) throw new UiError(uiMessage('streamBError.d7e135b1f7'))
        const after = change(message)
        const messages = parsed.messages.map((m) => (m.id === message.id ? after : m))
        return serializeChat({
          ...parsed,
          metadata: parsed.metadata,
          messages,
          internalMessages: compatibleReplyHistory(messages, parsed.internalMessages),
        })
      },
      checkOwner
    )
  }

  // ── The trail ─────────────────────────────────────────────────

  /** The way down to this comment from where it all started — see `commentTrail`. */
  trail(session: ChatSession): Promise<TrailStep[]> {
    return commentTrail(this, session)
  }

  /** The levels above a comment's conversation, as its agent is told them — see `commentLineage`. */
  lineage(anchor: CommentAnchor): Promise<string[]> {
    return commentLineage(this, anchor)
  }

  /** The anchor of a comment nobody has loaded — one metadata read, no session. */
  private async anchorOnDisk(id: string): Promise<CommentAnchor | null> {
    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(this.commentPath(id))
    if (!(file instanceof TFile)) return null
    return parseChatMetadata(await app.vault.read(file))?.anchor ?? null
  }

  // ── Teardown ──────────────────────────────────────────────────

  destroy(): void {
    // Stopped first: it must not fire on the `open.value = null` further down.
    this.openWatcher()
    this.tabWatcher()
    this.lastOnScreen = false

    for (const stop of this.watchers.values()) stop()
    this.watchers.clear()

    for (const session of this.sessions.values()) {
      // Unload is synchronous, so this cannot be awaited — starting the write is the point.
      void session.flush()
      session.destroy()
    }
    this.sessions.clear()
    // Registered expanded sessions belong to ChatService. A persisted expansion whose UI
    // was superseded can remain only in this cache, and still needs an unload/flush owner.
    const chats = ChatService.getInstance()
    for (const session of this.expanded.values()) {
      if (chats.getSession(session.id) === session || session.isDestroyed) continue
      void session.flush()
      session.destroy()
    }
    this.expanded.clear()
    this.shown.clear()
    this.loading.clear()
    this.missing.clear()
    this.generations.clear()
    this.batch.length = 0
    this.pendingNotes.clear()
    this.settling = false
    this.open.value = null
    CommentService.instance = null
  }
}

/** A comment's id, which is its file's basename. */
function idOf(path: string): string {
  return baseName(path)
}
