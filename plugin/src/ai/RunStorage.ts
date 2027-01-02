import { shallowReactive } from 'vue'
import { requireSmallChat } from './chatReadPolicy'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { Platform, TFile, TFolder } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { AbeleConfig } from '@/services/AbeleConfig'
import { collapsedToolLabel } from './toolLine'
import type { ChatMessage } from './types'
import { deferRecovery, readChatText, rewriteChat } from './chatCopy'

export type RunStatus = 'running' | 'done' | 'error' | 'aborted'

/** Runs share the chat extension, not the editable chat format. Also recognize torn runs. */
export function isRunTranscript(content: string): boolean {
  // Canonical chat logs declare their envelope on the first line. Parsing the entire
  // JSONL as a single JSON object only to throw can allocate a second enormous string.
  if (content.startsWith('{"v":2,"k":"meta"')) {
    const end = content.indexOf('\n')
    if (end >= 0) {
      try {
        const head = JSON.parse(content.slice(0, end)) as { type?: string }
        if (head.type !== 'abele-run') return false
      } catch {
        // A pretty-printed single JSON object still needs the ordinary run check.
      }
    }
  }
  try {
    return (JSON.parse(content) as { type?: string } | null)?.type === 'abele-run'
  } catch {
    return /^\s*\{\s*"type"\s*:\s*"abele-run"/.test(content)
  }
}

export interface RunBranch {
  /** The item this branch was handed, or the task itself when there was no fan-out. */
  item: string
  status: RunStatus
  /** The result text the sub-agent finished with. */
  result?: string
  error?: string
  messages: ChatMessage[]
}

export interface RunFile {
  type: 'abele-run'
  runId: string
  agentId: string
  agentName: string
  /** Path of the chat that delegated, so a run can link back. */
  parentChat: string
  /** The tool call inside that chat, so the branch renders in the right place. */
  parentToolCallId: string
  task: string
  created: string
  status: RunStatus
  depth: number
  branches: RunBranch[]
}

/**
 * Reads and writes the sidecar file a delegated run lives in.
 *
 * Runs are kept out of the parent chat on purpose: their branch transcripts can be updated
 * independently, without copying all of them into the parent's conversation log.
 *
 * Run files also carry no `internalMessages`. Those exist to resume a conversation, and a
 * finished run is never resumed — dropping them roughly halves the file.
 */
export class RunStorage {
  private static instance: RunStorage | null = null

  static getInstance(): RunStorage {
    if (!RunStorage.instance) RunStorage.instance = new RunStorage()
    return RunStorage.instance
  }

  static destroy(): void {
    RunStorage.instance = null
  }

  private activity?: Map<
    string,
    {
      users: number
      snapshot?: { status: RunStatus; at?: number; excerpt?: string; tool?: string }
    }
  >

  retainActivity(runId: string): () => void {
    const activity = (this.activity ??= shallowReactive(new Map()))
    const entry = activity.get(runId) ?? { users: 0 }
    entry.users++
    activity.set(runId, entry)
    return () => {
      const current = activity.get(runId)
      if (current && --current.users === 0) activity.delete(runId)
    }
  }

  currentActivity(runId: string) {
    return this.activity?.get(runId)?.snapshot
  }

  publishActivity(run: RunFile) {
    const activity = this.activity
    const entry = activity?.get(run.runId)
    if (!activity || !entry) return
    let at = 0
    let excerpt: string | undefined
    let excerptAt = -1
    let tool: string | undefined
    let toolAt = -1
    for (const branch of run.branches) {
      at = Math.max(at, branch.messages.at(-1)?.timestamp ?? 0)
      for (const message of branch.messages.slice(-24)) {
        if (
          (message.role === 'assistant' || message.role === 'user') &&
          message.timestamp >= excerptAt &&
          message.content.slice(0, 400).trim()
        ) {
          excerptAt = message.timestamp
          excerpt = message.content.slice(0, 400).replace(/\s+/g, ' ').trim().slice(0, 140)
        }
        if (
          branch.status === 'running' &&
          message.role === 'tool-call' &&
          message.toolStatus === 'approved' &&
          !message.toolResult &&
          !message.toolExecution &&
          message.timestamp >= toolAt
        ) {
          toolAt = message.timestamp
          tool = collapsedToolLabel(message).slice(0, 140)
        }
      }
    }
    activity.set(run.runId, {
      ...entry,
      snapshot: { status: run.status, at: at || undefined, excerpt, tool },
    })
  }

  /** Runs at work in this window, and how each stands now. */
  private readonly live = new Map<string, () => RunFile>()

  /** Lets a reader see a run as it goes, without its file. Returns the end of that. */
  follow(runId: string, now: () => RunFile): () => void {
    this.live.set(runId, now)
    return () => this.live.delete(runId)
  }

  /** The run as it stands this moment; null when it is not at work in this window. */
  current(runId: string): RunFile | null {
    return this.live.get(runId)?.() ?? null
  }

  /**
   * Where run transcripts live: a plain folder beside the chats.
   *
   * Deliberately not dot-prefixed. Obsidian leaves dot-folders out of its vault index
   * entirely, so a file written to one is on disk but invisible to `getAbstractFileByPath` —
   * the run could be saved and never read back. A visible folder also means a person can
   * inspect or delete these themselves, and Obsidian Sync treats them like any other note.
   */
  runsFolder(): string {
    const template = AbeleConfig.getInstance().ai.chatFolder || 'AI/Chats'
    const base = template.replace(/\/?\{\{.*$/, '').replace(/\/$/, '')
    return base ? `${base}/Runs` : 'Agent Runs'
  }

  runPath(runId: string): string {
    return `${this.runsFolder()}/${runId}.abchat`
  }

  async save(run: RunFile): Promise<TFile | null> {
    const { app } = GlobalStore.getInstance()
    const path = this.runPath(run.runId)

    try {
      await this.ensureFolder(this.runsFolder())
      const content = JSON.stringify(run)

      const existing = app.vault.getAbstractFileByPath(path)
      if (existing instanceof TFile) {
        const previous = await this.readContent(existing)
        await rewriteChat(app, existing, content, (current) => {
          if (current !== previous) throw new UiError(uiMessage('streamBError.9c6ece335c'))
        })
        return existing
      }
      return await app.vault.create(path, content)
    } catch (err) {
      console.error('[Abele] Failed to save run', path, err)
      return null
    }
  }

  async load(
    runId: string,
    options: { readOnly?: boolean; passive?: boolean } = {}
  ): Promise<RunFile | null> {
    // Its file is behind it and may be in the middle of a write; the run itself knows better.
    const current = options.readOnly ? null : this.current(runId)
    if (current) return current
    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(this.runPath(runId))
    if (!(file instanceof TFile)) return null

    try {
      if (options.passive && (await deferRecovery(app, file))) return null
      if (options.readOnly) requireSmallChat(file)
      // A clone is a reader, not an owner recovering this run or removing its safety copy.
      const content = options.readOnly ? await app.vault.read(file) : await this.readContent(file)
      const run = JSON.parse(content) as RunFile
      return this.markInterrupted(run)
    } catch (err) {
      console.error('[Abele] Failed to read run', runId, err)
      return null
    }
  }

  private async readContent(file: TFile): Promise<string> {
    const { app } = GlobalStore.getInstance()
    const whole = (content: string): boolean => {
      try {
        const run = JSON.parse(content) as RunFile
        return (
          run?.type === 'abele-run' && run.runId === file.basename && Array.isArray(run.branches)
        )
      } catch {
        return false
      }
    }
    return readChatText(app, file, (current, backup) => !whole(current) && whole(backup))
  }

  /**
   * A run that was still going when the app closed has no in-memory state to resume, so it is
   * reported as aborted rather than as forever running.
   */
  private markInterrupted(run: RunFile): RunFile {
    if (run.status !== 'running') return run

    return {
      ...run,
      status: 'aborted',
      branches: run.branches.map((b) =>
        b.status === 'running' ? { ...b, status: 'aborted' as const } : b
      ),
    }
  }

  /** Removes a chat's delegated tree, including work delegated by those runs. */
  async deleteRuns(runIds: string[], assertOwnerCurrent?: () => void): Promise<void> {
    const { app } = GlobalStore.getInstance()
    const pending = [...runIds]
    const seen = new Set<string>()
    const deferred: TFile[] = []
    const trash = async (file: TFile) => {
      assertOwnerCurrent?.()
      try {
        await app.fileManager.trashFile(file)
      } catch (err) {
        console.error('[Abele] Failed to delete run', file.basename, err)
      }
    }
    while (pending.length) {
      const runId = pending.pop()!
      if (seen.has(runId)) continue
      seen.add(runId)
      const file = app.vault.getAbstractFileByPath(this.runPath(runId))
      if (!(file instanceof TFile)) continue
      requireSmallChat(file)
      // Discover children before removing the only transcript that makes them reachable.
      // A broken transcript still gets deleted, but its unknown children cannot be guessed.
      try {
        const run = await this.load(runId, { readOnly: true })
        for (const branch of run?.branches ?? []) {
          for (const message of branch.messages) {
            if (message.subAgentRun) pending.push(message.subAgentRun.runId)
          }
        }
      } catch (err) {
        console.error('[Abele] Failed to read nested runs for deletion', runId, err)
      }
      // A phone can refuse a descendant by size. Finish discovery before trashing its ancestors.
      if (Platform.isPhone) deferred.push(file)
      else await trash(file)
    }
    for (const file of deferred) await trash(file)
  }

  private async ensureFolder(path: string): Promise<void> {
    const { app } = GlobalStore.getInstance()
    if (app.vault.getAbstractFileByPath(path) instanceof TFolder) return

    const parts = path.split('/')
    let current = ''
    for (const part of parts) {
      current = current ? `${current}/${part}` : part
      if (!app.vault.getAbstractFileByPath(current)) {
        try {
          await app.vault.createFolder(current)
        } catch {
          // Another write got there first; that is fine.
        }
      }
    }
  }
}
