import { expect, it } from 'vitest'
import { createSpeechResampler } from '@/audio/local/resampler'

const tone = (hz: number) =>
  Float32Array.from({ length: 4800 }, (_, i) => Math.sin((i * 2 * Math.PI * hz) / 48000))
function convert(input: Float32Array, size: number) {
  const values: number[] = []
  const filter = createSpeechResampler(48000, (value) => values.push(value))
  for (let at = 0; at < input.length; at += size) {
    for (const value of input.subarray(at, at + size)) filter(value)
  }
  return values
}
const rms = (values: number[]) =>
  Math.sqrt(
    values.slice(100).reduce((sum, value) => sum + value * value, 0) / (values.length - 100)
  )
it('rejects aliases, retains speech-band level and ignores chunk boundaries', () => {
  const low = convert(tone(1000), 127)
  expect(low).toEqual(convert(tone(1000), 4800))
  expect(rms(low)).toBeCloseTo(Math.SQRT1_2, 2)
  expect(rms(convert(tone(12000), 127)) / rms(low)).toBeLessThan(0.01)
})
