import { shallowRef } from 'vue'
import type { App } from 'obsidian'
import { BackgroundTasks } from './BackgroundTasks'
import { BackgroundTaskStore } from './BackgroundTaskStore'
import { NodeService } from '@/node/NodeService'
import { collectBackgroundCommand, commandJournal } from '@/node/backgroundCommandJournal'

import { Platform, TFile } from 'obsidian'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { delegationIdentityPath } from '@/ai/delegationIdentity'
import { requireDelegationScope } from '@/ai/tools/node/delegationScope'
import { finishHttp, runBackgroundHttp } from './runBackgroundHttp'
import type { ResumableHttpRequest } from './backgroundHttpTypes'
import type { DownloadKeyRecipient } from '@/ai/tools/secretUtils'

export const backgroundCommandEntries = shallowRef<
  Awaited<ReturnType<BackgroundTasks['commands']>>
>([])

let registry: BackgroundTasks | undefined
const activeHttp = new Map<string, { controller: AbortController; resumable: boolean }>()
const httpDisplayAddresses = new Map<string, string>()

export function attachBackgroundHttp(
  id: string,
  options: ResumableHttpRequest,
  method: string,
  once?: DownloadKeyRecipient,
  displayAddress?: string
) {
  const tasks = vaultBackgroundCommands()
  if (activeHttp.has(id)) return
  const controller = new AbortController()
  const active = { controller, resumable: !!options.resume }
  activeHttp.set(id, active)
  if (displayAddress) httpDisplayAddresses.set(id, displayAddress)
  const canFinish = () => registry === tasks && controller.signal.reason !== 'suspended-replay'
  void runBackgroundHttp(tasks, id, options, method, controller.signal, canFinish, once)
    .catch(() => console.debug('[Abele] Background HTTP could not commit its final state'))
    .finally(() => {
      if (activeHttp.get(id) === active) activeHttp.delete(id)
    })
}

export function pauseBackgroundWakes(chat: string): void {
  void registry
    ?.pause(chat)
    .catch((error) => console.error('[Abele] Could not pause background wakes', error))
}

export function resumeBackgroundWakes(chat: string): void {
  void registry
    ?.resume(chat)
    .catch((error) => console.error('[Abele] Could not reset background wake pacing', error))
}

export async function resumeVaultBackgroundWakes(chat: string): Promise<void> {
  await vaultBackgroundCommands().resume(chat)
  ChatService.getInstance()
    .getAllSessions()
    .find((session) => session.delegationParentId === chat)
    ?.resumeBackgroundTaskTurns()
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
  let schedule: () => void
  const store = new BackgroundTaskStore(indexedDB, id, () => schedule())
  const tasks = new BackgroundTasks(store, Date.now, (id) => {
    activeHttp.get(id)?.controller.abort('stopped')
  })
  registry = tasks
  const document = app.workspace.containerEl.ownerDocument
  const visibility = () => {
    if (Platform.isMobileApp && document.hidden)
      for (const [taskId, { controller, resumable }] of activeHttp) {
        controller.abort(resumable ? 'suspended-replay' : 'suspended')
        if (resumable) void tasks.observeCommand(taskId, 'waiting_for_http').catch((): void => {})
      }
    schedule()
  }
  document.addEventListener('visibilitychange', visibility)
  let polling = false
  const delivering = new Set<string>()
  const poll = async () => {
    if (polling || registry !== tasks) return
    polling = true
    try {
      const commands = await tasks.commands()
      backgroundCommandEntries.value = commands.map((task) => {
        const address = httpDisplayAddresses.get(task.id)
        if (task.hidden) httpDisplayAddresses.delete(task.id)
        return address && task.command
          ? { ...task, command: { ...task.command, commandLine: address } }
          : task
      })
      if (
        commands.some(
          (task) =>
            ((task.command?.stream ||
              (task.command?.http &&
                (task.observedState !== 'http_paused' || task.command.stopRequested))) &&
              !task.terminal) ||
            (task.hasPending && !task.wakePaused)
        )
      )
        schedule()
      for (const task of commands) {
        const source = task.command
        if (source?.http && !task.terminal) {
          if (source.stopRequested) {
            const active = activeHttp.get(task.id)
            if (active) active.controller.abort('stopped')
            else await finishHttp(tasks, task.id, 0)
          } else if (!activeHttp.has(task.id)) {
            if (task.observedState === 'http_paused') continue
            const current = await tasks.checkpoint(task.id)
            if (
              registry !== tasks ||
              !current ||
              current.paused ||
              current.stopping ||
              activeHttp.has(task.id)
            )
              continue
            if (Platform.isMobileApp && document.hidden) continue
            if (source.http.resumable) attachBackgroundHttp(task.id, source.http.resumable, 'GET')
            else
              await finishHttp(tasks, task.id, 1, 'HTTP interrupted. Some output may be missing.')
          }
          continue
        }
        if (!source?.stream || task.terminal || registry !== tasks) continue
        try {
          let stopRequested = source.stopRequested
          const session = ChatService.getInstance().getSessionByFile(source.path)
          if (session?.delegationParentId === task.chat && !stopRequested) {
            try {
              requireDelegationScope(
                session,
                source.nodeIdentity,
                source.project,
                source.workspace,
                source.worktree
              )
            } catch {
              await tasks.stopCommand(task.chat, task.id)
              stopRequested = true
            }
          }
          const service = NodeService.getInstance()
          if (!service.nodes.value.some((node) => node.id === source.node)) continue
          const connection = service.connection(source.node)
          await connection.connect()
          if (registry !== tasks) return
          const receipt = await connection.manager.backgroundReceipt(task.chat, task.id)
          if (registry !== tasks) return
          if (!receipt || receipt.session_id !== source.stream) continue
          if (stopRequested) {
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
            commandJournal(connection.client),
            () => registry === tasks
          )
          if (receipt.state !== task.observedState || task.gap)
            await tasks.observeCommand(task.id, receipt.state)
        } catch (error) {
          if (registry !== tasks) return
          const gap = /journal gap|head moved backwards|resync_required|identity mismatch/i.test(
            String(error)
          )
          const state = /storage is full|QuotaExceededError/i.test(String(error))
            ? 'storage_full'
            : 'waiting_for_node'
          if (task.gap !== gap || task.observedState !== state)
            await tasks.observeCommand(task.id, state, gap)
          console.debug('[Abele] Background command awaits journal recovery', task.id, error)
        }
      }
      if (!ready() || !AbeleConfig.getInstance().ai.enabled || registry !== tasks) return
      for (const task of commands) {
        const source = task.command
        if (!source || !task.hasPending || task.wakePaused || delivering.has(task.chat)) continue
        delivering.add(task.chat)
        void (async () => {
          const service = ChatService.getInstance()
          let session = service
            .getAllSessions()
            .find((candidate) => candidate.delegationParentId === task.chat)
          if (!session) {
            const path = delegationIdentityPath(task.chat) ?? source.path
            const file = app.vault.getAbstractFileByPath(path)
            if (!(file instanceof TFile) || !service.canCreateTab) return
            await service.openChatFile(file, () => registry === tasks)
            session = service.getSessionByFile(file.path)
          }
          if (registry !== tasks || !session || session.delegationParentId !== task.chat) return
          const current = session
          await current.prepareBackgroundBranch()
          if (registry !== tasks || current.delegationParentId !== task.chat) return
          const canDeliver = (id: string) => {
            const descriptor = commands.find((command) => command.id === id)?.command
            if (!descriptor || !current.ownsBackgroundBranch(descriptor.branchAnchor)) return false
            if (descriptor.http) return current.getToolMode('fetch') !== 'off'
            if (current.getToolMode('node_command_run') === 'off') return false
            try {
              requireDelegationScope(
                current,
                descriptor.nodeIdentity,
                descriptor.project,
                descriptor.workspace,
                descriptor.worktree
              )
              return true
            } catch {
              return false
            }
          }
          const eligible = new Set(
            commands
              .filter((command) => command.chat === task.chat && canDeliver(command.id))
              .map((command) => command.id)
          )
          if (!eligible.size) return
          await tasks.deliver(
            task.chat,
            {
              admit(owner, batch) {
                const verify = () =>
                  registry === tasks &&
                  current.delegationParentId === owner &&
                  !NodeService.hasPendingManagerApproval(owner) &&
                  (batch.taskIds?.every(canDeliver) ?? false)
                return current.wakeForBackgroundTasks(owner, batch, verify)
              },
            },
            eligible
          )
        })()
          .catch((error) => console.debug('[Abele] Background wake awaits admission', error))
          .finally(() => delivering.delete(task.chat))
      }
    } finally {
      polling = false
    }
  }
  let timer: number | undefined
  schedule = () => {
    if (timer !== undefined || registry !== tasks) return
    timer = window.setTimeout(() => {
      timer = undefined
      if (polling) {
        schedule()
        return
      }
      void poll().catch((error) => console.error('[Abele] Background inbox poll failed', error))
    }, 1000)
  }
  schedule()
  const vault = app.vault
  const rename = vault.on('rename', (file, before) => {
    void tasks
      .movedChat(before, file.path)
      .catch((error) =>
        console.error('[Abele] Could not update background command chat path', error)
      )
  })
  const deletion = vault.on('delete', (file) => {
    backgroundCommandEntries.value = backgroundCommandEntries.value.filter(
      (task) => task.command?.path !== file.path && !task.command?.path.startsWith(file.path + '/')
    )
    void tasks
      .deletedChat(file.path)
      .catch((error) =>
        console.error('[Abele] Could not queue background command cancellation', error)
      )
  })
  return () => {
    document.removeEventListener('visibilitychange', visibility)
    vault.offref(rename)
    vault.offref(deletion)
    if (timer !== undefined) window.clearTimeout(timer)
    if (registry === tasks) {
      for (const { controller } of activeHttp.values()) controller.abort('unload')
      activeHttp.clear()
      httpDisplayAddresses.clear()
      registry = undefined
      backgroundCommandEntries.value = []
    }
    void store.close()
  }
}
