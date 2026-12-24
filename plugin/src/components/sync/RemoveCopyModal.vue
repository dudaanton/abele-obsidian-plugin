<template>
  <Modal
    :title="t('screens.removeCopy.title', { name: itemName(item) })"
    :can-close="() => !busy"
    close-in-footer
    phone-sheet
    content-sized
    @close="close"
  >
    <dl class="abele-server-delete__facts">
      <dt>{{ t('screens.removeCopy.filesHere') }}</dt>
      <dd>{{ displayCount(files) }}</dd>
      <dt>{{ t('screens.removeCopy.changedHere') }}</dt>
      <dd>{{ edited ? keptLabel(edited) : t('screens.removeCopy.none') }}</dd>
      <template v-if="item.kept">
        <dt>{{ t('screens.removeCopy.elsewhere') }}</dt>
        <dd>{{ keptLabel(item.kept) }}</dd>
      </template>
    </dl>
    <p class="abele-server-delete__note">
      {{ t('screens.removeCopy.note') }}
    </p>
    <p v-if="failure" class="abele-server-delete__error" role="alert">{{ failure }}</p>
    <template #footer>
      <Button :text="t('kit.cancel')" :tooltip="t('screens.removeCopy.cancelTip')" @click="close" />
      <Button
        :text="
          busy
            ? t('screens.removeCopy.removing')
            : t('screens.removeCopy.remove', { count, number: displayCount(count) })
        "
        warning
        :disabled="busy || !(files - edited - (item.kept ?? 0))"
        :tooltip="t('screens.removeCopy.removeTip')"
        @click="confirm"
      />
    </template>
  </Modal>
</template>

<script setup lang="ts">
/**
 * Removing what is left on this device of an item no longer shared: how many files, how many
 * were changed here and stay. Only unchanged files go, and only from here.
 */
import { t } from '@/i18n'
import { computed, ref } from 'vue'
import Modal from '../obsidian/Modal.vue'
import Button from '../obsidian/Button.vue'
import { displayCount } from '@/i18n/screensText'
import { connectionError } from '@/sync/tokenUi'
import { settingsSyncText } from '@/i18n/settingsSync'
import { itemName, type ConnectionItem } from '@/sync/shareSets'

const props = defineProps<{ item: ConnectionItem; remove: () => Promise<void> }>()
const emit = defineEmits<{ close: []; done: [] }>()

const busy = ref(false)
const failure = ref('')
const keptLabel = (n: number) => t('screens.removeCopy.kept', { count: n, number: displayCount(n) })
const files = computed(() => props.item.files ?? 0)
const edited = computed(() => props.item.edited ?? 0)
const count = computed(() => files.value - edited.value - (props.item.kept ?? 0))

function close() {
  if (!busy.value) emit('close')
}
async function confirm() {
  if (busy.value || files.value <= edited.value + (props.item.kept ?? 0)) return
  busy.value = true
  failure.value = ''
  try {
    await props.remove()
    emit('done')
  } catch (error) {
    failure.value = connectionError(error, false, settingsSyncText)
  } finally {
    busy.value = false
  }
}
</script>
