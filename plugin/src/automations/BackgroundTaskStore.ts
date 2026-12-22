import type { TaskState, TaskStore } from './BackgroundTasks'

export class BackgroundTaskStore implements TaskStore {
  private database?: Promise<IDBDatabase>

  constructor(
    private readonly factory: IDBFactory,
    private readonly vaultId: string,
    private readonly onCommit?: () => void
  ) {}

  private open(): Promise<IDBDatabase> {
    return (this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(`abele-background-tasks:${this.vaultId}`, 1)
      request.onupgradeneeded = () => request.result.createObjectStore('inbox')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result)
    }))
  }

  private state?: TaskState
  private inline = false
  private queue: Promise<unknown> = Promise.resolve()

  async close(): Promise<void> {
    await this.queue
    const database = this.database
    this.database = undefined
    this.state = undefined
    const opened = await database
    opened?.close()
  }

  async inspect<T>(read: (state: TaskState) => T): Promise<T> {
    await this.queue
    const state = this.state
    if (state) return read(state)
    return this.update(read)
  }

  update<T>(change: (state: TaskState) => T): Promise<T> {
    const operation = this.queue.then(() => this.apply(change))
    this.queue = operation.catch((): undefined => undefined)
    return operation
  }

  private async apply<T>(change: (state: TaskState) => T): Promise<T> {
    const database = await this.open()
    const previous = (this.state ??= await this.load(database))
    const next = structuredClone(previous)
    const result = change(next)
    const { inbox, ...metadata } = next
    const { inbox: priorRows, ...priorMetadata } = previous
    const pending = inbox.filter((row) => row.pending).map((row) => row.sequence)
    const priorPending = priorRows.filter((row) => row.pending).map((row) => row.sequence)
    const stored = { ...metadata, pending }
    const before = new Set(priorRows.map((row) => row.sequence))
    const after = new Set(inbox.map((row) => row.sequence))
    const added = inbox.filter((row) => this.inline || !before.has(row.sequence))
    const removed = priorRows.filter((row) => !after.has(row.sequence))
    if (
      added.length ||
      removed.length ||
      metadataText(stored) !== metadataText({ ...priorMetadata, pending: priorPending })
    ) {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction('inbox', 'readwrite', { durability: 'strict' })
        transaction.oncomplete = () => resolve()
        transaction.onabort = () =>
          reject(transaction.error ?? new Error('Inbox transaction aborted'))
        const store = transaction.objectStore('inbox')
        store.put(stored, 'state')
        for (const row of added) store.put(row, row.sequence)
        for (const row of removed) store.delete(row.sequence)
      })
      this.inline = false
      this.state = next
      this.onCommit?.()
    }
    return result
  }

  private load(database: IDBDatabase): Promise<TaskState> {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('inbox')
      const store = transaction.objectStore('inbox')
      const state = store.get('state')
      const rows = store.getAll()
      transaction.onabort = () => reject(transaction.error ?? new Error('Inbox read aborted'))
      transaction.oncomplete = () => {
        const saved = state.result as
          | (Omit<TaskState, 'inbox'> & {
              pending?: number[]
              inbox?: TaskState['inbox']
            })
          | undefined
        if (!saved) {
          resolve({ tasks: new Map(), inbox: [], sequence: 0, batches: new Map() })
          return
        }
        const { pending, inbox, ...metadata } = saved
        if (inbox) {
          this.inline = true
          resolve({ ...metadata, inbox })
          return
        }
        const pendingSet = new Set(pending)
        const records = (rows.result as TaskState['inbox']).filter(
          (row) => typeof row.sequence === 'number' && row.record
        )
        resolve({
          ...metadata,
          inbox: records.map((row) => ({
            ...row,
            pending: pendingSet.has(row.sequence),
          })),
        })
      }
    })
  }
}

function metadataText(value: unknown): string {
  return JSON.stringify(value, (_key, field: unknown) =>
    field instanceof Map ? Array.from(field.entries()) : field
  )
}
