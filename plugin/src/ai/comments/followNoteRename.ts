import { TFile, TFolder } from 'obsidian'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { GlobalStore } from '@/stores/GlobalStore'
import { deferRecovery, mayMention } from '../chatCopy'
import { parseChat, serializeChat } from '../ChatLog'
import { ChatStorage } from '../ChatStorage'
import type { CommentService } from '../CommentService'

/**
 * Moves everything the comments remember of a note to its new path: where they are anchored,
 * the notes they wrote to, the changes they propose. Answers with what could not follow.
 */
export async function followNoteRename(
  host: Pick<CommentService, 'getSessionByFile'>,
  folderPath: string,
  oldPath: string,
  newPath: string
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
  for (const child of files) {
    if (!(child instanceof TFile) || child.extension !== 'abchat') continue

    // Either condition, not just the anchor: a comment can write to a note it is not
    // anchored in, and its own file is the only copy of those links until it is expanded.
    const loaded = host.getSessionByFile(child.path)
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
              anchored && metadata.anchor ? { ...metadata.anchor, note: newPath } : metadata.anchor,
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
        if (host.getSessionByFile(child.path))
          throw new UiError(uiMessage('streamBError.1fa876b018'))
      }
    )
    await following.catch(passOver(child))
  }

  return failures
}
