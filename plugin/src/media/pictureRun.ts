import { Notice, type App, type Vault } from 'obsidian'
import { reactive } from 'vue'
import { t } from '@/i18n'
import { formatBytes } from '@/helpers/displayFormat'
import type { PictureReason, PictureSnapshot } from './shrinkBatch'
import { unfinishedPictureWrite, withPictureWork } from './shrinkWork'

const runs = new WeakMap<Vault, PictureRun>()

export function pictureRun(vault: Vault): PictureRun {
  let run = runs.get(vault)
  if (!run) {
    run = new PictureRun()
    runs.set(vault, run)
  }
  return run
}

export function unloadPictureRun(vault: Vault) {
  runs.get(vault)?.unload()
  runs.delete(vault)
}

export class PictureRun {
  readonly state = reactive({
    phase: 'idle' as 'idle' | 'running' | 'result',
    finish: undefined as 'complete' | 'stopped' | 'storage' | undefined,
    recoveryPath: undefined as string | undefined,
    stop: false,
    done: 0,
    total: 0,
    replaced: 0,
    saved: 0,
    skipped: [] as { item: PictureSnapshot; reason: PictureReason }[],
  })
  private viewers = 0
  private unloaded = false
  private stopSignal?: AbortController

  attach() {
    this.viewers++
    return () => this.viewers--
  }

  savingLabel() {
    return t('screens.shrink.saved', {
      count: this.state.replaced,
      size: formatBytes(this.state.saved),
    })
  }

  clearResult() {
    if (this.state.phase === 'result') this.state.phase = 'idle'
  }

  unload() {
    this.unloaded = true
    this.stopSignal?.abort()
  }

  requestStop() {
    this.state.stop = true
    this.stopSignal?.abort()
  }

  async start(
    app: App,
    items: readonly PictureSnapshot[],
    options: { largest: number; mobile: boolean; keep: boolean },
    previewWork?: Promise<void>
  ) {
    const state = this.state
    if (
      state.phase === 'running' ||
      this.unloaded ||
      !items.length ||
      unfinishedPictureWrite(app.vault)
    )
      return
    const stop = new AbortController()
    this.stopSignal = stop
    Object.assign(state, {
      phase: 'running',
      finish: undefined,
      recoveryPath: undefined,
      stop: false,
      done: 0,
      total: items.length,
      replaced: 0,
      saved: 0,
      skipped: [],
    })
    try {
      await withPictureWork(app.vault, async () => {
        await previewWork
        if (this.unloaded) return
        const { shrinkVaultPictures } = await import('./shrinkVaultPictures')
        const result = await shrinkVaultPictures(
          app,
          items,
          {
            ...options,
            stopped: () => state.stop,
            stopSignal: stop.signal,
            cancelled: () => this.unloaded,
          },
          (item, result) => {
            state.done++
            if ('saved' in result) {
              state.replaced++
              state.saved += result.saved
            } else state.skipped.push({ item, reason: result.reason })
          }
        )
        state.finish = result.finish
        state.recoveryPath = result.recoveryPath
      })
    } catch (error) {
      console.debug('[abele] Could not finish shrinking pictures', error)
      state.finish = 'storage'
    } finally {
      this.stopSignal = undefined
      state.phase = 'result'
      if (!this.unloaded && !this.viewers) {
        const label = this.savingLabel()
        new Notice(state.finish === 'storage' ? label + '\n' + t('screens.shrink.storage') : label)
      }
    }
  }
}
