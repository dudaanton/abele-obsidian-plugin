/**
 * The one store of bookmarks for the plugin: a JSON file in the vault beside the book places'
 * (`abele-book-bookmarks.json`, in the folder the places file is set to), so they reach the other
 * devices the way the places do. `book-bookmarks.backup.json`, in the plugin's own folder, is
 * written just before it, on this device only.
 *
 * The file changing on disk — another device's bookmarks arriving — is heard; the places file
 * set to another folder takes the bookmarks along.
 */
import { Notice, normalizePath, TFile, type Plugin, type App, type Events } from 'obsidian'
import { watch } from 'vue'
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import { settingsSlice } from '@/composables/settingsSlice'
import { BookBookmarks, type BookmarkStorage } from './bookmarks'
import { MOVE_AFTER_MS, type PlacesAdapter } from './places'
import { placesPathOf, type ReaderSettings } from './settings'
import { currentReaderSettings } from './currentSettings'

export const BOOKMARKS_FILE = 'abele-book-bookmarks.json'

/** The bookmarks file: beside the places file, whatever that is called. */
export function bookmarksPathOf(settings: ReaderSettings): string {
  const places = placesPathOf(settings)
  const slash = places.lastIndexOf('/')
  return slash < 0 ? BOOKMARKS_FILE : `${places.slice(0, slash)}/${BOOKMARKS_FILE}`
}

const writeQueues = new WeakMap<object, Map<string, Promise<void>>>()

/** The bookmarks kept at `path` in the vault, with this device's backup in `dir`. */
export function bookmarkFiles(
  adapter: PlacesAdapter,
  dir: string,
  path: string,
  serializationKey: object = adapter
): BookmarkStorage {
  const backup = `${dir}/book-bookmarks.backup.json`
  const readIf = async (file: string) => ((await adapter.exists(file)) ? adapter.read(file) : null)
  return {
    withWriteLock: (write) => {
      let queues = writeQueues.get(serializationKey)
      if (!queues) writeQueues.set(serializationKey, (queues = new Map()))
      const work = (queues.get(path) ?? Promise.resolve()).then(write)
      const tail = work.then(
        () => {},
        () => {}
      )
      queues.set(path, tail)
      void tail.then(() => {
        if (queues.get(path) === tail) queues.delete(path)
      })
      return work
    },
    read: (copy) => readIf(copy === 'backup' ? backup : path),
    stat: adapter.stat ? () => adapter.stat(path) : undefined,
    write: async (data, copy) => {
      if (copy === 'backup') return adapter.write(backup, data)
      const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
      if (folder && !(await adapter.exists(folder))) await adapter.mkdir(folder)
      await adapter.write(path, data)
    },
  }
}

let bookmarks: BookBookmarks | null = null
let serializationKey: object = {}

export function initBookBookmarks(plugin: Plugin): BookBookmarks {
  const { vault } = plugin.app
  const dir = plugin.manifest.dir ?? `${vault.configDir}/plugins/abele`
  const pathNow = () => normalizePath(bookmarksPathOf(currentReaderSettings()))
  let path = pathNow()
  const key = (serializationKey = {})
  const store = new BookBookmarks(bookmarkFiles(vault.adapter, dir, path, key))
  bookmarks = store

  const heard = (file: unknown) => {
    if (file instanceof TFile && file.path === path) void store.refresh()
  }
  plugin.registerEvent(vault.on('modify', heard))
  plugin.registerEvent(vault.on('create', heard))
  // Some external writes to unindexed JSON arrive by path, without a TFile event. A direct
  // disk replacement can deliver neither event; open books also check the file's stat.
  plugin.registerEvent(
    (vault as Events).on('raw', (changed: unknown) => {
      if (changed === path) void store.refresh()
    })
  )

  const move = async () => {
    const next = pathNow()
    if (next === path) return
    const old = path
    let moved: boolean
    try {
      moved = await store.moveTo(bookmarkFiles(vault.adapter, dir, next, key))
    } catch (e) {
      new Notice(t('reader.bookmarks.not-moved', { old, next, reason: errorWords(e) }))
      return
    }
    if (!moved) {
      new Notice(t('screens.book.bookmarksStay', { old, next }))
      return
    }
    path = next
    await vault.adapter.remove(old).catch((): void => {})
  }
  let timer = 0
  const stop = watch(settingsSlice(pathNow), () => {
    window.clearTimeout(timer)
    timer = window.setTimeout((): void => void move(), MOVE_AFTER_MS)
  })
  plugin.register(() => {
    stop()
    window.clearTimeout(timer)
    bookmarks = null
  })
  return store
}

/** The store, once the plugin has loaded; null before, and in tests that do not make one. */
export const bookBookmarks = (): BookBookmarks | null => bookmarks

/** Flush pending reader edits first; the agent's writer owns only its subsequent persistence. */
export async function bookBookmarkWriter(app: App): Promise<BookBookmarks | null> {
  if (!bookmarks) return null
  const key = serializationKey
  const path = normalizePath(bookmarksPathOf(currentReaderSettings()))
  await bookmarks.flush()
  return new BookBookmarks(
    bookmarkFiles(app.vault.adapter, `${app.vault.configDir}/plugins/abele`, path, key)
  )
}
