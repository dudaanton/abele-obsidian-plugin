<template>
  <div
    ref="viewport"
    class="abele-voice-transcript"
    :aria-label="t('settings.voice.transcript')"
    tabindex="0"
    @scroll="track"
  >
    <span>{{ settled }}</span
    >{{ settled && partial && !settled.endsWith('\n') && !partial.startsWith('\n') ? ' ' : ''
    }}<span class="abele-voice-transcript__partial">{{ partial }}</span>
  </div>
</template>

<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'
import { t } from '@/i18n'

const props = defineProps<{ settled: string; partial?: string }>()
const viewport = useTemplateRef<HTMLElement>('viewport')
let follow = true
function track() {
  const node = viewport.value
  if (node) follow = node.scrollHeight - node.clientHeight - node.scrollTop < 4
}
watch(
  () => [props.settled, props.partial],
  () => {
    const node = viewport.value
    if (node && follow) node.scrollTop = node.scrollHeight
  },
  { flush: 'post', immediate: true }
)
</script>

<style lang="scss">
.abele-voice-transcript {
  block-size: 4.5em;
  line-height: 1.5;
  overflow-y: auto;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  color: var(--text-normal);

  &__partial {
    color: var(--text-muted);
  }
}
</style>
