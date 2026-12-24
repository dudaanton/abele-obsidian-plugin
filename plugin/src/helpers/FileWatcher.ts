import { App, debounce, TFile } from 'obsidian'
import { comparePaths } from './pathsHelpers'
import { VaultWatcherWrapper } from './VaultWatcherWrapper'

type FileChangeType = 'modify' | 'rename' | 'delete'

export interface FileChangeEvent {
  type: FileChangeType
  file?: TFile
  oldPath?: string
  newPath?: string
}

/**
 * What an entity does with the events of its note: a rename is followed at once, the reload waits
 * for the note to settle. Followed with the reload, a rename was lost to an edit right after it.
 */
export function followAndReload(
  follow: (newPath: string) => void,
  reload: () => void,
  delay: number
): (event: FileChangeEvent) => void {
  const later = debounce(reload, delay, true)
  return (event) => {
    if (event.oldPath && event.newPath && event.oldPath !== event.newPath) follow(event.newPath)
    later()
  }
}

export class FileWatcher {
  private app: App
  private filePath: string
  private callback: (event: FileChangeEvent) => void
  private callbackId: symbol
  private isActive = false

  /**
   * `onMetadata` runs when Obsidian has indexed the note, which may be long after its `modify`:
   * what a reader took from the metadata cache before then is the previous version.
   */
  constructor(
    app: App,
    filePath: string,
    callback: (event: FileChangeEvent) => void,
    private readonly onMetadata?: () => void
  ) {
    this.app = app
    this.filePath = filePath
    this.callback = callback
    this.startWatching()
  }

  private startWatching(): void {
    if (this.isActive) return

    this.callbackId = VaultWatcherWrapper.getInstance().registerCallback((event) => {
      if (event.type === 'modify') {
        const { file } = event
        if (file instanceof TFile && comparePaths(file.path, this.filePath)) {
          this.callback({
            type: 'modify',
            file,
            newPath: file.path,
          })
        }
      }

      if (event.type === 'rename') {
        const { oldPath, file } = event
        if (comparePaths(oldPath, this.filePath) && file instanceof TFile) {
          this.filePath = file.path
          // keep the dispatch index in sync with the new path
          VaultWatcherWrapper.getInstance().updateCallbackPath(this.callbackId, this.filePath)

          this.callback({
            type: 'rename',
            file,
            oldPath,
            newPath: file.path,
          })
        }
      }

      if (event.type === 'delete') {
        const { file } = event
        if (file instanceof TFile && comparePaths(file.path, this.filePath)) {
          this.callback({
            type: 'delete',
            oldPath: file.path,
          })

          this.cleanup()
        }
      }
      // never pass undefined: that would register this watcher as a wildcard subscriber
    }, this.filePath ?? '')
    if (this.onMetadata)
      VaultWatcherWrapper.getInstance().registerMetadataCallback(
        this.callbackId,
        this.onMetadata,
        this.filePath ?? ''
      )

    this.isActive = true
  }

  getCurrentPath(): string {
    return this.filePath
  }

  async fileExists(): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(this.filePath)
    return file instanceof TFile
  }

  getFile(): TFile | null {
    const file = this.app.vault.getAbstractFileByPath(this.filePath)
    return file instanceof TFile ? file : null
  }

  cleanup(): void {
    if (!this.isActive) return

    if (this.callbackId) {
      VaultWatcherWrapper.getInstance().removeCallback(this.callbackId)
      this.callbackId = null
    }
    this.isActive = false
  }

  restart(newPath?: string): void {
    this.cleanup()

    if (newPath) {
      this.filePath = newPath
    }

    this.startWatching()
  }
}
