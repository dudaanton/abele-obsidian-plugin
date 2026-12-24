export interface BackgroundAudioPort {
  start(): Promise<void>
  stop(): void
  destroy(): void
  isPlaying?(): boolean
}

export interface BackgroundSettings {
  whileAgents: boolean
  always: boolean
}

/** The turn lifetime is independent of tabs, views and the host application's API. */
export class MobileBackground {
  private mobile = false
  private settings: BackgroundSettings = { whileAgents: false, always: false }
  private turns = 0
  private captures = 0
  private playing = false
  private admitted = false
  private generation = 0
  private stopTimer: number | null = null
  private audio: BackgroundAudioPort | null

  constructor(audio: BackgroundAudioPort | null = null) {
    this.audio = audio
  }

  /** Only successful, still-running playback admits background connection protection. */
  get active(): boolean {
    return this.admitted && this.audio?.isPlaying?.() !== false
  }

  install(audio: BackgroundAudioPort): void {
    ++this.generation
    this.audio?.destroy()
    this.audio = audio
    this.playing = false
    this.admitted = false
    this.update()
  }

  configure(mobile: boolean, settings: BackgroundSettings): void {
    this.mobile = mobile
    this.settings = settings
    this.update()
  }

  beginTurn(): () => void {
    this.turns++
    this.update()
    let ended = false
    return () => {
      if (ended) return
      ended = true
      this.turns--
      this.update(true)
    }
  }

  /**
   * The microphone is about to be used. The phone gives an app one audio session: the mixing one
   * held here allows no recording, and asking for it ends a recording under way. While anything
   * records, nothing is played and the session is left as it was found.
   */
  holdForCapture(): () => void {
    this.captures++
    this.update()
    let released = false
    return () => {
      if (released) return
      released = true
      this.captures--
      this.update()
    }
  }

  /** A real input gesture can admit playback that startup autoplay could not. */
  activate(): void {
    this.update()
  }

  private update(grace = false): void {
    if (this.stopTimer !== null) window.clearTimeout(this.stopTimer)
    this.stopTimer = null
    const wanted =
      this.mobile &&
      !this.captures &&
      (this.settings.always || (this.settings.whileAgents && this.turns > 0))
    if (wanted) {
      if (!this.audio) return
      // Playback that was admitted and has since stopped was paused by the system, for a call
      // or an alarm: it starts again here. One still starting is left to finish.
      if (this.playing && !(this.admitted && this.audio.isPlaying?.() === false)) return
      this.admitted = false
      this.playing = true
      const generation = ++this.generation
      console.debug('[Abele background] audio start requested')
      void this.audio
        .start()
        .then(() => {
          if (generation !== this.generation) return
          this.admitted = true
          console.debug('[Abele background] audio active')
        })
        .catch(() => {
          if (generation !== this.generation) return
          this.playing = false
          this.admitted = false
          console.debug('[Abele background] audio unavailable')
        })
    } else if (this.playing) {
      if (grace) this.stopTimer = window.setTimeout(() => this.stop(), 2000)
      else this.stop()
    }
  }

  private stop(): void {
    this.stopTimer = null
    ++this.generation
    this.playing = false
    this.admitted = false
    console.debug('[Abele background] audio stop: no longer requested')
    this.audio?.stop()
  }

  destroy(): void {
    if (this.stopTimer !== null) window.clearTimeout(this.stopTimer)
    this.stopTimer = null
    this.mobile = false
    this.settings = { whileAgents: false, always: false }
    ++this.generation
    this.playing = false
    this.admitted = false
    console.debug('[Abele background] audio stop: destroyed')
    this.audio?.destroy()
    this.audio = null
  }
}

export const mobileBackground = new MobileBackground()
