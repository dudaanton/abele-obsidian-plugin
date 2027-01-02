<template>
  <RelativeTime :value="at" :now="now" compact :compact-label="label" />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { currentLocale, relativeFormatter } from '@/i18n'
import { compactElapsed } from '@/chats/ChatActivity'
import RelativeTime from '../obsidian/RelativeTime.vue'
import { activityNow } from './openChatsPresentation'

const { at } = defineProps<{ at: number | undefined }>()
const now = computed(() => new Date(activityNow.value))
const label = computed(() => {
  const elapsed = compactElapsed(at, activityNow.value)
  if (!elapsed) return undefined
  const format = currentLocale().format
  if (!elapsed.value)
    return relativeFormatter(format, { numeric: 'auto', style: 'narrow' }).format(0, 'second')
  return new Intl.NumberFormat(format, {
    style: 'unit',
    unit: elapsed.unit,
    unitDisplay: 'narrow',
  }).format(-elapsed.value)
})
</script>
