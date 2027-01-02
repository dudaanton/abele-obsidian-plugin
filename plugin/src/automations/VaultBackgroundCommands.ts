import { fileTriggerEntries, pauseVaultFileWatches } from './VaultFileTriggers'
import type { ChatSession } from '@/ai/ChatSession'
import { ScriptService } from '@/scripting/ScriptService'
import { GlobalStore } from '@/stores/GlobalStore'
import { listenerSwitchedOff } from './listenerPermission'
import { runListener, type ListenerCall } from './runListener'
import { pageOpenChat } from '@/ai/chatReadPolicy'
import { deferRecovery } from '@/ai/chatCopy'
import { viewDocument, viewWindow } from '@/helpers/viewDocument'
import { shallowRef } from 'vue'
import type { App } from 'obsidian'
import { BackgroundTasks } from './BackgroundTasks'
import { BackgroundTaskStore } from './BackgroundTaskStore'
import { NodeService } from '@/node/NodeService'
import { collectBackgroundCommand, commandJournal } from '@/node/backgroundCommandJournal'

import { Platform, TFile } from 'obsidian'
import { CommentService } from '@/ai/CommentService'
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
const activeScripts = new Map<string, AbortController>()

const activeListeners = new Map<string, { chat: string; current: () => boolean }>()

export function hasRunningListener(chat?: string) {
  return !!chat && [...activeListeners.values()].some((owner) => owner.chat === chat)
}

export function launchListener(
  session: ChatSession,
  app: App,
  id: string,
  chat: string,
  path: string,
  revision: string,
  interactive: boolean,
  current: () => boolean
) {
  const tasks = vaultBackgroundCommands()
  const toolContext = {
    scope: session.scopeResolver,
    app,
    agentId: session.agentId?.value,
    interactive: false,
  }
  attachListener(id, chat, interactive, current, async (listener, signal) => {
    const value = await ScriptService.getInstance().execute(
      path,
      {},
      {
        signal,
        toolContext,
        background: {
          id: crypto.randomUUID(),
          revision,
          listener,
          log: () => {},
          stop: () => {
            void tasks.stopCommand(chat, id).catch(() => {})
          },
        },
      }
    )
    return value ? (JSON.parse(value) as unknown) : undefined
  })
}

const starting = new Set<string>()
export async function restartListener(id: string, interactive = true) {
  const tasks = vaultBackgroundCommands()
  if (starting.has(id) || activeScripts.has(id)) return
  starting.add(id)
  try {
    const task = (await tasks.commands()).find((t) => t.id === id)
    const source = task?.command
    const definition = task?.listener
    if (!task || !definition || !source?.scriptTool || (!interactive && source.stopRequested))
      return
    const app = GlobalStore.getInstance().app
    const file = app.vault.getAbstractFileByPath(source.path)
    if (!(file instanceof TFile) || (!pageOpenChat(file) && (await deferRecovery(app, file))))
      throw new Error('Missing chat')
    const service = ChatService.getInstance()
    if (!service.isBackgroundChatOpen(file.path)) return
    const session = file.path.endsWith('.abcomment')
      ? await CommentService.getInstance().load(file.basename, file, true)
      : await service.loadListenerChat(file)
    if (!session || session.delegationParentId !== task.chat)
      throw new Error('Listener owner changed')
    await session.prepareBackgroundBranch()
    const branch = session.branchSelectionVersion
    const tool = source.scriptTool
    const current = () =>
      !session.isDestroyed &&
      session.delegationParentId === task.chat &&
      branch === session.branchSelectionVersion &&
      session.ownsBackgroundBranch(source.branchAnchor) &&
      !listenerSwitchedOff(session, tool)
    if (!current()) {
      await tasks.setListener(id, { state: 'listener_branch', paused: true, autoStart: false })
      return
    }
    const scripts = ScriptService.getInstance()
    if (!scripts.get(definition.script)) await scripts.refreshForReview()
    if (
      !scripts
        .getEnabledToolScripts()
        .some((s) => s.path === definition.script && s.hash === definition.revision)
    )
      throw new Error('Listener script unavailable')
    if (registry !== tasks || !current()) return
    const latest = (await tasks.commands()).find((t) => t.id === id)
    if (
      !latest?.listener ||
      !service.isBackgroundChatOpen(file.path) ||
      (!interactive && latest.command?.stopRequested)
    )
      return
    await tasks.setListener(id, { state: 'listener_starting', paused: false })
    if (interactive) await resumeVaultBackgroundWakes(task.chat, id)
    if (registry === tasks && current() && service.isBackgroundChatOpen(file.path))
      launchListener(
        session,
        app,
        id,
        task.chat,
        definition.script,
        definition.revision,
        interactive,
        current
      )
  } catch (error) {
    if (registry === tasks) await tasks.observeCommand(id, 'listener_attention')
    console.debug('[Abele] Listener could not resume', error)
  } finally {
    starting.delete(id)
  }
}

function attachListener(
  id: string,
  chat: string,
  interactive: boolean,
  current: () => boolean,
  execute: (call: ListenerCall, signal: AbortSignal) => Promise<unknown>
) {
  const tasks = vaultBackgroundCommands()
  if (activeScripts.has(id) && !activeScripts.get(id)?.signal.aborted) return
  const controller = new AbortController()
  activeScripts.set(id, controller)
  activeListeners.set(id, { chat, current })
  void runListener(tasks, id, controller.signal, interactive, (call) => {
    if (!current()) throw new Error('Listener owner changed')
    return execute(call, controller.signal)
  })
    .catch((error) => console.debug('[Abele] Listener storage unavailable', error))
    .finally(() => {
      if (activeScripts.get(id) === controller) {
        activeScripts.delete(id)
        activeListeners.delete(id)
      }
    })
}

export function attachBackgroundScript(
  chat: string,
  id: string,
  execute: (signal: AbortSignal, log: (text: string) => void, stop: () => void) => Promise<string>
): void {
  const tasks = vaultBackgroundCommands()
  const controller = new AbortController()
  activeScripts.set(id, controller)
  let queued = 0
  let writes = Promise.resolve()
  let lost = false
  let writeFailed = false
  let printed = false
  const log = (text: string) => {
    if (controller.signal.aborted || registry !== tasks || lost) return
    if (queued >= 256 || new TextEncoder().encode(text).byteLength > 65536) {
      lost = true
      controller.abort('overflow')
      return
    }
    queued++
    writes = writes
      .then(async () => {
        if (registry !== tasks || writeFailed) return
        const current = await tasks.checkpoint(id)
        if (current && !current.stopping) {
          if (!printed) {
            printed = true
            await tasks.observeCommand(id, 'running')
          }
          await tasks.ingest(id, current.cursor, current.cursor + 1, [{ kind: 'stdout', text }])
          if ((await tasks.checkpoint(id))?.outputGap) {
            lost = true
            controller.abort('overflow')
          }
        }
      })
      .catch(() => {
        writeFailed = true
        lost = true
        controller.abort('output-write-failed')
      })
      .finally(() => {
        queued--
      })
  }
  void (async () => {
    let failed = false
    try {
      await tasks.observeCommand(id, 'waiting_for_script')
      const output = await execute(controller.signal, log, () => {
        void tasks.stopCommand(chat, id).catch((): void => {})
      })
      if (output) log(output)
    } catch {
      failed = !controller.signal.aborted
    }
    await writes
    controller.abort('finished')
    if (registry !== tasks) return
    if (lost || failed)
      await tasks.observeCommand(id, lost && !writeFailed ? 'storage_full' : 'script_failed')
    await finishHttp(
      tasks,
      id,
      lost || failed ? 1 : 0,
      lost ? 'Some output may be missing.' : undefined
    )
  })()
    .catch(() => console.debug('[Abele] Background script could not commit its final state'))
    .finally(() => activeScripts.delete(id))
}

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

export function hasActiveChatBackground(
  chat: string | undefined,
  path: string | undefined
): boolean {
  return (
    hasRunningListener(chat) ||
    backgroundCommandEntries.value.some(
      (task) =>
        task.chat === chat &&
        !task.hidden &&
        !task.terminal &&
        !task.wakePaused &&
        !task.command?.stopRequested &&
        task.observedState !== 'http_paused'
    ) ||
    fileTriggerEntries.value.some((entry) => entry.chat === path && !entry.paused)
  )
}

export async function pauseChatBackground(chat: string | undefined, path: string): Promise<void> {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => pauseVaultFileWatches(path)),
    (chat ? registry?.pauseChat(chat) : undefined)?.then((polls) => {
      for (const id of polls) activeHttp.get(id)?.controller.abort('suspended-replay')
    }),
  ])
  for (const [id, owner] of activeListeners) {
    if (owner.chat !== chat) continue
    activeScripts.get(id)?.abort('stopped')
    activeListeners.delete(id)
  }
  for (const result of results)
    if (result.status === 'rejected')
      console.error('[Abele] Could not pause chat background activity', result.reason)
}

export function pauseBackgroundWakes(chat: string): void {
  void registry
    ?.pause(chat)
    .catch((error) => console.error('[Abele] Could not pause background wakes', error))
}

export function resumeBackgroundWakes(chat: string): void {
  void registry
    ?.resume(chat, false)
    .catch((error) => console.error('[Abele] Could not reset background wake pacing', error))
}

export async function resumeVaultBackgroundWakes(chat: string, taskId?: string): Promise<void> {
  await vaultBackgroundCommands().resume(chat, true, taskId)
  ChatService.getInstance()
    .getAllSessions()
    .find((session) => session.delegationParentId === chat)
    ?.resumeBackgroundTaskTurns()
}

export function vaultBackgroundCommands(): BackgroundTasks {
  if (!registry) throw new Error('Background commands are unavailable')
  return registry
}

export function startVaultBackgroundCommands(
  app: App,
  ready = () => true,
  savedOpen?: ReadonlySet<string> | null
): () => void {
  const key = 'abele-background-inbox-id'
  let id = app.loadLocalStorage(key) as string | null
  if (!id) {
    id = crypto.randomUUID()
    app.saveLocalStorage(key, id)
  }
  const document = viewDocument(app.workspace.containerEl)
  const ownerWindow = viewWindow(app.workspace.containerEl)
  let schedule: () => void
  let publishTimer: number | undefined
  const store = new BackgroundTaskStore(indexedDB, id, () => {
    schedule()
    if (publishTimer !== undefined) return
    publishTimer = ownerWindow.setTimeout(() => {
      publishTimer = undefined
      void tasks
        .commands()
        .then(publish)
        .catch((): void => {})
    }, 100)
  })
  const tasks = new BackgroundTasks(store, Date.now, (id) => {
    activeHttp.get(id)?.controller.abort('stopped')
    activeScripts.get(id)?.abort('stopped')
    activeListeners.delete(id)
  })
  registry = tasks
  const publish = (commands: typeof backgroundCommandEntries.value) => {
    if (registry !== tasks) return
    backgroundCommandEntries.value = commands.map((task) => {
      const address = httpDisplayAddresses.get(task.id)
      if (task.hidden || !task.command?.path) httpDisplayAddresses.delete(task.id)
      return address && task.command
        ? { ...task, command: { ...task.command, commandLine: address } }
        : task
    })
  }
  // Capture only pre-existing registrations. A new interactive setup must finish
  // registration and script approval before any supervisor can run it.
  const cold = new Set<string>()
  const restoredClosed = new Map<string, string>()
  const initialize = store
    .update((state) => {
      const legacyClosed = new Set(
        [...(state.rates ?? [])].filter(([, rate]) => rate.closed).map(([chat]) => chat)
      )
      const pending = new Set(state.inbox.filter((row) => row.pending).map((row) => row.task))
      for (const chat of legacyClosed) state.rates?.delete(chat)
      for (const [id, task] of state.tasks) {
        if (
          legacyClosed.has(task.chat) &&
          !task.command?.path.endsWith('.abcomment') &&
          (!task.terminal || pending.has(id))
        )
          task.closedPaused = true
        const path = task.command?.path
        if (savedOpen && path && !savedOpen.has(path) && !path.endsWith('.abcomment'))
          restoredClosed.set(task.chat, path)
        if (!task.listener || !task.command) continue
        task.command.stopRequested = !task.listener.autoStart
        task.observedState = task.listener.autoStart ? 'listener_starting' : 'paused'
        if (task.listener.autoStart) cold.add(id)
      }
    })
    .catch((error) => console.error('[Abele] Listener startup failed', error))
  const suspended = new Set<string>()
  const visibility = () => {
    if (Platform.isMobileApp && document.hidden) {
      for (const id of activeListeners.keys()) {
        suspended.add(id)
        activeScripts.get(id)?.abort('suspended')
        activeListeners.delete(id)
        void tasks.observeCommand(id, 'paused').catch(() => {})
      }
    }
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
  let reconciled = false
  const poll = async () => {
    if (polling || registry !== tasks) return
    polling = true
    try {
      await initialize
      if (!ready() || registry !== tasks) {
        if (registry === tasks) schedule()
        return
      }
      const service = ChatService.getInstance()
      if (!reconciled) {
        if (!savedOpen && (savedOpen === undefined || service.savedBackgroundChatPaths())) {
          for (const task of await tasks.commands()) {
            const path = task.command?.path
            if (path && !service.isBackgroundChatOpen(path)) restoredClosed.set(task.chat, path)
          }
        }
        for (const [chat, path] of restoredClosed) {
          if (registry !== tasks) return
          if (!service.isBackgroundChatOpen(path)) await pauseChatBackground(chat, path)
        }
        restoredClosed.clear()
        reconciled = true
      }
      const commands = await tasks.commands()
      publish(commands)
      if (
        commands.some(
          (task) =>
            ((task.command?.stream ||
              task.command?.scriptTool ||
              (task.command?.http &&
                (task.observedState !== 'http_paused' || task.command.stopRequested))) &&
              !task.terminal) ||
            (task.hasPending && !task.wakePaused)
        )
      )
        schedule()
      for (const task of commands) {
        const source = task.command
        if (task.listener) {
          if (
            !AbeleConfig.getInstance().ai.enabled ||
            !source?.path ||
            !service.isBackgroundChatOpen(source.path)
          )
            continue
          if (service.folders.isHidden(service.folders.folderOf(source.path))) {
            if (!source.stopRequested) await tasks.stopCommand(task.chat, task.id)
            continue
          }
          if (Platform.isMobileApp && document.hidden) continue
          const first = cold.delete(task.id)
          if (source.stopRequested) {
            suspended.delete(task.id)
            continue
          }
          if (!activeScripts.has(task.id) && (first || suspended.has(task.id))) {
            if (suspended.delete(task.id) || task.listener.autoStart)
              void restartListener(task.id, false)
            else await tasks.setListener(task.id, { paused: true, state: 'paused' })
          }
          const current = activeListeners.get(task.id)?.current
          if (current && !current()) {
            activeScripts.get(task.id)?.abort('owner changed')
            activeListeners.delete(task.id)
            await tasks.setListener(task.id, {
              state: 'listener_branch',
              paused: true,
              autoStart: false,
            })
          }
          continue
        }
        if (source?.scriptTool) {
          if (!task.terminal && !activeScripts.has(task.id)) {
            await tasks.observeCommand(task.id, 'script_interrupted')
            await finishHttp(
              tasks,
              task.id,
              task.command?.stopRequested ? 0 : 1,
              'Script completion was interrupted by an application restart or a storage failure. Some output may be missing.'
            )
          }
          continue
        }
        if (source?.http && !task.terminal) {
          if (source.stopRequested) {
            const active = activeHttp.get(task.id)
            if (active) active.controller.abort('stopped')
            else await finishHttp(tasks, task.id, 0)
          } else if (!activeHttp.has(task.id)) {
            if (!source.path || !service.isBackgroundChatOpen(source.path)) continue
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
        if (task.listener && !activeListeners.get(task.id)?.current()) continue
        if (!source || !task.hasPending || task.wakePaused || delivering.has(task.chat)) continue
        delivering.add(task.chat)
        void (async () => {
          const service = ChatService.getInstance()
          const path = delegationIdentityPath(task.chat) ?? source.path
          if (!service.isBackgroundChatOpen(path)) return
          let session =
            service.getSessionByFile(path) ?? CommentService.getInstance().getSessionByFile(path)
          if (!session) {
            const file = app.vault.getAbstractFileByPath(path)
            if (file instanceof TFile) {
              if (path.endsWith('.abcomment')) {
                session = await CommentService.getInstance().load(file.basename, file, true)
              } else session = await service.loadListenerChat(file)
            }
          }
          if (!service.isBackgroundChatOpen(path)) return
          if (registry !== tasks || !session || session.delegationParentId !== task.chat) return
          const current = session
          await current.prepareBackgroundBranch()
          if (registry !== tasks || current.delegationParentId !== task.chat) return
          const canDeliver = (id: string) => {
            const entry = commands.find((command) => command.id === id)
            if (entry?.listener)
              return (
                !!activeListeners.get(id)?.current() &&
                (entry.observedState === 'running' ||
                  entry.observedState === 'listener_full' ||
                  entry.observedState === 'listener_offline')
              )
            const descriptor = entry?.command
            if (!descriptor || !current.ownsBackgroundBranch(descriptor.branchAnchor)) return false
            if (descriptor.http) return current.getToolMode('fetch') !== 'off'
            if (descriptor.scriptTool) return current.getToolMode(descriptor.scriptTool) !== 'off'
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
                  service.isBackgroundChatOpen(path) &&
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
      // A slow or failed disk write must never hold up this or the next delivery sweep.
      void ChatService.getInstance()
        .releaseIdleListeners(
          (chat) => registry !== tasks || starting.size > 0 || (!!chat && delivering.has(chat))
        )
        .catch((error) => console.debug('[Abele] Listener cleanup deferred', error))
    } finally {
      polling = false
    }
  }
  let timer: number | undefined
  schedule = () => {
    if (timer !== undefined || registry !== tasks) return
    timer = ownerWindow.setTimeout(() => {
      timer = undefined
      if (polling) {
        schedule()
        return
      }
      void poll().catch((error) => {
        console.error('[Abele] Background inbox poll failed', error)
        schedule()
      })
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
    ownerWindow.clearTimeout(publishTimer)
    document.removeEventListener('visibilitychange', visibility)
    vault.offref(rename)
    vault.offref(deletion)
    if (timer !== undefined) ownerWindow.clearTimeout(timer)
    if (registry === tasks) {
      for (const { controller } of activeHttp.values()) controller.abort('unload')
      activeHttp.clear()
      for (const controller of activeScripts.values()) controller.abort('unload')
      activeScripts.clear()
      activeListeners.clear()
      starting.clear()
      httpDisplayAddresses.clear()
      registry = undefined
      backgroundCommandEntries.value = []
    }
    void store.close()
  }
}
