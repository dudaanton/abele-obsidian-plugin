<template>
  <Setting
    v-if="!progressOnly || active"
    :name="t('settings.voice.localModel')"
    :desc="description"
    :error="failure || undefined"
  >
    <Button v-if="active" :text="t('kit.cancel')" @click="active.controller.abort()" />
    <Button
      v-else-if="ready && !compact"
      :text="t('settings.voice.localDelete')"
      @click="downloads?.remove(language)"
    />
    <Button
      v-else-if="supported && !ready"
      :text="t(failure ? 'settings.voice.localRetry' : 'settings.voice.localDownload')"
      @click="downloads?.start(language)"
    />
  </Setting>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { t } from '@/i18n'
import { providerErrorWords } from '@/i18n/providerWords'
import { DamagedSpeechDownload, MODEL_HOST, speechFiles } from '@/audio/local/models'
import { modelDownloads, MODEL_DOWNLOAD_CHANNEL } from '@/audio/local/modelDownloads'
import { supportsLocalSpeech } from '@/audio/local/runtime'
import Button from './obsidian/Button.vue'
import Setting from './obsidian/Setting.vue'

const props = withDefaults(
  defineProps<{ compact?: boolean; language?: string; progressOnly?: boolean }>(),
  { language: 'en' }
)
const supported = supportsLocalSpeech()
const instance = getCurrentInstance()
const downloads = shallowRef<ReturnType<typeof modelDownloads>>()
const status = computed(() => downloads.value?.model(props.language))
const active = computed(() => downloads.value?.state.active)
const ready = computed(() => status.value?.ready)
const failure = computed(() => {
  if (props.progressOnly || ready.value || active.value) return ''
  const error = status.value?.error
  return error instanceof DamagedSpeechDownload
    ? t('settings.voice.damagedDownload')
    : providerErrorWords(error)
})
const size = computed(() =>
  (speechFiles(props.language).reduce((sum, file) => sum + file.size, 0) / 1e6).toFixed(1)
)

const description = computed(() => {
  if (active.value) return t('settings.voice.localProgress', { percent: active.value.percent })
  if (!supported) return t('settings.voice.localUnsupported')
  if (!status.value?.loaded) return ''
  return ready.value
    ? t('settings.voice.localReady', { size: size.value })
    : t('settings.voice.localMissing', { size: size.value, host: MODEL_HOST })
})

let owner: Window | undefined
let channel: BroadcastChannel | undefined
const refresh = () => {
  if (supported && !props.progressOnly) void downloads.value?.refresh(props.language)
}
onMounted(() => {
  const node = instance?.vnode.el as Node | null
  owner = node?.ownerDocument?.defaultView ?? window
  downloads.value = modelDownloads(owner)
  owner.addEventListener('focus', refresh)
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(MODEL_DOWNLOAD_CHANNEL)
    channel.onmessage = refresh
  }
})
onBeforeUnmount(() => {
  owner?.removeEventListener('focus', refresh)
  channel?.close()
})
watch(() => [downloads.value, props.language, props.progressOnly], refresh)
</script>
