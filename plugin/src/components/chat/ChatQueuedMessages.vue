<template>
  <div class="abele-ai-chat__queued">
    <div v-for="q in messages" :key="q.id" class="abele-ai-chat__queued-item">
      <SessionMarkLine
        v-if="q.delegationWake"
        :mark="{ kind: 'notice', text: t('chat.nodeActivityNotice') }"
      />
      <template v-else>
        <Icon icon="clock" size="xs" :interactive="false" class="abele-ai-chat__queued-icon" />
        <!-- Words and attachments each cut themselves off: a name inside the cut words
                 would lie past the row's end, unseen. -->
        <span class="abele-ai-chat__queued-line">
          <span class="abele-ai-chat__queued-text">{{ q.content }}</span>
          <span v-if="q.attachments?.length" class="abele-ai-chat__queued-files">
            {{ q.attachments.map((path) => path.split('/').pop()).join(', ') }}
          </span>
        </span>
        <Icon
          icon="pencil"
          size="xs"
          :tooltip="t('streamB.editQueuedMessage.250ac6')"
          class="abele-ai-chat__queued-edit"
          @click="emit('edit', q.id)"
        />
        <Icon
          icon="x"
          size="xs"
          :tooltip="t('streamB.removeFromTheQueue.b7ff8b')"
          class="abele-ai-chat__queued-remove"
          @click="emit('remove', q.id)"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ChatSession } from '@/ai/ChatSession'
import { t } from '@/i18n'
import SessionMarkLine from '../nodeSession/SessionMarkLine.vue'
import Icon from '../obsidian/Icon.vue'

defineProps<{ messages: ChatSession['queuedMessages']['value'] }>()
const emit = defineEmits<{ edit: [id: string]; remove: [id: string] }>()
</script>

<style lang="scss">
/**
 * Messages waiting their turn. They are not in the conversation yet — the agent has not been
 * shown them — so each is a quiet line with a clock, as a run of the agent's work is, cut to one
 * line, with a way to change it and a way out of the queue at its end.
 */
.abele-ai-chat__queued {
  display: flex;
  flex-direction: column;
  margin-block: var(--size-2-1);
}

.abele-ai-chat__queued-item {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  min-height: calc(var(--font-ui-small) * var(--line-height-tight) + 2 * var(--size-2-3));
  padding-inline: var(--size-4-1);
  border-radius: var(--radius-s);
  color: var(--text-muted);
  font-size: var(--font-ui-small);

  .abele-obsidian-icon {
    flex: none;
  }
}

.abele-ai-chat__queued-icon {
  color: var(--icon-color);
}

.abele-ai-chat__queued-line {
  display: flex;
  flex: 1;
  gap: var(--size-4-1);
  min-width: 0;
}

.abele-ai-chat__queued-text,
.abele-ai-chat__queued-files {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The words give way first; the name keeps a short piece of itself. */
.abele-ai-chat__queued-files {
  flex: 0 1 auto;
  min-width: min(6em, 40%);
  color: var(--text-faint);
}

/* The way to change it and out show under the pointer; a phone, which cannot point, keeps them. */
body:not(.is-mobile) .abele-ai-chat__queued-item:not(:hover):not(:focus-within) {
  .abele-ai-chat__queued-edit,
  .abele-ai-chat__queued-remove {
    opacity: 0;
  }
}
</style>
