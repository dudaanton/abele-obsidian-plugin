import { shallowRef } from 'vue'
import type { App } from 'obsidian'
import { BackgroundTasks } from './BackgroundTasks'
import { BackgroundTaskStore } from './BackgroundTaskStore'
import { NodeService } from '@/node/NodeService'
import { collectBackgroundCommand, commandJournal } from '@/node/backgroundCommandJournal'

import { TFile } from 'obsidian'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { requireDelegationScope } from '@/ai/tools/node/delegationScope'

export const backgroundCommandEntries = shallowRef<
  Awaited<ReturnType<BackgroundTasks['commands']>>
>([])

let registry: BackgroundTasks | undefined

export function resumeBackgroundWakes(chat: string): void {
  void registry
    ?.resume(chat)
    .catch((error) => console.error('[Abele] Could not reset background wake pacing', error))
}

export function vaultBackgroundCommands(): BackgroundTasks {
  if (!registry) throw new Error('Background commands are unavailable')
  return registry
}

export function startVaultBackgroundCommands(app: App, ready = () => true): () => void {
  const key = 'abele-background-inbox-id'
  let id = app.loadLocalStorage(key) as string | null
  if (!id) {
    id = crypto.randomUUID()
    app.saveLocalStorage(key, id)
  }
  const store = new BackgroundTaskStore(indexedDB, id)
  const tasks = new BackgroundTasks(store)
  registry = tasks
  let polling = false
  const delivering = new Set<string>()
  const poll = async () => {
    if (polling || registry !== tasks) return
    polling = true
    try {
      const commands = await tasks.commands()
      backgroundCommandEntries.value = commands
      for (const task of commands) {
        const source = task.command
        if (!source || task.terminal || registry !== tasks) continue
        try {
          const service = NodeService.getInstance()
          if (!service.nodes.value.some((node) => node.id === source.node)) continue
          const connection = service.connection(source.node)
          await connection.connect()
          const receipt = await connection.manager.backgroundReceipt(task.chat, task.id)
          if (!receipt || receipt.session_id !== source.stream) continue
          if (source.stopRequested) {
            await connection.manager.mutate(
              task.chat,
              'command.v1.cancel',
              { session_id: receipt.session_id, run_id: receipt.run_id },
              `background-stop-${receipt.run_id}`
            )
          }
          await collectBackgroundCommand(
            tasks,
            task.id,
            {
              node: source.nodeIdentity,
              stream: source.stream,
              run: receipt.run_id,
            },
            commandJournal(connection.client)
          )
          if (receipt.state !== task.observedState || task.gap)
            await tasks.observeCommand(task.id, receipt.state)
        } catch (error) {
          const gap = /journal gap|head moved backwards|resync_required|identity mismatch/i.test(
            String(error)
          )
          if (task.gap !== gap || task.observedState !== 'waiting_for_node')
            await tasks.observeCommand(task.id, 'waiting_for_node', gap)
          console.debug('[Abele] Background command awaits journal recovery', task.id, error)
        }
      }
      if (!ready() || !AbeleConfig.getInstance().ai.enabled || registry !== tasks) return
      for (const task of commands) {
        const source = task.command
        if (!source || delivering.has(task.chat)) continue
        delivering.add(task.chat)
        void tasks
          .deliver(task.chat, {
            async admit(owner, batch) {
              if (registry !== tasks) return false
              const service = ChatService.getInstance()
              let session = service.getSessionByFile(source.path)
              if (!session) {
                const file = app.vault.getAbstractFileByPath(source.path)
                if (!(file instanceof TFile) || !service.canCreateTab) return false
                await service.openChatFile(file, () => registry === tasks)
                session = service.getSessionByFile(source.path)
              }
              if (registry !== tasks || !session || session.delegationParentId !== owner)
                return false
              if (session.getToolMode('node_command_run') === 'off') return false
              for (const command of commands) {
                if (
                  command.chat !== owner ||
                  !command.command ||
                  (batch.taskIds && !batch.taskIds.includes(command.id))
                )
                  continue
                const descriptor = command.command
                if (!session.ownsBackgroundBranch(descriptor.branchAnchor)) return false
                requireDelegationScope(
                  session,
                  descriptor.nodeIdentity,
                  descriptor.project,
                  descriptor.workspace,
                  descriptor.worktree
                )
              }
              return session.wakeForBackgroundTasks(owner, batch)
            },
          })
          .catch((error) => console.debug('[Abele] Background wake awaits admission', error))
          .finally(() => delivering.delete(task.chat))
      }
    } finally {
      polling = false
    }
  }
  const timer = window.setInterval(() => {
    void poll().catch((error) => console.error('[Abele] Background inbox poll failed', error))
  }, 1000)
  const vault = app.vault
  const rename = vault.on('rename', (file, before) => {
    void tasks
      .movedChat(before, file.path)
      .catch((error) =>
        console.error('[Abele] Could not update background command chat path', error)
      )
  })
  const deletion = vault.on('delete', (file) => {
    void tasks
      .deletedChat(file.path)
      .catch((error) =>
        console.error('[Abele] Could not queue background command cancellation', error)
      )
  })
  return () => {
    vault.offref(rename)
    vault.offref(deletion)
    window.clearInterval(timer)
    if (registry === tasks) {
      registry = undefined
      backgroundCommandEntries.value = []
    }
    void store.close()
  }
}
