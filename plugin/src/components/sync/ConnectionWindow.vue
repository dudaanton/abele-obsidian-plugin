<template>
  <Modal
    :title="name"
    size="tall"
    phone-sheet
    modal-class="abele-sync-connection"
    @close="emit('close')"
  >
    <div ref="windowEl" class="abele-sync-window">
      <!-- What the connection is doing, as the row says it, and a bar while it runs. -->
      <div class="abele-sync-window__state">
        <div class="abele-sync-window__status">
          <StatusDot :tone="tone" :label="line" :pulse="tone === 'accent'" />
          <span class="abele-sync-window__line" role="status">{{ line }}</span>
        </div>
      </div>
      <Progress v-if="progress" :label="line" :value="progress.completed" :max="progress.total" />
      <p v-if="activity?.transfer?.currentFile" class="abele-sync-window__progress">
        {{ activity.transfer.currentFile }}
      </p>
      <p v-if="failure" class="abele-sync-window__error mod-warning" role="alert">{{ failure }}</p>
      <Setting v-for="path in activity?.missingKeptCopies ?? []" :key="path" :name="path">
        <Button
          :text="t('sync.kept.forget')"
          :tooltip="t('sync.kept.forget')"
          @click="forgetting = path"
        />
      </Setting>
      <ConfirmModal
        v-if="forgetting"
        :title="t('sync.kept.confirm')"
        :message="t('sync.kept.message', { path: forgetting })"
        :confirm-text="t('sync.kept.forget')"
        :confirm-tooltip="t('sync.kept.forget')"
        @confirm="forgetCopy"
        @close="forgetting = ''"
      />

      <ConnectionItems
        v-if="setItems"
        :items="setItems"
        @pause="
          (item, paused) =>
            act(() => sets!.pauseItem(connectionId, item.id, paused, { waitForExchange: false }))
        "
        @follow="(item) => act(() => sets!.followItem(connectionId, item.id))"
        @reveal="(item) => emit('reveal', item.path)"
        @remove-copy="openCopyPreview"
      />

      <NotSyncedBlock
        :items="notSyncedParts.refused"
        :error="activity?.notSyncedError"
        @reveal="(path) => emit('reveal', path)"
        @retry="retryNotSynced"
      />
      <NotSyncedBlock
        v-if="!activity?.notSyncedError"
        :items="notSyncedParts.waiting"
        waiting
        @reveal="(path) => emit('reveal', path)"
        @retry="retryNotSynced"
      />
      <Section
        v-if="refused.length && !activity?.notSynced && !activity?.notSyncedError"
        :title="t('sync.window.notSent')"
      >
        <Setting
          v-for="item in refused"
          :key="item.path"
          :name="item.path"
          :desc="saidWords(item.reason)"
        />
      </Section>

      <Section
        v-if="conflicts.length"
        :title="t('sync.window.conflicts')"
        :desc="t('sync.window.conflictsDesc')"
      >
        <EntryRow
          v-for="path in conflicts"
          :key="path"
          role="button"
          tabindex="0"
          @click="emit('open', path)"
          @keydown.enter="emit('open', path)"
          >{{ path
          }}<template #actions
            ><Icon
              icon="file-text"
              :tooltip="t('sync.window.openCopy')"
              @click.stop="emit('open', path)" /></template
        ></EntryRow>
      </Section>

      <Section v-if="waiting.length" :title="t('sync.window.waiting')">
        <template v-for="one in waiting" :key="one.port.connectionId">
          <HeldDeletesBlock v-if="one.held.length" :held="one.held" :port="one.port" />
          <StagedSettingsBlock
            v-if="one.changes.length"
            :changes="one.changes"
            :names="{}"
            :port="one.port"
          />
        </template>
      </Section>

      <VaultCheckBlock
        v-if="checkSource"
        :source="checkSource"
        @reveal="(path) => emit('reveal', path)"
        @rule="showRules"
      />

      <SelectiveSync v-if="port" :port="port">
        <template v-if="deviceScope" #scope>
          <DeviceScopeField
            :model-value="deviceItems"
            :choices="deviceScope.choices"
            :narrowed="deviceScope.narrowed"
            :saved="openedWith"
            :notes="deviceScope.notes"
            :disabled="scopeBusy"
            @update:model-value="changeScope"
          />
        </template>
      </SelectiveSync>

      <Setting :name="t('sync.window.trusted')" :desc="t('sync.window.trustedDesc')">
        <Checkbox :is-enabled="!!row?.trusted" @toggle="toggleTrusted" />
      </Setting>
      <Setting
        v-if="scopeLease"
        :name="t('sync.deviceScope.keyName')"
        class="abele-sync-window__key"
      >
        <template #desc>{{ scopeLease.current?.id ?? t('sync.deviceScope.preparing') }}</template>
        <Icon
          v-if="scopeLease.current"
          icon="copy"
          :tooltip="t('sync.deviceScope.copyKey')"
          @click="copyDeviceKey"
        />
      </Setting>

      <Section v-if="events?.length" :title="t('sync.window.recent')">
        <p class="abele-sync-window__progress">
          {{ t('sync.window.recentDesc') }}
        </p>
        <ConnectionEvents :events="events ?? []" :revision="activity?.eventsRevision" />
      </Section>
    </div>
    <template #footer>
      <Button
        :text="t('sync.window.disconnect')"
        warning
        class="abele-sync-window__disconnect"
        :tooltip="t('sync.window.disconnectTip')"
        @click="emit('disconnect')"
      />
      <Button
        :text="t('sync.window.close')"
        :tooltip="t('sync.window.closeTip')"
        @click="emit('close')"
      />
      <Button
        :text="t('sync.window.share')"
        :tooltip="t('sync.window.shareTip')"
        @click="emit('share')"
      />
    </template>
  </Modal>
  <RemoveCopyModal
    v-if="removingCopy && sets"
    :item="removingCopy"
    :remove="() => sets!.removeCopy(connectionId, removingCopy!.id)"
    @close="removingCopy = null"
    @done="removingCopy = null"
  />
</template>

<script setup lang="ts">
import { viewWindow, uiTimers } from '@/helpers/viewDocument'
import { saidWords } from '@/i18n/saidWords'
/**
 * One connection, opened from its row: what it is doing, what it could not send, the conflict
 * copies it saved, what waits for the person, what this device takes, and the last few things
 * that happened. Sharing and disconnecting are at the foot, the dangerous one apart.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Notice } from 'obsidian'
import NotSyncedBlock from './NotSyncedBlock.vue'
import VaultCheckBlock from './VaultCheckBlock.vue'
import { vaultCheckSource, vaultChecks } from '@/sync/vaultCheck'
import Modal from '../obsidian/Modal.vue'
import Section from '../obsidian/Section.vue'
import Setting from '../obsidian/Setting.vue'
import Checkbox from '../obsidian/Checkbox.vue'
import Button from '../obsidian/Button.vue'
import Icon from '../obsidian/Icon.vue'
import EntryRow from '../obsidian/EntryRow.vue'
import Progress from '../obsidian/Progress.vue'
import StatusDot from '../obsidian/StatusDot.vue'
import ConfirmModal from '../obsidian/ConfirmModal.vue'
import HeldDeletesBlock from './HeldDeletesBlock.vue'
import StagedSettingsBlock from './StagedSettingsBlock.vue'
import SelectiveSync from '../settings/sync/SelectiveSync.vue'
import DeviceScopeField from './DeviceScopeField.vue'
import ConnectionEvents from './ConnectionEvents.vue'
import ConnectionItems from './ConnectionItems.vue'
import RemoveCopyModal from './RemoveCopyModal.vue'
import {
  setTone,
  setLine,
  shareSetSource,
  type ConnectionItem,
  type ShareItem,
} from '@/sync/shareSets'
import { type TokenUi } from '@/sync/tokenUi'
import { connectionLine, connectionProgress, connectionTone } from '@/sync/connectionLine'
import { splitNotSynced } from '@/sync/notSynced'
import { TokenSettingsPort } from '@/sync/tokenSettingsPort'
import { historyConnection } from '@/sync/tokenHistory'
import { useI18n } from '@/i18n/useI18n'
import { settingsSyncText, settingsSyncWhen } from '@/i18n/settingsSync'

const { t } = useI18n()

const props = defineProps<{ ui: TokenUi; connectionId: string; error?: string }>()
async function retryNotSynced(paths: string[]) {
  try {
    // Only the record that holds a file back can send it again.
    const left = new Set(paths)
    const retries = props.ui.syncedRecords(props.connectionId).flatMap((id) => {
      const one = props.ui.activity.value[id]
      const own = [...(one?.notSynced ?? []), ...(one?.refused ?? [])]
        .map((item) => item.path)
        .filter((path) => left.delete(path))
      return own.length ? [{ id, own }] : []
    })
    if (left.size) retries.push({ id: props.connectionId, own: [...left] })
    await Promise.all(
      retries.map(async ({ id, own }) => {
        const runtime = props.ui.runtimes.get(id)
        if (!runtime?.retryNotSynced) throw new Error(t('sync.notSynced.retryFailed'))
        await runtime.retryNotSynced(own)
      })
    )
  } catch {
    new Notice(t('sync.notSynced.retryFailed'))
  }
}
const emit = defineEmits<{
  close: []
  share: []
  disconnect: []
  open: [path: string]
  reveal: [path: string]
}>()

/** A token for several: its items, each with its own state, and the copy being removed. */
const sets = computed(() => shareSetSource.value)
const setItems = computed(() => sets.value?.items(props.connectionId) ?? null)
const removingCopy = ref<ConnectionItem | null>(null)
let previewingCopy = false
async function openCopyPreview(item: ConnectionItem): Promise<void> {
  if (previewingCopy) return
  previewingCopy = true
  try {
    await act(async () => {
      const source = sets.value
      if (!source) throw new Error('Local copy is unavailable')
      removingCopy.value = source.previewCopy
        ? await source.previewCopy(props.connectionId, item.id)
        : item
    })
  } finally {
    previewingCopy = false
  }
}
async function act(action: () => Promise<void>): Promise<void> {
  trustError.value = ''
  try {
    await action()
  } catch {
    trustError.value = t('screens.tabs.actionFailed')
  }
}

const row = computed(() => props.ui.rows.value.find((one) => one.id === props.connectionId))
sets.value?.refreshChoices?.()
const deviceScope = computed(() => sets.value?.deviceScope?.(props.connectionId) ?? null)
const scopeLease = computed(() => {
  void row.value
  return props.ui.deviceScopes.state(props.connectionId)
})
const deviceItems = ref<ShareItem[]>(deviceScope.value?.items ?? [])
const openedWith = ref<ShareItem[]>([...deviceItems.value])
const scopeBusy = ref(false)
async function copyDeviceKey() {
  if (scopeLease.value?.current) await navigator.clipboard.writeText(scopeLease.value.current.id)
}
async function changeScope(items: ShareItem[]) {
  deviceItems.value = items
  if (!items.length || scopeBusy.value) return
  scopeBusy.value = true
  try {
    await act(async () => {
      await sets.value?.setDeviceScope?.(props.connectionId, items)
    })
  } finally {
    deviceItems.value = deviceScope.value?.items ?? []
    scopeBusy.value = false
  }
}
const trustError = ref('')
const forgetting = ref('')
async function forgetCopy(): Promise<void> {
  const path = forgetting.value
  forgetting.value = ''
  try {
    await props.ui.forgetMissingKeptCopy(path)
  } catch {
    trustError.value = t('sync.kept.error')
  }
}
async function toggleTrusted(): Promise<void> {
  trustError.value = ''
  try {
    props.ui.setTrusted(props.connectionId, !row.value?.trusted)
    await props.ui.refreshReviews()
  } catch {
    trustError.value = t('sync.window.error')
  }
}
const liveActivity = computed(() => props.ui.connectionActivity(props.connectionId))
/**
 * What the window shows, at most a few times a second: a pull publishes progress for every
 * file, and redrawing the window that often costs the phone more than the file itself.
 */
const activity = shallowRef(liveActivity.value)
const ACTIVITY_REDRAW_MS = 250
let shownAt = 0
let redraw: number | undefined
watch(liveActivity, (next) => {
  if (redraw !== undefined) return
  const wait = shownAt + ACTIVITY_REDRAW_MS - Date.now()
  if (wait <= 0) {
    shownAt = Date.now()
    activity.value = next
    return
  }
  redraw = uiTimers.setTimeout(() => {
    redraw = undefined
    shownAt = Date.now()
    activity.value = liveActivity.value
  }, wait)
})
onBeforeUnmount(() => uiTimers.clearTimeout(redraw))
const name = computed(() => (row.value ? new URL(row.value.address).host : ''))
const line = computed(() =>
  row.value && (activity.value?.notSynced?.length || activity.value?.notSyncedError)
    ? connectionLine(row.value, activity.value, settingsSyncText, settingsSyncWhen)
    : setItems.value?.[0]?.state.kind === 'detached'
      ? setLine(
          setItems.value,
          setItems.value.every((item) => item.state.kind === 'detached')
            ? t('screens.share.detached')
            : t('screens.share.synced')
        )
      : row.value
        ? connectionLine(row.value, activity.value, settingsSyncText, settingsSyncWhen)
        : ''
)
const tone = computed(() =>
  row.value && (activity.value?.notSynced?.length || activity.value?.notSyncedError)
    ? connectionTone(row.value, activity.value)
    : setItems.value
      ? setTone(setItems.value) === 'green' && row.value
        ? connectionTone(row.value, activity.value)
        : setTone(setItems.value)
      : row.value
        ? connectionTone(row.value, activity.value)
        : 'faint'
)
const progress = computed(() => connectionProgress(activity.value))
const failure = computed(() =>
  saidWords(trustError.value || props.error || activity.value?.error || '')
)
const refused = computed(() => activity.value?.refused ?? [])
const notSyncedParts = computed(() => {
  const listed = activity.value?.notSynced
  // Before the durable list arrives, the legacy block below still owns these rows.
  if (!listed) return splitNotSynced([])
  const rows = [...listed]
  const known = new Set(rows.map((item) => item.path))
  // An empty durable refusal list does not acknowledge pending local bytes.
  // Keep the host's transient offline/retry evidence until it reports delivery.
  for (const item of activity.value?.refused ?? []) {
    if (!item.waiting || known.has(item.path)) continue
    known.add(item.path)
    rows.push({
      path: item.path,
      kind: 'waiting',
      direction: 'out',
      since: '',
      fact: item.reason,
    })
  }
  return splitNotSynced(rows)
})
const conflicts = computed(() => activity.value?.conflicts ?? [])
// The same list until an event is added, so the rows below are left alone on progress ticks.
const events = computed(() => activity.value?.events)
const port = shallowRef<TokenSettingsPort>()
/** Each record behind this connection holds its own questions, and answers only those. */
const ports = shallowRef<TokenSettingsPort[]>([])
const waiting = computed(() =>
  ports.value
    .map((one) => ({
      port: one,
      held: one.heldPrompt.held.value,
      changes: one.settingsPrompt.staged.value,
    }))
    .filter((one) => one.held.length || one.changes.length)
)

// The dialog puts the cursor in its first field, which sits halfway down here, under the list of
// files that are not synced: the window opens at its top and nothing is focused instead.
const windowEl = ref<HTMLElement>()
onMounted(async () => {
  viewWindow(windowEl.value).requestAnimationFrame(() => {
    const focused = windowEl.value?.ownerDocument.activeElement
    if (focused?.instanceOf(HTMLElement) && windowEl.value?.contains(focused)) focused.blur()
    windowEl.value?.closest('.modal-content')?.scrollTo({ top: 0 })
  })
  historyConnection.value = props.connectionId
  try {
    port.value = TokenSettingsPort.forConnection(props.ui, props.connectionId)
    ports.value = props.ui
      .connectionRecords(props.connectionId)
      .map((id) => TokenSettingsPort.forConnection(props.ui, id))
    await Promise.all(
      ports.value.flatMap((one) => [one.settingsPrompt.refresh(), one.heldPrompt.refresh()])
    )
  } catch {
    // The window still says what the row knows; what waits is shown again on the next open.
  }
})

/** Checking against the server, offered once sync can compare this connection's files. */
const checkSource = computed(() => {
  return vaultChecks.value.get(props.connectionId) ?? vaultCheckSource.value
})

/** A file left out by a rule: the rules are this window's "What this device syncs". */
function showRules(): void {
  windowEl.value
    ?.querySelector('[data-selective]')
    ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}
</script>

<style lang="scss">
.abele-sync-window__key .setting-item-description {
  font-family: var(--font-monospace);
  color: var(--text-muted);
  overflow-wrap: anywhere;
}

.modal.abele-modal.abele-sync-connection .abele-modal__body {
  scrollbar-gutter: stable;
  // Overlay scrollbars do not reserve a gutter. Keep their track beyond the row's 8px gap.
  padding-right: calc(var(--size-4-2) + var(--size-4-3));
}
.abele-sync-window {
  .abele-section:first-of-type {
    margin-top: var(--size-4-6);
  }

  // This block is part of the scrolling connection body, rather than the body itself.
  // A sticky answer row here covers paths still in the block above it.
  .abele-held-deletes__actions {
    position: static;
  }
}
.abele-sync-window__state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--size-2-3) var(--size-4-2);
  margin-bottom: var(--size-4-2);
}
.abele-sync-window__status {
  display: flex;
  flex-wrap: nowrap;
  align-items: flex-start;
  gap: var(--size-4-2);
  min-width: 0;
  max-width: 100%;

  .abele-status-dot {
    // Centre on the first line even when the status text wraps.
    margin-block-start: calc((1lh - var(--size-4-2)) / 2);
  }
}
.abele-sync-window__line {
  min-width: 0;
  color: var(--text-normal);
}
.abele-sync-window__progress {
  color: var(--text-muted);
  font-size: var(--font-ui-small);
  margin-block: var(--size-2-2);
}
.abele-sync-window__error {
  margin-block: var(--size-4-2) 0;
  color: var(--text-error);
}
.abele-sync-window__events {
  margin: 0;
  padding: 0;
  list-style: none;

  li {
    display: flex;
    gap: var(--size-4-3);
    padding-block: var(--size-2-2);
    font-size: var(--font-ui-small);
  }
}
.abele-sync-window__time {
  flex: 0 0 auto;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
// Apart from Share and Close, at the footer's start: it ends the connection.
.abele-sync-window__disconnect {
  margin-inline-end: auto;
}
</style>
