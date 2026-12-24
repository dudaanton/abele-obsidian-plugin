<template>
  <Modal
    :title="t('screens.shareDialog.title')"
    size="tall"
    phone-sheet
    modal-class="abele-share-dialog"
    :can-close="() => !busy"
    @close="close"
  >
    <Section :desc="searching ? undefined : t('screens.shareDialog.intro')">
      <!-- The set is long and wraps: its field under its words, the dialog's full width. -->
      <div class="abele-share-dialog__field">
        <div v-if="!searching" class="setting-item-name">{{ t('screens.shareDialog.what') }}</div>
        <div v-if="!searching" class="setting-item-description">
          {{ t('screens.shareDialog.whatDesc') }}
        </div>
        <SharePicker
          v-model="picked"
          :choices="choices"
          :notes="pending"
          :members="source.members"
          :disabled="busy"
          @searching="searching = $event"
        />
        <!-- Chosen on this device, not on the server yet: it goes up first, then the token. -->
        <template v-if="!searching && sending">
          <Progress
            :label="
              t('sync.deviceScope.sending', { completed: sending.sent, total: sending.total })
            "
            :value="sending.sent"
            :max="sending.total"
          />
          <div class="setting-item-description abele-share-dialog__sending" role="status">
            {{ t('sync.deviceScope.sending', { completed: sending.sent, total: sending.total }) }}
          </div>
          <div class="setting-item-description" role="status">
            {{ t('sync.deviceScope.afterSend') }}
          </div>
        </template>
        <div v-else-if="!searching && waiting" class="setting-item-description" role="status">
          {{ t('sync.deviceScope.beforeKey', { count: waiting.files }) }}
        </div>
      </div>
      <Setting
        :name="t('screens.shareDialog.readOnly')"
        :desc="t('screens.shareDialog.readOnlyDesc')"
      >
        <Checkbox :is-enabled="readOnly" @toggle="readOnly = !readOnly" />
      </Setting>
      <Setting :name="t('screens.shareDialog.name')" :desc="t('screens.shareDialog.nameDesc')"
        ><Input
          v-model="label"
          maxlength="200"
          :placeholder="t('screens.shareDialog.namePlaceholder')"
      /></Setting>
      <Setting :name="t('screens.shareDialog.token')">
        <Button
          :text="t('screens.shareDialog.create')"
          :tooltip="t('screens.shareDialog.createTip')"
          :disabled="busy || !!sending || !label.trim() || !picked.length"
          @click="run(issue)"
        />
      </Setting>
    </Section>
    <Section
      v-if="issued"
      :title="t('screens.shareDialog.newToken')"
      :desc="t('screens.shareDialog.newTokenDesc')"
    >
      <Input :model-value="issued" as-text-area :rows="3" readonly />
      <div class="abele-token-dialog__copy">
        <Button
          :text="t('screens.shareDialog.copy')"
          :tooltip="t('screens.shareDialog.copyTip')"
          @click="run(copy)"
        />
      </div>
      <QrCode :text="issued" :label="t('screens.shareDialog.scan')" />
    </Section>
    <Section :title="t('screens.shareDialog.given')" :desc="t('screens.shareDialog.givenDesc')">
      <EmptyState v-if="!shares.length" :text="t('screens.shareDialog.noneGiven')" />
      <Setting
        v-for="one in shares"
        :key="one.id"
        :name="one.label || setTitle(one.items)"
        :desc="summary(one)"
        role="button"
        tabindex="0"
        class="abele-sync-row"
        :class="{ 'abele-token-dialog__revoked': one.revokedAt }"
        @click="opened = one.id"
        @keydown.enter.self="opened = one.id"
      >
        <span class="abele-share-dialog__glyphs" :aria-label="kinds(one)">
          <Icon
            v-for="glyph in glyphs(one)"
            :key="glyph"
            :icon="glyph"
            no-hover
            class="abele-share-dialog__glyph"
          />
        </span>
      </Setting>
    </Section>
    <p v-if="error" class="abele-token-dialog__error" role="alert">{{ error }}</p>
    <template #footer>
      <Button
        :text="t('screens.shareDialog.close')"
        :tooltip="t('screens.common.closeWindow')"
        :disabled="busy"
        @click="close"
      />
    </template>
  </Modal>
  <ShareDetail
    v-if="openedShare"
    :key="openedShare.id"
    :share="openedShare"
    :choices="choices"
    :add="(items) => source.add(connectionId, openedShare!.id, items).then(reload)"
    :remove="(item) => source.remove(connectionId, openedShare!.id, item.id).then(reload)"
    :revoke="() => source.revoke(connectionId, openedShare!.id).then(reload)"
    @close="opened = null"
    @delete="(item) => openDeletePreview(item?.id ?? null)"
  />
  <ServerDeleteModal
    v-if="deleting && openedShare && deleteFacts"
    :key="'d' + (deleting.item ?? 'all')"
    :name="deleteName"
    :host="host"
    :facts="deleteFacts"
    :choices="deleteChoices"
    :choice="deleting.item ?? ALL"
    :note="deleteNote"
    :remove="() => source.deleteFromServer(openedShare!.id, deleting!.item).then(reload)"
    @choose="(value) => openDeletePreview(value === ALL ? null : value)"
    @close="closeDeletePreview"
    @done="closeDeletePreview"
  />
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { SERVER_DELETE_DEVICE_NOTE } from './serverDelete'
/**
 * Share access, where the server keeps sets: several folders, groups and files in one token,
 * read only or not, and the tokens given as rows; each opens its own window to add to it, take
 * an item out, delete one from the server or revoke it.
 */
import { computed, onMounted, ref } from 'vue'
import { Notice } from 'obsidian'
import Modal from '../obsidian/Modal.vue'
import Section from '../obsidian/Section.vue'
import Setting from '../obsidian/Setting.vue'
import Input from '../obsidian/Input.vue'
import Button from '../obsidian/Button.vue'
import Checkbox from '../obsidian/Checkbox.vue'
import Icon from '../obsidian/Icon.vue'
import EmptyState from '../obsidian/EmptyState.vue'
import QrCode from '../obsidian/QrCode.vue'
import SharePicker from './SharePicker.vue'
import Progress from '../obsidian/Progress.vue'
import ShareDetail from './ShareDetail.vue'
import ServerDeleteModal from './ServerDeleteModal.vue'
import { connectionError } from '@/sync/tokenUi'
import { settingsSyncText } from '@/i18n/settingsSync'
import {
  itemGlyph,
  itemLabel,
  itemName,
  setTitle,
  type IssuedShare,
  type ShareItem,
  type ShareSetSource,
} from '@/sync/shareSets'

const props = defineProps<{ source: ShareSetSource; connectionId?: string; host: string }>()
const emit = defineEmits<{ close: [] }>()

const ALL = '*'
const picked = ref<ShareItem[]>([])
const readOnly = ref(false)
const label = ref('')
const issued = ref('')
const busy = ref(false)
const error = ref('')
const shares = ref<IssuedShare[]>([])
const opened = ref<string | null>(null)
const deleting = ref<{ item: string | null } | null>(null)
const searching = ref(false)

const choices = computed(() => props.source.choices(props.connectionId))
/** What of the choice the server does not have yet, and how its sending goes once asked. */
const waiting = computed(() => props.source.notOnServer?.(props.connectionId, picked.value) ?? null)
const pending = computed(() =>
  Object.fromEntries(
    (waiting.value?.items ?? []).map((id) => [id, { text: t('sync.deviceScope.missingServer') }])
  )
)
const sending = ref<{ sent: number; total: number } | null>(null)
const openedShare = computed(() => shares.value.find((one) => one.id === opened.value) ?? null)

const summary = (one: IssuedShare) =>
  [
    t('screens.shareDialog.items', { count: one.items.length }),
    one.readOnly ? t('screens.shareDialog.readOnly') : '',
    one.revokedAt ? t('screens.shareDialog.revoked') : t('screens.shareDialog.active'),
  ]
    .filter(Boolean)
    .join(' · ')
/** The kinds a share holds, as glyphs at the row's end, each once. */
const glyphs = (one: IssuedShare) => [...new Set(one.items.map(itemGlyph))]
const kinds = (one: IssuedShare) => one.items.map(itemLabel).join(', ')

const deleteFacts = computed(() =>
  deleting.value && openedShare.value
    ? props.source.deleteFacts(openedShare.value.id, deleting.value.item)
    : null
)
const deleteChoices = computed(() =>
  openedShare.value
    ? [
        ...openedShare.value.items.map((one) => ({
          value: one.id,
          label: t('screens.shareDialog.only', { item: itemLabel(one) }),
        })),
        {
          value: ALL,
          label: t('screens.shareDialog.whole', { count: openedShare.value.items.length }),
        },
      ]
    : []
)
const deleteNote = computed(
  () =>
    (deleting.value?.item ? '' : t('screens.shareDialog.isRevoked') + ' ') +
    t(SERVER_DELETE_DEVICE_NOTE)
)
const deleteName = computed(() => {
  const item = openedShare.value?.items.find((one) => one.id === deleting.value?.item)
  return item ? `“${itemName(item)}”` : `“${openedShare.value?.label}”`
})

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await action()
  } catch (cause) {
    error.value = connectionError(cause, false, settingsSyncText)
  } finally {
    busy.value = false
  }
}
function closeDeletePreview() {
  if (openedShare.value) props.source.closeDeletePreview?.(openedShare.value.id)
  deleting.value = null
}
function openDeletePreview(item: string | null) {
  closeDeletePreview()
  deleting.value = { item }
}
function close() {
  if (!busy.value) {
    closeDeletePreview()
    emit('close')
  }
}
async function reload() {
  shares.value = await props.source.shares(props.connectionId)
}
async function issue() {
  try {
    issued.value = await props.source.issue(
      props.connectionId,
      { items: picked.value, label: label.value.trim(), readOnly: readOnly.value },
      (sent, total) => {
        sending.value = { sent, total }
      }
    )
  } finally {
    sending.value = null
  }
  await reload()
}
async function copy() {
  await navigator.clipboard.writeText(issued.value)
  new Notice(t('screens.shareDialog.copied'))
}
onMounted(() => {
  void run(reload)
})
defineExpose({
  open: (id: string): void => {
    opened.value = id
  },
})
</script>

<style lang="scss">
// Use the keyboard room already measured by the shared shell, rather than the native
// sheet cap or flex shrinking leaving part of that room unused while results grow.
body.is-phone
  .modal-container.abele-keyboard-room
  > .modal.abele-share-dialog:has(.abele-share-picker[data-searching='true']) {
  height: 100%;
  min-height: 100%;
  max-height: 100%;
  flex-shrink: 0;
  margin-block: 0;
}

body.is-phone .abele-share-dialog:has(.abele-share-picker[data-searching='true']) {
  .abele-modal__body {
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .abele-modal__body > .abele-section:not(:first-child),
  .abele-section:first-child > .setting-item {
    display: none;
  }
  .abele-section:first-child,
  .abele-share-dialog__field,
  .abele-share-picker {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .abele-share-dialog__field {
    padding-block: 0;
  }
  .abele-share-picker__results {
    flex: 1 1 0;
    max-height: none;
    min-height: 0;
    overflow-y: scroll;
  }
  .abele-share-picker__more {
    flex: 0 0 auto;
    margin: 0;
  }
}
.abele-share-dialog__field {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-1);
  padding-block: var(--size-4-3);

  .abele-share-picker {
    margin-top: var(--size-4-1);
  }
}
.abele-share-dialog__glyphs {
  display: flex;
  gap: var(--size-4-1);
  color: var(--text-muted);
}
.abele-share-dialog__glyph {
  --icon-size: var(--icon-s);
}
</style>
