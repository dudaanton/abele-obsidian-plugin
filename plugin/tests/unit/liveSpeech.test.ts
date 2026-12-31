import { expect, it } from 'vitest'
import { applySpeechEvents, LiveSpeechQueue } from '@/audio/local/liveState'
import { FILE_SAMPLES, wavPieces } from '@/audio/local/filePieces'

it('copies no more than one 30-second PCM piece for each worker push', () => {
  const wav = new Uint8Array(44 + FILE_SAMPLES * 4 + 8)
  expect(Array.from(wavPieces(wav), (piece) => piece.byteLength)).toEqual([
    FILE_SAMPLES * 2,
    FILE_SAMPLES * 2,
    8,
  ])
})

it('allows model startup to take longer than the running backlog', () => {
  const queue = new LiveSpeechQueue(() => {})
  for (let i = 0; i < 130; i++) expect(queue.push(new Float32Array(2400))).toBe(true)
  queue.advance()
  expect(queue.push(new Float32Array(2400))).toBe(false)
})

it('preserves line breaks without padding across batches', () => {
  const text = applySpeechEvents({ settled: 'one\n', partial: '' }, [
    { type: 'commit', words: [{ text: 'two' }, { text: '\n\n' }, { text: 'three' }] },
    { type: 'partial', open: [{ text: '\n' }], tail: [{ text: 'four' }] },
  ])
  expect(text).toEqual({ settled: 'one\ntwo\n\nthree', partial: '\nfour' })
})

it('applies the full event batch and lets a replacement clear the partial text', () => {
  const text = applySpeechEvents({ settled: '', partial: 'one' }, [
    { type: 'commit', words: [{ text: 'one' }] },
    { type: 'partial', open: [], tail: [{ text: 'two' }] },
  ])
  expect(text).toEqual({ settled: 'one', partial: 'two' })
  expect(applySpeechEvents(text, [{ type: 'replace', words: [{ text: 'three' }] }])).toEqual({
    settled: 'three',
    partial: '',
  })
})

it('queues startup audio, sends one chunk per acknowledgement, and bounds the backlog', () => {
  const sent: number[] = []
  const queue = new LiveSpeechQueue((pcm) => sent.push(pcm.length), 2)
  expect(queue.push(new Float32Array(1))).toBe(true)
  expect(queue.push(new Float32Array(2))).toBe(true)
  expect(sent).toEqual([])
  queue.pause(true)
  queue.advance()
  expect(sent).toEqual([])
  queue.pause(false)
  expect(sent).toEqual([1])
  queue.advance()
  expect(sent).toEqual([1, 2])
  expect(queue.push(new Float32Array(3))).toBe(true)
  expect(queue.push(new Float32Array(4))).toBe(true)
  expect(queue.push(new Float32Array(5))).toBe(false)
  queue.clear()
  queue.advance()
  expect(sent).toEqual([1, 2])
})
