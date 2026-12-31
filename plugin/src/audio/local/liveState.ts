import { joinSpeechText } from './speechText'

export interface SpeechText {
  settled: string
  partial: string
}

type Word = { text: string }
export type SpeechEvent =
  | { type: 'commit' | 'replace'; words: Word[] }
  | { type: 'partial'; open: Word[]; tail: Word[] }

export function applySpeechEvents(
  previous: SpeechText,
  events: readonly SpeechEvent[]
): SpeechText {
  let { settled, partial } = previous
  const words = (value: Word[]) => joinSpeechText(value.map((word) => word.text))
  for (const event of events) {
    switch (event.type) {
      case 'commit':
        settled = joinSpeechText([settled, words(event.words)])
        partial = ''
        break
      case 'replace':
        settled = words(event.words)
        partial = ''
        break
      case 'partial':
        partial = words([...event.open, ...event.tail])
        break
    }
  }
  return { settled, partial }
}

/** At most one message in flight. The worker acknowledges every push, even without text. */
export class LiveSpeechQueue {
  private pending: Float32Array[] = []
  private available = false
  private paused = false
  private ready = false

  constructor(
    private readonly send: (pcm: Float32Array) => void,
    private readonly limit = 54,
    private readonly startupLimit = limit === 54 ? 134 : limit
  ) {}

  push(pcm: Float32Array): boolean {
    if (this.pending.length >= (this.ready ? this.limit : this.startupLimit)) return false
    this.pending.push(pcm)
    this.flush()
    return true
  }

  advance() {
    this.ready = true
    this.available = true
    this.flush()
  }

  pause(paused: boolean) {
    this.paused = paused
    this.flush()
  }

  clear() {
    this.available = false
    this.pending.length = 0
  }

  private flush() {
    if (!this.available || this.paused) return
    const next = this.pending.shift()
    if (!next) return
    this.available = false
    this.send(next)
  }
}
