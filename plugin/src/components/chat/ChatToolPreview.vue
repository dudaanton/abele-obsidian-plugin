<template>
  <span class="abele-tool-preview" :title="line.tooltip || undefined">
    <span class="abele-tool-preview__main">
      <ChatToolFiles
        v-if="line.paths.length"
        :message="message"
        :paths="line.paths"
        :resource-opener="resourceOpener"
        :arrow="line.move"
        inline
        compact
      />
      <a
        v-else-if="line.url"
        class="external-link"
        :href="line.url"
        target="_blank"
        rel="noopener noreferrer"
        @click.stop.prevent="openExternal(line.url, '_blank', 'noopener')"
        @auxclick.middle.stop.prevent="openExternal(line.url, '_blank', 'noopener')"
        >{{ line.text }}</a
      >
      <span v-else-if="line.text">{{ line.text }}</span>
      <span v-if="change" class="abele-tool-preview__change" data-find-exclude>{{ change }}</span>
      <span v-if="line.reason" class="abele-tool-preview__reason">{{ line.reason }}</span>
    </span>
    <span v-if="line.detail && !line.reason" class="abele-tool-preview__detail">{{
      line.detail
    }}</span>
    <span v-if="folder && !line.reason" class="abele-tool-preview__folder">{{ folder }}</span>
    <span v-if="lastOutput" class="abele-tool-preview__detail">{{ lastOutput }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ChatMessage } from '@/ai/types'
import { foldedToolLine, toolChangeText } from '@/ai/toolLine'
import { openExternal } from '@/helpers/openExternal'
import ChatToolFiles from './ChatToolFiles.vue'
import { hostRunObservation, isNodeCommandDisplay } from '@/ai/tools/node/hostRunControls'

const props = defineProps<{
  message: ChatMessage
  resourceOpener?: (path: string) => void
}>()
const line = computed(() => foldedToolLine(props.message))
const change = computed(() => toolChangeText(props.message))
const lastOutput = computed(() =>
  isNodeCommandDisplay(props.message)
    ? (hostRunObservation(props.message)?.output ?? props.message.hostCommandOutput)
        ?.trimEnd()
        .split('\n')
        .at(-1)
    : undefined
)
const folder = computed(() =>
  line.value.paths.length === 1 ? (line.value.paths[0].match(/^(.*)[/\\]/)?.[1] ?? '') : ''
)
</script>

<style lang="scss">
.abele-tool-preview {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-content: flex-start;
  align-items: baseline;
  column-gap: var(--size-4-2);
  row-gap: var(--size-4-1);
  min-width: 0;
  block-size: 1lh;
  overflow: clip;
  white-space: nowrap;
}

.abele-tool-preview__main {
  display: inline-flex;
  align-items: baseline;
  gap: var(--size-4-1);
  min-width: 0;
  max-width: 100%;

  &:has(> .abele-tool-preview__reason) {
    flex: 1 1 auto;
  }

  > .abele-chat-tool-files {
    flex: 0 1 auto;
  }

  > :not(.abele-chat-tool-files) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  > .abele-tool-preview__change {
    flex: none;
  }

  > .abele-tool-preview__reason {
    flex: 1 1 0;
  }
}

// Extras wrap as complete items. Only the first line is visible.
.abele-tool-preview__detail,
.abele-tool-preview__folder {
  flex: none;
  color: var(--text-faint);
}
</style>
