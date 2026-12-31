// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { FILE_SAMPLES } from '@/audio/local/filePieces'
import { RecordedPcm, localSpeechInput } from '@/audio/local/recordedPcm'
import { toLocalSpeechPieces } from '@/audio/wav'

it('archives an hour as blobs and transfers only one read buffer at a time', async () => {
  let live = 0
  let maximum = 0
  let archived = 0
  class CountingBlob extends Blob {
    private readonly bytes: number
    constructor(parts: BlobPart[] = []) {
      super()
      expect(parts).toHaveLength(1)
      this.bytes = (parts[0] as Int16Array).byteLength
      expect(this.bytes).toBe(FILE_SAMPLES * 2)
      archived++
    }
    override async arrayBuffer() {
      maximum = Math.max(maximum, ++live)
      return new ArrayBuffer(this.bytes)
    }
  }
  const capture = new RecordedPcm(CountingBlob)
  const samples = new Float32Array(FILE_SAMPLES).fill(0.5)
  for (let piece = 0; piece < 120; piece++) capture.push(samples)
  capture.finish()
  expect(archived).toBe(120)
  const pieces = capture.source(60 * 60 * 1000)
  expect(pieces).toBeDefined()
  let count = 0
  for await (const buffer of pieces!) {
    expect(buffer.byteLength).toBe(FILE_SAMPLES * 2)
    structuredClone(buffer, { transfer: [buffer] })
    expect(buffer.byteLength).toBe(0)
    live--
    count++
  }
  expect(count).toBe(120)
  expect(maximum).toBe(1)
})

it.each(['complete', 'short', 'interrupted', 'missing'] as const)(
  'only decodes the compressed recording when PCM coverage is %s',
  async (kind) => {
    const decodeAudioData = vi.fn().mockResolvedValue({
      sampleRate: 16000,
      length: 1,
      numberOfChannels: 1,
      getChannelData: () => Float32Array.of(0.2),
    })
    const win = {
      AudioContext: class {
        decodeAudioData = decodeAudioData
        close = async () => {}
      },
    }
    const recording = new Blob(['sample'])
    const capture = kind === 'missing' ? undefined : new RecordedPcm(Blob)
    capture?.push(new Float32Array(kind === 'short' ? 8000 : 16000).fill(0.5))
    if (kind === 'interrupted') capture?.interrupt()
    capture?.finish()
    const input = localSpeechInput(capture, 1000, () =>
      toLocalSpeechPieces(recording, win as unknown as Window & typeof window)
    )
    for (let retry = 0; retry < 2; retry++) {
      const buffers = []
      for await (const buffer of await input()) {
        buffers.push(buffer.byteLength)
        if (kind === 'complete') expect(new DataView(buffer).getInt16(0, true)).toBe(16384)
      }
      expect(buffers).toEqual([kind === 'complete' ? 32000 : 2])
    }
    expect(decodeAudioData).toHaveBeenCalledTimes(kind === 'complete' ? 0 : 2)
  }
)
