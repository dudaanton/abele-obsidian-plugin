<template>
  <div ref="root" class="abele-voice">
    <template v-if="recorder.state.value === 'idle' && !busy">
      <div class="abele-voice__row">
        <Icon
          icon="mic"
          with-bg
          class="abele-voice__record"
          :tooltip="t('screens.voice.start')"
          @click="begin"
        />
        <span class="abele-voice__hint">{{ recorder.error.value || t('screens.voice.tap') }}</span>
        <Icon
          v-if="closable"
          icon="x"
          :tooltip="t('screens.voice.closeInput')"
          @click="emit('close')"
        />
      </div>
    </template>

    <template v-else-if="listening">
      <div class="abele-voice__row">
        <Icon
          :icon="recorder.state.value === 'paused' ? 'mic' : 'pause'"
          with-bg
          :class="{ 'abele-voice__live': recorder.state.value === 'recording' }"
          :tooltip="
            recorder.state.value === 'paused'
              ? t('screens.voice.carryOn')
              : t('screens.voice.pause')
          "
          @click="recorder.state.value === 'paused' ? recorder.resume() : recorder.pause()"
        />
        <Waveform :levels="tail" :label="t('screens.voice.beingRecorded')" />
        <span class="abele-voice__time">{{ clock(recorder.elapsed.value) }}</span>
        <Icon icon="trash-2" :tooltip="t('screens.voice.discard')" @click="discard" />
        <Icon icon="check" with-bg :tooltip="t('screens.voice.finish')" @click="finish" />
      </div>
    </template>

    <template v-else-if="recorder.state.value === 'requesting'">
      <div class="abele-voice__row">
        <Icon icon="loader" no-hover class="abele-voice__spinner" />
        <span class="abele-voice__hint">{{ t('screens.voice.waiting') }}</span>
        <Icon v-if="closable" icon="x" :tooltip="t('screens.voice.closeInput')" @click="discard" />
      </div>
    </template>

    <template v-else-if="busy">
      <div class="abele-voice__row">
        <Icon icon="loader" no-hover class="abele-voice__spinner" />
        <span class="abele-voice__hint">{{ t('screens.voice.transcribing') }}</span>
        <Button
          :text="t('kit.cancel')"
          :tooltip="t('screens.voice.stopKeep')"
          @click="cancelWords"
        />
      </div>
    </template>

    <!--
      Two rows once there is something to do with the recording: the panel is as narrow as the
      chat sidebar, and three labelled actions beside the waveform leave the waveform a stub.
    -->
    <template v-else>
      <div class="abele-voice__row">
        <Icon
          :icon="playing ? 'pause' : 'play'"
          with-bg
          :tooltip="playing ? t('screens.voice.pause') : t('screens.voice.listen')"
          @click="togglePlay"
        />
        <Waveform
          :levels="recorder.levels.value"
          :progress="progress"
          :label="t('screens.voice.recording')"
        />
        <span class="abele-voice__time">{{ clock(recorder.elapsed.value) }}</span>
      </div>
    </template>

    <VoiceTranscript v-if="preview.text.value" v-bind="preview.text.value" />
    <small v-if="unfinished || preview.degraded.value" class="abele-voice__hint">
      {{ t(unfinished ? 'settings.voice.unfinished' : 'settings.voice.afterFinish') }}
    </small>
    <Button
      v-if="acceptPreview && !busy"
      :text="t('settings.voice.useUnfinished')"
      @click="acceptPreview()"
    />

    <div v-if="recorder.state.value === 'recorded' && !busy" class="abele-voice__row">
      <Icon icon="trash-2" :tooltip="t('screens.voice.discard')" @click="discard" />
      <div class="abele-voice__actions">
        <Button
          :text="t('screens.voice.copy')"
          :tooltip="t('screens.voice.copyTip')"
          @click="ask(toClipboard)"
        />
        <!-- The main action where there is nowhere to send: a note takes the words directly. -->
        <Button
          :text="t('screens.voice.insert')"
          :accent="!canSend"
          :tooltip="t('screens.voice.insertTip')"
          @click="ask(toText)"
        />
        <!-- Where the words can stay put: a comment keeps notes as well as questions. -->
        <Button
          v-if="canNote"
          :text="t('screens.voice.note')"
          :tooltip="t('screens.voice.noteTip')"
          @click="ask(toNote)"
        />
        <Button
          v-if="canSend"
          :text="t('screens.voice.send')"
          accent
          :tooltip="t('screens.voice.sendTip')"
          @click="ask(toSend)"
        />
      </div>
    </div>

    <LocalSpeechModel
      :progress-only="!missingLocalModel || busy"
      :language="preview.language.value"
      compact
    />
    <span v-if="shownFailure" class="abele-voice__error" role="alert">{{ shownFailure }}</span>
    <div v-if="waiting && !busy" class="abele-voice__row">
      <Button
        class="abele-voice__allow"
        :text="t('settings.keyAddress.allowAndContinue')"
        accent
        :tooltip="
          t('settings.keyAddress.allowTooltip', {
            name: waiting.destination.name,
            origin: waiting.destination.origin,
          })
        "
        @click="allowAndContinue"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { Notice } from 'obsidian'
import { joinSpeechText } from '@/audio/local/speechText'
import VoiceTranscript from './VoiceTranscript.vue'
import { useVoicePreview } from '@/audio/local/useVoicePreview'
import LocalSpeechModel from './LocalSpeechModel.vue'
import { MissingSpeechModel, speechStore } from '@/audio/local/runtime'
import Icon from './obsidian/Icon.vue'
import Button from './obsidian/Button.vue'
import Waveform from './obsidian/Waveform.vue'
import { useRecorder } from '@/audio/useRecorder'
import { toWav, toLocalSpeechPieces } from '@/audio/wav'
import { transcribe } from '@/ai/transcription'
import { transcriptionOptions } from '@/ai/transcriptionSettings'
import { t } from '@/i18n'
import { providerErrorWords } from '@/i18n/providerWords'
import { KeyAddressWaits, type Destination } from '@/secrets/destinations'
import { allowWaitingService, keyConsentError } from '@/secrets/manualConsent'

const props = withDefaults(
  defineProps<{
    canSend?: boolean
    /** The caller can keep the words without sending them anywhere — a comment can. */
    canNote?: boolean
    autoStart?: boolean
    /** Its own close: off in a dialog, which has one already. */
    closable?: boolean
    /**
     * Asked when the panel goes away while it is transcribing: who takes the words then.
     * With nobody to take them, the request is cancelled.
     */
    heir?: () => ((text: string) => void) | null
  }>(),
  {
    canSend: false,
    canNote: false,
    autoStart: false,
    closable: true,
    heir: undefined,
  }
)

const emit = defineEmits<{
  /** The words, for the caller to put wherever they belong. */
  (e: 'text', text: string): void
  /** The words, and the caller should send them on. */
  (e: 'send', text: string): void
  /** The words, to be kept where the caller keeps notes — nothing is to be asked of a model. */
  (e: 'note', text: string): void
  /** Transcription has begun: whoever the words are for is settled now, not when they come. */
  (e: 'transcribing'): void
  (e: 'close'): void
}>()

const root = useTemplateRef<HTMLElement>('root')
const win = () => root.value?.win ?? window

const recorder = useRecorder(window)
const preview = useVoicePreview()
const unfinished = ref(false)
const acceptPreview = shallowRef<() => Promise<void>>()
const busy = ref(false)
const failure = ref('')
/** The key waits for this address; `again` is what was asked for when it was found waiting. */
const waiting = shallowRef<{ destination: Destination; again: () => Promise<void> } | null>(null)
const playing = ref(false)
const progress = ref<number | undefined>(undefined)

let audio: HTMLAudioElement | null = null
let playbackUrl: string | null = null

const missingLocalModel = ref(false)
/** With a recording in hand, also why it ended when nobody pressed Finish. */
const shownFailure = computed(
  () => failure.value || (recorder.state.value === 'recorded' ? recorder.error.value : '')
)

const listening = computed(
  () => recorder.state.value === 'recording' || recorder.state.value === 'paused'
)

/** While recording, only the last stretch is shown — a scrolling tail, as a phone does it. */
const TAIL = 56
const tail = computed(() => recorder.levels.value.slice(-TAIL))

const clock = (ms: number) => {
  const total = Math.floor(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const begin = async () => {
  failure.value = ''
  waiting.value = null
  preview.reset()
  unfinished.value = false
  acceptPreview.value = undefined
  await recorder.start(preview.tap, win())
}

const finish = async () => {
  await recorder.stop()
}

const discard = () => {
  preview.reset()
  unfinished.value = false
  acceptPreview.value = undefined
  missingLocalModel.value = false
  waiting.value = null
  stopPlaying()
  recorder.reset()
  emit('close')
}

const stopPlaying = () => {
  audio?.pause()
  audio = null
  if (playbackUrl) URL.revokeObjectURL(playbackUrl)
  playbackUrl = null
  playing.value = false
  progress.value = undefined
}

const togglePlay = () => {
  if (playing.value) return stopPlaying()

  const blob = recorder.recording.value
  if (!blob) return

  playbackUrl = URL.createObjectURL(blob)
  audio = new (win().Audio)(playbackUrl)
  audio.ontimeupdate = () => {
    if (audio?.duration) progress.value = audio.currentTime / audio.duration
  }
  audio.onended = stopPlaying
  const player = audio
  void player.play().catch(() => {
    if (audio === player) stopPlaying()
  })
  playing.value = true
}

/**
 * The recording as words.
 *
 * Recorded as webm or mp4 depending on the engine, and sent as WAV, because that is the one
 * format every provider behind OpenRouter accepts — see `audio/wav.ts`.
 *
 * Read once: what is done with the words next, or tried again, does not pay for them twice.
 */
let read: { blob: Blob; text: string } | null = null
const previewWords = () => {
  const text = preview.text.value
  return text ? joinSpeechText([text.settled, text.partial]).trim() : ''
}
const words = async (again: () => Promise<void>): Promise<string | null> => {
  const blob = recorder.recording.value
  if (!blob) return null
  if (read?.blob === blob) {
    failure.value = ''
    return read.text
  }

  const mine = ++attempt
  const request = new AbortController()
  transcriptionRequest = request
  busy.value = true
  failure.value = ''
  missingLocalModel.value = false
  waiting.value = null
  try {
    // Before the slow part: a key that waits is said while the recording is still on screen.
    const language = preview.language.value
    const options = language
      ? { kind: 'local' as const, language, apiKey: '', modelId: '' }
      : transcriptionOptions()
    if (options.kind === 'local') {
      preview.language.value = options.language ?? 'en'
      if (!(await speechStore(preview.language.value).has())) throw new MissingSpeechModel()
    }
    const owner = win() as Window & typeof window
    const wav =
      options.kind === 'local' ? () => toLocalSpeechPieces(blob, owner) : await toWav(blob, owner)
    if (request.signal.aborted) return null
    const text = await transcribe(wav, { ...options, signal: request.signal })
    if (mine !== attempt) return null
    const result = options.kind === 'local' ? joinSpeechText([text]).trim() : text
    if (options.kind === 'local' && !result) throw new Error(t('settings.voice.emptyLocal'))
    unfinished.value = false
    acceptPreview.value = undefined
    preview.degraded.value = false
    read = { blob, text: result }
    if (options.kind === 'local') preview.text.value = { settled: result, partial: '' }
    return result
  } catch (error) {
    if (mine === attempt) {
      const fallback = previewWords()
      if (fallback) {
        if (unfinished.value)
          acceptPreview.value = async () => {
            read = { blob, text: fallback }
            await again()
          }
        unfinished.value = true
      }
      if (error instanceof MissingSpeechModel) missingLocalModel.value = true
      else failure.value = providerErrorWords(error)
      if (error instanceof KeyAddressWaits)
        waiting.value = { destination: error.destination, again }
      // The panel that would have shown it has gone.
      if (takeOver && failure.value) new Notice(failure.value)
    }
    return null
  } finally {
    if (mine === attempt) {
      transcriptionRequest = undefined
      busy.value = false
    }
  }
}

/**
 * Allows exactly the address named, then does what was asked with the same recording. The panel
 * is busy from the press on, so nothing else starts a second transcription, and a cancel or a
 * closed panel stops what would have followed.
 */
const allowAndContinue = async () => {
  const held = waiting.value
  if (!held || busy.value) return
  const mine = ++attempt
  busy.value = true
  waiting.value = null
  failure.value = ''
  try {
    await allowWaitingService(held.destination)
  } catch (error) {
    if (mine !== attempt) return
    busy.value = false
    failure.value = keyConsentError(error)
    waiting.value = held
    if (takeOver) new Notice(failure.value)
    return
  }
  if (mine !== attempt) return
  busy.value = false
  await held.again()
}

/** Set once the panel has gone and somebody waits for its words: events reach no one then. */
let takeOver: ((text: string) => void) | null = null
const takenOver = (text: string): boolean => {
  takeOver?.(text)
  return !!takeOver
}

/**
 * Cancelled, the answer is let go when it comes and the recording is back as it was, to be
 * sent again or thrown away. Native HTTP may finish after the local request is cancelled.
 */
let attempt = 0
let transcriptionRequest: AbortController | undefined
const cancelWords = () => {
  attempt++
  transcriptionRequest?.abort()
  transcriptionRequest = undefined
  busy.value = false
}

/**
 * A press of one of the actions. Whose words they are is settled here and not in `words`: going
 * on after an address is allowed is still the same press, whichever chat is in front by then.
 */
const ask = (what: () => Promise<void>): Promise<void> => {
  if (recorder.recording.value) emit('transcribing')
  return what()
}

const toText = async (): Promise<void> => {
  const text = await words(toText)
  if (text === null || takenOver(text)) return

  emit('text', text)
  recorder.reset()
  emit('close')
}

/** The words to the clipboard: for somewhere this panel cannot reach on its own. */
const toClipboard = async (): Promise<void> => {
  const text = await words(toClipboard)
  if (text === null || takenOver(text)) return

  try {
    await win().navigator.clipboard.writeText(text)
  } catch (error) {
    // The window is behind another one, or the tap is too long ago to count as one. The words
    // are kept, and the next press writes them at once.
    console.warn('[Abele] the transcript could not be copied', error)
    failure.value = t('streamB.transcriptNotCopied.0c4a73')
    return
  }
  new Notice(t('screens.voice.copied'))
  recorder.reset()
  emit('close')
}

const toSend = async (): Promise<void> => {
  const text = await words(toSend)
  if (text === null || takenOver(text)) return

  emit('send', text)
  recorder.reset()
  emit('close')
}

const toNote = async (): Promise<void> => {
  const text = await words(toNote)
  if (text === null || takenOver(text)) return

  emit('note', text)
  recorder.reset()
  emit('close')
}

watch(
  () => recorder.state.value,
  async (state) => {
    if (state !== 'recorded' || !preview.language.value) return
    emit('transcribing')
    const result = await words(async () => {})
    if (result !== null) takenOver(result)
  }
)
onMounted(() => {
  if (props.autoStart) void begin()
})

onBeforeUnmount(() => {
  if (busy.value) takeOver = props.heir?.() ?? null
  if (!takeOver) cancelWords()
  stopPlaying()
  recorder.dispose()
})
</script>

<style lang="scss" src="./voiceRecorder.scss"></style>
