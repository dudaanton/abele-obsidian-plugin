import { reactive, shallowReactive } from 'vue'
import { speechFiles, speechModelId } from './models'
import { downloadLocalSpeech, speechStore } from './runtime'

interface ModelStatus {
  ready: boolean
  loaded: boolean
  error?: unknown
  revision: number
}

export const MODEL_DOWNLOAD_CHANNEL = 'abele-local-models'
function notifyWindows() {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(MODEL_DOWNLOAD_CHANNEL)
  channel.postMessage(null)
  channel.close()
}

function createWindowDownloads() {
  const state = shallowReactive<{ active?: { controller: AbortController; percent: number } }>({})
  const models = new Map<string, ModelStatus>()

  function model(language: string) {
    const id = speechModelId(language)
    let status = models.get(id)
    if (!status) {
      status = reactive<ModelStatus>({ ready: false, loaded: false, revision: 0 })
      models.set(id, status)
    }
    return status
  }

  async function refresh(language: string) {
    const status = model(language)
    const revision = status.revision
    try {
      const ready = await speechStore(language).has()
      if (status.revision === revision) {
        status.ready = ready
        if (ready) status.error = undefined
      }
    } catch (error) {
      if (status.revision === revision) status.error = error
    } finally {
      status.loaded = true
    }
  }

  async function start(language: string) {
    if (state.active) return
    const status = model(language)
    const controller = new AbortController()
    const total = speechFiles(language).reduce((sum, file) => sum + file.size, 0)
    state.active = { controller, percent: 0 }
    running.add(controller)
    status.revision++
    status.error = undefined
    try {
      await downloadLocalSpeech(
        controller.signal,
        (bytes) => {
          state.active = { controller, percent: Math.floor((bytes / total) * 100) }
        },
        language
      )
      if (!controller.signal.aborted) {
        status.revision++
        status.ready = true
        status.error = undefined
        notifyWindows()
      }
    } catch (error) {
      if (!controller.signal.aborted) status.error = error
    } finally {
      running.delete(controller)
      state.active = undefined
    }
  }

  async function remove(language: string) {
    const status = model(language)
    try {
      await speechStore(language).remove()
      status.revision++
      status.ready = false
      notifyWindows()
      status.error = undefined
    } catch (error) {
      status.error = error
    }
  }

  return { state, model, refresh, start, remove }
}

const byWindow = new WeakMap<Window, ReturnType<typeof createWindowDownloads>>()
const running = new Set<AbortController>()

export function modelDownloads(win: Window) {
  let downloads = byWindow.get(win)
  if (!downloads) {
    downloads = createWindowDownloads()
    byWindow.set(win, downloads)
  }
  return downloads
}

export function stopModelDownloads() {
  for (const controller of running) controller.abort()
}
