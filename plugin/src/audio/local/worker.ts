import { loadSpeechEngine } from './engine'
import { speechFiles, verifySpeechFile } from './models'

export interface SpeechWorkerRequest {
  wasm?: ArrayBuffer
  files?: ArrayBuffer[]
  file?: 'start' | 'push' | 'finish'
  wav?: ArrayBuffer
  language: string
  live?: 'start' | 'push'
  pcm?: Float32Array
}

let engine: Awaited<ReturnType<typeof loadSpeechEngine>> | undefined
let file: ReturnType<NonNullable<typeof engine>['openFile']> | undefined
let live: ReturnType<NonNullable<typeof engine>['live']> | undefined
self.onmessage = async ({ data }: MessageEvent<SpeechWorkerRequest>) => {
  try {
    let loadMs = 0
    if (data.wasm && data.files) {
      const expected = speechFiles(data.language)
      if (data.files.length !== expected.length) throw new Error('Incomplete local speech model')
      for (const [index, file] of expected.entries()) {
        await verifySpeechFile(file, data.files[index])
      }
      const start = performance.now()
      engine = await loadSpeechEngine(data.wasm, data.files)
      loadMs = performance.now() - start
    }
    if (!engine) throw new Error('Local speech engine is unavailable')
    if (data.live === 'start') {
      live = engine.live(data.language)
      self.postMessage({ events: [], loadMs })
      return
    }
    if (data.live === 'push' && data.pcm && live) {
      const start = performance.now()
      const events = live.push(data.pcm)
      self.postMessage({ events, pushMs: performance.now() - start })
      return
    }
    if (data.file === 'start') {
      file = engine.openFile(data.language)
      self.postMessage({ next: true })
      return
    }
    if (!file) throw new Error('Missing local speech audio')
    if (data.file === 'push' && data.wav) {
      const wav = new DataView(data.wav)
      const pcm = new Float32Array(wav.byteLength / 2)
      for (let i = 0; i < pcm.length; i++) pcm[i] = wav.getInt16(i * 2, true) / 32768
      file.push(pcm)
      self.postMessage({ next: true })
      return
    }
    if (data.file === 'finish') {
      const text = file.finish()
      file.close()
      file = undefined
      self.postMessage({ text })
    }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
