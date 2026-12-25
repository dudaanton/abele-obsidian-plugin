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
        <span class="abele-ai-chat__queued-body">
          <span class="abele-ai-chat__queued-line">
            <span class="abele-ai-chat__queued-text">{{ q.content }}</span>
            <span v-if="q.attachments?.length" class="abele-ai-chat__queued-files">
              {{ q.attachments.map((path) => path.split('/').pop()).join(', ') }}
            </span>
          </span>
          <small
            v-if="remote(q) && (cancelling(q.id) || ownedByOtherDevice(q))"
            class="abele-ai-chat__queued-status"
          >
            {{ t(cancelling(q.id) ? 'chat.queueCancelling' : 'chat.queueOtherDevice') }}
          </small>
        </span>
        <Icon
          v-if="remote(q) && !cancelling(q.id)"
          icon="send"
          class="abele-ai-chat__queued-send-here"
          size="xs"
          :tooltip="t('chat.queueSendHere')"
          @click="emit('sendHere', q.id)"
        />
        <Icon
          v-if="!remote(q)"
          icon="pencil"
          size="xs"
          :tooltip="t('streamB.editQueuedMessage.250ac6')"
          class="abele-ai-chat__queued-edit"
          @click="emit('edit', q.id)"
        />
        <Icon
          v-if="!remote(q) || !cancelling(q.id)"
          icon="x"
          size="xs"
          :tooltip="t(remote(q) ? 'chat.queueCancel' : 'streamB.removeFromTheQueue.b7ff8b')"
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

type Messages = ChatSession['queuedMessages']['value']
const props = defineProps<{
  messages: Messages
  deviceId?: string
  isLocal: (message: Messages[number]) => boolean
  withdrawals?: ChatSession['queueWithdrawals']
}>()
const remote = (q: Messages[number]) => !props.isLocal(q)
const ownedByOtherDevice = (q: Messages[number]) =>
  !!q.ownerDeviceId && !!props.deviceId && q.ownerDeviceId !== props.deviceId
const cancelling = (id: string) => props.withdrawals?.some((entry) => entry.id === id)
const emit = defineEmits<{ edit: [id: string]; remove: [id: string]; sendHere: [id: string] }>()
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

.abele-ai-chat__queued-status {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.abele-ai-chat__queued-icon {
  color: var(--icon-color);
}

.abele-ai-chat__queued-body {
  flex: 1;
  min-width: 0;
}

.abele-ai-chat__queued-line {
  display: flex;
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
