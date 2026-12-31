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
      <EmptyState
        v-if="!matches.length"
        variant="no-matches"
        :text="t('screens.picker.imageNone')"
      />
      <div
        v-else
        ref="list"
        class="abele-gallery-picker__list"
        role="listbox"
        tabindex="0"
        :aria-activedescendant="
          active >= start && active < start + visible.length ? optionId(active) : undefined
        "
        aria-multiselectable="true"
        :aria-label="t('screens.gallery.fromVault')"
        @scroll="scrollTop = ($event.currentTarget as HTMLElement).scrollTop"
      >
        <div class="abele-gallery-picker__space" :style="{ height: rowCount * rowHeight + 'px' }">
          <div
            class="abele-gallery-picker__grid"
            :style="{
              top: firstRow * rowHeight + 'px',
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gridAutoRows: rowHeight + 'px',
            }"
            role="presentation"
          >
            <div
              v-for="(file, offset) in visible"
              :id="optionId(start + offset)"
              :key="file.path"
              class="abele-gallery-picker__cell"
              :class="{ 'is-active': active === start + offset }"
              role="option"
              :aria-label="file.path"
              :aria-selected="order.has(file.path)"
              :aria-disabled="existing.has(file.path)"
              :title="file.path"
              @click="toggle(file, start + offset)"
            >
              <div class="abele-gallery-picker__preview">
                <FileThumb :kind="getMediaType(file.path)" :src="previews.get(file.path)" />
                <span v-if="existing.has(file.path)" class="abele-gallery-picker__existing">
                  {{ t('screens.gallery.alreadyAdded') }}
                </span>
                <span v-else-if="order.has(file.path)" class="abele-gallery-picker__order">
                  <Icon icon="check" :interactive="false" />
                  {{ order.get(file.path) }}
                </span>
              </div>
              <span v-if="searching" class="abele-gallery-picker__name">{{ file.name }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
    <template #footer>
      <Button
        accent
        :disabled="!selected.size"
        :text="
          selected.size
            ? t('screens.gallery.addSelected', { count: selected.size })
            : t('screens.gallery.addAction')
        "
        @click="add"
      />
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { App, TFile } from 'obsidian'
import { isMediaPath, getMediaType } from '@/helpers/galleryUtils'
import {
  galleryThumbnail,
  galleryThumbnailKey,
  PICKER_THUMBNAIL_EDGE,
  releaseGalleryThumbnail,
} from '@/helpers/galleryThumbnails'
import { genid } from '@/helpers/vueUtils'
import { viewWindow } from '@/helpers/viewDocument'
import { t } from '@/i18n'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'
import { vaultDisk } from '@/sync/vaultPathLinks'
import Button from './obsidian/Button.vue'
import EmptyState from './obsidian/EmptyState.vue'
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
type Candidate = { path: string; mtime: number; name: string; local?: TFile }
const selected = ref(new Set<string>())
const id = genid()
const optionId = (index: number) => `${id}-option-${index}`
const width = ref(0)
const height = ref(0)
const columns = computed(() => Math.max(1, Math.floor((width.value + 8) / 104)))
const searching = computed(() => !!query.value.trim())
const rowHeight = computed(
  () => Math.max(1, (width.value + 8) / columns.value - 8) + (searching.value ? 28 : 8)
)
const order = computed(() => new Map([...selected.value].map((path, index) => [path, index + 1])))
watch(
  list,
  (viewport, _, cleanup) => {
    if (!viewport) return
    const measure = () => {
      width.value = viewport.clientWidth
      height.value = viewport.clientHeight
      scrollTop.value = viewport.scrollTop
    }
    measure()
    const observer = new (viewWindow(viewport).ResizeObserver)(measure)
    observer.observe(viewport)
    cleanup(() => observer.disconnect())
  },
  { flush: 'post' }
)
const vault = props.app.vault
const candidates = new Map<string, Candidate>()
for (const file of tokenOffloadsOf(vault, pathCoordinatorOf(vault)).files()) {
  if (isMediaPath(file.path))
    candidates.set(file.path, {
      path: file.path,
      mtime: file.mtime,
      name: file.path.split('/').at(-1) ?? file.path,
    })
}
for (const file of vault.getFiles()) {
  if (isMediaPath(file.path)) {
    candidates.set(file.path, {
      path: file.path,
      mtime: file.stat.mtime,
      name: file.name,
      local: file,
    })
  }
}
const files = [...candidates.values()].sort(
  (a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path)
)
const matches = computed(() => {
  const search = query.value.trim().toLowerCase()
  return search ? files.filter((file) => file.path.toLowerCase().includes(search)) : files
})
const rowCount = computed(() => Math.ceil(matches.value.length / columns.value))
const firstRow = computed(() => Math.floor(scrollTop.value / rowHeight.value))
const start = computed(() => firstRow.value * columns.value)
const visible = computed(() =>
  height.value && width.value
    ? matches.value.slice(
        start.value,
        Math.ceil((scrollTop.value + height.value) / rowHeight.value) * columns.value
      )
    : []
)
const previews = ref(new Map<string, string>())
const requests = new Map<string, { key: string }>()
function release(path: string, key: string) {
  requests.delete(path)
  previews.value.delete(path)
  releaseGalleryThumbnail(key)
}
watch(visible, (cells) => {
  const paths = new Set(cells.map((file) => file.path))
  for (const [path, { key }] of requests) {
    if (!paths.has(path)) release(path, key)
  }
  for (const file of cells) {
    const local = file.local
    if (!local || getMediaType(file.path) !== 'image' || requests.has(file.path)) continue
    const request = { key: galleryThumbnailKey(local, PICKER_THUMBNAIL_EDGE) }
    requests.set(file.path, request)
    void galleryThumbnail(
      local,
      () => vaultDisk(vault).readBinary(local.path),
      undefined,
      true,
      PICKER_THUMBNAIL_EDGE
    ).then((url) => {
      if (url && requests.get(file.path) === request) previews.value.set(file.path, url)
    })
  }
})
onBeforeUnmount(() => {
  for (const [path, { key }] of requests) release(path, key)
})

watch(query, () => {
  active.value = 0
  scrollTop.value = 0
  if (list.value) list.value.scrollTop = 0
})

function toggle(file: Candidate, index = active.value) {
  active.value = index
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
  } else if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
    if (
      event.target instanceof HTMLElement &&
      event.target.closest('input') &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    )
      return
    const delta =
      event.key === 'ArrowDown'
        ? columns.value
        : event.key === 'ArrowUp'
          ? -columns.value
          : event.key === 'ArrowRight'
            ? 1
            : -1
    event.preventDefault()
    active.value = Math.max(0, Math.min(matches.value.length - 1, active.value + delta))
    const viewport = list.value
    if (!viewport) return
    viewport.focus({ preventScroll: true })
    const top = Math.floor(active.value / columns.value) * rowHeight.value
    if (top < viewport.scrollTop) viewport.scrollTop = top
    if (top + rowHeight.value > viewport.scrollTop + viewport.clientHeight) {
      viewport.scrollTop = top + rowHeight.value - viewport.clientHeight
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
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  gap: var(--size-4-3);
}

.abele-gallery-picker__list {
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-gutter: stable;
}

.abele-gallery-picker__space {
  position: relative;
}

.abele-gallery-picker__grid {
  position: absolute;
  inset-inline: 0;
  display: grid;
  column-gap: 8px;
}

.abele-gallery-picker__cell {
  min-width: 0;
  cursor: pointer;
}

.abele-gallery-picker__preview {
  position: relative;
  aspect-ratio: 1;
}

.abele-gallery-picker__preview :deep(.abele-file-thumb) {
  width: 100%;
  height: 100%;
}

.abele-gallery-picker__cell[aria-selected='true'] .abele-gallery-picker__preview::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 2px solid var(--interactive-accent);
  border-radius: var(--radius-s);
  pointer-events: none;
}

.abele-gallery-picker__list:focus-visible
  .abele-gallery-picker__cell.is-active
  .abele-gallery-picker__preview {
  outline: 2px dashed var(--text-normal);
  outline-offset: -5px;
  border-radius: var(--radius-s);
}

.abele-gallery-picker__cell[aria-disabled='true'] :deep(.abele-file-thumb) {
  opacity: 0.5;
}

.abele-gallery-picker__existing {
  white-space: nowrap;
}

.abele-gallery-picker__order,
.abele-gallery-picker__existing {
  position: absolute;
  inset-block-end: var(--size-4-1);
  inset-inline-end: var(--size-4-1);
  display: flex;
  align-items: center;
  padding-inline: var(--size-4-1);
  border-radius: var(--radius-s);
  font-size: var(--font-ui-smaller);
  background: var(--background-secondary);
  color: var(--text-muted);
}

.abele-gallery-picker__order {
  background: var(--interactive-accent);
  color: var(--text-on-accent);
  --icon-color: var(--text-on-accent);
}

.abele-gallery-picker__name {
  display: block;
  line-height: 20px;
  font-size: var(--font-ui-smaller);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
