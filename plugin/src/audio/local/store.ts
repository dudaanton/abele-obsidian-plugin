import { LOCAL_LANGUAGES, SPEECH_PACKS, speechFiles, speechModelId } from './models'

export interface SpeechStore {
  has(): Promise<boolean>
  readShared(): Promise<ArrayBuffer[] | undefined>
  read(): Promise<ArrayBuffer[] | undefined>
  write(files: ArrayBuffer[], signal: AbortSignal): Promise<void>
  remove(): Promise<void>
}

/** One transaction publishes all verified files together. Interrupted downloads leave no entry. */
export function indexedSpeechStore(storage: IDBFactory, language = 'en'): SpeechStore {
  const id = speechModelId(language)
  const shared = speechFiles(language)
    .slice(1)
    .map((file) => file.hash)
    .join(':')
  const suffix = ':' + shared
  const valid = new Set([
    shared,
    ...SPEECH_PACKS.map((pack) => pack.hash + suffix),
    ...LOCAL_LANGUAGES.map(speechModelId),
  ])
  const prune = (store: IDBObjectStore, afterDelete = false) => {
    const keys = store.getAllKeys()
    keys.onsuccess = () => {
      for (const key of keys.result)
        if (typeof key === 'string' && !valid.has(key)) store.delete(key)
      if (
        afterDelete &&
        !keys.result.some(
          (key) => typeof key === 'string' && key.endsWith(suffix) && valid.has(key)
        )
      ) {
        store.delete(shared)
      }
    }
  }
  const readShared = async () => {
    const saved = await operation<ArrayBuffer[] | undefined>('readonly', (store) =>
      store.get(shared)
    )
    if (saved?.length === 2) return saved
    // Older entries carry their common files in the same record as the pack.
    const keys = await operation<IDBValidKey[]>('readonly', (store) => store.getAllKeys())
    for (const key of keys) {
      if (typeof key !== 'string' || !key.endsWith(suffix) || !valid.has(key)) continue
      const pack = await operation<ArrayBuffer[] | undefined>('readonly', (store) => store.get(key))
      if (pack?.length === 3) return pack.slice(1)
    }
  }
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
  const read = async () => {
    let common: IDBRequest<ArrayBuffer[] | undefined> | undefined
    const pack = await operation<ArrayBuffer[] | undefined>('readonly', (store) => {
      common = store.get(shared)
      return store.get(id)
    })
    if (pack?.length === 3) return pack
    const files = common?.result
    return pack?.length === 1 && files?.length === 2 ? [...pack, ...files] : undefined
  }
  return {
    has: async () => Boolean(await read()),
    readShared,
    read,
    write: async (files, signal) => {
      await operation(
        'readwrite',
        (store) => {
          prune(store)
          if (files.length === 3) {
            store.put(files.slice(1), shared)
            return store.put(files.slice(0, 1), id)
          }
          return store.put(files, id)
        },
        signal
      )
    },
    remove: async () => {
      await operation('readwrite', (store) => {
        const deletion = store.delete(id)
        prune(store, true)
        return deletion
      })
    },
  }
}
