<template>
  <span
    v-if="elapsed"
    ref="elapsedLabel"
    class="setting-item-description abele-chat-run__elapsed"
    >{{ elapsed }}</span
  >
  <span v-if="exitCode" class="setting-item-description abele-chat-run__exit">{{
    t('chat.backgroundExit', { code: exitCode })
  }}</span>
  <Icon
    v-if="control"
    icon="square"
    :tooltip="t('streamB.stop.cae7d5')"
    :aria-label="t('streamB.stop.cae7d5')"
    :disabled="stopping"
    @click.stop="stop"
  />
  <span v-if="error" role="alert">{{ error }}</span>
</template>

<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue'
import { useViewWindow } from '@/composables/useViewWindow'
import { t } from '@/i18n'
import type { ChatMessage } from '@/ai/types'
import { hostRunControl, hostRunObservation, hostRunOffline } from '@/ai/tools/node/hostRunControls'
import Icon from '../obsidian/Icon.vue'

const props = defineProps<{ message: ChatMessage }>()
const control = computed(() =>
  hostRunOffline(props.message) ? undefined : hostRunControl(props.message)
)
const observation = computed(() => hostRunObservation(props.message))
const exitCode = computed(
  () => observation.value?.exitCode ?? props.message.hostOperation?.terminal?.exitCode
)
const now = ref(Date.now())
const elapsedLabel = ref<HTMLElement>()
useViewWindow(elapsedLabel, (_, owner) =>
  watchEffect((cleanup) => {
    if (!control.value) return
    now.value = Date.now()
    const timer = owner.setInterval(() => (now.value = Date.now()), 1000)
    cleanup(() => owner.clearInterval(timer))
  })
)
const elapsed = computed(() => {
  const start =
    control.value?.startedAt ??
    observation.value?.startedAt ??
    props.message.hostOperation?.startedAt
  const finish = control.value
    ? now.value
    : (observation.value?.finishedAt ?? props.message.hostOperation?.terminal?.finishedAt)
  if (start === undefined || finish === undefined) return ''
  const seconds = Math.max(0, Math.floor((finish - start) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})
const stopping = ref(false)
const error = ref('')
watch(
  () => control.value?.stop,
  () => {
    stopping.value = false
    error.value = ''
  }
)
async function stop() {
  if (!control.value || stopping.value) return
  stopping.value = true
  try {
    await control.value.stop()
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : String(failure)
    stopping.value = false
  }
}
</script>

<style scoped>
.abele-chat-run__elapsed,
.abele-chat-run__exit {
  flex: none;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  overflow: visible;
}
</style>
