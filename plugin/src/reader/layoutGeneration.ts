/** Completion belongs to the newest request, never to an older font load finishing late. */
export class ReaderLayoutGeneration {
  requested = 0
  completed = 0
  key = ''
  error: string | null = null

  begin(key: string): number {
    this.key = key
    this.error = null
    return ++this.requested
  }

  async finish(generation: number, work: Promise<unknown>, measure: () => void): Promise<void> {
    try {
      await work
      if (generation !== this.requested) return
      measure()
      this.completed = generation
    } catch (error) {
      if (generation === this.requested) this.error = String(error)
      console.debug('[Abele] reader layout did not complete', error)
    }
  }
}
