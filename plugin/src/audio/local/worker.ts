import { loadSpeechEngine } from './engine'
import { speechFiles, verifySpeechFile } from './models'

export interface SpeechWorkerRequest {
  wasm?: ArrayBuffer
  files?: ArrayBuffer[]
  wav?: ArrayBuffer
  language: string
  live?: 'start' | 'push'
  pcm?: Float32Array
}

let engine: Awaited<ReturnType<typeof loadSpeechEngine>> | undefined
let live: ReturnType<NonNullable<typeof engine>['live']> | undefined
self.onmessage = async ({ data }: MessageEvent<SpeechWorkerRequest>) => {
  try {
    if (data.wasm && data.files) {
      const expected = speechFiles(data.language)
      if (data.files.length !== expected.length) throw new Error('Incomplete local speech model')
      for (const [index, file] of expected.entries()) {
        await verifySpeechFile(file, data.files[index])
      }
      engine = await loadSpeechEngine(data.wasm, data.files)
    }
    if (!engine) throw new Error('Local speech engine is unavailable')
    if (data.live === 'start') {
      live = engine.live(data.language)
      self.postMessage({ events: [] })
      return
    }
    if (data.live === 'push' && data.pcm && live) {
      self.postMessage({ events: live.push(data.pcm) })
      return
    }
    if (!data.wav) throw new Error('Missing local speech audio')
    // The recorder emits canonical 16-bit, 16 kHz, mono PCM with a 44-byte WAV header.
    const wav = new DataView(data.wav)
    const pcm = new Float32Array((wav.byteLength - 44) / 2)
    for (let i = 0; i < pcm.length; i++) pcm[i] = wav.getInt16(44 + i * 2, true) / 32768
    self.postMessage({ text: engine.recognize(pcm, data.language) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
