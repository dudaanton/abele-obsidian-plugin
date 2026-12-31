import { FILE_SAMPLES, type SpeechPieces } from './filePieces'

const SAMPLE_RATE = 16000
// Worklet start/stop messages and the media recorder do not share an audio clock.
const CLOCK_TOLERANCE_MS = 150

export class RecordedPcm {
  private readonly blobs: Blob[] = []
  private open?: Int16Array<ArrayBuffer>
  private offset = 0
  private samples = 0
  private interrupted = false
  private finished = false

  constructor(private readonly BlobType: typeof Blob) {}

  push(pcm: Float32Array) {
    if (this.finished) return
    for (const sample of pcm) {
      const piece = (this.open ??= new Int16Array(FILE_SAMPLES))
      const value = Math.max(-1, Math.min(1, sample))
      piece[this.offset++] = Math.round(value * (value < 0 ? 32768 : 32767))
      if (this.offset === FILE_SAMPLES) this.seal()
    }
    this.samples += pcm.length
  }

  interrupt() {
    this.interrupted = true
  }

  finish() {
    this.seal()
    this.finished = true
  }

  clear() {
    this.finished = true
    this.interrupted = true
    this.blobs.length = 0
    this.open = undefined
    this.offset = 0
  }

  source(elapsedMs: number): AsyncIterable<ArrayBuffer> | undefined {
    if (
      !this.finished ||
      this.interrupted ||
      !this.samples ||
      !Number.isFinite(elapsedMs) ||
      elapsedMs <= 0 ||
      Math.abs((this.samples * 1000) / SAMPLE_RATE - elapsedMs) > CLOCK_TOLERANCE_MS
    )
      return
    const blobs = this.blobs.slice()
    // The iterator holds the blob references, never the materialized buffers.
    return {
      [Symbol.asyncIterator]() {
        const remaining = blobs.values()
        return {
          async next() {
            const piece = remaining.next()
            return piece.done
              ? { done: true as const, value: undefined }
              : { done: false as const, value: await piece.value.arrayBuffer() }
          },
        }
      },
    }
  }

  private seal() {
    if (this.open && this.offset) {
      this.blobs.push(new this.BlobType([this.open.subarray(0, this.offset)]))
    }
    this.open = undefined
    this.offset = 0
  }
}

export function localSpeechInput(
  capture: RecordedPcm | undefined,
  elapsedMs: number,
  fallback: () => Promise<SpeechPieces>
): () => Promise<SpeechPieces> {
  const source = capture?.source(elapsedMs)
  return source ? () => Promise.resolve(source) : fallback
}
