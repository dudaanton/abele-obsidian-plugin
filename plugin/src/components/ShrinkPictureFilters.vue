<template>
  <Disclosure v-model="open" class="abele-shrink-filters" :label="summary">
    <div class="abele-shrink-filters__grid">
      <div class="abele-shrink-filters__field" role="group" :aria-labelledby="typesId">
        <span :id="typesId" class="abele-shrink-filters__label">{{
          t('screens.shrink.types')
        }}</span>
        <div class="abele-shrink-filters__control abele-shrink-filters__types">
          <label v-for="kind in kinds" :key="kind" class="abele-shrink-filters__type">
            <input v-model="included" type="checkbox" :value="kind" />{{ kind.toUpperCase() }}
          </label>
        </div>
      </div>
      <div class="abele-shrink-filters__field">
        <label :for="minimumId" class="abele-shrink-filters__label">{{
          t('screens.shrink.minimum')
        }}</label>
        <Input
          :id="minimumId"
          v-model="minimum"
          type="number"
          min="0"
          class="abele-shrink-filters__control"
          :aria-label="t('screens.shrink.minimum')"
        />
      </div>
      <div class="abele-shrink-filters__field abele-shrink-filters__folder">
        <label :for="folderId" class="abele-shrink-filters__label">{{
          t('screens.shrink.folder')
        }}</label>
        <Dropdown
          :id="folderId"
          v-model="folder"
          :options="folders"
          class="abele-shrink-filters__control"
          :aria-label="t('screens.shrink.folder')"
        />
      </div>
    </div>
  </Disclosure>
</template>

<script setup lang="ts">
import { Platform } from 'obsidian'
import { computed, ref, useId } from 'vue'
import { t } from '@/i18n'
import type { PictureKind } from '@/media/shrinkBatch'
import Disclosure from './obsidian/Disclosure.vue'
import Dropdown from './obsidian/Dropdown.vue'
import Input from './obsidian/Input.vue'

const props = defineProps<{ kinds: PictureKind[]; folders: { value: string; display: string }[] }>()
const included = defineModel<PictureKind[]>('included', { required: true })
const minimum = defineModel<string>('minimum', { required: true })
const folder = defineModel<string>('folder', { required: true })
const typesId = useId()
const minimumId = useId()
const folderId = useId()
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
  })
})
</script>

<style lang="scss">
.abele-shrink-filters__grid {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--size-4-2) var(--size-4-3);
}
.abele-shrink-filters__field {
  display: flex;
  flex-direction: column;
  gap: var(--size-2-2);
  min-width: 0;
}
.abele-shrink-filters__label {
  color: var(--abele-text-meta-color);
  font-size: var(--abele-text-meta-size);
  line-height: var(--line-height-tight);
}
.abele-shrink-filters__control {
  height: var(--input-height);
}
.abele-shrink-filters__types,
.abele-shrink-filters__type {
  display: flex;
  align-items: center;
  gap: var(--size-2-2);
}
.abele-shrink-filters__types {
  gap: var(--size-4-2);
}
.abele-shrink-filters__type input {
  margin: 0;
}
.abele-shrink-filters__field input[type='number'] {
  width: 5em;
}
.abele-shrink-filters__folder {
  flex: 1 1 9em;
}
.abele-shrink-filters__folder select {
  max-width: 100%;
}
</style>
