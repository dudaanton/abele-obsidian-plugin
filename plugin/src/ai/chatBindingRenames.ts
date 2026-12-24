import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { ChatService } from './ChatService'
import { CommentService } from './CommentService'
import { GlobalStore } from '@/stores/GlobalStore'
import { ChatSelectionBindings } from './chatBindings'
import { renameBoundMessage } from './chatBindingEdits'
import { replyMarkdownText } from './replyMarkdown'
import { deferRecovery, readChatWithCards, rewriteChat } from './chatCopy'
import { serializeChat } from './ChatLog'
import { leftPaths, type PathRename } from './noteRenames'
import type { ChatSession } from './ChatSession'
import type { ChatMessage } from './types'
import type { App, TFile } from 'obsidian'

let renaming: Promise<void> = Promise.resolve()

export function followChatBindingRename(oldPath: string, newPath: string): Promise<void> {
  return followChatBindingRenames([[oldPath, newPath]])
}

/**
 * Run after existing note/comment rename maintenance. Open sessions keep one writer.
 *
 * Every chat is read once, however many notes moved together, and parsed only when it holds a
 * card one of them moved. A chat that fails is told of once the rest have followed.
 */
export function followChatBindingRenames(
  renames: readonly PathRename[],
  stopped: () => boolean = () => false
): Promise<void> {
  const work = renaming.then(async () => {
    const { app } = GlobalStore.getInstance()
    const left = leftPaths(renames)
    const failures: unknown[] = []
    const failed = (path: string, error: unknown) => {
      console.error('[Abele] Chat cards did not follow a rename', path, error)
      failures.push(error)
    }
    for (const file of app.vault.getFiles().filter((f) => f.extension === 'abchat')) {
      if (stopped()) break
      try {
        await followInChat(app, file, renames, left, (error) => failed(file.path, error))
      } catch (error) {
        failed(file.path, error)
      }
    }
    if (failures.length) throw failures[0]
  })
  renaming = work.catch(() => {})
  return work
}

function owner(path: string): ChatSession | undefined {
  return (
    ChatService.getInstance().getSessionByFile(path) ??
    [...CommentService.getInstance().sessions.values()].find(
      (s) => s.currentChatFile.value?.path === path
    )
  )
}

/** The renames a chat's cards went through, in order: a card moved twice follows both. */
function concerning(
  renames: readonly PathRename[],
  messages: readonly ChatMessage[],
  recovery: readonly { targetPath: string }[]
): PathRename[] {
  const targets = new Set(recovery.map((entry) => entry.targetPath))
  for (const message of messages)
    for (const operation of message.decorationOperations ?? []) targets.add(operation.targetPath)
  return renames.filter(([from, to]) => targets.has(from) && targets.add(to))
}

async function followInChat(
  app: App,
  file: TFile,
  renames: readonly PathRename[],
  left: ReadonlySet<string>,
  failed: (error: unknown) => void
): Promise<void> {
  const session = owner(file.path)
  if (session) {
    const state = session.bindingState()
    for (const [from, to] of concerning(renames, state.messages, state.recovery)) {
      await new ChatSelectionBindings(session).rename(from, to).catch(failed)
    }
    return
  }
  if (await deferRecovery(app, file)) return
  const snapshot = await readChatWithCards(app, file, left)
  if (!snapshot) return
  const { content: prior, parsed: loaded } = snapshot
  const metadata = loaded.metadata
  if (!metadata) return
  let messages = loaded.messages
  let recovery = metadata.bindingRecovery
  let followed = false
  for (const [from, to] of concerning(renames, messages, recovery ?? [])) {
    try {
      const moved = await Promise.all(
        messages.map((m) => renameBoundMessage(m, from, to, replyMarkdownText))
      )
      recovery = recovery?.map((entry) =>
        entry.targetPath === from
          ? {
              ...entry,
              targetPath: to,
              operation:
                moved
                  .flatMap((m) => m.decorationOperations ?? [])
                  .find((op) => op.id === (entry.id ?? entry.operation?.id)) ?? entry.operation,
            }
          : entry
      )
      messages = moved
      followed = true
    } catch (error) {
      // One card that cannot follow leaves the others in the chat to.
      failed(error)
    }
  }
  if (!followed) return
  await rewriteChat(
    app,
    file,
    serializeChat({
      metadata: { ...metadata, bindingRecovery: recovery },
      messages,
      internalMessages: loaded.internalMessages,
    }),
    (current) => {
      if (current !== prior || owner(file.path))
        throw new UiError(uiMessage('streamBError.c6b341f583'))
    }
  )
}
