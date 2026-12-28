<template>
  <div
    v-if="
      items.length ||
      left.length ||
      displaced.length ||
      restored ||
      incomplete ||
      otherKept ||
      error
    "
    class="abele-shrink-originals"
  >
    <PictureWorkBusy :vault="app.vault" />
    <EntryRow v-if="items.length">
      {{ t('screens.shrink.originals', { count: items.length, size }) }}
      <template v-if="!action && !busy && !loading && usable && !shrinking()" #[actionSlot]>
        <div class="abele-shrink-originals__links">
          <Button quiet :text="t('screens.shrink.putBack')" @click="action = 'restore'" />
          <Button quiet :text="t('screens.shrink.deleteOriginals')" @click="action = 'remove'" />
        </div>
      </template>
    </EntryRow>
    <div v-if="action" class="abele-shrink-originals__confirm">
      <p>
        {{ t(action === 'restore' ? 'screens.shrink.askRestore' : 'screens.shrink.askRemove') }}
      </p>
      <div class="abele-shrink-originals__confirm-actions">
        <Button :text="t('screens.shrink.back')" :disabled="busy" @click="action = undefined" />
        <Button
          :text="
            t(action === 'restore' ? 'screens.shrink.putBack' : 'screens.shrink.deleteOriginals')
          "
          :disabled="busy || shrinking()"
          :warning="action === 'remove'"
          @click="apply"
        />
      </div>
    </div>
    <p v-if="restored" role="status">{{ t('screens.shrink.restored', { count: restored }) }}</p>
    <p v-if="incomplete">{{ t('screens.shrink.unconfirmedLeft', { count: incomplete }) }}</p>
    <p v-if="otherKept">{{ t('screens.shrink.changedLeft', { count: otherKept }) }}</p>
    <p v-if="error" role="alert">{{ t('screens.shrink.originalsError') }}</p>
    <Disclosure
      v-if="displaced.length"
      v-model="showDisplaced"
      :label="t('screens.shrink.displaced')"
      :count="displaced.length"
    >
      <EntryRow v-for="path in shownDisplaced" :key="path">{{ path }}</EntryRow>
      <ScrollMore
        v-if="shownDisplaced.length < displaced.length"
        :shown="shownDisplaced.length"
        @more="shownDisplacedCount += 60"
      />
    </Disclosure>
    <Disclosure
      v-if="left.length"
      v-model="showLeft"
      :label="t('screens.shrink.restoreLeft')"
      :count="left.length"
    >
      <EntryRow v-for="item in shownLeft" :key="item.root + '/' + item.path">
        {{ item.path }}
        <template #meta>{{ restoreReasons[item.reason] }}</template>
      </EntryRow>
      <ScrollMore
        v-if="shownLeft.length < left.length"
        :shown="shownLeft.length"
        @more="shown += 60"
      />
    </Disclosure>
  </div>
</template>

<script setup lang="ts">
import { Platform, type App } from 'obsidian'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { t } from '@/i18n'
import { formatBytes } from '@/helpers/displayFormat'
import { withPictureWork } from '@/media/shrinkWork'
import { pictureRun } from '@/media/pictureRun'
import PictureWorkBusy from './PictureWorkBusy.vue'
import {
  shrinkOriginals,
  type ShrinkOriginal,
  type UnrestoredOriginal,
} from '@/media/shrinkOriginals'
import Button from './obsidian/Button.vue'
import Disclosure from './obsidian/Disclosure.vue'
import EntryRow from './obsidian/EntryRow.vue'
import ScrollMore from './obsidian/ScrollMore.vue'

const props = defineProps<{ app: App; revision: number }>()
const shrinking = () => pictureRun(props.app.vault).state.phase === 'running'
const actionSlot = Platform.isMobile ? 'detail' : 'actions'
const emit = defineEmits<{ restored: [] }>()
const busy = defineModel<boolean>('busy', { required: true })
const items = ref<ShrinkOriginal[]>([])
const left = ref<UnrestoredOriginal[]>([])
const restoreReasons = {
  changed: t('screens.shrink.restoreChanged'),
  unavailable: t('screens.shrink.restoreUnavailable'),
  newer: t('screens.shrink.restoreNewer'),
}
const displaced = ref<string[]>([])
const showDisplaced = ref(false)
const shownDisplacedCount = ref(60)
const shownDisplaced = computed(() => displaced.value.slice(0, shownDisplacedCount.value))
const restored = ref(0)
const incomplete = ref(0)
const otherKept = ref(0)
const shown = ref(60)
const shownLeft = computed(() => left.value.slice(0, shown.value))
const loading = ref(false)
const usable = ref(false)
let closed = false
let generation = 0
onBeforeUnmount(() => {
  closed = true
})
const showLeft = ref(false)
const error = ref(false)
const action = ref<'restore' | 'remove'>()
const storage = shrinkOriginals(props.app)
const size = computed(() => formatBytes(items.value.reduce((sum, item) => sum + item.size, 0)))

async function refresh() {
  const request = ++generation
  const stopped = () => closed || request !== generation
  loading.value = true
  usable.value = false
  try {
    const found = await storage.collect(stopped)
    const keptDisplaced = await storage.collectDisplaced(stopped)
    if (!stopped()) {
      items.value = found
      if (!displaced.value.length && keptDisplaced.length) showDisplaced.value = true
      displaced.value = keptDisplaced
      usable.value = true
    }
  } catch (reason) {
    if (!stopped()) {
      console.debug('[abele] Could not list picture originals', reason)
      error.value = true
    }
  } finally {
    if (!stopped()) loading.value = false
  }
}
watch(
  () => props.revision,
  () => {
    void refresh()
  },
  { immediate: true }
)

async function apply() {
  const operation = action.value
  if (!operation || busy.value || !usable.value || shrinking()) return
  const selected = items.value
  busy.value = true
  error.value = false
  left.value = []
  shown.value = 60
  shownDisplacedCount.value = 60
  restored.value = 0
  incomplete.value = 0
  otherKept.value = 0
  const stopped = () => closed
  try {
    await withPictureWork(props.app.vault, async () => {
      if (operation === 'restore') {
        const result = await storage.restore(selected, stopped, (path) => {
          if (!closed) {
            displaced.value.push(path)
            showDisplaced.value = true
          }
        })
        if (closed) return
        left.value = result.left
        restored.value = result.restored
        if (result.restored) emit('restored')
      } else {
        let notSaved = 0
        const count = await storage.remove(selected, stopped, () => {
          notSaved++
        })
        if (!closed) {
          incomplete.value = notSaved
          otherKept.value = count - notSaved
        }
      }
    })
  } catch (reason) {
    console.debug('[abele] Could not manage picture originals', reason)
    if (!closed) error.value = true
  } finally {
    if (!closed) {
      action.value = undefined
      busy.value = false
      void refresh()
    }
  }
}
</script>

<style lang="scss">
.abele-shrink-originals {
  color: var(--text-muted);
  font-size: var(--font-ui-small);
  overflow-wrap: anywhere;
}
.abele-shrink-originals__links,
.abele-shrink-originals__confirm-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--size-4-2);
}
.abele-shrink-originals__links {
  column-gap: var(--size-4-3);
}
.abele-shrink-originals__confirm-actions {
  justify-content: flex-end;
}
</style>
