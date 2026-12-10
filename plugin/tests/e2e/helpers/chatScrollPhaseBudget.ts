/** Keep a matrix failure local to the phase that made no timely progress. */
export function matrixPhaseBudget(now: () => number, limitMs: number) {
  let phase = ''
  let started = 0
  return {
    begin(name: string) {
      phase = name
      started = now()
    },
    progress() {
      started = now()
    },
    check() {
      if (phase && now() - started > limitMs)
        throw new Error(`${phase} exceeded its ${limitMs} ms input budget`)
    },
  }
}
