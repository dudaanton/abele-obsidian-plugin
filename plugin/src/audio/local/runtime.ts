import SpeechWorker from './worker?worker&inline'
import readWasm from './tinyasr.wasm?packed'
import { downloadSpeechFile, speechFiles, speechModelId } from './models'
import { indexedSpeechStore } from './store'
import { applySpeechEvents, LiveSpeechQueue, type SpeechEvent, type SpeechText } from './liveState'

export const supportsLocalSpeech = () =>
  typeof WebAssembly !== 'undefined' &&
  typeof indexedDB !== 'undefined' &&
  typeof Worker !== 'undefined' &&
  typeof crypto !== 'undefined' &&
  Boolean(crypto.subtle)

export const speechStore = (language = 'en') => indexedSpeechStore(indexedDB, language)

export async function downloadLocalSpeech(
  signal: AbortSignal,
  progress: (bytes: number) => void,
  language = 'en'
) {
  const download = () => fetchAndStore(signal, progress, language)
  if (navigator.locks) {
    await navigator.locks.request(
      'abele-local-speech-model-' + speechModelId(language),
      { signal },
      download
    )
  } else {
    await download()
  }
}

async function fetchAndStore(
  signal: AbortSignal,
  progress: (bytes: number) => void,
  language: string
) {
  const store = speechStore(language)
  if (await store.has()) return
  const files: ArrayBuffer[] = []
  const request = window.fetch.bind(window)
  let total = 0
  for (const file of speechFiles(language)) {
    files.push(
      await downloadSpeechFile(
        file,
        signal,
        (bytes) => {
          total += bytes
          progress(total)
        },
        request
      )
    )
  }
  await store.write(files, signal)
}

export class MissingSpeechModel extends Error {}

let worker: Worker | undefined
let workerModel: string | undefined
let timer: number | undefined
let active: AbortController | undefined

function releaseWorker() {
  window.clearTimeout(timer)
  worker?.terminate()
  worker = undefined
  workerModel = undefined
}

export function stopLocalSpeech() {
  for (const close of liveSessions) close()
  active?.abort()
  releaseWorker()
}

const liveSessions = new Set<() => void>()

export function openLiveSpeech(
  language: string,
  update: (text: SpeechText) => void,
  ended: () => void
) {
  if (!supportsLocalSpeech() || liveSessions.size || active) return
  releaseWorker()
  let session: Worker | undefined
  let closed = false
  let text: SpeechText = { settled: '', partial: '' }
  const queue = new LiveSpeechQueue((pcm) => {
    session?.postMessage({ live: 'push', pcm, language }, [pcm.buffer])
  })
  const close = () => {
    if (closed) return
    closed = true
    queue.clear()
    session?.terminate()
    session = undefined
    liveSessions.delete(close)
    ended()
  }
  liveSessions.add(close)
  void (async () => {
    const files = await speechStore(language).read()
    if (closed || !files) return close()
    const wasm = readWasm().slice().buffer
    session = new SpeechWorker()
    session.onerror = close
    session.onmessageerror = close
    session.onmessage = ({ data }: MessageEvent<{ events?: SpeechEvent[]; error?: string }>) => {
      if (!data.events) return close()
      if (data.events.length) {
        text = applySpeechEvents(text, data.events)
        update(text)
      }
      queue.advance()
    }
    session.postMessage({ live: 'start', language, wasm, files }, [wasm, ...files])
  })().catch(close)
  return {
    push(pcm: Float32Array) {
      if (!closed && !queue.push(pcm)) close()
    },
    pause: (paused: boolean) => queue.pause(paused),
    close,
  }
}

export async function recognizeLocalSpeech(
  wav: Uint8Array,
  language: string,
  signal?: AbortSignal
) {
  if (active) throw new Error('Local recognition is already running')
  signal?.throwIfAborted()
  const controller = new AbortController()
  active = controller
  const abort = () => controller.abort(signal?.reason)
  signal?.addEventListener('abort', abort, { once: true })
  window.clearTimeout(timer)
  try {
    const store = speechStore(language)
    if (!(await store.has())) throw new MissingSpeechModel()
    controller.signal.throwIfAborted()
    const model = speechModelId(language)
    if (workerModel !== model) releaseWorker()
    const files = worker ? undefined : await store.read()
    controller.signal.throwIfAborted()
    if (!worker && !files) throw new MissingSpeechModel()
    const wasm = files ? readWasm().slice().buffer : undefined
    // Keep ownership of the recording with the caller so it can retry after cancellation.
    const recording = wav.slice().buffer
    const session = (worker ??= new SpeechWorker())
    workerModel = model
    return await new Promise<string>((resolve, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(new DOMException('Recognition cancelled', 'AbortError')),
        {
          once: true,
        }
      )
      session.onmessage = ({ data }: MessageEvent<{ text?: string; error?: string }>) => {
        if (data.error !== undefined) reject(new Error(data.error))
        else resolve(data.text ?? '')
      }
      session.onerror = (error) => reject(new Error(error.message))
      session.onmessageerror = () => reject(new Error('Cannot read local recognition result'))
      session.postMessage(
        { wasm, files, wav: recording, language },
        wasm && files ? [recording, wasm, ...files] : [recording]
      )
    })
  } catch (error) {
    releaseWorker()
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
    active = undefined
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      timer = window.setTimeout(releaseWorker, 60_000)
    }
  }
}
