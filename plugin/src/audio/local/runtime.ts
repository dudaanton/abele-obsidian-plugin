import { wavPieces, type SpeechPieces } from './filePieces'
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
    await navigator.locks.request('abele-local-speech-download', { signal }, download)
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
  const common = await store.readShared()
  if (common) {
    total = common.reduce((sum, file) => sum + file.byteLength, 0)
    progress(total)
  }
  for (const file of common ? speechFiles(language).slice(0, 1) : speechFiles(language)) {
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
  await store.write(common ? [...files, ...common] : files, signal)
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

export const localSpeechGeneration = () => speechGeneration

export function stopLocalSpeech() {
  speechGeneration++
  for (const ready of waiting) ready(true)
  for (const close of liveSessions) close()
  active?.abort()
  releaseWorker()
}

const liveSessions = new Set<() => void>()

export function openLiveSpeech(
  language: string,
  update: (text: SpeechText) => void,
  ended: (failed: boolean) => void,
  measure?: (timing: { loadMs?: number; pushMs?: number }) => void
) {
  if (!supportsLocalSpeech() || liveSessions.size || reserved) return
  releaseWorker()
  let session: Worker | undefined
  let closed = false
  let text: SpeechText = { settled: '', partial: '' }
  const queue = new LiveSpeechQueue((pcm) => {
    session?.postMessage({ live: 'push', pcm, language }, [pcm.buffer])
  })
  const close = (failed = false) => {
    if (closed) return
    closed = true
    queue.clear()
    session?.terminate()
    session = undefined
    liveSessions.delete(close)
    ended(failed)
  }
  liveSessions.add(close)
  void (async () => {
    const files = await speechStore(language).read()
    if (closed || !files) return close()
    const wasm = readWasm().slice().buffer
    session = new SpeechWorker()
    session.onerror = () => close(true)
    session.onmessageerror = () => close(true)
    session.onmessage = ({
      data,
    }: MessageEvent<{ events?: SpeechEvent[]; loadMs?: number; pushMs?: number }>) => {
      if (closed) return
      if (!data.events) return close(true)
      measure?.({ loadMs: data.loadMs, pushMs: data.pushMs })
      if (data.events.length) {
        text = applySpeechEvents(text, data.events)
        update(text)
      }
      queue.advance()
    }
    session.postMessage({ live: 'start', language, wasm, files }, [wasm, ...files])
  })().catch(() => close(true))
  return {
    push(pcm: Float32Array) {
      if (!closed && !queue.push(pcm)) close(true)
    },
    pause: (paused: boolean) => queue.pause(paused),
    close,
  }
}

let reserved = false
let speechGeneration = 0
const waiting = new Set<(unloaded?: boolean) => void>()

function releaseSpeechTurn() {
  const next = waiting.values().next().value
  if (next) next()
  else reserved = false
}

function waitForSpeechTurn(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  if (!reserved) {
    reserved = true
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const cancel = () => ready(true)
    const ready = (unloaded = false) => {
      waiting.delete(ready)
      signal?.removeEventListener('abort', cancel)
      if (unloaded) reject(new DOMException('Recognition cancelled', 'AbortError'))
      else resolve()
    }
    waiting.add(ready)
    signal?.addEventListener('abort', cancel, { once: true })
  })
}

export async function recognizeLocalSpeech(
  wav: Uint8Array | (() => Promise<SpeechPieces>),
  language: string,
  signal?: AbortSignal
) {
  const generation = speechGeneration
  await waitForSpeechTurn(signal)
  const controller = new AbortController()
  active = controller
  const abort = () => controller.abort(signal?.reason)
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort, { once: true })
  window.clearTimeout(timer)
  let pendingRead: Promise<void> | undefined
  try {
    if (speechGeneration !== generation) controller.abort()
    controller.signal.throwIfAborted()
    const store = speechStore(language)
    const model = speechModelId(language)
    if (workerModel !== model) releaseWorker()
    const files = worker ? undefined : await store.read()
    controller.signal.throwIfAborted()
    if (worker ? !(await store.has()) : !files) throw new MissingSpeechModel()
    controller.signal.throwIfAborted()
    const wasm = files ? readWasm().slice().buffer : undefined
    // Keep ownership of the recording with the caller so it can retry after cancellation.
    const input = typeof wav === 'function' ? await wav() : wavPieces(wav)
    const pieces =
      Symbol.asyncIterator in input ? input[Symbol.asyncIterator]() : input[Symbol.iterator]()
    controller.signal.throwIfAborted()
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
      session.onmessage = ({
        data,
      }: MessageEvent<{ text?: string; error?: string; next?: boolean }>) => {
        if (data.error !== undefined) reject(new Error(data.error))
        else if (data.next) {
          pendingRead = Promise.resolve()
            .then(() => {
              controller.signal.throwIfAborted()
              return pieces.next()
            })
            .then((piece) => {
              controller.signal.throwIfAborted()
              if (piece.done) session.postMessage({ file: 'finish', language })
              else session.postMessage({ file: 'push', wav: piece.value, language }, [piece.value])
            })
            .catch(reject)
        } else resolve(data.text ?? '')
      }
      session.onerror = (error) => reject(new Error(error.message))
      session.onmessageerror = () => reject(new Error('Cannot read local recognition result'))
      session.postMessage(
        { wasm, files, file: 'start', language },
        wasm && files ? [wasm, ...files] : []
      )
    })
  } catch (error) {
    releaseWorker()
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
    await pendingRead
    active = undefined
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      timer = window.setTimeout(releaseWorker, 60_000)
    }
    releaseSpeechTurn()
  }
}
