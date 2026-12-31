import { expect, it } from 'vitest'
import { createSpeechResampler } from '@/audio/local/resampler'

const tone = (hz: number, rate = 48000) =>
  Float32Array.from({ length: rate / 5 }, (_, i) => Math.sin((i * 2 * Math.PI * hz) / rate))
function convert(input: Float32Array, size: number, rate = 48000) {
  const values: number[] = []
  const filter = createSpeechResampler(rate, (value) => values.push(value))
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

it.each([44100, 96000])('keeps sinusoidal distortion below −40 dB at %i Hz', (rate) => {
  for (const hz of [300, 1000, 4000, 7000]) {
    const signal = tone(hz, rate)
    const samples = convert(signal, 137, rate).slice(160, 1760)
    expect(convert(signal, 137, rate)).toEqual(convert(signal, signal.length, rate))
    const angle = (2 * Math.PI * hz) / 16000
    // Fit only the gain and phase of the reference sine, excluding the filter's startup.
    const sine =
      (2 * samples.reduce((sum, value, i) => sum + value * Math.sin(i * angle), 0)) / samples.length
    const cosine =
      (2 * samples.reduce((sum, value, i) => sum + value * Math.cos(i * angle), 0)) / samples.length
    const noise = rms(
      samples.map((value, i) => value - sine * Math.sin(i * angle) - cosine * Math.cos(i * angle))
    )
    expect(Math.hypot(sine, cosine)).toBeGreaterThan(0.35)
    expect(noise / rms(samples), `${rate} Hz input at ${hz} Hz`).toBeLessThan(0.01)
  }
})
