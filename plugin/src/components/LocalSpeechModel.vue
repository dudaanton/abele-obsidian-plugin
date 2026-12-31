<template>
  <Setting :name="t('settings.voice.localModel')" :desc="description" :error="failure || undefined">
    <Button v-if="download" :text="t('kit.cancel')" @click="download.abort()" />
    <Button v-else-if="ready && !compact" :text="t('settings.voice.localDelete')" @click="remove" />
    <Button
      v-else-if="supported && !ready"
      :text="t(failure ? 'settings.voice.localRetry' : 'settings.voice.localDownload')"
      @click="start"
    />
  </Setting>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { t } from '@/i18n'
import { providerErrorWords } from '@/i18n/providerWords'
import { MODEL_HOST, speechFiles } from '@/audio/local/models'
import { downloadLocalSpeech, speechStore, supportsLocalSpeech } from '@/audio/local/runtime'
import Button from './obsidian/Button.vue'
import Setting from './obsidian/Setting.vue'

const props = withDefaults(defineProps<{ compact?: boolean; language?: string }>(), {
  language: 'en',
})
const supported = supportsLocalSpeech()
const ready = ref(false)
const loaded = ref(false)
const failure = ref('')
const bytes = ref(0)
const download = shallowRef<AbortController>()
const total = speechFiles(props.language).reduce((sum, file) => sum + file.size, 0)
const size = (total / 1e6).toFixed(1)

const description = computed(() => {
  if (!supported) return t('settings.voice.localUnsupported')
  if (download.value) {
    return t('settings.voice.localProgress', {
      percent: Math.floor((bytes.value / total) * 100),
    })
  }
  if (!loaded.value) return ''
  return ready.value
    ? t('settings.voice.localReady', { size })
    : t('settings.voice.localMissing', { size, host: MODEL_HOST })
})

const showFailure = (error: unknown) => {
  failure.value = providerErrorWords(error)
}

onMounted(async () => {
  if (!supported) return
  try {
    ready.value = await speechStore(props.language).has()
  } catch (error) {
    showFailure(error)
  } finally {
    loaded.value = true
  }
})

onBeforeUnmount(() => download.value?.abort())

async function start() {
  if (download.value) return
  const controller = new AbortController()
  download.value = controller
  failure.value = ''
  bytes.value = 0
  try {
    await downloadLocalSpeech(
      controller.signal,
      (count) => {
        bytes.value = count
      },
      props.language
    )
    ready.value = true
  } catch (error) {
    if (!controller.signal.aborted) showFailure(error)
  } finally {
    download.value = undefined
  }
}

async function remove() {
  try {
    await speechStore(props.language).remove()
    ready.value = false
    failure.value = ''
  } catch (error) {
    showFailure(error)
  }
}
</script>
