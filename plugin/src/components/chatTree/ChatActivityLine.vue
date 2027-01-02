<template>
  <span class="abele-chat-activity" :class="'abele-chat-activity_' + activity.kind" :title="line">
    {{ line }}
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { formatChatActivity } from './formatChatActivity'
import type { ChatActivity } from '@/chats/ChatActivity'

const { activity } = defineProps<{ activity: ChatActivity }>()
const line = computed(() => formatChatActivity(activity))
</script>

<style>
.abele-chat-activity {
  display: block;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}
.abele-chat-activity_approval,
.abele-chat-activity_question {
  color: var(--color-orange);
}
.abele-chat-activity_tool,
.abele-chat-activity_working,
.abele-chat-activity_thinking,
.abele-chat-activity_writing,
.abele-chat-activity_compacting {
  color: var(--text-accent);
}
.abele-chat-activity_error {
  color: var(--text-error);
}
</style>
