<template>
  <Modal size="tall" :title="t('screens.gallery.fromVault')" @close="emit('close')">
    <div class="abele-gallery-picker" @keydown="onKey">
      <Input
        v-model="query"
        type="search"
        icon="search"
        :placeholder="t('screens.picker.image')"
        :aria-label="t('screens.picker.image')"
      />
      <EmptyState v-if="!matches.length" icon="image" :title="t('screens.picker.imageNone')" />
      <div
        v-else
        ref="list"
        class="abele-gallery-picker__list"
        role="listbox"
        tabindex="0"
        aria-multiselectable="true"
        :aria-label="t('screens.gallery.fromVault')"
        @scroll="scrollTop = ($event.currentTarget as HTMLElement).scrollTop"
      >
        <div :style="{ height: matches.length * rowHeight + 'px', position: 'relative' }">
          <EntryRow
            v-for="(file, offset) in visible"
            :key="file.path"
            class="abele-gallery-picker__row"
            :class="{ 'is-selected': active === start + offset }"
            :style="{ top: (start + offset) * rowHeight + 'px', height: rowHeight + 'px' }"
            role="option"
            :aria-selected="selected.has(file.path)"
            :aria-disabled="existing.has(file.path)"
            :title="file.path"
            @click="
              active = start + offset
              toggle(file)
            "
          >
            <template #leading>
              <FileThumb
                :kind="getMediaType(file.path)"
                :src="file.local ? vaultUrl(app, file.local) : undefined"
              />
            </template>
            <span class="abele-gallery-picker__path">{{ file.path }}</span>
            <template #actions>
              <span v-if="existing.has(file.path)">{{ t('screens.gallery.alreadyAdded') }}</span>
              <Icon v-else-if="selected.has(file.path)" icon="check" :interactive="false" />
            </template>
          </EntryRow>
        </div>
      </div>
      <Button
        accent
        :disabled="!selected.size"
        :text="t('screens.gallery.addSelected', { count: selected.size })"
        @click="add"
      />
    </div>
  </Modal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { App, TFile } from 'obsidian'
import { isMediaPath, getMediaType } from '@/helpers/galleryUtils'
import { vaultUrl } from '@/helpers/vaultUrl'
import { t } from '@/i18n'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'
import Button from './obsidian/Button.vue'
import EmptyState from './obsidian/EmptyState.vue'
import EntryRow from './obsidian/EntryRow.vue'
import FileThumb from './obsidian/FileThumb.vue'
import Icon from './obsidian/Icon.vue'
import Input from './obsidian/Input.vue'
import Modal from './obsidian/Modal.vue'

const props = defineProps<{ app: App; existing: Set<string> }>()
const emit = defineEmits<{ close: []; add: [paths: string[]] }>()
const query = ref('')
const active = ref(0)
const list = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
type Candidate = { path: string; mtime: number; local?: TFile }
const selected = ref(new Set<string>())
// The scroll area is at most nine rows tall; include its partially visible last row.
const rowHeight = 44
const vault = props.app.vault
const candidates = new Map<string, Candidate>()
for (const file of tokenOffloadsOf(vault, pathCoordinatorOf(vault)).files()) {
  if (isMediaPath(file.path)) candidates.set(file.path, { path: file.path, mtime: file.mtime })
}
for (const file of vault.getFiles()) {
  if (isMediaPath(file.path)) {
    candidates.set(file.path, { path: file.path, mtime: file.stat.mtime, local: file })
  }
}
const files = [...candidates.values()].sort(
  (a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path)
)
const matches = computed(() => {
  const search = query.value.trim().toLowerCase()
  return search ? files.filter((file) => file.path.toLowerCase().includes(search)) : files
})
const start = computed(() => Math.floor(scrollTop.value / rowHeight))
const visible = computed(() => matches.value.slice(start.value, start.value + 10))

watch(query, () => {
  active.value = 0
  scrollTop.value = 0
  if (list.value) list.value.scrollTop = 0
})

function toggle(file: Candidate) {
  if (props.existing.has(file.path)) return
  if (!selected.value.delete(file.path)) selected.value.add(file.path)
}

function add() {
  const chosen = [...selected.value].filter((path) => !props.existing.has(path))
  if (chosen.length) emit('add', chosen)
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault()
    add()
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    active.value = Math.max(
      0,
      Math.min(matches.value.length - 1, active.value + (event.key === 'ArrowDown' ? 1 : -1))
    )
    const viewport = list.value
    if (!viewport) return
    viewport.focus({ preventScroll: true })
    const top = active.value * rowHeight
    if (top < viewport.scrollTop) viewport.scrollTop = top
    if (top + rowHeight > viewport.scrollTop + viewport.clientHeight) {
      viewport.scrollTop = top + rowHeight - viewport.clientHeight
    }
  } else if (
    event.key === 'Enter' ||
    (event.code === 'Space' &&
      !(event.target instanceof HTMLElement && event.target.closest('input, button')))
  ) {
    if (event.target instanceof HTMLElement && event.target.closest('button')) return
    event.preventDefault()
    const file = matches.value[active.value]
    if (file) toggle(file)
  }
}
</script>

<style scoped>
.abele-gallery-picker {
  display: grid;
  gap: var(--size-4-3);
}

.abele-gallery-picker__list {
  max-height: min(396px, 50vh);
  overflow: auto;
}

.abele-gallery-picker__row {
  position: absolute;
  inset-inline: 0;
  box-sizing: border-box;
  cursor: pointer;
}

.abele-gallery-picker__row.is-selected {
  background: var(--background-modifier-hover);
}

.abele-gallery-picker__path {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
