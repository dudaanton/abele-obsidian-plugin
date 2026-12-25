<template>
  <span class="abele-tool-preview" :title="line.tooltip || undefined">
    <ChatToolFiles
      v-if="line.paths.length"
      :message="message"
      :paths="line.paths"
      :resource-opener="resourceOpener"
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
    <span
      v-else-if="line.chatId"
      class="abele-chat-msg__tool-link"
      role="link"
      tabindex="0"
      @click.stop="openChat(line.chatId)"
      @auxclick.middle.stop.prevent="openChat(line.chatId)"
      @keydown.enter.stop="openChat(line.chatId)"
      >{{ line.text }}</span
    >
    <span v-else-if="line.text">{{ line.text }}</span>
    <span v-if="change">{{ change }}</span>
    <span v-if="line.detail">{{ line.detail }}</span>
    <span v-if="line.reason">{{ line.reason }}</span>
    <span v-if="folder" class="abele-tool-preview__folder">{{ folder }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ChatMessage } from '@/ai/types'
import { foldedToolLine, toolChangeText } from '@/ai/toolLine'
import { openLetterChat, resolveLetterChat } from '@/ai/chatMessaging'
import { openExternal } from '@/helpers/openExternal'
import ChatToolFiles from './ChatToolFiles.vue'

const props = defineProps<{
  message: ChatMessage
  edits?: ChatMessage[]
  resourceOpener?: (path: string) => void
}>()
const line = computed(() => foldedToolLine(props.message))
const change = computed(() => toolChangeText(props.edits ?? [props.message]))
const folder = computed(() =>
  line.value.paths.length === 1 ? (line.value.paths[0].match(/^(.*)[/\\]/)?.[1] ?? '') : ''
)
function openChat(id: string) {
  const chat = resolveLetterChat(id)
  if (chat) void openLetterChat(chat)
}
</script>

<style lang="scss">
.abele-tool-preview {
  display: flex;
  flex: 1 1 auto;
  gap: var(--size-4-2);
  min-width: 0;
  align-items: baseline;

  > :not(.abele-chat-tool-files) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  > .abele-tool-preview__folder {
    flex: 0 4 auto;
    color: var(--text-faint);
  }
}
</style>
