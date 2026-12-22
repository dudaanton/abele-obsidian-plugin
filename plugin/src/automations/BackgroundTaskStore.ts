import type { TaskState, TaskStore } from './BackgroundTasks'

export class BackgroundTaskStore implements TaskStore {
  private database?: Promise<IDBDatabase>

  constructor(
    private readonly factory: IDBFactory,
    private readonly vaultId: string
  ) {}

  private open(): Promise<IDBDatabase> {
    return (this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(`abele-background-tasks:${this.vaultId}`, 1)
      request.onupgradeneeded = () => request.result.createObjectStore('inbox')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result)
    }))
  }

  async close(): Promise<void> {
    const database = this.database
    this.database = undefined
    ;(await database)?.close()
  }

  async update<T>(change: (state: TaskState) => T): Promise<T> {
    const database = await this.open()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('inbox', 'readwrite', { durability: 'strict' })
      const store = transaction.objectStore('inbox')
      const request = store.get('state')
      let result: T
      let failure: unknown
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () =>
        reject(
          failure instanceof Error
            ? failure
            : (transaction.error ?? new Error('Inbox transaction aborted'))
        )
      request.onsuccess = () => {
        try {
          const state: TaskState = (request.result as TaskState | undefined) ?? {
            tasks: new Map(),
            inbox: [],
            sequence: 0,
            batches: new Map(),
          }
          result = change(state)
          store.put(state, 'state')
        } catch (error) {
          failure = error
          transaction.abort()
        }
      }
    })
  }
}
