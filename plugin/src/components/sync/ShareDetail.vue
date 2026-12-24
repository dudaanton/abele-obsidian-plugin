<template>
  <Modal :title="share.label" size="tall" phone-sheet :can-close="() => !busy" @close="close">
    <div class="abele-share-detail">
      <!-- Whether it works, whether it may change things, since when: one quiet line. -->
      <div class="abele-share-detail__state">
        <StatusDot :tone="share.revokedAt ? 'faint' : 'green'" :label="stateWord" />
        <span>{{ stateWord }}</span>
        <span class="abele-share-detail__quiet"
          >·
          {{
            share.readOnly ? t('screens.shareDialog.readOnly') : t('screens.shareDetail.canChange')
          }}
          · {{ given }}</span
        >
      </div>

      <Section :title="t('screens.shareDetail.opens')">
        <ListRow
          v-for="item in share.items"
          :key="item.id"
          :title="itemName(item)"
          :facts="itemPlace(item) ? [{ key: '0', value: itemPlace(item) }] : []"
          class="abele-share-detail__item"
        >
          <template #leading><Icon :icon="itemGlyph(item)" no-hover /></template>
          <template v-if="!share.revokedAt" #actions>
            <Icon
              icon="more-horizontal"
              :tooltip="t('screens.shareDetail.itemTip')"
              @click="itemMenu($event, item)"
            />
          </template>
          <!-- Asked under the item it is about, as revoking is: nothing goes by one click. -->
          <template v-if="removing?.id === item.id" #detail>
            <div class="abele-share-detail__ask">
              <p>{{ t('screens.shareDetail.keeps', { who }) }}</p>
              <div class="abele-share-detail__buttons">
                <Button
                  :text="t('screens.shareDetail.keep')"
                  :tooltip="t('screens.shareDetail.keepTip')"
                  @click="removing = null"
                />
                <Button
                  :text="t('screens.shareDetail.remove')"
                  :disabled="busy"
                  :tooltip="t('screens.shareDetail.removeTip', { name: itemName(item) })"
                  @click="run(() => removeItem(item))"
                />
              </div>
            </div>
          </template>
        </ListRow>
        <div v-if="!share.revokedAt" class="abele-share-detail__add">
          <SharePicker
            :model-value="[]"
            :choices="choices"
            :in-share="share.items"
            :disabled="busy"
            :placeholder="t('screens.shareDetail.addPlaceholder')"
            @update:model-value="(items) => run(() => addItems(items))"
          />
          <p class="abele-share-detail__quiet">
            {{ t('screens.shareDetail.addDesc', { who }) }}
          </p>
        </div>
      </Section>

      <Setting
        v-if="revoking"
        :name="t('screens.shareDetail.revokeAsk', { name: share.label })"
        :desc="t('screens.shareDetail.revokeDesc')"
      >
        <Button
          :text="t('screens.shareDetail.keepAccess')"
          :tooltip="t('screens.shareDetail.keepAccessTip')"
          @click="revoking = false"
        />
        <Button
          :text="t('screens.shareDetail.revoke')"
          warning
          :tooltip="t('screens.shareDetail.revokeTip')"
          :disabled="busy"
          @click="run(revokeShare)"
        />
      </Setting>
      <p v-if="error" class="abele-share-detail__error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <Button
        v-if="!share.revokedAt"
        :text="t('screens.shareDetail.revokeMore')"
        warning
        class="abele-share-detail__revoke"
        :tooltip="t('screens.shareDetail.revokeMoreTip')"
        @click="revoking = true"
      />
      <Button
        :text="t('screens.shareDialog.close')"
        :tooltip="t('screens.common.closeWindow')"
        :disabled="busy"
        @click="close"
      />
    </template>
  </Modal>
</template>

<script setup lang="ts">
/**
 * One token given, opened from its row in Share access: whether it works, what it opens as a
 * list, a way to add to it and to take an item out, each item's way off the server, and revoking
 * at the foot, apart. Taking an item out deletes nothing anywhere; the other side keeps a copy.
 */
import { t } from '@/i18n'
import { computed, ref } from 'vue'
import { Menu } from 'obsidian'
import Modal from '../obsidian/Modal.vue'
import Section from '../obsidian/Section.vue'
import Setting from '../obsidian/Setting.vue'
import Button from '../obsidian/Button.vue'
import Icon from '../obsidian/Icon.vue'
import ListRow from '../obsidian/ListRow.vue'
import StatusDot from '../obsidian/StatusDot.vue'
import SharePicker from './SharePicker.vue'
import { connectionError } from '@/sync/tokenUi'
import { settingsSyncText } from '@/i18n/settingsSync'
import { displayLocale } from '@/i18n/screensText'
import { itemGlyph, itemName, itemPlace, type IssuedShare, type ShareItem } from '@/sync/shareSets'

const props = defineProps<{
  share: IssuedShare
  choices: ShareItem[]
  add: (items: ShareItem[]) => Promise<void>
  remove: (item: ShareItem) => Promise<void>
  revoke: () => Promise<void>
}>()
const emit = defineEmits<{ close: []; delete: [item: ShareItem | null] }>()

const busy = ref(false)
const error = ref('')
const removing = ref<ShareItem | null>(null)
const revoking = ref(false)

/** Who the share is for, as the sentences under it name them. */
const who = computed(() => props.share.label || t('screens.shareDetail.they'))
const stateWord = computed(() =>
  props.share.revokedAt ? t('screens.shareDialog.revoked') : t('screens.shareDialog.active')
)
const given = computed(() => {
  const at = props.share.revokedAt ?? props.share.createdAt
  const day = new Date(at).toLocaleDateString(displayLocale(), { day: 'numeric', month: 'short' })
  return props.share.revokedAt
    ? t('screens.shareDetail.revokedOn', { day })
    : t('screens.shareDetail.givenOn', { day })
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
function close() {
  if (!busy.value) emit('close')
}
async function addItems(items: ShareItem[]) {
  if (items.length) await props.add(items)
}
async function removeItem(item: ShareItem) {
  await props.remove(item)
  removing.value = null
}
async function revokeShare() {
  await props.revoke()
  revoking.value = false
}

function itemMenu(event: MouseEvent, item: ShareItem) {
  const menu = new Menu().setUseNativeMenu(false)
  menu.addItem((one) =>
    one
      .setTitle(t('screens.shareDetail.removeMenu'))
      .setIcon('circle-minus')
      .onClick(() => (removing.value = item))
  )
  menu.addSeparator()
  menu.addItem((one) =>
    one
      .setTitle(t('screens.shareDetail.deleteMenu'))
      .setIcon('cloud-off')
      .setWarning(true)
      .onClick(() => emit('delete', item))
  )
  menu.showAtMouseEvent(event)
}
</script>

<style lang="scss">
.abele-share-detail__state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--size-2-3) var(--size-4-2);
}
.abele-share-detail__quiet {
  color: var(--text-muted);
  font-size: var(--font-ui-small);
}
.abele-share-detail__add {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-1);
  margin-top: var(--size-4-3);

  p {
    margin: 0;
  }
}
.abele-share-detail__ask {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--size-4-2);

  p {
    margin: 0;
    color: var(--text-muted);
    font-size: var(--font-ui-small);
  }
}
.abele-share-detail__buttons {
  display: flex;
  gap: var(--size-4-2);
}
.abele-share-detail__error {
  margin: var(--size-4-2) 0 0;
  color: var(--text-error);
}
// Apart from Close, at the footer's start: it ends the access.
.abele-share-detail__revoke {
  margin-inline-end: auto;
}
</style>
