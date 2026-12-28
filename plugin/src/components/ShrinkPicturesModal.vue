<template>
  <ObsidianModal size="tall" :title="t('screens.shrink.title')" @close="emit('close')">
    <div class="abele-shrink-pictures">
      <p v-if="phase === 'result'" class="abele-shrink-pictures__result" role="status">
        {{ savingLabel }}
      </p>
      <PictureWorkBusy v-if="unfinished && phase !== 'running'" :vault="app.vault" unfinished-only />
      <KeptPictureOriginals
        v-if="phase === 'select' || phase === 'result'"
        :key="phase"
        v-model:busy="originalsBusy"
        :app="app"
        :revision="0"
        @restored="refreshIndex"
      />
      <template v-if="phase === 'select'">
        <ShrinkPictureFilters
          v-model:included="included"
          v-model:minimum="minimum"
          v-model:folder="folder"
          :kinds="kinds"
          :folders="folders"
        />
        <FoundList
          :state="matches.length ? 'list' : 'none'"
          icon="image"
          :none-title="t('screens.shrink.empty')"
          :none-text="hiddenBySize ? t('screens.shrink.sizeHidden') : undefined"
          :summary="selectionLabel"
          selectable
          :chosen="selected.length"
          :total="matches.length"
          @select-all="selectAll"
          @clear="chosen.clear()"
        >
          <EntryRow
            v-for="item in rendered"
            :key="item.path + '|' + item.mtime + '|' + item.size"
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
              <MediaThumbButton
                kind="image"
                :src="previews.get(item.path)?.url"
                :name="nameOf(item.path)"
                @open="
                  previewImage(
                    item.path,
                    matches.map((picture) => picture.path)
                  )
                "
              />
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
        <Setting :name="t('screens.shrink.longest')">
          <Input
            v-model="largest"
            type="number"
            min="1"
            max="16384"
            :aria-label="t('screens.shrink.longest')"
          />
        </Setting>
        <Setting :name="t('screens.shrink.keep')" :desc="t('screens.shrink.keepDetail')">
          <Checkbox
            :is-enabled="keep"
            :aria-label="t('screens.shrink.keep')"
            @toggle="keep = !keep"
          />
        </Setting>
      </template>

      <template v-else-if="phase === 'running'">
        <FoundList
          state="working"
          icon="image"
          :working-title="t('screens.shrink.progress', { done, total })"
          :working-text="savingLabel"
          :progress="{ done, total }"
        />
        <p class="abele-shrink-pictures__background">{{ t('screens.shrink.background') }}</p>
      </template>

      <template v-else>
        <p v-if="finish === 'stopped'">{{ t('screens.shrink.stopped') }}</p>
        <p v-if="finish === 'storage'" role="alert">
          {{ t('screens.shrink.storage') }}
          <span v-if="recoveryPath">{{
            t('screens.shrink.recoveryAt', { path: recoveryPath })
          }}</span>
        </p>
        <Disclosure
          v-if="skipped.length"
          v-model="showSkipped"
          :label="t('screens.shrink.skipped')"
          :count="skipped.length"
        >
          <EntryRow v-for="{ item, reason } in shownSkipped" :key="item.path">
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
          <ScrollMore
            v-if="shownSkipped.length < skipped.length"
            :shown="shownSkipped.length"
            @more="shownSkippedCount += pageSize"
          />
        </Disclosure>
      </template>
    </div>

    <template #footer>
      <Button
        v-if="phase === 'select'"
        :text="
          selected.length
            ? t('screens.shrink.reviewCount', { count: selected.length })
            : t('screens.shrink.review')
        "
        :accent="!!selected.length && !originalsBusy"
        :disabled="!selected.length || originalsBusy || unfinished"
        @click="phase = 'confirm'"
      />
      <template v-else-if="phase === 'confirm'">
        <Button :text="t('screens.shrink.back')" @click="phase = 'select'" />
        <Button
          :text="t('screens.shrink.start')"
          :accent="keep"
          :warning="!keep"
          :disabled="!validLargest || unfinished"
          @click="run"
        />
      </template>
      <Button
        v-else-if="phase === 'running'"
        :text="t('screens.shrink.stop')"
        :disabled="stop"
        @click="batch.requestStop()"
      />
      <Button
        v-else
        :text="t('screens.shrink.backToPictures')"
        :disabled="originalsBusy"
        @click="backToPictures"
      />
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { Platform } from 'obsidian'
import { computed, onBeforeUnmount, reactive, ref, toRefs, watch, type Directive } from 'vue'
import { t } from '@/i18n'
import { formatBytes } from '@/helpers/displayFormat'
import { GlobalStore } from '@/stores/GlobalStore'
import { AbeleConfig } from '@/services/AbeleConfig'
import { boundedNativeRead } from '@/sync/nativeReadDeadline'
import { vaultDisk } from '@/sync/vaultPathLinks'
import { picturePreview } from '@/media/shrinkEncoding'
import {
  pictureKind,
  PICTURE_PREVIEW_BYTE_LIMIT,
  type PictureKind,
  type PictureReason,
  type PictureSnapshot,
} from '@/media/shrinkBatch'
import { pictureRun } from '@/media/pictureRun'
import { unfinishedPictureWrite } from '@/media/shrinkWork'
import PictureWorkBusy from './PictureWorkBusy.vue'
import { previewImage } from '@/commands/utilityDialogs'
import ObsidianModal from './obsidian/Modal.vue'
import Button from './obsidian/Button.vue'
import Checkbox from './obsidian/Checkbox.vue'
import Disclosure from './obsidian/Disclosure.vue'
import EntryRow from './obsidian/EntryRow.vue'
import MediaThumbButton from './obsidian/MediaThumbButton.vue'
import FoundList from './obsidian/FoundList.vue'
import Input from './obsidian/Input.vue'
import Setting from './obsidian/Setting.vue'
import ScrollMore from './obsidian/ScrollMore.vue'
import ShrinkPictureFilters from './ShrinkPictureFilters.vue'
import KeptPictureOriginals from './KeptPictureOriginals.vue'

const emit = defineEmits<{ close: [] }>()
const { app } = GlobalStore.getInstance()
const disk = vaultDisk(app.vault)
const config = AbeleConfig.getInstance()
const kinds: PictureKind[] = ['jpeg', 'png', 'webp']
const included = ref([...kinds])
const folder = ref('')
const minimum = ref('1')
const largest = ref(String((config.compressPastedImages && config.pastedImageLargestSide) || 2560))
const originalsBusy = ref(false)
const batch = pictureRun(app.vault)
const unfinished = computed(() => unfinishedPictureWrite(app.vault))
const detachRun = batch.attach()
const { done, total, skipped, finish, recoveryPath, stop } = toRefs(batch.state)
const keep = ref(true)
const localPhase = ref<'select' | 'confirm'>('select')
const phase = computed({
  get: () => (batch.state.phase === 'idle' ? localPhase.value : batch.state.phase),
  set: (phase) => {
    if (phase === 'select' || phase === 'confirm') localPhase.value = phase
  },
})
const showSkipped = ref(false)
const chosen = reactive(new Set<string>())
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const reasons: Record<PictureReason, string> = {
  changed: t('screens.shrink.changed'),
  separately: t('screens.shrink.separately'),
  animated: t('screens.shrink.animated'),
  tooLarge: t('screens.shrink.tooLarge'),
  small: t('screens.shrink.small'),
  unsupported: t('screens.shrink.unsupported'),
  orientation: t('screens.shrink.orientation'),
  xmpCaptureMetadata: t('screens.shrink.xmpCaptureMetadata'),
  captureMetadata: t('screens.shrink.captureMetadata'),
  highPrecision: t('screens.shrink.highPrecision'),
  cmyk: t('screens.shrink.cmyk'),
}

const indexedPictures = () =>
  app.vault
    .getFiles()
    .flatMap((file): PictureSnapshot[] => {
      const kind = pictureKind(file.extension)
      if (!kind || file.path.split('/').some((part) => part.startsWith('.'))) return []
      return [{ path: file.path, kind, size: file.stat.size, mtime: file.stat.mtime }]
    })
    .sort((a, b) => b.size - a.size || a.path.localeCompare(b.path))

const items = ref(batch.state.phase === 'idle' ? indexedPictures() : [])
function refreshIndex() {
  items.value = indexedPictures()
}

function backToPictures() {
  chosen.clear()
  keep.value = true
  refreshIndex()
  phase.value = 'select'
  batch.clearResult()
}

const folders = computed(() => {
  const options = [{ value: '', display: t('screens.shrink.allFolders') }]
  const folderPaths = new Set<string>()
  for (const item of items.value) {
    for (
      let parent = folderOf(item.path);
      parent && !folderPaths.has(parent);
      parent = folderOf(parent)
    )
      folderPaths.add(parent)
  }
  for (const path of [...folderPaths].sort((a, b) => a.localeCompare(b)))
    options.push({ value: path, display: path })
  return options
})

const validLargest = computed(
  () => Number.isInteger(+largest.value) && +largest.value > 0 && +largest.value <= 16384
)
const matchingTypesAndFolder = computed(() =>
  items.value.filter(
    (item) =>
      included.value.includes(item.kind) &&
      (!folder.value || item.path.startsWith(folder.value + '/'))
  )
)
const matches = computed(() =>
  matchingTypesAndFolder.value.filter(
    (item) => item.size >= Math.max(0, Number(minimum.value) || 0) * 1024 * 1024
  )
)
const hiddenBySize = computed(
  () => !matches.value.length && matchingTypesAndFolder.value.length > 0
)
const pageSize = 60
const shownSkippedCount = ref(pageSize)
const shownSkipped = computed(() => skipped.value.slice(0, shownSkippedCount.value))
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
const savingLabel = computed(() => batch.savingLabel())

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
    if (previews.has(item.path) || item.size > PICTURE_PREVIEW_BYTE_LIMIT) continue
    let preview
    try {
      const stat = await boundedNativeRead(disk.stat(item.path), 'check visible picture size')
      if (
        !visible.has(item) ||
        phase.value !== 'select' ||
        stat?.type !== 'file' ||
        stat.size > PICTURE_PREVIEW_BYTE_LIMIT
      )
        continue
      const bytes = await boundedNativeRead(disk.readBinary(item.path), 'read visible picture')
      if (visible.has(item)) preview = await picturePreview(bytes, Platform.isMobile)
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
  detachRun()
  observer?.disconnect()
  for (const item of visible) releasePreview(item)
})

async function run() {
  if (phase.value !== 'confirm' || !validLargest.value) return
  shownSkippedCount.value = pageSize
  showSkipped.value = false
  await batch.start(
    app,
    selected.value,
    {
      largest: +largest.value,
      mobile: Platform.isMobile,
      keep: keep.value,
    },
    previewWork
  )
}
</script>

<style lang="scss">
.abele-shrink-pictures {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
}
.abele-shrink-pictures__result {
  margin-block: 0 var(--size-4-2);
}
.abele-shrink-pictures__background {
  color: var(--text-muted);
}
.abele-shrink-pictures > [role='alert'] {
  overflow-wrap: anywhere;
}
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
</style>
