<template>
  <span v-if="entries.length || open" class="abele-file-trigger-indicator" @click.stop>
    <Icon
      v-if="entries.length"
      icon="eye"
      :text-right="String(entries.length)"
      :label="t('chat.fileTriggersCount', { count: entries.length })"
      :tooltip="t('chat.fileTriggersCount', { count: entries.length })"
      @click="open = true"
    />
    <Modal
      v-if="open"
      :title="t('chat.fileTriggers')"
      :size="Platform.isPhone ? 'tall' : 'default'"
      content-sized
      modal-class="abele-file-trigger-modal"
      @close="open = false"
    >
      <EmptyState v-if="!entries.length" :text="t('chat.fileTriggersEmpty')" />
      <Setting v-for="entry in entries" :key="entry.id" :name="entry.paths.join(', ')">
        <template #name>
          <div class="abele-file-trigger-paths">
            <div v-for="path in entry.paths" :key="path">{{ path }}</div>
          </div>
        </template>
        <template #desc>
          <div>{{ t('chat.fileTriggerSince', { date: date(entry.createdAt) }) }}</div>
          <div v-if="entry.paused">{{ t('chat.fileTriggerPaused') }}</div>
          <div v-if="entry.lastFired">
            {{ t('chat.fileTriggerLastFired', { date: date(entry.lastFired) }) }}
          </div>
        </template>
        <Icon
          v-if="entry.paused"
          icon="play"
          class="abele-file-trigger-resume"
          :tooltip="t('chat.resumeFileTrigger')"
          @click="vaultFileTriggers().resume(entry.chat, entry.id)"
        />
        <Icon
          icon="trash-2"
          :tooltip="t('chat.removeFileTrigger')"
          @click="vaultFileTriggers().remove(entry.chat, entry.id)"
        />
      </Setting>
    </Modal>
  </span>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Platform } from 'obsidian'
import { fileTriggerEntries, vaultFileTriggers } from '@/automations/VaultFileTriggers'
import { t } from '@/i18n'
import EmptyState from './obsidian/EmptyState.vue'
import Icon from './obsidian/Icon.vue'
import Modal from './obsidian/Modal.vue'
import Setting from './obsidian/Setting.vue'

const props = defineProps<{ chat?: string }>()
const open = ref(false)
const entries = computed(() =>
  fileTriggerEntries.value.filter((entry) => entry.chat === props.chat)
)
const date = (timestamp: number) => new Date(timestamp).toLocaleString()
</script>

<style scoped>
.abele-file-trigger-indicator {
  display: inline-flex;
  align-items: center;
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}
.abele-file-trigger-paths {
  overflow-wrap: anywhere;
}
</style>
