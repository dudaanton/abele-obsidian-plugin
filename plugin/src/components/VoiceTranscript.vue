<template>
  <div
    ref="viewport"
    class="abele-voice-transcript"
    :class="{ 'abele-voice-transcript--final': final }"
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

const props = defineProps<{ settled: string; partial?: string; final?: boolean }>()
const viewport = useTemplateRef<HTMLElement>('viewport')
let follow = true
function track() {
  const node = viewport.value
  if (node) follow = node.scrollHeight - node.clientHeight - node.scrollTop < 4
}
watch(
  () => [props.settled, props.partial, props.final] as const,
  ([, , final], previous) => {
    const node = viewport.value
    if (!node) return
    if (final && !previous?.[2]) node.scrollTop = 0
    else if (!final && follow) node.scrollTop = node.scrollHeight
  },
  { flush: 'post', immediate: true }
)
</script>

<style lang="scss">
.abele-voice-transcript {
  block-size: 7.5em;
  max-block-size: var(--abele-voice-transcript-limit, none);
  min-block-size: 0;
  line-height: 1.5;
  overflow-y: auto;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  color: var(--text-normal);

  &--final {
    block-size: auto;
    max-block-size: min(40vh, var(--abele-voice-transcript-limit, 40vh));
    max-block-size: min(40dvh, var(--abele-voice-transcript-limit, 40dvh));
  }

  &__partial {
    color: var(--text-muted);
  }
}
</style>
