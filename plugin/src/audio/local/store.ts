import { speechModelId } from './models'

export interface SpeechStore {
  has(): Promise<boolean>
  read(): Promise<ArrayBuffer[] | undefined>
  write(files: ArrayBuffer[], signal: AbortSignal): Promise<void>
  remove(): Promise<void>
}

/** One transaction publishes all verified files together. Interrupted downloads leave no entry. */
export function indexedSpeechStore(storage: IDBFactory, language = 'en'): SpeechStore {
  const id = speechModelId(language)
  async function operation<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
    signal?: AbortSignal
  ): Promise<T> {
    signal?.throwIfAborted()
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = storage.open('abele-local-speech', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('models')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => resolve(open.result)
    })
    try {
      signal?.throwIfAborted()
      return await new Promise<T>((resolve, reject) => {
        const transaction = db.transaction('models', mode)
        const request = run(transaction.objectStore('models'))
        const abort = () => transaction.abort()
        signal?.addEventListener('abort', abort, { once: true })
        transaction.oncomplete = () => {
          signal?.removeEventListener('abort', abort)
          resolve(request.result)
        }
        transaction.onabort = () => {
          signal?.removeEventListener('abort', abort)
          reject(
            signal?.aborted
              ? new DOMException('Model storage cancelled', 'AbortError')
              : (transaction.error ?? request.error ?? new Error('Model storage failed'))
          )
        }
      })
    } finally {
      db.close()
    }
  }
  return {
    has: async () => Boolean(await operation('readonly', (store) => store.count(id))),
    read: () => operation('readonly', (store) => store.get(id)),
    write: async (files, signal) => {
      await operation('readwrite', (store) => store.put(files, id), signal)
    },
    remove: async () => {
      await operation('readwrite', (store) => store.delete(id))
    },
  }
}
