import dayjs from 'dayjs'
import { TFile } from 'obsidian'
import { getNoteBody } from '@/helpers/notesUtils'
import { GlobalStore } from '@/stores/GlobalStore'
import { AgentRegistry } from '../agents/AgentRegistry'
import { deferChat } from '../chatCopy'
import type { ChatSession } from '../ChatSession'
import { buildCommentContext } from '../commentContext'
import { CommentService } from '../CommentService'
import { buildMessageCommentContext } from '../messageComments'
import { nodeSectionLive } from '../toolSections'
import { DEFAULT_AI_SETTINGS } from '../types'

/** How a prompt reads a note or a chat; the service owns the vault. */
type ReadFile = (file: TFile) => Promise<string>

/** Current facts travel at the growing end of history, preserving the cacheable prefix. */
export async function turnContext(session: ChatSession, read: ReadFile): Promise<string> {
  const registry = AgentRegistry.getInstance()
  const agent = session.agent.value ?? registry.defaultAgent()
  const anchored = (
    await withCommentContext(session, agent ? registry.memoryPrompt(agent) : '', read)
  ).trim()
  const nodes = nodeSectionLive(
    session.effectiveNodeScope,
    session.overrides.value.nodeTarget,
    session.permissionMode.value
  )
  const context = [anchored, nodes].filter(Boolean).join('\n\n')
  return context
    ? `Current context snapshot (supersedes earlier context snapshots):\n\n${context}`
    : ''
}

/**
 * A comment is told where it sits, after whatever prompt it runs on.
 *
 * Rebuilt on every turn from the note as it is now: a comment that answered about a passage
 * the person has since rewritten is worse than no comment at all.
 */
async function withCommentContext(
  session: ChatSession,
  prompt: string,
  read: ReadFile
): Promise<string> {
  if (session.kind !== 'comment') return prompt
  const anchor = session.anchor.value
  if (!anchor) return prompt

  if (anchor.message) {
    // On an answer in a chat: the chat as it is now, filtered to what was said in it.
    const { app } = GlobalStore.getInstance()
    const chat = app.vault.getAbstractFileByPath(anchor.note)
    const content = chat instanceof TFile && !deferChat(chat) ? await read(chat) : null
    // A comment on a comment is also told the levels above, by their quotes alone.
    const lineage = await CommentService.getInstance().lineage(anchor)
    return `${prompt}\n\n${buildMessageCommentContext(anchor, content, lineage)}`
  }

  if (anchor.cfi) {
    // In a book: the words and the text around them, read out of the book every turn.
    const { bookDiscussionContext } = await import('@/reader/bookDiscussions')
    return `${prompt}\n\n${await bookDiscussionContext(anchor)}`
  }

  const noteText = await readCommentNote(anchor.note, read)
  return `${prompt}\n\n${buildCommentContext(anchor, noteText, session.commentId ?? undefined)}`
}

/** The note's body, frontmatter dropped. Empty when it has been deleted under the comment. */
async function readCommentNote(path: string, read: ReadFile): Promise<string> {
  const { app } = GlobalStore.getInstance()
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return ''
  return getNoteBody(await read(file))
}

export async function systemPrompt(session: ChatSession, read: ReadFile): Promise<string> {
  const date = dayjs().format('YYYY-MM-DD')

  // The session's own agent — not the default one. Resolved on every call rather than
  // cached, so editing the agent in settings reaches a chat already in progress.
  const registry = AgentRegistry.getInstance()
  const agent = session.agent.value ?? registry.defaultAgent()

  // Per-chat override: note path
  if (session.customSystemPromptNotePath.value) {
    const body = await readNoteBody(session.customSystemPromptNotePath.value, read)
    if (body) return body.replace(/\{\{date\}\}/g, date)
  }

  // Per-chat override: inline text
  if (session.customSystemPrompt.value) {
    return session.customSystemPrompt.value.replace(/\{\{date\}\}/g, date)
  }

  if (agent) {
    const composed = await registry.buildSystemPrompt(agent, false)
    if (composed) return composed
  }

  // No agent configured at all — migration should have prevented this, but a settings file
  // edited by hand can still reach here, and a mute assistant is worse than a generic one.
  return DEFAULT_AI_SETTINGS.prompts.system.replace(/\{\{date\}\}/g, date)
}

async function readNoteBody(path: string, read: ReadFile): Promise<string | null> {
  const { app } = GlobalStore.getInstance()
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return null
  const content = await read(file)
  return getNoteBody(content).trim() || null
}
