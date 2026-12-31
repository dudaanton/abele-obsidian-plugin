import SpeechWorker from './worker?worker&inline'
import readWasm from './tinyasr.wasm?packed'
import { downloadSpeechFile, SPEECH_FILES } from './models'
import { indexedSpeechStore } from './store'

export const supportsLocalSpeech = () =>
  typeof WebAssembly !== 'undefined' &&
  typeof indexedDB !== 'undefined' &&
  typeof Worker !== 'undefined' &&
  typeof crypto !== 'undefined' &&
  Boolean(crypto.subtle)

export const speechStore = () => indexedSpeechStore(indexedDB)

export async function downloadLocalSpeech(signal: AbortSignal, progress: (bytes: number) => void) {
  const download = () => fetchAndStore(signal, progress)
  if (navigator.locks) {
    await navigator.locks.request('abele-local-speech-model', { signal }, download)
  } else {
    await download()
  }
}

async function fetchAndStore(signal: AbortSignal, progress: (bytes: number) => void) {
  const store = speechStore()
  if (await store.has()) return
  const files: ArrayBuffer[] = []
  const request = window.fetch.bind(window)
  let total = 0
  for (const file of SPEECH_FILES) {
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
let timer: number | undefined
let active: AbortController | undefined

function releaseWorker() {
  window.clearTimeout(timer)
  worker?.terminate()
  worker = undefined
}

export function stopLocalSpeech() {
  active?.abort()
  releaseWorker()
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
    const store = speechStore()
    if (!(await store.has())) throw new MissingSpeechModel()
    controller.signal.throwIfAborted()
    const files = worker ? undefined : await store.read()
    controller.signal.throwIfAborted()
    if (!worker && !files) throw new MissingSpeechModel()
    const wasm = files ? readWasm().slice().buffer : undefined
    // Keep ownership of the recording with the caller so it can retry after cancellation.
    const recording = wav.slice().buffer
    const session = (worker ??= new SpeechWorker())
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
