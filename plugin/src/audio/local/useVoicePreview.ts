import { ref, shallowRef, watch, type Ref } from 'vue'
import { getLanguage } from 'obsidian'
import { voiceSettings } from '@/ai/transcriptionSettings'
import type { RecorderState } from '../useRecorder'
import { captureSpeechPcm } from './capture'
import { localSpeechLanguage } from './models'
import { openLiveSpeech, speechStore, supportsLocalSpeech } from './runtime'
import type { SpeechText } from './liveState'

export function useVoicePreview() {
  const text = shallowRef<SpeechText | null>(null)
  const language = ref<string>()
  const tap = (
    win: Window & typeof window,
    source: MediaStreamAudioSourceNode,
    state: Ref<RecorderState>
  ) => {
    const settings = voiceSettings()
    if (settings.kind !== 'local') return
    const selected = localSpeechLanguage(settings.localLanguage || settings.language, getLanguage())
    language.value = selected
    if (!supportsLocalSpeech()) return
    let closed = false
    let closeSession: (() => void) | undefined
    void (async () => {
      if (!(await speechStore(selected).has()) || closed) return
      let closeCapture: (() => void) | undefined
      let stopWatching: (() => void) | undefined
      const session = openLiveSpeech(
        selected,
        (value) => {
          text.value = value
        },
        () => {
          stopWatching?.()
          closeCapture?.()
        }
      )
      if (!session) return
      closeSession = session.close
      stopWatching = watch(state, (value) => session.pause(value !== 'recording'), {
        flush: 'sync',
        immediate: true,
      })
      closeCapture = captureSpeechPcm(win, source, state, (pcm) => session.push(pcm), session.close)
    })().catch(() => closeSession?.())
    return () => {
      closed = true
      closeSession?.()
    }
  }
  function reset() {
    text.value = null
    language.value = undefined
  }
  return { text, language, tap, reset }
}
