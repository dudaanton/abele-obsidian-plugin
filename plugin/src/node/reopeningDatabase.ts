import { lostTransaction } from '@/sync/idbRequests'

/** One IndexedDB connection that is opened again after the browser takes it away: iOS drops
 * it with the app in the background, and another window's upgrade closes it. */
export class ReopeningDatabase {
  private opening?: Promise<IDBDatabase>
  /** The open connection itself: work on it begins at once, in the caller's own turn. */
  private live?: IDBDatabase
  private closed = false
  constructor(private readonly connect: () => Promise<IDBDatabase>) {}

  open(): Promise<IDBDatabase> {
    if (this.opening) return this.opening
    if (this.closed) return Promise.reject(new Error('The database is closed'))
    const opening = this.connect().then((db) => {
      this.live = db
      db.onclose = () => this.forget(opening)
      db.onversionchange = () => {
        this.forget(opening)
        db.close()
      }
      return db
    })
    // A failed open is not remembered: the next caller tries afresh.
    opening.catch(() => this.forget(opening))
    return (this.opening = opening)
  }

  private forget(opening: Promise<IDBDatabase>): void {
    // After an explicit close the dead handle stays, so a late caller cannot reopen it.
    if (this.closed || this.opening !== opening) return
    this.opening = undefined
    this.live = undefined
  }

  /** `run` receives the transaction in the task that began it. Only a transaction that could
   * not start is tried again, so no caller's work ever runs twice. */
  async transaction<T>(
    stores: string | string[],
    mode: IDBTransactionMode,
    options: IDBTransactionOptions | undefined,
    run: (tx: IDBTransaction, db: IDBDatabase) => Promise<T>
  ): Promise<T> {
    for (let retried = false; ; retried = true) {
      const opening = this.open()
      const db = this.live ?? (await opening)
      let tx: IDBTransaction
      try {
        tx = db.transaction(stores, mode, options)
      } catch (error) {
        const dead = (error as { name?: string })?.name === 'InvalidStateError'
        if (this.closed || retried || !(dead || lostTransaction(error))) throw error
        console.debug('[Abele] storage connection was lost; reopening', error)
        this.forget(opening)
        db.close()
        continue
      }
      try {
        return await run(tx, db)
      } catch (error) {
        // The work may have started, so it is not repeated; the next call gets a new handle.
        if (lostTransaction(error)) this.forget(opening)
        throw error
      }
    }
  }

  close(): void {
    this.closed = true
    if (this.live) return this.live.close()
    void this.opening?.then(
      (db) => db.close(),
      () => {}
    )
  }
}
