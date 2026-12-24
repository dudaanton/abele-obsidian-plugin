import { TFile, TFolder } from 'obsidian'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { GlobalStore } from '@/stores/GlobalStore'
import { deferRecovery, mayMention } from '../chatCopy'
import { parseChat, serializeChat } from '../ChatLog'
import { ChatStorage } from '../ChatStorage'
import { leftPaths, movedPath, type PathRename } from '../noteRenames'
import type { CommentService } from '../CommentService'

/**
 * Moves everything the comments remember of these notes to their new paths: where they are
 * anchored, the notes they wrote to, the changes they propose. Every file is read once, however
 * many notes moved together. Answers with what could not follow.
 */
export async function followNoteRenames(
  host: Pick<CommentService, 'getSessionByFile'>,
  folderPath: string,
  renames: readonly PathRename[]
): Promise<unknown[]> {
  const { app } = GlobalStore.getInstance()
  const folder = app.vault.getAbstractFileByPath(folderPath)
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
  const left = leftPaths(renames)
  for (const child of files) {
    if (!(child instanceof TFile) || child.extension !== 'abchat') continue

    // Either condition, not just the anchor: a comment can write to a note it is not
    // anchored in, and its own file is the only copy of those links until it is expanded.
    const loaded = host.getSessionByFile(child.path)
    if (loaded) {
      const anchor = loaded.anchor.value
      const anchored = !!anchor && left.has(anchor.note)
      const wrote = loaded.touched.value.some((note) => left.has(note.path))
      const proposed = loaded.followReplyProposalRenames(renames)
      if (!anchored && !wrote && !proposed) continue
      if (anchored) loaded.anchor.value = { ...anchor, note: movedPath(anchor.note, renames) }
      if (wrote) {
        loaded.touched.value = ChatStorage.renamedNotes(loaded.touched.value, renames)
      }
      // The session owns this file; letting it write keeps its log writer in step.
      await loaded.save().catch(passOver(child))
      continue
    }

    if (await deferRecovery(app, child)) continue
    if (!(await mayMention(app, child, left).catch(passOver(child)))) continue
    const following = ChatStorage.getInstance().transformDiscussion(
      child,
      (content) => {
        const parsed = parseChat(content)
        const metadata = parsed.metadata
        if (!metadata) return content
        const anchored = !!metadata.anchor && left.has(metadata.anchor.note)
        const wrote = metadata.touched?.some((note) => left.has(note.path)) ?? false
        const proposed = parsed.messages.some(
          ({ replyProposal }) => !!replyProposal && left.has(replyProposal.parent)
        )
        if (!anchored && !wrote && !proposed) return content
        return serializeChat({
          ...parsed,
          metadata: {
            ...metadata,
            anchor:
              anchored && metadata.anchor
                ? { ...metadata.anchor, note: movedPath(metadata.anchor.note, renames) }
                : metadata.anchor,
            touched: metadata.touched
              ? ChatStorage.renamedNotes(metadata.touched, renames)
              : undefined,
          },
          messages: parsed.messages.map((message) =>
            message.replyProposal && left.has(message.replyProposal.parent)
              ? {
                  ...message,
                  replyProposal: {
                    ...message.replyProposal,
                    parent: movedPath(message.replyProposal.parent, renames),
                  },
                }
              : message
          ),
        })
      },
      () => {
        if (host.getSessionByFile(child.path))
          throw new UiError(uiMessage('streamBError.1fa876b018'))
      }
    )
    await following.catch(passOver(child))
  }

  return failures
}
