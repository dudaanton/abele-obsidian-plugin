<template>
  <span
    v-if="entries.length || tasks.length || open"
    class="abele-file-trigger-indicator"
    @click.stop
  >
    <Icon
      v-if="entries.length || tasks.length"
      icon="eye"
      :text-right="String(entries.length + tasks.length)"
      :label="label"
      :tooltip="label"
      @click="open = true"
    />
    <Modal
      v-if="open"
      :title="t('chat.backgroundActivity')"
      :size="Platform.isPhone ? 'tall' : 'default'"
      content-sized
      modal-class="abele-file-trigger-modal"
      @close="open = false"
    >
      <Section v-if="tasks.length" :title="t('chat.backgroundTasks')">
        <Setting
          v-for="task in tasks"
          :key="task.id"
          :name="task.command?.title || t('chat.command')"
        >
          <template #desc>
            <div>{{ status(task) }}</div>
            <div v-if="task.wakePaused">{{ t('chat.backgroundWakesPaused') }}</div>
            <div v-if="task.unread">{{ t('chat.backgroundUnread', { count: task.unread }) }}</div>
            <pre v-if="output?.id === task.id" class="abele-background-output">{{
              output.text
            }}</pre>
          </template>
          <Icon
            v-if="task.wakePaused"
            icon="play"
            :tooltip="t('chat.backgroundResume')"
            @click="resume(task.chat)"
          />
          <Icon icon="terminal" :tooltip="t('chat.backgroundOutput')" @click="showOutput(task)" />
          <Icon
            v-if="!task.terminal && !task.command?.stopRequested"
            icon="square"
            :tooltip="t('chat.stopTask')"
            @click="stop(task)"
          />
        </Setting>
      </Section>
      <Section :title="t('chat.fileTriggers')">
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
      </Section>
    </Modal>
  </span>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Notice, Platform } from 'obsidian'
import { fileTriggerEntries, vaultFileTriggers } from '@/automations/VaultFileTriggers'
import {
  backgroundCommandEntries,
  resumeVaultBackgroundWakes,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'
import { t } from '@/i18n'
import EmptyState from './obsidian/EmptyState.vue'
import Icon from './obsidian/Icon.vue'
import Modal from './obsidian/Modal.vue'
import Section from './obsidian/Section.vue'
import Setting from './obsidian/Setting.vue'

const props = defineProps<{ chat?: string }>()
const open = ref(false)
const entries = computed(() =>
  fileTriggerEntries.value.filter((entry) => entry.chat === props.chat)
)
const tasks = computed(() =>
  backgroundCommandEntries.value.filter((task) => task.command?.path === props.chat)
)
const label = computed(() => {
  const watches = t('chat.fileTriggersCount', { count: entries.value.length })
  if (!tasks.value.length) return watches
  const commands = t('chat.backgroundCount', { count: tasks.value.length })
  return entries.value.length ? `${commands} · ${watches}` : commands
})
function status(task: (typeof tasks.value)[number]) {
  if (task.command?.stopRequested)
    return task.terminal ? t('chat.stopped') : t('chat.backgroundStopping')
  if (task.terminal) return t('chat.backgroundExit', { code: task.terminal.code ?? '?' })
  if (task.gap || task.outputGap) return t('chat.backgroundGap')
  if (task.observedState === 'storage_full') return t('chat.backgroundStorageFull')
  if (task.observedState === 'pending_approval') return t('chat.backgroundWaiting', { count: 1 })
  if (task.observedState === 'running') return t('chat.backgroundRunning', { count: 1 })
  return t('chat.backgroundWaitingNode')
}

async function resume(chat: string) {
  try {
    await resumeVaultBackgroundWakes(chat)
  } catch (error) {
    new Notice(String(error))
  }
}

const output = ref<{ id: string; text: string; after: number; offset: number }>()
async function showOutput(task: { id: string; chat: string }) {
  const prior = output.value?.id === task.id ? output.value : undefined
  try {
    const page = await vaultBackgroundCommands().readCommand(
      task.chat,
      task.id,
      prior?.after ?? 0,
      prior?.offset ?? 0
    )
    if (!page.record) return
    output.value = {
      id: task.id,
      text:
        page.record.kind === 'exit'
          ? t('chat.backgroundExit', { code: page.record.code ?? '?' })
          : `[${page.record.kind}] ${page.record.text}`,
      after: page.through,
      offset: page.offset,
    }
  } catch (error) {
    new Notice(String(error))
  }
}
async function stop(task: { id: string; chat: string }) {
  try {
    await vaultBackgroundCommands().stopCommand(task.chat, task.id)
  } catch (error) {
    new Notice(String(error))
  }
}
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
.abele-background-output {
  max-height: 12em;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
