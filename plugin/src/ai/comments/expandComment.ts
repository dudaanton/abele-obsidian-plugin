import dayjs from 'dayjs'
import { Notice } from 'obsidian'
import { dispatchCommentsChanged } from '@/editor/CommentPlugin'
import { AgentRegistry } from '../agents/AgentRegistry'
import { ChatService } from '../ChatService'
import type { ChatSession } from '../ChatSession'
import { ChatStorage } from '../ChatStorage'
import { firstQuestion } from '../chatText'
import type { CommentService } from '../CommentService'

/**
 * What became of a comment somebody asked to open as a chat.
 *
 * `busy` is a turn it may not be taken out of, or a move already running; `no-room` is a tab
 * bar that is full, which is said out loud where it is found. The two read differently to a
 * person and neither of them is the other.
 */
export type CommentMoveResult = 'moved' | 'busy' | 'no-room'

/**
 * Makes a chat of a live comment: the file first, then the history, the tab and the marker. A
 * write that failed puts the comment back as it was, unless the file already says "chat".
 */
export async function expandComment(
  host: Pick<CommentService, 'showPresentationNow'>,
  session: ChatSession,
  id: string,
  presentationCurrent?: () => boolean
): Promise<CommentMoveResult> {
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
  const title = session.chatTitle.value || firstQuestion(session.messages.value) || id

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
    if (file) session.persistence.setTitle(title)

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
        session.persistence.setTitle(previousTitle)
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
          session.persistence.setTitle(previousTitle)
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
    chats.mutatePresentation(() => host.showPresentationNow(session, false))
    if (chats.adoptSession(session, current)) await chats.revealSidebar({ current })

    const note = session.anchor.value?.note
    if (note) dispatchCommentsChanged(note)
    return 'moved'
  } finally {
    session.moving.value = false
    releaseRoom()
  }
}
