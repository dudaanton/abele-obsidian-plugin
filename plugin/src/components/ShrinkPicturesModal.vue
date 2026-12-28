<template>
  <ObsidianModal
    size="tall"
    :title="t('screens.shrink.title')"
    :can-close="() => phase !== 'running'"
    @close="emit('close')"
  >
    <div class="abele-shrink-pictures">
      <template v-if="phase === 'select'">
        <Disclosure v-model="filters" :label="t('screens.shrink.filters')">
          <Setting :name="t('screens.shrink.types')">
            <label v-for="kind in kinds" :key="kind" class="abele-shrink-pictures__type">
              <input v-model="included" type="checkbox" :value="kind" />{{ kind.toUpperCase() }}
            </label>
          </Setting>
          <Setting :name="t('screens.shrink.minimum')">
            <Input
              v-model="minimum"
              type="number"
              min="0"
              :aria-label="t('screens.shrink.minimum')"
            />
          </Setting>
          <Setting :name="t('screens.shrink.folder')">
            <Dropdown
              v-model="folder"
              :options="folders"
              :aria-label="t('screens.shrink.folder')"
            />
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
        </Disclosure>
        <FoundList
          :state="matches.length ? 'list' : 'none'"
          icon="image"
          :none-title="t('screens.shrink.empty')"
          :summary="selectionLabel"
          selectable
          :chosen="selected.length"
          :total="matches.length"
          @select-all="selectAll"
          @clear="chosen.clear()"
        >
          <EntryRow
            v-for="item in rendered"
            :key="item.path"
            v-visible-picture="item"
            class="abele-shrink-pictures__row"
            role="listitem"
            @click="toggle(item.path)"
          >
            <template #leading>
              <input
                type="checkbox"
                :checked="chosen.has(item.path)"
                :aria-label="t('screens.unusedMedia.choose', { path: item.path })"
                @click.stop
                @change="toggle(item.path)"
              />
              <FileThumb kind="image" :src="previews.get(item.path)?.url" />
            </template>
            <span class="abele-shrink-pictures__name" :title="item.path">{{
              nameOf(item.path)
            }}</span>
            <template #meta>
              <span v-if="folderOf(item.path)">{{ folderOf(item.path) }}</span>
              <span>{{ formatBytes(item.size) }}</span>
              <span v-if="previews.get(item.path)?.dimensions">{{
                previews.get(item.path)?.dimensions
              }}</span>
            </template>
          </EntryRow>
          <ScrollMore
            v-if="rendered.length < matches.length"
            :shown="rendered.length"
            @more="shown += pageSize"
          />
        </FoundList>
      </template>

      <template v-else-if="phase === 'confirm'">
        <p>{{ t('screens.shrink.confirm', { count: selected.length }) }}</p>
        <p>{{ selectionLabel }}</p>
        <Setting :name="t('screens.shrink.keep')" :desc="t('screens.shrink.keepDetail')">
          <Checkbox
            :is-enabled="keep"
            :aria-label="t('screens.shrink.keep')"
            @toggle="keep = !keep"
          />
        </Setting>
      </template>

      <FoundList
        v-else-if="phase === 'running'"
        state="working"
        icon="image"
        :working-title="t('screens.shrink.progress', { done, total })"
        :working-text="savingLabel"
        :progress="{ done, total }"
      />

      <template v-else>
        <p role="status">{{ savingLabel }}</p>
        <p v-if="finish === 'stopped'">{{ t('screens.shrink.stopped') }}</p>
        <p v-if="finish === 'storage'" role="alert">{{ t('screens.shrink.storage') }}</p>
        <Disclosure
          v-if="skipped.length"
          v-model="showSkipped"
          :label="t('screens.shrink.skipped')"
          :count="skipped.length"
        >
          <EntryRow v-for="{ item, reason } in skipped" :key="item.path">
            <Button
              quiet
              :text="nameOf(item.path)"
              :tooltip="item.path"
              @click="openFile(item.path)"
            />
            <template #meta
              ><span>{{ folderOf(item.path) }}</span
              ><span>{{ reasons[reason] }}</span></template
            >
          </EntryRow>
        </Disclosure>
      </template>
    </div>

    <template #footer>
      <Button
        v-if="phase === 'select'"
        :text="t('screens.shrink.review')"
        :disabled="!selected.length || !validLargest"
        @click="phase = 'confirm'"
      />
      <template v-else-if="phase === 'confirm'">
        <Button :text="t('screens.shrink.back')" @click="phase = 'select'" />
        <Button :text="t('screens.shrink.start')" warning @click="run" />
      </template>
      <Button
        v-else-if="phase === 'running'"
        :text="t('screens.shrink.stop')"
        :disabled="stop"
        @click="stop = true"
      />
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { Platform } from 'obsidian'
import { computed, onBeforeUnmount, reactive, ref, watch, type Directive } from 'vue'
import { t } from '@/i18n'
import { formatBytes } from '@/helpers/displayFormat'
import { GlobalStore } from '@/stores/GlobalStore'
import { AbeleConfig } from '@/services/AbeleConfig'
import { boundedNativeRead } from '@/sync/nativeReadDeadline'
import { vaultDisk } from '@/sync/vaultPathLinks'
import { picturePreview } from '@/media/shrinkEncoding'
import {
  pictureKind,
  type PictureKind,
  type PictureReason,
  type PictureSnapshot,
} from '@/media/shrinkBatch'
import { shrinkVaultPictures } from '@/media/shrinkVaultPictures'
import ObsidianModal from './obsidian/Modal.vue'
import Button from './obsidian/Button.vue'
import Checkbox from './obsidian/Checkbox.vue'
import Disclosure from './obsidian/Disclosure.vue'
import Dropdown from './obsidian/Dropdown.vue'
import EntryRow from './obsidian/EntryRow.vue'
import FileThumb from './obsidian/FileThumb.vue'
import FoundList from './obsidian/FoundList.vue'
import Input from './obsidian/Input.vue'
import Setting from './obsidian/Setting.vue'
import ScrollMore from './obsidian/ScrollMore.vue'

const emit = defineEmits<{ close: [] }>()
const { app } = GlobalStore.getInstance()
const disk = vaultDisk(app.vault)
const config = AbeleConfig.getInstance()
const kinds: PictureKind[] = ['jpeg', 'png', 'webp']
const included = ref([...kinds])
const folder = ref('')
const minimum = ref('1')
const largest = ref(String((config.compressPastedImages && config.pastedImageLargestSide) || 2560))
const filters = ref(false)
const keep = ref(true)
const phase = ref<'select' | 'confirm' | 'running' | 'result'>('select')
const finish = ref<'complete' | 'stopped' | 'storage'>()
const stop = ref(false)
const saved = ref(0)
const replaced = ref(0)
const done = ref(0)
const total = ref(0)
const showSkipped = ref(false)
const skipped = ref<{ item: PictureSnapshot; reason: PictureReason }[]>([])
const chosen = reactive(new Set<string>())
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const reasons = {
  changed: t('screens.shrink.changed'),
  animated: t('screens.shrink.animated'),
  tooLarge: t('screens.shrink.tooLarge'),
  small: t('screens.shrink.small'),
  unsupported: t('screens.shrink.unsupported'),
}

const items = app.vault
  .getFiles()
  .flatMap((file): PictureSnapshot[] => {
    const kind = pictureKind(file.extension)
    if (!kind || file.path.split('/').some((part) => part.startsWith('.'))) return []
    return [{ path: file.path, kind, size: file.stat.size, mtime: file.stat.mtime }]
  })
  .sort((a, b) => b.size - a.size || a.path.localeCompare(b.path))

const folders = [{ value: '', display: t('screens.shrink.allFolders') }]
const folderPaths = new Set<string>()
for (const item of items) {
  for (
    let parent = folderOf(item.path);
    parent && !folderPaths.has(parent);
    parent = folderOf(parent)
  )
    folderPaths.add(parent)
}
for (const path of [...folderPaths].sort((a, b) => a.localeCompare(b)))
  folders.push({ value: path, display: path })

const validLargest = computed(
  () => Number.isInteger(+largest.value) && +largest.value > 0 && +largest.value <= 16384
)
const matches = computed(() =>
  items.filter(
    (item) =>
      included.value.includes(item.kind) &&
      item.size >= Math.max(0, Number(minimum.value) || 0) * 1024 * 1024 &&
      (!folder.value || item.path.startsWith(folder.value + '/'))
  )
)
const pageSize = 60
const shown = ref(pageSize)
const rendered = computed(() => matches.value.slice(0, shown.value))
watch(matches, () => {
  shown.value = pageSize
})
const selected = computed(() => matches.value.filter((item) => chosen.has(item.path)))
const selectionLabel = computed(() =>
  t('screens.shrink.selection', {
    chosen: selected.value.length,
    total: matches.value.length,
    size: formatBytes(selected.value.reduce((sum, item) => sum + item.size, 0)),
  })
)
const savingLabel = computed(() =>
  t('screens.shrink.saved', {
    count: replaced.value,
    size: formatBytes(saved.value),
  })
)

function toggle(path: string) {
  if (chosen.has(path)) chosen.delete(path)
  else chosen.add(path)
}

function selectAll() {
  for (const item of matches.value) chosen.add(item.path)
}

async function openFile(path: string) {
  const file = app.vault.getFileByPath(path)
  if (!file) return
  try {
    await app.workspace.getLeaf(false).openFile(file)
    emit('close')
  } catch (error) {
    console.debug('[abele] Could not open picture', error)
  }
}

const previews = reactive(new Map<string, { url?: string; dimensions: string }>())
const rowItems = new WeakMap<Element, PictureSnapshot>()
const visible = new Set<PictureSnapshot>()
let previewWork: Promise<void> | undefined

function releasePreview(item: PictureSnapshot) {
  visible.delete(item)
  const url = previews.get(item.path)?.url
  if (url) URL.revokeObjectURL(url)
  previews.delete(item.path)
}

async function previewVisible() {
  for (const item of visible) {
    if (phase.value !== 'select') break
    if (previews.has(item.path)) continue
    let preview
    try {
      const bytes = await boundedNativeRead(disk.readBinary(item.path), 'read visible picture')
      if (visible.has(item)) preview = await picturePreview(bytes, item.kind, Platform.isMobile)
    } catch (error) {
      console.debug('[abele] Picture preview unavailable', error)
    }
    if (visible.has(item)) previews.set(item.path, preview ?? { dimensions: '' })
    else if (preview?.url) URL.revokeObjectURL(preview.url)
  }
}

const observer =
  typeof IntersectionObserver === 'undefined'
    ? undefined
    : new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const item = rowItems.get(entry.target)
          if (!item) continue
          if (entry.isIntersecting) visible.add(item)
          else releasePreview(item)
        }
        previewWork ??= previewVisible().finally(() => {
          previewWork = undefined
        })
      })
const vVisiblePicture: Directive<HTMLElement, PictureSnapshot> = {
  mounted(el, binding) {
    rowItems.set(el, binding.value)
    observer?.observe(el)
  },
  beforeUnmount(el, binding) {
    observer?.unobserve(el)
    rowItems.delete(el)
    releasePreview(binding.value)
  },
}

onBeforeUnmount(() => {
  stop.value = true
  observer?.disconnect()
  for (const item of visible) releasePreview(item)
})

async function run() {
  if (phase.value !== 'confirm' || !validLargest.value) return
  const batch = selected.value
  total.value = batch.length
  phase.value = 'running'
  await previewWork
  finish.value = await shrinkVaultPictures(
    app,
    batch,
    {
      largest: +largest.value,
      mobile: Platform.isMobile,
      keep: keep.value,
      stopped: () => stop.value,
    },
    (item, result) => {
      done.value++
      if ('saved' in result) {
        saved.value += result.saved
        replaced.value++
      } else skipped.value.push({ item, reason: result.reason })
    }
  )
  phase.value = 'result'
}
</script>

<style lang="scss">
.abele-shrink-pictures__name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.abele-shrink-pictures__row {
  cursor: var(--cursor);
  content-visibility: auto;
  contain-intrinsic-block-size: auto var(--size-4-10);
}
.abele-shrink-pictures__type {
  display: inline-flex;
  align-items: center;
}
</style>
