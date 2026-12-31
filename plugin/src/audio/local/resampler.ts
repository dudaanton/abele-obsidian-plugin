/** Causal polyphase windowed-sinc filter, also embedded in the worklet. */
export function createSpeechResampler(rate: number, emit: (sample: number) => void) {
  const history = new Float32Array(63)
  let cursor = 0
  let phase = 0
  const cutoff = Math.min(1, 16000 / rate) * 0.88
  const kernels = Array.from({ length: 64 }, (_, phase) => {
    const weights = Float32Array.from({ length: 63 }, (_, k) => {
      const offset = k - 31 - phase / 64
      const x = Math.PI * cutoff * offset
      const window =
        Math.abs(offset) <= 31
          ? 0.42 +
            0.5 * Math.cos((Math.PI * offset) / 31) +
            0.08 * Math.cos((2 * Math.PI * offset) / 31)
          : 0
      return cutoff * window * (x === 0 ? 1 : Math.sin(x) / x)
    })
    const sum = weights.reduce((total, weight) => total + weight, 0)
    return weights.map((weight) => weight / sum)
  })
  return (sample: number) => {
    history[cursor] = sample
    phase += 16000
    while (phase >= rate) {
      phase -= rate
      const filter = kernels[Math.min(63, Math.floor((phase / 16000) * 64))]
      let sum = 0
      let index = cursor
      for (const weight of filter) {
        sum += weight * history[index]
        index = index === 0 ? 62 : index - 1
      }
      emit(sum)
    }
    cursor = (cursor + 1) % 63
  }
}
