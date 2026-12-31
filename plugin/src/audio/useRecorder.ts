/**
 * The recording itself: start, pause, resume, stop, and what the waveform is drawn from.
 *
 * Two things are read off the microphone at once. `MediaRecorder` collects the audio that will
 * be sent, and an `AnalyserNode` on the same stream gives the loudness a few times a second —
 * that is the row of bars, and it has to be sampled live because the recorded blob cannot be
 * decoded until it is finished.
 *
 * Everything is taken from the window it was handed. The chat and the settings can both live
 * in a popout, whose `AudioContext`, timers and `navigator` are not the main window's.
 */
import { ref, type Ref } from 'vue'
import { mobileBackground } from '@/ai/mobileBackground'
import { t } from '@/i18n'

/**
 * `requesting` is not a formality: the first recording on a machine puts the permission
 * question in front of the person, and until they answer it `getUserMedia` simply does not
 * come back. Without a state of its own the panel sits there looking like nothing happened.
 */
export type RecorderState = 'idle' | 'requesting' | 'recording' | 'paused' | 'recorded'
type Tap = (
  win: Window & typeof window,
  source: MediaStreamAudioSourceNode,
  state: Ref<RecorderState>
) => undefined | (() => void | Promise<void>)

/** How often the loudness is sampled — 20 bars a second, which reads as movement, not flicker. */
const LEVEL_MS = 50

/** What the recorder is asked for, in the order the engines here actually support them. */
const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']

/** Why there is no recording. Permission is blamed only when it was permission. */
function refusal(error: unknown): string {
  const name = (error as Error | null)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return t('streamB.microphoneNeedsPermission.e528d9')
  if (name === 'NotFoundError') return t('streamB.noMicrophoneWasFound.cf7572')
  const reason = error instanceof Error ? error.message || error.name : String(error)
  return t('streamB.microphoneCouldNotStart.2d9a22', { reason })
}

export interface Recorder {
  state: Ref<RecorderState>
  /** Loudness from 0 to 1, oldest first, one per `LEVEL_MS`. */
  levels: Ref<number[]>
  /** Milliseconds of audio recorded, not counting time spent paused. */
  elapsed: Ref<number>
  recording: Ref<Blob | null>
  error: Ref<string>
  start(tap?: Tap, panelWindow?: Window & typeof window): Promise<void>
  pause(): void
  resume(): void
  stop(): Promise<Blob | null>
  reset(): void
  dispose(): void
}

export function useRecorder(initialWindow: Window & typeof window): Recorder {
  let win = initialWindow
  const state = ref<RecorderState>('idle')
  const levels = ref<number[]>([])
  const elapsed = ref(0)
  const recording = ref<Blob | null>(null)
  const error = ref('')

  let stream: MediaStream | null = null
  let recorder: MediaRecorder | null = null
  let context: AudioContext | null = null
  let analyser: AnalyserNode | null = null
  let chunks: Blob[] = []
  let ticker: number | null = null
  let startedAt = 0
  let accumulated = 0
  let generation = 0
  /** What was recorded, once the recording under way has ended, whoever ended it. */
  let ended: Promise<Blob | null> = Promise.resolve(null)
  let stopAsked = false
  let releaseSession: (() => void) | null = null
  let releaseTap: (() => void | Promise<void>) | undefined

  const supportedType = (): string | undefined =>
    MIME_TYPES.find((type) => win.MediaRecorder?.isTypeSupported?.(type))

  /** Root mean square of the current window, which is loudness as an ear would judge it. */
  const sampleLevel = () => {
    if (!analyser) return
    const samples = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(samples)

    let sum = 0
    for (const sample of samples) sum += sample * sample
    const rms = Math.sqrt(sum / samples.length)

    // Speech sits low in the range, so the bars are scaled up and then capped rather than
    // drawn linearly, where an ordinary voice would be a flat line along the bottom.
    levels.value.push(Math.min(1, rms * 4))
    elapsed.value = accumulated + win.performance.now() - startedAt
  }

  const startTicking = () => {
    stopTicking()
    ticker = win.setInterval(sampleLevel, LEVEL_MS)
  }

  const stopTicking = () => {
    if (ticker !== null) win.clearInterval(ticker)
    ticker = null
  }

  const release = () => {
    generation++
    stopTicking()
    const flushed = releaseTap?.()
    releaseTap = undefined
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    recorder = null
    analyser = null
    const previousContext = context
    context = null
    releaseSession?.()
    releaseSession = null
    const closeContext = () => {
      void previousContext?.close().catch(() => {})
    }
    if (!flushed) return closeContext()
    return flushed.catch(() => {}).then(closeContext)
  }

  /**
   * Every recording ends here: finished by hand, cut off by a call or a headset going away, or
   * failed. The browser says so with one `stop`, after it has handed over all of the audio.
   */
  const settle = (type: string): Blob | null | Promise<Blob | null> => {
    if (state.value === 'recording') accumulated += win.performance.now() - startedAt
    elapsed.value = accumulated
    const blob = new Blob(chunks, { type: type || 'audio/webm' })
    const next = generation + 1
    const publish = () => {
      if (generation !== next) return null
      if (blob.size) {
        recording.value = blob
        state.value = 'recorded'
        if (!stopAsked) error.value = t('streamB.recordingEndedItself.0aba77')
      } else {
        error.value = t('streamB.nothingWasRecorded.92fdf9')
        state.value = 'idle'
      }
      return recording.value
    }
    const flushed = release()
    return flushed ? flushed.then(publish) : publish()
  }

  const start = async (tap?: Tap, panelWindow = initialWindow): Promise<void> => {
    void release()
    win = panelWindow
    const request = generation
    error.value = ''
    stopAsked = false
    state.value = 'requesting'
    // Taken before the microphone is asked for: the phone gives none to an app that is playing
    // under a session without recording in it.
    releaseSession = mobileBackground.holdForCapture()
    try {
      const granted = await win.navigator.mediaDevices.getUserMedia({ audio: true })
      if (request !== generation) {
        granted.getTracks().forEach((track) => track.stop())
        return
      }
      stream = granted
      record(granted, request, tap)
    } catch (cause) {
      if (request !== generation) return
      console.warn('[Abele] the microphone could not be started', cause)
      void release()
      error.value = refusal(cause)
      state.value = 'idle'
    }
  }

  const record = (source: MediaStream, request: number, tap?: Tap) => {
    context = new win.AudioContext()
    analyser = context.createAnalyser()
    analyser.fftSize = 1024
    const microphone = context.createMediaStreamSource(source)
    microphone.connect(analyser)

    const mimeType = supportedType()
    const current = new win.MediaRecorder(source, mimeType ? { mimeType } : undefined)
    recorder = current
    const collected: Blob[] = []
    chunks = collected
    current.ondataavailable = (event: BlobEvent) => {
      if (event.data.size) collected.push(event.data)
    }
    ended = new Promise((resolve) => {
      current.onstop = () => resolve(request === generation ? settle(current.mimeType) : null)
    })
    // The browser stops the recorder itself after either of these; one that does not is told to.
    const cutOff = () => {
      if (request === generation && current.state !== 'inactive') current.stop()
    }
    current.onerror = cutOff
    source.getTracks().forEach((track) => track.addEventListener?.('ended', cutOff))
    current.start()

    levels.value = []
    elapsed.value = 0
    accumulated = 0
    startedAt = win.performance.now()
    state.value = 'recording'
    startTicking()
    try {
      releaseTap = tap?.(win, microphone, state)
    } catch (error) {
      console.debug('[Abele] live speech capture could not start', error)
    }
  }

  const pause = () => {
    // Cut off a moment ago: the end of the recording is already on its way.
    if (state.value !== 'recording' || recorder?.state === 'inactive') return

    recorder?.pause()
    stopTicking()
    accumulated += win.performance.now() - startedAt
    elapsed.value = accumulated
    state.value = 'paused'
  }

  const resume = () => {
    if (state.value !== 'paused' || recorder?.state === 'inactive') return

    recorder?.resume()
    startedAt = win.performance.now()
    state.value = 'recording'
    startTicking()
  }

  const stop = async (): Promise<Blob | null> => {
    if (state.value !== 'recording' && state.value !== 'paused') return recording.value
    stopAsked = true
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    return ended
  }

  const reset = () => {
    void release()
    chunks = []
    levels.value = []
    elapsed.value = 0
    accumulated = 0
    recording.value = null
    error.value = ''
    state.value = 'idle'
  }

  return {
    state,
    levels,
    elapsed,
    recording,
    error,
    start,
    pause,
    resume,
    stop,
    reset,
    dispose: () => {
      void release()
      state.value = 'idle'
    },
  }
}
