<template>
  <span v-if="badges.length || open" class="abele-file-trigger-indicator" @click.stop>
    <Icon
      v-for="badge in badges"
      :key="badge.icon"
      :icon="badge.icon"
      :class="badge.style"
      :text-right="badge.count"
      :label="badge.label"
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
      <Section v-for="group in groups" :key="group.icon" :title="group.title">
        <template #lead><Icon :icon="group.icon" /></template>
        <template v-for="task in group.rows" :key="task?.id ?? 'finished'">
          <Setting v-if="!task" :name="t('chat.backgroundFinished', { count: finished.length })">
            <Icon
              :icon="historyOpen ? 'chevron-up' : 'chevron-down'"
              :label="t('chat.backgroundFinished', { count: finished.length })"
              @click="historyOpen = !historyOpen"
            />
            <Icon icon="trash-2" :label="t('chat.backgroundClear')" @click="clearFinished" />
          </Setting>
          <template v-else-if="task.listener">
            <Setting :name="taskTitle(task)">
              <template #desc>
                <div class="abele-listener-state">{{ listenerStatus(task) }}</div>
                <div>
                  <template v-if="task.pendingCount"
                    >{{ t('chat.listenerPending', { count: task.pendingCount }) }} ·
                  </template>
                  {{
                    task.listener.lastPoll
                      ? t('chat.listenerLast', { date: date(task.listener.lastPoll) })
                      : t('chat.listenerNever')
                  }}
                </div>
              </template>
              <Icon
                v-if="isStopped(task)"
                icon="play"
                :label="t('chat.listenerStart')"
                @click="start(task)"
              />
              <Icon
                v-if="!task.command?.stopRequested"
                icon="square"
                :label="t('chat.listenerStop')"
                @click="stop(task)"
              />
            </Setting>
            <Setting :name="t('chat.listenerStartup')" :desc="t('chat.listenerMove')">
              <Checkbox
                :is-enabled="task.listener.autoStart"
                :aria-label="t('chat.listenerStartup')"
                @toggle="toggleStartup(task)"
              />
            </Setting>
          </template>
          <Setting v-else :name="taskTitle(task)">
            <template #desc>
              <code
                v-if="task.command?.commandLine"
                class="abele-background-command-text"
                :class="{ 'abele-background-command': output?.id !== task.id }"
                >{{ task.command.commandLine }}</code
              >
              <div class="abele-background-meta">
                <span
                  ><span class="abele-background-state" :class="stateClass(task)" />{{
                    status(task)
                  }}</span
                >
                <template v-if="task.command?.nodeLabel || task.command?.node">
                  <span aria-hidden="true">{{ '\u00a0· ' }}</span>
                  <span
                    class="abele-background-node"
                    :title="task.command.nodeLabel ?? task.command.node"
                  >
                    {{ task.command.nodeLabel ?? task.command.node }}
                  </span>
                </template>
                <span v-if="metadata(task)"
                  ><span aria-hidden="true">{{ '\u00a0· ' }}</span
                  >{{ metadata(task) }}</span
                >
              </div>
              <pre
                v-if="output?.id === task.id"
                :ref="scrollOutput"
                class="abele-background-output"
                >{{ output.text }}</pre
              >
            </template>
            <Icon
              v-if="task.wakePaused"
              icon="play"
              :tooltip="t('chat.listenerStart')"
              @click="resume(task.chat, task.id)"
            />
            <Icon icon="terminal" :tooltip="t('chat.backgroundOutput')" @click="showOutput(task)" />
            <Icon
              v-if="task.observedState === 'http_paused' && !task.command?.stopRequested"
              icon="play"
              :tooltip="t('chat.listenerStart')"
              @click="retryHttp(task)"
            />
            <Icon
              v-if="!task.terminal && !task.command?.stopRequested"
              icon="square"
              class="abele-background-stop"
              :tooltip="t('chat.stopTask')"
              @click="stop(task)"
            />
          </Setting>
        </template>

        <Setting v-for="entry in group.watches" :key="entry.id" :name="entry.paths.join(', ')">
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
            :tooltip="t('chat.listenerStart')"
            @click="vaultFileTriggers().resume(entry.chat, entry.id)"
          />
          <Icon
            icon="trash-2"
            :tooltip="t('chat.removeFileTrigger')"
            @click="vaultFileTriggers().remove(entry.chat, entry.id)"
          />
        </Setting>
      </Section>
      <EmptyState v-if="!groups.length" :text="t('chat.fileTriggersEmpty')" />
    </Modal>
  </span>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Notice, Platform } from 'obsidian'
import { fileTriggerEntries, vaultFileTriggers } from '@/automations/VaultFileTriggers'
import {
  backgroundCommandEntries,
  restartListener,
  resumeVaultBackgroundWakes,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'
import { t } from '@/i18n'
import { httpFailureLabel } from '@/automations/httpTaskLabel'
import Checkbox from './obsidian/Checkbox.vue'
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
  backgroundCommandEntries.value.filter((task) => task.command?.path === props.chat && !task.hidden)
)
const historyOpen = ref(false)
const newest = (a: (typeof tasks.value)[number], b: (typeof tasks.value)[number]) =>
  (b.createdAt ?? 0) - (a.createdAt ?? 0)
function isStopped(task: Task) {
  return Boolean(
    task.command?.stopRequested ||
      task.wakePaused ||
      ['paused', 'http_paused', 'listener_attention', 'listener_branch'].includes(
        task.observedState ?? ''
      )
  )
}
const active = computed(() =>
  tasks.value.filter((task) => !task.terminal && !isStopped(task)).sort(newest)
)
const stopped = computed(() =>
  tasks.value
    .filter((task) =>
      task.terminal ? task.unread && task.hasPending && task.wakePaused : isStopped(task)
    )
    .sort(newest)
)
const finished = computed(() => tasks.value.filter((task) => task.terminal).sort(newest))
const activeWatches = computed(() => entries.value.filter((entry) => !entry.paused))
const stoppedWatches = computed(() => entries.value.filter((entry) => entry.paused))
const unread = computed(() => finished.value.filter((task) => task.unread))
const groups = computed(() =>
  [
    {
      title: t('chat.backgroundRunningTitle'),
      icon: 'circle-play',
      rows: active.value,
      watches: activeWatches.value,
    },
    {
      title: t('chat.backgroundPausedTitle'),
      icon: 'circle-pause',
      rows: stopped.value,
      watches: stoppedWatches.value,
    },
    {
      title: t('chat.backgroundFinishedTitle'),
      icon: 'circle-check',
      rows: finished.value.length ? [null, ...(historyOpen.value ? finished.value : [])] : [],
      watches: [],
    },
  ].filter((group) => group.rows.length || group.watches.length)
)

function taskTitle(task: Task) {
  return task.command?.title || task.listener?.script || t('chat.command')
}

function shortName(name: string, fromEnd = false) {
  const characters = Array.from(name.replace(/\s+/g, ' ').trim())
  if (characters.length <= 32) return characters.join('')
  return fromEnd ? '…' + characters.slice(-31).join('') : characters.slice(0, 31).join('') + '…'
}

function names(tasks: Task[], watches: typeof entries.value = []) {
  const titles = [
    ...tasks.slice(0, 2).map((task) => shortName(taskTitle(task))),
    ...watches.slice(0, 2).map((entry) => shortName(entry.paths.join(', '), true)),
  ]
    .slice(0, 2)
    .join(', ')
  const count = tasks.length + watches.length - 2
  return count > 0 ? t('chat.backgroundMoreNames', { names: titles, count }) : titles
}

const badges = computed(() => {
  const rows: { icon: string; style: string; label: string; count?: string }[] = []
  const running = active.value.length + activeWatches.value.length
  const paused = stopped.value.length + stoppedWatches.value.length
  if (running)
    rows.push({
      icon: 'circle-play',
      style: 'abele-background-running-badge',
      count: String(running),
      label: t('chat.backgroundRunningNames', { names: names(active.value, activeWatches.value) }),
    })
  if (paused)
    rows.push({
      icon: 'circle-pause',
      style: 'abele-background-paused-badge',
      count: String(paused),
      label: t(paused === 1 ? 'chat.backgroundPausedNames' : 'chat.backgroundPausedMultipleNames', {
        names: names(stopped.value, stoppedWatches.value),
      }),
    })
  if (!rows.length && unread.value.length)
    rows.push({
      icon: 'circle-check',
      style: 'abele-background-finished-badge',
      label: t('chat.backgroundFinishedNames', { names: names(unread.value) }),
    })
  return rows
})

async function clearFinished() {
  if (props.chat) await vaultBackgroundCommands().clearFinished(props.chat)
}
function stateClass(task: (typeof tasks.value)[number]) {
  if (task.command?.stopRequested) return 'is-stopped'
  if (task.gap || task.outputGap || (task.terminal && task.terminal.code !== 0)) return 'is-failed'
  if (task.terminal || task.observedState === 'running') return 'is-active'
  return 'is-waiting'
}
function metadata(task: (typeof tasks.value)[number]): string {
  const end = task.finishedAt ?? Date.now()
  const seconds = task.createdAt
    ? Math.max(0, Math.round((end - task.createdAt) / 1000))
    : undefined
  const duration =
    seconds === undefined ? undefined : t('chat.backgroundSeconds', { count: seconds })
  return [
    task.finishedAt
      ? new Date(task.finishedAt).toLocaleTimeString(undefined, {
          hour: 'numeric',
          minute: '2-digit',
        })
      : undefined,
    duration,
    task.unread ? t('chat.backgroundUnread', { count: task.unread }) : undefined,
    task.wakePaused ? t('chat.backgroundWakesPaused') : undefined,
    task.terminal && (task.gap || task.outputGap) ? t('chat.backgroundGap') : undefined,
  ]
    .filter(Boolean)
    .join('\u00a0· ')
}
type Task = (typeof tasks.value)[number]
function listenerStatus(task: Task) {
  if (task.observedState === 'listener_branch')
    return t('chat.listenerAttention') + ' · ' + t('chat.listenerBranch')
  if (task.command?.stopRequested || task.wakePaused || task.observedState === 'paused')
    return t('chat.listenerPaused')
  switch (task.observedState) {
    case 'listener_offline':
      return t('chat.listenerOffline')
    case 'listener_conflict':
      return t('chat.listenerConflict')
    case 'listener_attention':
      return (
        t('chat.listenerAttention') +
        ' · ' +
        (task.listener?.httpStatus
          ? t('chat.backgroundHttpStatus', { code: task.listener.httpStatus })
          : t('chat.listenerCheck'))
      )
    case 'listener_full':
      return t('chat.listenerFull')
    case 'running':
      return t('chat.listenerListening')
    default:
      return t('chat.listenerStarting')
  }
}
async function start(task: Task) {
  try {
    if (task.wakePaused) await resumeVaultBackgroundWakes(task.chat, task.id)
    if (
      !task.wakePaused ||
      task.command?.stopRequested ||
      task.observedState === 'listener_attention' ||
      task.observedState === 'listener_branch'
    )
      await restartListener(task.id)
  } catch (error) {
    new Notice(String(error))
  }
}
async function toggleStartup(task: Task) {
  try {
    await vaultBackgroundCommands().setListener(task.id, { autoStart: !task.listener?.autoStart })
  } catch (error) {
    new Notice(String(error))
  }
}
function status(task: (typeof tasks.value)[number]) {
  if (task.command?.stopRequested)
    return task.terminal ? t('chat.stopped') : t('chat.backgroundStopping')
  if (task.terminal?.code === 0) return t('chat.backgroundFinishedState')
  if (task.terminal && task.command?.scriptTool)
    return task.observedState === 'script_interrupted'
      ? t('chat.backgroundScriptInterrupted')
      : t('chat.backgroundScriptFailed')
  if (task.terminal && task.command?.http) return httpFailureLabel(task.observedState)
  if (task.terminal) return t('chat.backgroundFailedState', { code: task.terminal.code ?? '?' })
  if (task.observedState === 'http_paused') return t('chat.backgroundPausedHttp')
  if (task.gap || task.outputGap) return t('chat.backgroundGap')
  if (task.observedState === 'storage_full') return t('chat.backgroundStorageFull')
  if (task.observedState === 'pending_approval') return t('chat.backgroundWaiting', { count: 1 })
  if (task.observedState === 'running') return t('chat.backgroundRunningState')
  if (task.command?.scriptTool) return t('chat.backgroundWaitingScript')
  if (task.command?.http) return t('chat.backgroundWaitingHttp')
  return t('chat.backgroundWaitingNode')
}

async function resume(chat: string, taskId: string) {
  try {
    await resumeVaultBackgroundWakes(chat, taskId)
  } catch (error) {
    new Notice(String(error))
  }
}

const output = ref<{ id: string; text: string; follow: boolean }>()
function scrollOutput(element: unknown) {
  const node = element as HTMLElement | null
  const host = node?.ownerDocument?.defaultView
  if (host && node?.instanceOf(host.HTMLElement) && output.value?.follow)
    node.scrollTop = node.scrollHeight
}
async function showOutput(task: (typeof tasks.value)[number]) {
  if (output.value?.id === task.id) {
    output.value = undefined
    return
  }
  try {
    output.value = {
      id: task.id,
      text: await vaultBackgroundCommands().previewCommand(task.chat, task.id),
      follow: !task.terminal,
    }
  } catch (error) {
    new Notice(String(error))
  }
}
watch(backgroundCommandEntries, async () => {
  const current = output.value
  const task = tasks.value.find((row) => row.id === current?.id)
  if (!current?.follow || !task) return
  const text = await vaultBackgroundCommands().previewCommand(task.chat, task.id)
  if (output.value === current) output.value = { ...current, text, follow: !task.terminal }
})
async function stop(task: { id: string; chat: string }) {
  try {
    await vaultBackgroundCommands().stopCommand(task.chat, task.id)
  } catch (error) {
    new Notice(String(error))
  }
}
const date = (timestamp: number) => new Date(timestamp).toLocaleString()

async function retryHttp(task: Task) {
  try {
    await resumeVaultBackgroundWakes(task.chat, task.id)
    await vaultBackgroundCommands().observeCommand(task.id, 'waiting_for_http')
  } catch (error) {
    new Notice(String(error))
  }
}
</script>

<style scoped>
.abele-file-trigger-indicator {
  display: inline-flex;
  align-items: center;
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}
.abele-background-running-badge {
  --icon-color: var(--interactive-accent);
}
.abele-background-paused-badge {
  --icon-color: var(--text-faint);
}
.abele-background-finished-badge {
  --icon-color: var(--text-muted);
}
.abele-file-trigger-paths {
  overflow-wrap: anywhere;
}
.abele-background-output {
  line-height: 1.4;
  max-height: 11.2em;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.abele-background-command-text {
  overflow-wrap: anywhere;
}
.abele-background-command {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.abele-background-meta {
  white-space: normal;
  overflow-wrap: break-word;
}
.abele-background-state {
  display: inline-block;
  background: var(--text-muted);
  width: 0.5em;
  height: 0.5em;
  border-radius: 50%;
  margin-inline-end: var(--size-2-2);
}
.abele-background-state.is-active {
  background: var(--text-success);
}
.abele-background-state.is-failed {
  background: var(--text-error);
}
.abele-background-state.is-waiting {
  background: var(--text-warning);
}
.abele-background-stop :deep(rect) {
  fill: currentColor;
}
</style>
