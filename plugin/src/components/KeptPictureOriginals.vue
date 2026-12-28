<template>
  <div v-if="items.length || left.length || restored || error" class="abele-shrink-originals">
    <EntryRow v-if="items.length">
      {{ t('screens.shrink.originals', { count: items.length, size }) }}
      <template v-if="!action && !busy" #[actionSlot]>
        <Button quiet :text="t('screens.shrink.putBack')" @click="action = 'restore'" />
        <Button quiet :text="t('screens.shrink.deleteOriginals')" @click="action = 'remove'" />
      </template>
    </EntryRow>
    <div v-if="action" class="abele-shrink-originals__confirm">
      <p>
        {{ t(action === 'restore' ? 'screens.shrink.askRestore' : 'screens.shrink.askRemove') }}
      </p>
      <Button :text="t('screens.shrink.back')" :disabled="busy" @click="action = undefined" />
      <Button
        :text="
          t(action === 'restore' ? 'screens.shrink.putBack' : 'screens.shrink.deleteOriginals')
        "
        :disabled="busy"
        :warning="action === 'remove'"
        @click="apply"
      />
    </div>
    <p v-if="restored" role="status">{{ t('screens.shrink.restored', { count: restored }) }}</p>
    <p v-if="error" role="alert">{{ t('screens.shrink.originalsError') }}</p>
    <Disclosure
      v-if="left.length"
      v-model="showLeft"
      :label="t('screens.shrink.restoreLeft')"
      :count="left.length"
    >
      <EntryRow v-for="item in left" :key="item.root + '/' + item.path">{{ item.path }}</EntryRow>
    </Disclosure>
  </div>
</template>

<script setup lang="ts">
import { Platform, type App } from 'obsidian'
import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import { formatBytes } from '@/helpers/displayFormat'
import { shrinkOriginals, type ShrinkOriginal } from '@/media/shrinkOriginals'
import Button from './obsidian/Button.vue'
import Disclosure from './obsidian/Disclosure.vue'
import EntryRow from './obsidian/EntryRow.vue'

const props = defineProps<{ app: App; revision: number }>()
const actionSlot = Platform.isMobile ? 'detail' : 'actions'
const emit = defineEmits<{ restored: [] }>()
const busy = defineModel<boolean>('busy', { required: true })
const items = ref<ShrinkOriginal[]>([])
const left = ref<ShrinkOriginal[]>([])
const restored = ref(0)
const showLeft = ref(false)
const error = ref(false)
const action = ref<'restore' | 'remove'>()
const storage = shrinkOriginals(props.app)
const size = computed(() => formatBytes(items.value.reduce((sum, item) => sum + item.size, 0)))

async function refresh() {
  try {
    items.value = await storage.collect()
  } catch (reason) {
    console.debug('[abele] Could not list picture originals', reason)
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
  if (!action.value || busy.value) return
  busy.value = true
  error.value = false
  left.value = []
  restored.value = 0
  try {
    if (action.value === 'restore') {
      const result = await storage.restore(items.value)
      left.value = result.left
      restored.value = result.restored
      if (result.restored) emit('restored')
    } else await storage.remove(items.value)
  } catch (reason) {
    console.debug('[abele] Could not manage picture originals', reason)
    error.value = true
  } finally {
    await refresh()
    action.value = undefined
    busy.value = false
  }
}
</script>

<style lang="scss">
.abele-shrink-originals {
  color: var(--text-muted);
  font-size: var(--font-ui-small);
  overflow-wrap: anywhere;
}
.abele-shrink-originals__confirm > button {
  margin-inline-end: var(--size-4-2);
}
</style>
