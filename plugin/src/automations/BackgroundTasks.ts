export interface WakePolicy {
  wake: 'completion' | 'output'
  contains?: string
  stream?: 'stdout' | 'stderr' | 'both'
}

export type TaskRecord =
  | { kind: 'stdout' | 'stderr'; text: string }
  | { kind: 'exit'; code: number | null }

interface Task {
  chat: string
  cursor: number
  policy: WakePolicy
  partial?: { stdout: string; stderr: string }
  terminal?: TaskRecord & { kind: 'exit' }
}

interface InboxRecord {
  task: string
  sequence: number
  record: TaskRecord
  pending: boolean
}

export interface WakeBatch {
  id: string
  sequences: number[]
}

export interface TaskState {
  tasks: Map<string, Task>
  inbox: InboxRecord[]
  sequence: number
  batches: Map<string, WakeBatch>
  rates?: Map<string, { turns: number[]; paused: boolean }>
}

/** Apply a synchronous mutation atomically and resolve only after commit. */
export interface TaskStore {
  update<T>(change: (state: TaskState) => T): Promise<T>
}

export interface BackgroundChat {
  /** Return true after the marker is saved, including when a prior attempt saved it. */
  admit(chat: string, batch: WakeBatch): Promise<boolean>
}

export class BackgroundTasks {
  constructor(
    private readonly store: TaskStore,
    private readonly now: () => number = Date.now
  ) {}

  register(id: string, chat: string, policy: WakePolicy): Promise<void> {
    return this.store.update((state) => {
      if (state.tasks.has(id)) throw new Error('Task is already registered')
      state.tasks.set(id, { chat, cursor: 0, policy: { ...policy } })
    })
  }

  checkpoint(id: string): Promise<{ cursor: number; stdout: string; stderr: string } | undefined> {
    return this.store.update((state) => {
      const task = state.tasks.get(id)
      if (!task || task.terminal) return undefined
      return { cursor: task.cursor, stdout: '', stderr: '', ...task.partial }
    })
  }

  ingest(
    id: string,
    after: number,
    through: number,
    records: readonly TaskRecord[],
    partial?: { stdout: string; stderr: string }
  ): Promise<void> {
    return this.store.update((state) => {
      const task = state.tasks.get(id)
      if (!task) throw new Error('Unknown background task')
      if (!Number.isSafeInteger(through) || through <= after) throw new Error('Invalid task page')
      if (through <= task.cursor) return
      if (after !== task.cursor) throw new Error('Task journal cursor mismatch')
      for (const record of records) {
        if (task.terminal) throw new Error('Record after task termination')
        const policy = task.policy
        const pending =
          record.kind === 'exit' ||
          (policy.wake === 'output' &&
            (!policy.stream || policy.stream === 'both' || policy.stream === record.kind) &&
            record.text.includes(policy.contains ?? ''))
        if (record.kind === 'exit') task.terminal = { ...record }
        state.inbox.push({ task: id, sequence: ++state.sequence, record: { ...record }, pending })
      }
      task.cursor = through
      if (partial) task.partial = { stdout: partial.stdout, stderr: partial.stderr }
    })
  }

  claim(chat: string): Promise<WakeBatch | undefined> {
    return this.store.update((state) => {
      let batch = state.batches.get(chat)
      if (!batch) {
        const rate = state.rates?.get(chat)
        if (rate?.paused) return undefined
        if (rate) {
          const now = this.now()
          const recent = rate.turns.filter((time) => now - time < 600_000)
          if (recent.length >= 20 && now - recent[recent.length - 1] < 30_000) return undefined
        }
        const sequences: number[] = []
        for (const record of state.inbox) {
          if (record.pending && state.tasks.get(record.task)?.chat === chat) {
            sequences.push(record.sequence)
            if (sequences.length === 32) break
          }
        }
        if (!sequences.length) return undefined
        batch = { id: String(sequences[0]), sequences }
        state.batches.set(chat, batch)
      }
      return { id: batch.id, sequences: [...batch.sequences] }
    })
  }

  acknowledge(chat: string, id: string): Promise<void> {
    return this.store.update((state) => {
      const batch = state.batches.get(chat)
      if (batch?.id !== id) return
      const sequences = new Set(batch.sequences)
      for (const record of state.inbox) {
        if (sequences.has(record.sequence)) record.pending = false
      }
      state.batches.delete(chat)
      const now = this.now()
      const rates = (state.rates ??= new Map())
      const turns = (rates.get(chat)?.turns ?? []).filter((time) => now - time < 3_600_000)
      turns.push(now)
      rates.set(chat, { turns, paused: turns.length >= 120 })
    })
  }

  async deliver(chat: string, target: BackgroundChat): Promise<boolean> {
    const batch = await this.claim(chat)
    if (!batch || !(await target.admit(chat, batch))) return false
    await this.acknowledge(chat, batch.id)
    return true
  }

  resume(chat: string): Promise<void> {
    return this.store.update((state) => {
      state.rates?.delete(chat)
    })
  }
}
