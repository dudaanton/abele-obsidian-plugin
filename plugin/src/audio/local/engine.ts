import { gunzipSync } from 'fflate'
import { FILE_SAMPLES } from './filePieces'
import { joinSpeechText } from './speechText'
import type { SpeechEvent } from './liveState'

type Engine = WebAssembly.Exports & {
  memory: WebAssembly.Memory
  tinyasr_alloc(size: number): number
  tinyasr_dealloc(address: number, size: number): void
  tinyasr_load(
    asr: number,
    asrSize: number,
    vad: number,
    vadSize: number,
    error: number,
    capacity: number
  ): number
  tinyasr_set_para(
    model: number,
    data: number,
    size: number,
    error: number,
    capacity: number
  ): number
  tinyasr_file_new(
    model: number,
    language: number,
    config: number,
    error: number,
    capacity: number
  ): number
  tinyasr_file_push(file: number, samples: number, count: number): void
  tinyasr_file_finish(file: number): void
  tinyasr_file_next(file: number): number
  tinyasr_file_free(file: number): void
  tinyasr_session_new(
    model: number,
    language: number,
    beam: number,
    timed: number,
    low: number,
    error: number,
    capacity: number
  ): number
  tinyasr_session_push(session: number, pcm: number, length: number): number
  tinyasr_session_finish(session: number): number
  tinyasr_session_free(session: number): void
}

export async function loadSpeechEngine(wasm: ArrayBuffer, files: ArrayBuffer[]) {
  const { instance } = await WebAssembly.instantiate(wasm, {
    env: { now: () => performance.now() / 1000 },
  })
  const api = instance.exports as Engine
  const decoder = new TextDecoder()
  const capacity = 512
  const allocate = (size: number) => {
    const pointer = api.tinyasr_alloc(size)
    if (!pointer) throw new Error('Local speech engine ran out of memory')
    return pointer
  }
  const error = allocate(capacity)
  const read = (pointer: number) => {
    const bytes = new Uint8Array(api.memory.buffer, pointer)
    const end = bytes.indexOf(0)
    return decoder.decode(bytes.subarray(0, end < 0 ? bytes.length : end))
  }
  const put = (bytes: Uint8Array): [number, number] => {
    const pointer = allocate(bytes.byteLength)
    new Uint8Array(api.memory.buffer, pointer, bytes.byteLength).set(bytes)
    return [pointer, bytes.byteLength]
  }
  const unpack = () => {
    const compressed = files.shift()
    if (!compressed || compressed.byteLength < 18) throw new Error('Incomplete local speech model')
    const size = new DataView(compressed).getUint32(compressed.byteLength - 4, true)
    if (!size || size > 256 * 1024 * 1024) throw new Error('Invalid unpacked speech model size')
    const pointer = allocate(size)
    const output = new Uint8Array(api.memory.buffer, pointer, size)
    gunzipSync(new Uint8Array(compressed), { out: output })
    return [pointer, size] as const
  }
  const asr = unpack()
  const vad = unpack()
  const model = api.tinyasr_load(...asr, ...vad, error, capacity)
  api.tinyasr_dealloc(...asr)
  api.tinyasr_dealloc(...vad)
  if (!model) throw new Error(read(error) || 'Invalid local speech model')
  const paragraphs = unpack()
  const applied = api.tinyasr_set_para(model, ...paragraphs, error, capacity)
  api.tinyasr_dealloc(...paragraphs)
  if (!applied) throw new Error(read(error) || 'Invalid punctuation model')

  return {
    memoryBytes: () => api.memory.buffer.byteLength,
    live(language: string) {
      const code = put(new TextEncoder().encode(language + '\0'))
      const session = api.tinyasr_session_new(model, code[0], 0, 1, 0, error, capacity)
      api.tinyasr_dealloc(...code)
      if (!session) throw new Error(read(error) || 'Cannot start local recognition')
      const events = (pointer: number): SpeechEvent[] =>
        pointer ? (JSON.parse(read(pointer)) as SpeechEvent[]) : []
      return {
        push(pcm: Float32Array) {
          const bytes = put(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength))
          try {
            return events(api.tinyasr_session_push(session, bytes[0], pcm.length))
          } finally {
            api.tinyasr_dealloc(...bytes)
          }
        },
        finish: () => events(api.tinyasr_session_finish(session)),
        close: () => api.tinyasr_session_free(session),
      }
    },
    openFile(language: string) {
      const code = put(new TextEncoder().encode(language + '\0'))
      const file = api.tinyasr_file_new(model, code[0], 0, error, capacity)
      api.tinyasr_dealloc(...code)
      if (!file) throw new Error(read(error) || 'Cannot start local recognition')
      const words: string[] = []
      const drain = () => {
        for (
          let result = api.tinyasr_file_next(file);
          result;
          result = api.tinyasr_file_next(file)
        ) {
          const segment = JSON.parse(read(result)) as { text: string }[]
          words.push(...segment.map((word) => word.text))
        }
      }
      return {
        push(pcm: Float32Array) {
          for (let offset = 0; offset < pcm.length; offset += FILE_SAMPLES) {
            const piece = pcm.subarray(offset, offset + FILE_SAMPLES)
            const samples = put(new Uint8Array(piece.buffer, piece.byteOffset, piece.byteLength))
            try {
              api.tinyasr_file_push(file, samples[0], piece.length)
              drain()
            } finally {
              api.tinyasr_dealloc(...samples)
            }
          }
        },
        finish() {
          api.tinyasr_file_finish(file)
          drain()
          return joinSpeechText(words).trim()
        },
        close: () => api.tinyasr_file_free(file),
      }
    },
    recognize(pcm: Float32Array, language: string): string {
      const file = this.openFile(language)
      try {
        file.push(pcm)
        return file.finish()
      } finally {
        file.close()
      }
    },
  }
}
