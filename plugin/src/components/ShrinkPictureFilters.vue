<template>
  <Disclosure v-model="open" class="abele-shrink-filters" :label="summary">
    <div class="abele-shrink-filters__grid">
      <Setting :name="t('screens.shrink.types')">
        <label v-for="kind in kinds" :key="kind" class="abele-shrink-filters__type">
          <input v-model="included" type="checkbox" :value="kind" />{{ kind.toUpperCase() }}
        </label>
      </Setting>
      <Setting :name="t('screens.shrink.minimum')">
        <Input v-model="minimum" type="number" min="0" :aria-label="t('screens.shrink.minimum')" />
      </Setting>
      <Setting :name="t('screens.shrink.folder')">
        <Dropdown v-model="folder" :options="folders" :aria-label="t('screens.shrink.folder')" />
      </Setting>
      <Setting :name="t('screens.shrink.longest')">
        <Input
          v-model="largest"
          type="number"
          min="1"
          max="16384"
          :aria-label="t('screens.shrink.longest')"
        />
      </Setting>
    </div>
  </Disclosure>
</template>

<script setup lang="ts">
import { Platform } from 'obsidian'
import { computed, ref } from 'vue'
import { t } from '@/i18n'
import type { PictureKind } from '@/media/shrinkBatch'
import Disclosure from './obsidian/Disclosure.vue'
import Dropdown from './obsidian/Dropdown.vue'
import Input from './obsidian/Input.vue'
import Setting from './obsidian/Setting.vue'

const props = defineProps<{ kinds: PictureKind[]; folders: { value: string; display: string }[] }>()
const included = defineModel<PictureKind[]>('included', { required: true })
const minimum = defineModel<string>('minimum', { required: true })
const folder = defineModel<string>('folder', { required: true })
const largest = defineModel<string>('largest', { required: true })
const open = ref(!Platform.isMobile)
const summary = computed(() => {
  if (open.value) return t('screens.shrink.filters')
  const types =
    included.value.length === props.kinds.length
      ? t('screens.shrink.allTypes')
      : included.value.map((kind) => kind.toUpperCase()).join(', ') || t('screens.shrink.noTypes')
  return t('screens.shrink.filterSummary', {
    minimum: Math.max(0, +minimum.value || 0),
    types,
    folder: folder.value || t('screens.shrink.allFolders'),
    largest: largest.value,
  })
})
</script>

<style lang="scss">
.abele-shrink-filters__type {
  display: inline-flex;
  align-items: center;
}
body:not(.is-mobile) .abele-shrink-filters__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(12em, 100%), 1fr));
  gap: var(--size-4-1) var(--size-4-2);

  > .setting-item {
    margin: 0;
    grid-template-columns: minmax(0, 1fr) auto;
  }

  input[type='number'] {
    width: 5em;
  }
}
</style>
