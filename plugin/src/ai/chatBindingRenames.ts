import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { ChatService } from './ChatService'
import { CommentService } from './CommentService'
import { GlobalStore } from '@/stores/GlobalStore'
import { ChatSelectionBindings } from './chatBindings'
import { renameBoundMessage } from './chatBindingEdits'
import { replyMarkdownText } from './replyMarkdown'
import { deferRecovery, readChatSnapshot, rewriteChat } from './chatCopy'
import { serializeChat } from './ChatLog'
import type { TFile } from 'obsidian'

let renaming: Promise<void> = Promise.resolve()
/** Run after existing note/comment rename maintenance. Open sessions keep one writer. */
export function followChatBindingRename(oldPath: string, newPath: string): Promise<void> {
  const work = renaming.then(async () => {
    const { app } = GlobalStore.getInstance()
    const owner = (path: string) =>
      ChatService.getInstance().getSessionByFile(path) ??
      [...CommentService.getInstance().sessions.values()].find(
        (s) => s.currentChatFile.value?.path === path
      )
    const follow = async (file: TFile): Promise<void> => {
      const session = owner(file.path)
      if (session) {
        await new ChatSelectionBindings(session).rename(oldPath, newPath)
        return
      }
      if (await deferRecovery(app, file)) return
      const { content: prior, parsed: loaded } = await readChatSnapshot(app, file)
      if (
        !loaded.metadata ||
        (!loaded.messages.some((m) =>
          m.decorationOperations?.some((op) => op.targetPath === oldPath)
        ) &&
          !loaded.metadata.bindingRecovery?.some((e) => e.targetPath === oldPath))
      )
        return
      const messages = await Promise.all(
        loaded.messages.map((m) => renameBoundMessage(m, oldPath, newPath, replyMarkdownText))
      )
      const recovery = loaded.metadata.bindingRecovery?.map((entry) =>
        entry.targetPath === oldPath
          ? {
              ...entry,
              targetPath: newPath,
              operation:
                messages
                  .flatMap((m) => m.decorationOperations ?? [])
                  .find((op) => op.id === (entry.id ?? entry.operation?.id)) ?? entry.operation,
            }
          : entry
      )
      await rewriteChat(
        app,
        file,
        serializeChat({
          metadata: { ...loaded.metadata!, bindingRecovery: recovery },
          messages,
          internalMessages: loaded.internalMessages,
        }),
        (current) => {
          if (current !== prior || owner(file.path))
            throw new UiError(uiMessage('streamBError.c6b341f583'))
        }
      )
    }
    // One chat that cannot follow leaves the others to, and is told of once they have.
    const failures: unknown[] = []
    for (const file of app.vault.getFiles().filter((f) => f.extension === 'abchat')) {
      try {
        await follow(file)
      } catch (error) {
        console.error('[Abele] Chat cards did not follow a rename', file.path, error)
        failures.push(error)
      }
    }
    if (failures.length) throw failures[0]
  })
  renaming = work.catch(() => {})
  return work
}
