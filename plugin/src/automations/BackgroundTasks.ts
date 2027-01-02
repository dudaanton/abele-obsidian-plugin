import type { HttpCheckpoint, ResumableHttpRequest } from './backgroundHttpTypes'
import { HttpCheckpointError } from './backgroundHttpTypes'

const MAX_TASK_OUTPUT = 8 * 1024 * 1024
const MAX_VAULT_OUTPUT = 32 * 1024 * 1024

export interface WakePolicy {
  wake: 'completion' | 'output'
  contains?: string
  stream?: 'stdout' | 'stderr' | 'both'
}

export type TaskRecord =
  | { kind: 'stdout' | 'stderr'; text: string }
  | { kind: 'gap'; text: string }
  | { kind: 'exit'; code: number | null }

export interface BackgroundCommandIntent {
  node: string
  nodeIdentity: string
  stream: string
  project?: string
  worktree?: string
  workspace?: string
  path: string
  branchAnchor?: string
  title?: string
  commandLine?: string
  nodeLabel?: string
  stopRequested?: boolean
  scriptTool?: string
  http?: { resumable?: ResumableHttpRequest }
}

interface OutputPosition {
  through: number
  offset: number
}

interface OutputFragments {
  stdout: string
  stderr: string
  fragmentOrder?: ('stdout' | 'stderr')[]
}

export interface ListenerDefinition {
  script: string
  revision: string
  params: Record<string, unknown>
  device: string
}

export interface ListenerPage {
  cursor: string
  more: boolean
  items: { id: string; data: unknown }[]
}

interface ListenerState extends ListenerDefinition {
  httpStatus?: number
  autoStart: boolean
  received?: string
  confirmed?: string
  lastPoll?: number
  pages: { cursor: string; sequences: number[]; bytes: number }[]
  recent: string[]
}

/**
 * Drops the output of finished tasks the person cleared. The task stays as a stub, so the call
 * that started it is never run again. One whose end the chat has not been told yet, or whose
 * output it has not read to the end, keeps it: it goes with a later clearing, or when room is
 * needed. `unread` lets go of what was not read too.
 */
function releaseCleared(state: TaskState, unread = false): void {
  const waiting = new Set<string>()
  for (const row of state.inbox) {
    // How a task ended comes with the wake itself; only its output is left to read.
    const toRead =
      !unread &&
      row.record.kind !== 'exit' &&
      row.sequence > (state.tasks.get(row.task)?.readPosition?.through ?? 0)
    if (row.pending || toRead) waiting.add(row.task)
  }
  const released = new Set<string>()
  for (const [id, task] of state.tasks) {
    if (!task.hidden || !task.terminal || task.cleared || waiting.has(id)) continue
    state.bytes = Math.max(0, (state.bytes ?? 0) - (task.bytes ?? 0))
    task.bytes = 0
    task.cleared = true
    delete task.partial
    delete task.readCalls
    delete task.readPosition
    released.add(id)
  }
  if (released.size) state.inbox = state.inbox.filter((row) => !released.has(row.task))
}

/** Lets go of cleared output until `bytes` more fit: first what was read, then the rest. */
function makeRoom(state: TaskState, bytes: number): void {
  for (const unread of [false, true])
    if ((state.bytes ?? 0) + bytes > MAX_VAULT_OUTPUT) releaseCleared(state, unread)
}

function readyPage(state: TaskState, id: string) {
  const task = state.tasks.get(id)
  const page = task?.listener?.pages[0]
  if (!page || task?.command?.stopRequested) return
  const sequences = new Set(page.sequences)
  if (!state.inbox.some((row) => row.pending && sequences.has(row.sequence))) return page
}

interface Task {
  listener?: ListenerState
  chat: string
  cursor: number
  policy: WakePolicy
  command?: BackgroundCommandIntent
  createdAt?: number
  finishedAt?: number
  hidden?: boolean
  closedPaused?: boolean
  /** Its output went when the finished tasks were cleared; the task itself stays known. */
  cleared?: boolean
  observedState?: string
  gap?: boolean
  outputGap?: boolean
  readPosition?: OutputPosition
  readCalls?: Map<string, OutputPosition>
  bytes?: number
  partial?: OutputFragments
  terminal?: TaskRecord & { kind: 'exit' }
  httpCursor?: string
  httpSeen?: Map<string, string>
  httpIndexBytes?: number
}

interface InboxRecord {
  itemId?: string
  task: string
  sequence: number
  record: TaskRecord
  pending: boolean
}

function outputPage(rows: readonly InboxRecord[], task: string, position: OutputPosition) {
  const { through, offset } = position
  const matching = rows.filter((row) => row.task === task && row.sequence > through)
  const first = matching[0]
  if (!first) return { through, offset: 0, more: false }
  if (first.record.kind === 'exit')
    return { record: first.record, through: first.sequence, offset: 0, more: matching.length > 1 }
  let end = offset + 1024
  if (/[\uD800-\uDBFF]/.test(first.record.text.charAt(end - 1))) end--
  const record = { ...first.record, text: first.record.text.slice(offset, end) }
  if (end < first.record.text.length) return { record, through, offset: end, more: true }
  return { record, through: first.sequence, offset: 0, more: matching.length > 1 }
}

export interface WakeBatch {
  external?: ListenerPage['items']
  id: string
  sequences: number[]
  taskIds?: string[]
  summary?: {
    title: string
    exitCode?: number | null
    lines: number
    httpAddress?: string
    httpFailure?: string
    scriptFailure?: string
  }
}

interface WakeRate {
  closed?: boolean
  turns: number[]
  paused: boolean
}

export interface TaskState {
  tasks: Map<string, Task>
  inbox: InboxRecord[]
  sequence: number
  bytes?: number
  batches: Map<string, WakeBatch>
  rates?: Map<string, WakeRate>
}

/** Apply a synchronous mutation atomically and resolve only after commit. */
export interface TaskStore {
  update<T>(change: (state: TaskState) => T): Promise<T>
  inspect?<T>(read: (state: TaskState) => T): Promise<T>
}

export interface BackgroundChat {
  /** Return true after the marker is saved, including when a prior attempt saved it. */
  admit(chat: string, batch: WakeBatch): Promise<boolean>
}

export class BackgroundTasks {
  constructor(
    private readonly store: TaskStore,
    private readonly now: () => number = Date.now,
    private readonly cancelSource?: (id: string) => void
  ) {}

  setListener(id: string, change: { autoStart?: boolean; paused?: boolean; state?: string }) {
    return this.store.update((state) => {
      const task = state.tasks.get(id)
      if (!task?.command || !task.listener) throw new Error('Unknown listener')
      if (change.autoStart !== undefined) task.listener.autoStart = change.autoStart
      if (change.paused !== undefined) task.command.stopRequested = change.paused
      if (change.state) task.observedState = change.state
    })
  }

  registerListener(
    id: string,
    chat: string,
    command: BackgroundCommandIntent,
    definition: ListenerDefinition,
    ownsBranch: (anchor?: string) => boolean = (anchor) => anchor === command.branchAnchor,
    onReplay?: () => void
  ) {
    return this.store.update((state) => {
      if (state.tasks.has(id)) throw new Error('Task is already registered')
      let confirmed: string | undefined
      for (const [priorId, prior] of state.tasks) {
        const listener = prior.listener
        if (prior.chat !== chat || !listener) continue
        if (!prior.command?.stopRequested) throw new Error('This chat already has a listener')
        const canonical = (params: unknown) =>
          JSON.stringify(params, (_, v: unknown) =>
            v && typeof v === 'object' && !Array.isArray(v)
              ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
              : v
          )
        if (
          listener.script === definition.script &&
          canonical(listener.params) === canonical(definition.params)
        ) {
          if (!ownsBranch(prior.command.branchAnchor)) {
            confirmed = listener.confirmed
            onReplay?.()
          } else {
            prior.command = structuredClone(command)
            prior.observedState = 'listener_starting'
            Object.assign(listener, structuredClone(definition), { autoStart: true })
            return priorId
          }
        }
        state.inbox = state.inbox.filter((row) => row.task !== priorId)
        for (const [key, batch] of state.batches)
          if (batch.taskIds?.includes(priorId)) state.batches.delete(key)
        state.bytes = Math.max(0, (state.bytes ?? 0) - (prior.bytes ?? 0))
        state.tasks.delete(priorId)
      }
      state.tasks.set(id, {
        chat,
        command: structuredClone(command),
        cursor: 0,
        createdAt: this.now(),
        policy: { wake: 'output' },
        listener: {
          ...structuredClone(definition),
          pages: [],
          recent: [],
          autoStart: true,
          confirmed,
          received: confirmed,
        },
        observedState: 'listener_starting',
      })
      return id
    })
  }

  receivePage(id: string, after: string | undefined, page: ListenerPage) {
    return this.store.update((state) => {
      const task = state.tasks.get(id)
      const listener = task?.listener
      if (!task || !listener || task.command?.stopRequested || listener.received !== after)
        throw new Error('Stale listener page')
      if (
        !page ||
        typeof page.cursor !== 'string' ||
        page.cursor.length > 4096 ||
        typeof page.more !== 'boolean' ||
        !Array.isArray(page.items) ||
        (page.cursor === after && (page.items.length || page.more))
      )
        throw new Error('Invalid listener page')
      listener.lastPoll = this.now()
      if (page.cursor === after) return
      const seen = new Set(listener.recent)
      for (const row of state.inbox) if (row.task === id && row.itemId) seen.add(row.itemId)
      const rows: InboxRecord[] = []
      let bytes = new TextEncoder().encode(page.cursor).length + 32
      for (const item of page.items) {
        if (
          !item ||
          typeof item.id !== 'string' ||
          !item.id ||
          item.id.length > 256 ||
          item.data === undefined
        )
          throw new Error('Invalid listener item')
        if (seen.has(item.id)) continue
        seen.add(item.id)
        const text = JSON.stringify({ id: item.id, data: item.data })
        bytes += new TextEncoder().encode(text).length + 32
        rows.push({
          task: id,
          itemId: item.id,
          sequence: ++state.sequence,
          pending: true,
          record: { kind: 'stdout', text },
        })
      }
      makeRoom(state, bytes)
      if (
        (task.bytes ?? 0) + bytes > MAX_TASK_OUTPUT ||
        (state.bytes ?? 0) + bytes > MAX_VAULT_OUTPUT ||
        listener.pages.length >= 1024 ||
        seen.size > 9216
      )
        throw new Error('Listener queue full')
      task.bytes = (task.bytes ?? 0) + bytes
      state.bytes = (state.bytes ?? 0) + bytes
      state.inbox.push(...rows)
      listener.received = page.cursor
      listener.pages.push({
        cursor: page.cursor,
        sequences: rows.map((row) => row.sequence),
        bytes,
      })
    })
  }

  nextConfirmation(id: string) {
    return this.inspect((state) => readyPage(state, id)?.cursor)
  }

  confirmPage(id: string, cursor: string) {
    return this.store.update((state) => {
      const task = state.tasks.get(id)
      const page = readyPage(state, id)
      if (!task?.listener || !page || page.cursor !== cursor)
        throw new Error('Stale listener confirmation')
      const listener = task.listener
      const sequences = new Set(page.sequences)
      state.inbox = state.inbox.filter((row) => {
        if (!sequences.has(row.sequence)) return true
        if (row.itemId) listener.recent.push(row.itemId)
        return false
      })
      listener.recent = listener.recent.slice(-1024)
      listener.confirmed = cursor
      listener.pages.shift()
      const through = page.sequences.at(-1)
      if (through !== undefined && task.readPosition && task.readPosition.through < through)
        task.readPosition = { through, offset: 0 }
      if (through !== undefined)
        for (const [call, position] of task.readCalls ?? [])
          if (position.through < through) task.readCalls?.delete(call)
      task.bytes = (task.bytes ?? 0) - page.bytes
      state.bytes = (state.bytes ?? 0) - page.bytes
    })
  }

  register(id: string, chat: string, policy: WakePolicy): Promise<void> {
    return this.store.update((state) => {
      if (state.tasks.has(id)) throw new Error('Task is already registered')
      state.tasks.set(id, { chat, cursor: 0, policy: { ...policy } })
    })
  }

  registerCommand(
    id: string,
    chat: string,
    policy: WakePolicy,
    command: BackgroundCommandIntent,
    baseline: number
  ): Promise<void> {
    return this.store.update((state) => {
      const current = state.tasks.get(id)
      if (current) {
        if (current.command?.stopRequested) throw new Error('Background command was stopped')
        if (
          current.chat !== chat ||
          (command.stream &&
            current.command?.stream &&
            current.command.stream !== command.stream) ||
          current.command?.node !== command.node
        )
          throw new Error('Background command identity changed')
        if (current.command && !current.command.stream && command.stream) {
          current.command.stream = command.stream
          current.cursor = baseline
        }
        return
      }
      state.tasks.set(id, { chat, policy, command, cursor: baseline, createdAt: this.now() })
    })
  }

  registerHttp(
    id: string,
    chat: string,
    policy: WakePolicy,
    command: BackgroundCommandIntent
  ): Promise<boolean> {
    return this.store.update((state) => {
      const current = state.tasks.get(id)
      if (current) {
        if (current.chat !== chat || (!current.command?.http && !current.command?.scriptTool))
          throw new Error('Background task identity changed')
        return false
      }
      state.tasks.set(id, {
        chat,
        policy: { wake: policy.wake, contains: policy.contains, stream: policy.stream },
        command: structuredClone(command),
        cursor: 0,
        createdAt: this.now(),
      })
      return true
    })
  }

  private inspect<T>(read: (state: TaskState) => T): Promise<T> {
    return this.store.inspect ? this.store.inspect(read) : this.store.update(read)
  }

  commands(chat?: string) {
    return this.inspect((state) => {
      const unread = new Map<string, number>()
      const pending = new Map<string, number>()
      for (const row of state.inbox) {
        if (row.pending) pending.set(row.task, (pending.get(row.task) ?? 0) + 1)
        const through = state.tasks.get(row.task)?.readPosition?.through ?? 0
        if (row.sequence > through) unread.set(row.task, (unread.get(row.task) ?? 0) + 1)
      }
      return Array.from(state.tasks, ([id, task]) => ({
        id,
        ...task,
        unread: unread.get(id) ?? 0,
        hasPending: pending.has(id),
        ...(task.listener ? { pendingCount: pending.get(id) ?? 0 } : {}),
        wakePaused: task.closedPaused || (state.rates?.get(task.chat)?.paused ?? false),
      })).filter((task) => task.command && (chat === undefined || task.chat === chat))
    })
  }

  observeCommand(id: string, value: string, gap = false, httpStatus?: number): Promise<void> {
    return this.store.update((state) => {
      const task = state.tasks.get(id)
      if (task && !task.terminal) {
        if (task.listener) task.listener.httpStatus = httpStatus
        task.observedState = value
        task.gap = gap
      }
    })
  }

  movedChat(before: string, after: string): Promise<void> {
    return this.store.update((state) => {
      for (const task of state.tasks.values()) {
        const command = task.command
        if (!command) continue
        if (command.path === before || command.path.startsWith(before + '/'))
          command.path = after + command.path.slice(before.length)
      }
    })
  }

  async deletedChat(path: string): Promise<void> {
    const stopped = await this.store.update((state) => {
      const deleted = new Set<string>()
      for (const [id, task] of state.tasks) {
        const command = task.command
        if (command && (command.path === path || command.path.startsWith(path + '/'))) {
          command.stopRequested = true
          command.path = ''
          deleted.add(id)
          state.bytes = Math.max(0, (state.bytes ?? 0) - (task.bytes ?? 0))
          task.bytes = 0
          delete task.partial
          delete task.readCalls
          delete task.readPosition
          delete task.httpSeen
          if (task.listener) state.tasks.delete(id)
          delete task.httpCursor
          delete task.httpIndexBytes
          if (command.http) delete command.http.resumable
        }
      }
      if (!deleted.size) return deleted
      state.inbox = state.inbox.filter((row) => !deleted.has(row.task))
      for (const [key, batch] of state.batches) {
        if (batch.taskIds?.some((id) => deleted.has(id))) state.batches.delete(key)
      }
      return deleted
    })
    for (const id of stopped) this.cancelSource?.(id)
  }

  watchCommand(chat: string, id: string, policy: WakePolicy): Promise<void> {
    return this.store.update((state) => {
      const task = state.tasks.get(id)
      if (!task?.command || task.chat !== chat) throw new Error('Unknown background command')
      task.policy = policy
    })
  }

  readCommand(chat: string, id: string, after?: number, offset = 0, call?: string) {
    return this.store.update((state) => {
      const task = state.tasks.get(id)
      if (!task?.command || task.chat !== chat) throw new Error('Unknown background command')
      const position =
        after !== undefined
          ? { through: after, offset }
          : ((call ? task.readCalls?.get(call) : undefined) ??
            task.readPosition ?? { through: 0, offset: 0 })
      const page = outputPage(state.inbox, id, position)
      if (
        call &&
        page.record &&
        (after === undefined ||
          (after === (task.readPosition?.through ?? 0) &&
            offset === (task.readPosition?.offset ?? 0)))
      ) {
        const calls = (task.readCalls ??= new Map())
        if (!calls.has(call)) {
          calls.set(call, position)
          task.readPosition = { through: page.through, offset: page.offset }
        }
      }
      return task.cleared ? { ...page, cleared: true } : page
    })
  }

  clearFinished(path: string): Promise<void> {
    return this.store.update((state) => {
      for (const task of state.tasks.values())
        if (task.command?.path === path && task.terminal) task.hidden = true
      releaseCleared(state)
    })
  }

  previewCommand(chat: string, id: string): Promise<string> {
    return this.inspect((state) => {
      const task = state.tasks.get(id)
      if (task?.chat !== chat) throw new Error('Unknown background command')
      const lines: string[] = []
      let size = 0
      for (let index = state.inbox.length - 1; index >= 0 && size < 8000; index--) {
        const row = state.inbox[index]
        if (row.task !== id || row.record.kind === 'exit') continue
        const prefix =
          task.command?.scriptTool && row.record.kind === 'stdout' ? '' : `[${row.record.kind}] `
        const line = prefix + row.record.text.slice(-8000)
        lines.push(line)
        size += line.length
      }
      return lines.reverse().join('\n').slice(-8000)
    })
  }

  async pauseChat(chat: string): Promise<string[]> {
    const { listeners, polls } = await this.store.update((state) => {
      const listeners: string[] = []
      const polls: string[] = []
      const pending = new Set(state.inbox.filter((row) => row.pending).map((row) => row.task))
      for (const [id, task] of state.tasks) {
        if (task.chat !== chat || !task.command || task.hidden) continue
        if (!task.terminal || pending.has(id)) task.closedPaused = true
        if (task.terminal) continue
        if (task.listener) {
          task.listener.autoStart = false
          task.command.stopRequested = true
          task.observedState = 'paused'
          listeners.push(id)
        } else if (task.command.http?.resumable) {
          task.observedState = 'http_paused'
          polls.push(id)
        }
      }
      return { listeners, polls }
    })
    for (const id of listeners) this.cancelSource?.(id)
    return polls
  }

  async stopCommand(chat: string, id: string): Promise<void> {
    await this.store.update((state) => {
      const task = state.tasks.get(id)
      if (!task?.command || task.chat !== chat) throw new Error('Unknown background command')
      if (task.listener) {
        task.listener.autoStart = false
        task.observedState = 'paused'
      }
      if (!task.terminal) task.command.stopRequested = true
    })
    this.cancelSource?.(id)
  }

  checkpoint(id: string) {
    return this.inspect((state) => {
      const task = state.tasks.get(id)
      if (!task || task.terminal) return undefined
      return {
        cursor: task.cursor,
        ...(task.httpCursor !== undefined ? { httpCursor: task.httpCursor } : {}),
        ...(task.outputGap ? { outputGap: true } : {}),
        ...((task.command?.http || task.command?.scriptTool) && task.command.stopRequested
          ? { stopping: true }
          : {}),
        ...(task.observedState === 'http_paused' ? { paused: true } : {}),
        stdout: '',
        stderr: '',
        ...task.partial,
      }
    })
  }

  ingest(
    id: string,
    after: number,
    through: number,
    records: readonly TaskRecord[],
    partial?: OutputFragments,
    http?: HttpCheckpoint
  ): Promise<void> {
    return this.store.update((state) => {
      const task = state.tasks.get(id)
      if (!task) throw new Error('Unknown background task')
      if (http) {
        const seen = task.httpSeen?.get(http.id)
        if (seen !== undefined) {
          if (seen !== http.fingerprint)
            throw new HttpCheckpointError('HTTP event ID was reused for different output.')
          return
        }
        if ((task.httpSeen?.size ?? 0) >= 8192)
          throw new HttpCheckpointError('HTTP event checkpoint capacity reached.')
      }
      if (!Number.isSafeInteger(through) || through <= after) throw new Error('Invalid task page')
      if (through <= task.cursor) return
      if (after !== task.cursor) throw new Error('Task journal cursor mismatch')
      if (task.command?.path === '') {
        task.cursor = through
        task.terminal = records.find((record) => record.kind === 'exit')
        return
      }
      const size = (text: string) => new TextEncoder().encode(text).byteLength
      const indexBytes = http ? size(http.id) + size(http.fingerprint) + 32 : 0
      const previousPartial = task.partial ?? { stdout: '', stderr: '' }
      let nextPartial = partial ?? previousPartial
      let delta =
        indexBytes +
        size(nextPartial.stdout) +
        size(nextPartial.stderr) -
        size(previousPartial.stdout) -
        size(previousPartial.stderr) +
        records.reduce(
          (sum, record) => sum + (record.kind === 'exit' ? 0 : size(record.text) + 32),
          0
        )
      makeRoom(state, delta)
      if (
        (task.bytes ?? 0) + delta > MAX_TASK_OUTPUT ||
        (state.bytes ?? 0) + delta > MAX_VAULT_OUTPUT
      ) {
        state.inbox = state.inbox.filter((row) => {
          const owner = state.tasks.get(row.task)
          if (
            row.pending ||
            owner?.listener ||
            row.record.kind === 'exit' ||
            row.record.kind === 'gap' ||
            !owner ||
            row.sequence > (owner.readPosition?.through ?? 0)
          )
            return true
          const bytes = size(row.record.text) + 32
          owner.bytes = Math.max(0, (owner.bytes ?? 0) - bytes)
          state.bytes = Math.max(0, (state.bytes ?? 0) - bytes)
          return false
        })
      }
      if (
        (task.bytes ?? 0) + delta > MAX_TASK_OUTPUT ||
        (state.bytes ?? 0) + delta > MAX_VAULT_OUTPUT
      ) {
        const exit = records.filter((record) => record.kind === 'exit')
        records = task.outputGap
          ? exit
          : [{ kind: 'gap', text: 'Output omitted because local storage is full' }, ...exit]
        task.outputGap = true
        nextPartial = { stdout: '', stderr: '' }
        delta = -size(previousPartial.stdout) - size(previousPartial.stderr)
      }
      task.bytes = (task.bytes ?? 0) + delta
      state.bytes = (state.bytes ?? 0) + delta
      for (const record of records) {
        if (task.terminal) throw new Error('Record after task termination')
        if (record.kind === 'gap' && (task.command?.http || task.command?.scriptTool))
          task.gap = true
        const policy = task.policy
        const pending =
          !task.command?.stopRequested &&
          (record.kind === 'exit' ||
            record.kind === 'gap' ||
            (policy.wake === 'output' &&
              (!policy.stream || policy.stream === 'both' || policy.stream === record.kind) &&
              record.text.includes(policy.contains ?? '')))
        if (record.kind === 'exit') {
          task.terminal = { ...record }
          task.finishedAt = this.now()
          if (task.command?.http) {
            task.bytes = Math.max(0, (task.bytes ?? 0) - (task.httpIndexBytes ?? 0))
            state.bytes = Math.max(0, (state.bytes ?? 0) - (task.httpIndexBytes ?? 0))
            delete task.httpCursor
            delete task.httpSeen
            delete task.httpIndexBytes
            delete task.command.http.resumable
          }
        }
        state.inbox.push({ task: id, sequence: ++state.sequence, record: { ...record }, pending })
      }
      task.cursor = through
      if (http && !task.outputGap) {
        task.httpCursor = http.id
        task.httpIndexBytes = (task.httpIndexBytes ?? 0) + indexBytes
        ;(task.httpSeen ??= new Map()).set(http.id, http.fingerprint)
      }
      if (partial || nextPartial !== previousPartial)
        task.partial = {
          stdout: nextPartial.stdout,
          stderr: nextPartial.stderr,
          ...(nextPartial.fragmentOrder ? { fragmentOrder: [...nextPartial.fragmentOrder] } : {}),
        }
    })
  }

  claim(chat: string, eligible?: ReadonlySet<string>): Promise<WakeBatch | undefined> {
    return this.store.update((state) => {
      const rate = state.rates?.get(chat)
      if (rate?.paused) return undefined
      const available = (id: string) => {
        const task = state.tasks.get(id)
        return (
          (!eligible || eligible.has(id)) &&
          !task?.closedPaused &&
          !(task?.listener && task.command?.stopRequested)
        )
      }
      const prefix = JSON.stringify(chat) + ':'
      const parked = [...state.batches].filter(([key]) => key === chat || key.startsWith(prefix))
      let batch = parked.find(([, candidate]) =>
        (
          candidate.taskIds ??
          state.inbox
            .filter((row) => candidate.sequences.includes(row.sequence))
            .map((row) => row.task)
        ).every(available)
      )?.[1]
      if (!batch) {
        if (rate) {
          const now = this.now()
          const recent = rate.turns.filter((time) => now - time < 600_000)
          if (recent.length >= 20 && now - recent[recent.length - 1] < 30_000) return undefined
        }
        const reserved = new Set(parked.flatMap(([, candidate]) => candidate.sequences))
        const sequences: number[] = []
        const taskIds = new Set<string>()
        for (const record of state.inbox) {
          if (
            record.pending &&
            !reserved.has(record.sequence) &&
            available(record.task) &&
            state.tasks.get(record.task)?.chat === chat
          ) {
            if (
              taskIds.size &&
              !taskIds.has(record.task) &&
              (eligible || record.itemId || state.tasks.get([...taskIds][0])?.listener)
            )
              break
            sequences.push(record.sequence)
            taskIds.add(record.task)
            if (sequences.length === 32) break
          }
        }
        if (!sequences.length) return undefined
        const first = [...taskIds][0]
        batch = {
          id: state.tasks.get(first)?.listener ? first + ':' + sequences[0] : String(sequences[0]),
          sequences,
          taskIds: [...taskIds],
        }
        state.batches.set(prefix + batch.id, batch)
      }
      const result = { ...batch, sequences: [...batch.sequences], taskIds: batch.taskIds?.slice() }
      const task = batch.taskIds?.[0] ? state.tasks.get(batch.taskIds[0]) : undefined
      const command = task?.command
      if (command) {
        const sequences = new Set(batch.sequences)
        const records = state.inbox.filter((row) => sequences.has(row.sequence))
        if (task?.listener)
          result.external = records.map(
            (row) =>
              JSON.parse(
                row.record.kind === 'stdout' ? row.record.text : ''
              ) as ListenerPage['items'][number]
          )
        const exit = records.find((row) => row.record.kind === 'exit')?.record
        result.summary = {
          title: (command.title || command.commandLine || '').slice(0, 60),
          ...(command.http && command.title && command.commandLine
            ? { httpAddress: command.commandLine }
            : {}),
          ...(exit?.kind === 'exit' ? { exitCode: exit.code } : {}),
          ...(command.http && exit?.kind === 'exit' && exit.code === 1
            ? { httpFailure: task?.observedState ?? 'unknown' }
            : {}),
          ...(command.scriptTool && exit?.kind === 'exit' && exit.code === 1
            ? { scriptFailure: task?.observedState ?? 'script_failed' }
            : {}),
          lines: records.filter((row) => row.record.kind !== 'exit').length,
        }
      }
      return result
    })
  }

  acknowledge(chat: string, id: string): Promise<void> {
    return this.store.update((state) => {
      const key = state.batches.has(JSON.stringify(chat) + ':' + id)
        ? JSON.stringify(chat) + ':' + id
        : chat
      const batch = state.batches.get(key)
      if (batch?.id !== id) return
      const sequences = new Set(batch.sequences)
      for (const record of state.inbox) {
        if (sequences.has(record.sequence)) record.pending = false
      }
      state.batches.delete(key)
      const now = this.now()
      const rates = (state.rates ??= new Map<string, WakeRate>())
      const previous = rates.get(chat)
      const turns = (previous?.turns ?? []).filter((time) => now - time < 3_600_000)
      turns.push(now)
      rates.set(chat, {
        ...previous,
        turns,
        paused: previous?.paused === true || turns.length >= 120,
      })
    })
  }

  async deliver(
    chat: string,
    target: BackgroundChat,
    eligible?: ReadonlySet<string>
  ): Promise<boolean> {
    const batch = await this.claim(chat, eligible)
    if (!batch || !(await target.admit(chat, batch))) return false
    await this.acknowledge(chat, batch.id)
    return true
  }

  pause(chat: string): Promise<void> {
    return this.store.update((state) => {
      const rates = (state.rates ??= new Map<string, WakeRate>())
      rates.set(chat, { ...rates.get(chat), turns: rates.get(chat)?.turns ?? [], paused: true })
    })
  }

  resume(chat: string, explicit = true, taskId?: string): Promise<void> {
    return this.store.update((state) => {
      state.rates?.delete(chat)
      if (explicit)
        for (const [id, task] of state.tasks)
          if (task.chat === chat && (!taskId || taskId === id)) delete task.closedPaused
    })
  }
}
