import { nanoid } from 'nanoid'
import { Notice, type TFile } from 'obsidian'
import { t } from '@/i18n'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { copyChatData } from '../chatClone'
import { serializeChat } from '../ChatLog'
import type { ChatService } from '../ChatService'
import type { ChatSession } from '../ChatSession'
import { ChatStorage } from '../ChatStorage'
import { RunStorage, type RunFile } from '../RunStorage'
import type { ChatMessage } from '../types'

/**
 * Copies a chat up to one message into a new tab: the conversation, and every delegated run it
 * points at, under identities of their own. A failure leaves neither files nor a tab behind.
 */
export async function cloneIntoTab(
  host: Pick<ChatService, 'createTab' | 'dropTab' | 'getSession' | 'saveTabs' | 'switchTab'>,
  source: ChatSession,
  messageId: string
): Promise<void> {
  // Reserve before archive reads or writes, so pending input belongs to the new tab.
  const cloneId = host.createTab()
  const clone = host.getSession(cloneId)!
  clone.preparingClone.value = true
  const version = clone.conversationVersion.value
  const isCurrent = () =>
    host.getSession(cloneId) === clone && clone.conversationVersion.value === version
  const storage = ChatStorage.getInstance()
  const runs = RunStorage.getInstance()
  const copies: RunFile[] = []
  const stillOpen = () => {
    if (host.getSession(cloneId) !== clone) throw new UiError(uiMessage('streamBError.fa96a837ce'))
    if (!isCurrent() || !clone.preparingClone.value)
      throw new UiError(uiMessage('streamBError.93215f7df9'))
  }
  let file: TFile | null = null
  try {
    if (source.historyIsPaged) await source.ensureCompleteHistory()
    stillOpen()
    const snapshot = source.cloneSnapshot(messageId)
    if (!snapshot) throw new UiError(uiMessage('streamBError.93215f7df9'))
    const copyRuns = async (messages: ChatMessage[], parentChat: string) => {
      for (const message of messages) {
        const reference = message.subAgentRun
        if (!reference) continue
        const original = await runs.load(reference.runId, { readOnly: true })
        if (!original) throw new UiError(uiMessage('streamBError.2f113794db'))
        const run = copyChatData(original)
        run.runId = nanoid()
        run.parentChat = parentChat
        run.parentToolCallId = message.toolCallId ?? message.id
        copies.push(run)
        for (const branch of run.branches) await copyRuns(branch.messages, runs.runPath(run.runId))
        message.subAgentRun = {
          ...reference,
          runId: run.runId,
          path: runs.runPath(run.runId),
          status: run.status,
        }
      }
    }
    await copyRuns(snapshot.messages, '')
    stillOpen()
    for (const run of copies)
      if (!(await runs.save(run))) throw new UiError(uiMessage('streamBError.8f777786c2'))
    file = await storage.saveChat(snapshot, {
      kind: 'rewrite',
      content: serializeChat(snapshot),
      records: 1 + snapshot.messages.length + (snapshot.internalMessages?.length ?? 0),
    })
    if (!file) throw new UiError(uiMessage('streamBError.f327a9464f'))
    stillOpen()
    for (const run of copies.filter((run) => !run.parentChat)) {
      run.parentChat = file.path
      if (!(await runs.save(run))) throw new UiError(uiMessage('streamBError.8f777786c2'))
    }
    stillOpen()
    await clone.initializeClone(file, isCurrent)
    stillOpen()
    clone.preparingClone.value = false
    clone.mirrorNoteLinks()
    host.saveTabs()
  } catch (error) {
    // Only independent copies: deleting a failed clone cannot delete source transcripts.
    if (file) await storage.deleteChat(file.path)
    await runs.deleteRuns(copies.map((run) => run.runId))
    // A tab reused by a later load belongs to that conversation now. Clean up only
    // this operation's files; never destroy or select over the replacement session.
    if (isCurrent()) {
      clone.preparingClone.value = false
      clone.destroy()
      host.dropTab(cloneId)
      if (host.getSession(source.id)) host.switchTab(source.id)
    }
    new Notice(
      t('streamB.couldNotCreateANewChat.f2a0db', {
        v0: String(error instanceof Error ? error.message : String(error)),
      })
    )
  }
}
