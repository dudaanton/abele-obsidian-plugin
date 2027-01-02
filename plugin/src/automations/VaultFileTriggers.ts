import { TFile, TFolder, Vault, type App, type TAbstractFile } from 'obsidian'
import { shallowRef } from 'vue'
import {
  FileTriggers,
  type FileChange,
  type FileTrigger,
  type QueuedFileChange,
} from './FileTriggers'
import { ChangeTracker } from '@/ai/rewind/ChangeTracker'
import { isChatLog } from '@/ai/chatText'
import { CommentService } from '@/ai/CommentService'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { scopedVaultWrites, type WriteScope } from './scopedVaultWrites'

const storageKey = 'abele-file-triggers'
const pendingKey = 'abele-file-trigger-pending'
export const fileTriggerEntries = shallowRef<FileTrigger[]>([])
let current: FileTriggers | undefined
let writes: WriteScope | undefined

export function pauseVaultFileWatches(chat: string): void {
  current?.pauseChat(chat)
}

export function pauseClosedVaultFileWatches(): void {
  const service = ChatService.getInstance()
  for (const chat of new Set(fileTriggerEntries.value.map((entry) => entry.chat))) {
    if (!service.isBackgroundChatOpen(chat)) {
      try {
        pauseVaultFileWatches(chat)
      } catch (error) {
        console.error('[Abele] Could not pause file watches', error)
      }
    }
  }
}

export function vaultFileTriggers(): FileTriggers {
  if (!current) throw new Error('Vault file triggers are unavailable')
  return current
}

export function attributeTriggerWrites(
  app: App,
  ownerId: string,
  chain: readonly string[] = []
): App {
  if (!writes) return app
  const attributed = writes.forChat(app, [...new Set([...chain, ownerId])])
  ChangeTracker.aliasApp(app, attributed)
  return attributed
}

export function identifyFileTriggerChat(chat: string, id: string): void {
  current?.identifyChat(chat, id)
}

export function resetFileTriggerRate(chat: string): void {
  current?.userMessage(chat)
}

export function startVaultFileTriggers(app: App, ready = () => true): () => void {
  const writeScope = scopedVaultWrites()
  writes = writeScope
  const saved = app.loadLocalStorage(storageKey) as FileTrigger[] | null
  fileTriggerEntries.value = Array.isArray(saved) ? saved : []
  const queued = app.loadLocalStorage(pendingKey) as QueuedFileChange[] | null
  const triggers: FileTriggers = new FileTriggers(
    fileTriggerEntries.value,
    (entries) => {
      app.saveLocalStorage(storageKey, entries)
      fileTriggerEntries.value = entries
    },
    async (chat, changes, batch) => {
      if (!ready()) return false
      if (!AbeleConfig.getInstance().ai.enabled) return
      const service = ChatService.getInstance()
      const comment = CommentService.getInstance().getSessionByFile(chat)
      if (!comment && !service.isBackgroundChatOpen(chat)) return false
      let session = service.getSessionByFile(chat) ?? comment
      if (!session && chat.endsWith('.abcomment')) {
        const file = app.vault.getAbstractFileByPath(chat)
        if (file instanceof TFile) {
          session = await CommentService.getInstance().load(file.basename, file, true)
        }
      }
      if (current === triggers && session)
        return session.wakeForFileTriggers(changes, {
          ...batch,
          current: () => (comment || service.isBackgroundChatOpen(chat) ? batch.current() : []),
        })
      return false
    },
    Array.isArray(queued) ? queued : [],
    (pending) => app.saveLocalStorage(pendingKey, pending)
  )
  current = triggers
  const isTranscript = (path: string) =>
    isChatLog(path) || path.toLowerCase().endsWith('.abcomment')
  const emit = (event: FileChange, inherited: string[] = []) => {
    if (isTranscript(event.path) || (event.oldPath && isTranscript(event.oldPath))) return
    triggers.receive(event, [
      ...inherited,
      ...writeScope.writers(event.path),
      ...(event.oldPath ? writeScope.writers(event.oldPath) : []),
    ])
  }
  const forFiles = (file: TAbstractFile, visit: (file: TFile) => void) => {
    if (!fileTriggerEntries.value.length) return
    if (file instanceof TFile) visit(file)
    else if (file instanceof TFolder) {
      Vault.recurseChildren(file, (child) => {
        if (child instanceof TFile) visit(child)
      })
    }
  }
  const { vault } = app
  const refs = [
    vault.on('create', (file) => {
      if (file instanceof TFile) emit({ kind: 'created', path: file.path })
    }),
    vault.on('modify', (file) => {
      if (file instanceof TFile) emit({ kind: 'modified', path: file.path })
    }),
    vault.on('delete', (file) => {
      const inherited = writeScope.writers(file.path)
      forFiles(file, (child) => {
        if (isTranscript(child.path)) triggers.forgetChat(child.path)
        emit({ kind: 'deleted', path: child.path }, inherited)
      })
    }),
    vault.on('rename', (file, oldPath) => {
      const inherited = [...writeScope.writers(file.path), ...writeScope.writers(oldPath)]
      forFiles(file, (child) => {
        const previous = oldPath + child.path.slice(file.path.length)
        if (isTranscript(previous)) triggers.moveChat(previous, child.path)
        emit({ kind: 'renamed', path: child.path, oldPath: previous }, inherited)
      })
    }),
  ]
  // The app closing, or a phone stopping it in the background, may come before a burst is written.
  const saveNow = () => triggers.savePendingNow()
  const saveWhenHidden = () => {
    if (document.visibilityState === 'hidden') saveNow()
  }
  window.addEventListener('pagehide', saveNow)
  document.addEventListener('visibilitychange', saveWhenHidden)
  return () => {
    window.removeEventListener('pagehide', saveNow)
    document.removeEventListener('visibilitychange', saveWhenHidden)
    current = undefined
    writes = undefined
    for (const ref of refs) vault.offref(ref)
    triggers.stop()
    fileTriggerEntries.value = []
  }
}
