import { deferChat } from './chatReadPolicy'
import { needsDesktop } from './phoneChatPages'
import type { ChatSession } from './ChatSession'
import { GlobalStore } from '@/stores/GlobalStore'
import { readChatSnapshot } from './chatCopy'

/** Owner UI only. File tools always project a chat through chatForAgent instead. */
export async function copyFullChatLog(
  session: ChatSession,
  clipboard: Pick<Clipboard, 'writeText'> = navigator.clipboard
): Promise<void> {
  const file = session.currentChatFile.value
  if (!file) throw new Error('No saved chat to export')
  if (deferChat(file)) {
    if (session.historyIsPaged) await session.ensureCompleteHistory()
    needsDesktop()
  }
  await session.saveForRelease()
  if (session.currentChatFile.value !== file) throw new Error('Chat changed while saving')
  if (deferChat(file)) needsDesktop()
  const { content } = await readChatSnapshot(GlobalStore.getInstance().app, file)
  await clipboard.writeText(content)
}
