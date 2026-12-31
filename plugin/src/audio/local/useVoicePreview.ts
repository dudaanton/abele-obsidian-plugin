import { ref, shallowRef, watch, type Ref } from 'vue'
import { getLanguage } from 'obsidian'
import { voiceSettings } from '@/ai/transcriptionSettings'
import type { RecorderState } from '../useRecorder'
import { captureSpeechPcm } from './capture'
import type { SpeechPieces } from './filePieces'
import { localSpeechInput, RecordedPcm } from './recordedPcm'
import { localSpeechLanguage } from './models'
import { localSpeechGeneration, openLiveSpeech } from './runtime'
import type { SpeechText } from './liveState'

export function useVoicePreview() {
  const text = shallowRef<SpeechText | null>(null)
  const language = ref<string>()
  const degraded = ref(false)
  let recording: RecordedPcm | undefined
  let generation = localSpeechGeneration()
  const isCurrent = () => generation === localSpeechGeneration()
  const tap = (
    win: Window & typeof window,
    source: MediaStreamAudioSourceNode,
    state: Ref<RecorderState>
  ) => {
    const settings = voiceSettings()
    if (settings.kind !== 'local' || !isCurrent()) return
    const selected = localSpeechLanguage(settings.localLanguage || settings.language, getLanguage())
    language.value = selected
    const pcm = (recording = new RecordedPcm(win.Blob))
    let closed = false
    let session: ReturnType<typeof openLiveSpeech>
    let stopWatching: (() => void) | undefined
    session = openLiveSpeech(
      selected,
      (value) => {
        text.value = value
      },
      (failed) => {
        if (failed) degraded.value = true
        stopWatching?.()
        session = undefined
      }
    )
    if (session) {
      stopWatching = watch(state, (value) => session?.pause(value !== 'recording'), {
        flush: 'sync',
        immediate: true,
      })
    }
    const failCapture = () => {
      pcm.interrupt()
      session?.close(true)
      degraded.value = true
    }
    let closeCapture: (() => Promise<void>) | undefined
    try {
      closeCapture = captureSpeechPcm(
        win,
        source,
        state,
        (samples) => {
          pcm.push(samples)
          session?.push(samples)
        },
        failCapture,
        () => pcm.interrupt()
      )
    } catch {
      failCapture()
    }
    return async () => {
      if (closed) return
      closed = true
      try {
        await closeCapture?.()
        pcm.finish()
      } catch {
        pcm.interrupt()
      } finally {
        session?.close()
      }
    }
  }
  function releaseAudio() {
    recording?.clear()
    recording = undefined
  }
  const input = (elapsed: number, fallback: () => Promise<SpeechPieces>) =>
    localSpeechInput(recording, elapsed, fallback)

  function reset() {
    releaseAudio()
    generation = localSpeechGeneration()
    degraded.value = false
    text.value = null
    language.value = undefined
  }
  return { text, language, degraded, tap, reset, input, releaseAudio, isCurrent }
}
