<template>
  <ObsidianModal :title="t('screens.unusedMedia.title')" @close="leave">
    <PictureWorkBusy :vault="app.vault" />
    <template v-for="group in sourceGroups" :key="group.key">
      <Disclosure
        v-if="group.paths.length"
        v-model="openSources[group.key]"
        :class="group.className"
        :label="group.label"
      >
        <p>{{ group.detail }}</p>
        <EntryRow
          v-for="path in group.paths.slice(0, shownSources[group.key])"
          :key="path"
          class="abele-unused-media__source"
          :data-path="path"
        >
          <Button
            class="abele-unused-media__source-name"
            quiet
            :text="nameOf(path)"
            :tooltip="path"
            @click="openSource(path)"
          />
          <template v-if="folderOf(path)" #meta>{{ folderOf(path) }}</template>
        </EntryRow>
        <ScrollMore
          v-if="group.paths.length > shownSources[group.key]"
          :shown="shownSources[group.key]"
          @more="shownSources[group.key] += pageSize"
        />
      </Disclosure>
    </template>
    <FoundList
      class="abele-unused-media"
      icon="image"
      :state="state"
      :working-title="t('screens.unusedMedia.working')"
      :working-text="t('screens.unusedMedia.inVault', { count: totalFiles })"
      :progress="{ done: scannedFiles, total: totalSources }"
      :none-title="t('screens.unusedMedia.noneTitle')"
      :none-text="t('screens.unusedMedia.noneText')"
      :error-title="t('screens.unusedMedia.errorTitle')"
      :error-text="scanError"
      :summary="summary"
      selectable
      :chosen="chosenPending.length"
      :total="pendingCount"
      @select-all="chooseAll(true)"
      @clear="chooseAll(false)"
    >
      <EntryRow
        v-for="item in shownItems"
        :key="item.path"
        role="listitem"
        class="abele-unused-media__item"
        :class="{ 'abele-unused-media__item_deleted': item.status === 'deleted' }"
        @click="item.status === 'pending' && toggle(item)"
      >
        <template #leading>
          <input
            type="checkbox"
            class="abele-unused-media__check"
            :checked="item.status === 'pending' && chosen.has(item.path)"
            :disabled="item.status !== 'pending'"
            :aria-label="t('screens.unusedMedia.choose', { path: item.path })"
            @click.stop
            @change="toggle(item)"
          />
          <MediaThumbButton
            :kind="item.mediaType"
            :src="item.resourceUrl"
            :name="nameOf(item.path)"
            :disabled="item.status === 'deleted'"
            @open="previewImage(item.path, previewPaths())"
          />
        </template>
        <span class="abele-unused-media__path" :title="item.path">{{ nameOf(item.path) }}</span>
        <template #meta>
          <span v-if="folderOf(item.path)">{{ folderOf(item.path) }}</span>
          <span>{{ formatSize(item.size) }}</span>
        </template>
        <template v-if="item.status !== 'pending'" #codes>
          <ResultMark
            :state="item.status === 'deleted' ? 'done' : 'error'"
            :text="item.status === 'deleted' ? t('screens.unusedMedia.moved') : item.error"
          />
        </template>
        <template v-if="item.status === 'error'" #detail>
          <div class="abele-unused-media__error" role="alert">{{ item.error }}</div>
        </template>
      </EntryRow>
      <ScrollMore
        v-if="shownItems.length < items.length"
        :shown="shownItems.length"
        @more="shown += pageSize"
      />
    </FoundList>
    <template #footer>
      <Button
        class="abele-unused-media__shrink"
        plain
        icon="minimize-2"
        :tooltip="t('screens.shrink.title')"
        :aria-label="t('screens.shrink.title')"
        :disabled="deleting"
        @click="showShrink"
      />
      <Button
        :text="t('screens.unusedMedia.again')"
        :tooltip="t('screens.unusedMedia.againTip')"
        :disabled="scanning || deleting"
        @click="scan"
      />
      <Button
        v-if="pendingCount && !scanError"
        :text="
          deleting
            ? t('screens.unusedMedia.moving')
            : t('screens.unusedMedia.move', { count: chosenPending.length })
        "
        :tooltip="t('screens.unusedMedia.moveTip')"
        warning
        :loading="deleting"
        :disabled="deleting || shrinking() || chosenPending.length === 0"
        @click="askToDelete"
      />
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { ref, computed, reactive, onBeforeUnmount } from 'vue'
import { TFile } from 'obsidian'
import ObsidianModal from './obsidian/Modal.vue'
import Button from './obsidian/Button.vue'
import Disclosure from './obsidian/Disclosure.vue'
import { openUtilityDialog, previewImage } from '@/commands/utilityDialogs'
import EntryRow from './obsidian/EntryRow.vue'
import MediaThumbButton from './obsidian/MediaThumbButton.vue'
import PictureWorkBusy from './PictureWorkBusy.vue'
import { pictureRun } from '@/media/pictureRun'
import { unfinishedPictureWrite, withPictureWork } from '@/media/shrinkWork'
import FoundList from './obsidian/FoundList.vue'
import ResultMark from './obsidian/ResultMark.vue'
import ScrollMore from './obsidian/ScrollMore.vue'
import { confirmDialog } from '@/components/obsidian/dialogs'
import { GlobalStore } from '@/stores/GlobalStore'
import { vaultUrl } from '@/helpers/vaultUrl'
import {
  collectMediaReferences,
  MediaReferenceCache,
  MediaScanBlocked,
  type MediaScanReport,
} from '@/helpers/mediaReferences'
import { formatBytes as formatSize } from '@/helpers/displayFormat'
import {
  SCAN_MEDIA_EXTENSIONS as MEDIA_EXT,
  scanMediaType as getMediaType,
} from '@/media/extensions'

const emit = defineEmits<{ (e: 'close'): void }>()

const { app } = GlobalStore.getInstance()
const previewPaths = () =>
  items.value
    .filter(
      (item) =>
        item.status !== 'deleted' && (item.mediaType === 'image' || item.mediaType === 'video')
    )
    .map((item) => item.path)
const shrinking = () =>
  pictureRun(app.vault).state.phase === 'running' || unfinishedPictureWrite(app.vault)

interface MediaFileItem {
  path: string
  size: number
  mediaType: 'image' | 'video' | 'audio' | 'other'
  resourceUrl: string
  status: 'pending' | 'deleted' | 'error'
  error?: string
}

const items = ref<MediaFileItem[]>([])
const pageSize = 60
const shown = ref(pageSize)
const shownSources = reactive({ partial: pageSize, missing: pageSize })
const shownItems = computed(() => items.value.slice(0, shown.value))
let closed = false
onBeforeUnmount(() => {
  closed = true
})
const scanning = ref(false)
const scanned = ref(false)
const scanError = ref('')
const incompleteSources = ref<string[]>([])
const missingSources = ref<string[]>([])
const openSources = reactive({ partial: false, missing: false })
const sourceGroups = computed(() => [
  {
    key: 'partial' as const,
    className: 'abele-unused-media__partial',
    paths: incompleteSources.value,
    label: t('screens.unusedMedia.partial', { count: incompleteSources.value.length }),
    detail: t('screens.unusedMedia.partialDetail'),
  },
  {
    key: 'missing' as const,
    className: 'abele-unused-media__missing',
    paths: missingSources.value,
    label: t('screens.unusedMedia.missing', { count: missingSources.value.length }),
    detail: t('screens.unusedMedia.missingDetail'),
  },
])
async function openSource(path: string) {
  const file = app.vault.getFileByPath(path)
  if (!file) return
  try {
    await app.workspace.getLeaf(false).openFile(file)
    emit('close')
  } catch (error) {
    console.debug('[abele] Could not open media scan source', error)
  }
}
function leave() {
  closed = true
  emit('close')
}
function showShrink() {
  leave()
  void openUtilityDialog('shrinkPictures')
}
const scannedFiles = ref(0)
const totalFiles = ref(0)
const totalSources = ref(0)
const deleting = ref(false)

const pendingCount = computed(() => items.value.filter((i) => i.status === 'pending').length)
const deletedCount = computed(() => items.value.filter((i) => i.status === 'deleted').length)

// Every file found is chosen at first; taking one out of the choice keeps it.
const chosen = reactive(new Set<string>())
const chosenPending = computed(() =>
  items.value.filter((i) => i.status === 'pending' && chosen.has(i.path))
)
const toggle = (item: MediaFileItem) => {
  if (chosen.has(item.path)) chosen.delete(item.path)
  else chosen.add(item.path)
}
const chooseAll = (on: boolean) => {
  chosen.clear()
  if (on) for (const i of items.value) if (i.status === 'pending') chosen.add(i.path)
}

const state = computed(() =>
  scanning.value
    ? 'working'
    : scanError.value
      ? 'error'
      : scanned.value && items.value.length === 0
        ? 'none'
        : 'list'
)
const summary = computed(() => {
  const size = chosenPending.value.reduce((s, i) => s + i.size, 0)
  const parts = [t('screens.unusedMedia.files', { count: items.value.length })]
  if (size) parts.push(formatSize(size))
  if (deletedCount.value)
    parts.push(t('screens.unusedMedia.inTrash', { count: deletedCount.value }))
  return parts.join(' · ')
})
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

const scanReport = (): MediaScanReport => ({
  incomplete: new Set(),
  missing: new Set(),
  stopped: () => closed,
})
const showReport = (report: MediaScanReport) => {
  incompleteSources.value = [...report.incomplete]
  missingSources.value = [...report.missing]
}
const scanMessage = (error: unknown) => {
  if (error instanceof MediaScanBlocked) return error.message
  console.debug('[abele] Could not scan media', error)
  return t('screens.unusedMedia.operationFailed')
}

// ── Scanning ──

const scan = async () => {
  scanning.value = true
  scanned.value = false
  scanError.value = ''
  incompleteSources.value = []
  missingSources.value = []
  items.value = []
  scannedFiles.value = 0
  shown.value = shownSources.partial = shownSources.missing = pageSize

  try {
    totalFiles.value = app.vault.getFiles().length
    const report = scanReport()
    report.progress = (done, total) => {
      scannedFiles.value = done
      totalSources.value = total
    }
    const referenced = await collectMediaReferences(app, undefined, report)
    if (closed) return
    showReport(report)

    // 3. Find unreferenced media files
    const allFiles = app.vault.getFiles()
    for (const file of allFiles) {
      const ext = file.extension.toLowerCase()
      if (!MEDIA_EXT.includes(ext)) continue
      if (referenced.has(file.path) || report.missing.has(file.path)) continue

      items.value.push({
        path: file.path,
        size: file.stat.size,
        mediaType: getMediaType(ext),
        resourceUrl: vaultUrl(app, file),
        status: 'pending',
      })
    }

    // Sort by size descending
    items.value.sort((a, b) => b.size - a.size)
    chooseAll(true)
  } catch (err: unknown) {
    if (closed) return
    items.value = []
    scanError.value = t('screens.unusedMedia.scanFailed', {
      error: scanMessage(err),
    })
  } finally {
    scanning.value = false
    scanned.value = true
  }
}

// ── Deleting ──

const deleteOne = async (item: MediaFileItem, cache: MediaReferenceCache) => {
  const file = app.vault.getAbstractFileByPath(item.path)
  if (!(file instanceof TFile)) return

  let error: string | undefined
  try {
    const report = scanReport()
    const referenced = await collectMediaReferences(app, cache, report)
    if (closed) return
    showReport(report)
    if (referenced.has(file.path)) {
      error = t('screens.unusedMedia.nowLinked')
    } else {
      await app.fileManager.trashFile(file)
    }
  } catch (err: unknown) {
    if (closed) return
    error = scanMessage(err)
    if (err instanceof MediaScanBlocked) scanError.value = error
  }
  const idx = items.value.indexOf(item)
  if (idx !== -1) items.value[idx] = { ...item, status: error ? 'error' : 'deleted', error }
}

const deleteAll = async () => {
  deleting.value = true
  // Each file is checked again before it goes, reading only what changed since the last check.
  const cache = new MediaReferenceCache()
  try {
    for (const item of [...chosenPending.value]) {
      if (closed) break
      await deleteOne(item, cache)
      if (scanError.value) break
    }
  } finally {
    deleting.value = false
  }
}

const askToDelete = async () => {
  if (shrinking()) return
  const n = chosenPending.value.length
  const yes = await confirmDialog({
    title: t('screens.unusedMedia.askTitle'),
    message: t('screens.unusedMedia.ask', { count: n }),
    confirmText: t('screens.unusedMedia.askYes'),
    confirmTooltip: t('screens.unusedMedia.askYesTip'),
  })
  if (yes && !closed && !shrinking()) await withPictureWork(app.vault, deleteAll)
}

void scan()
</script>

<style lang="scss">
body.is-phone .abele-unused-media__shrink {
  display: none;
}

.abele-unused-media__source .abele-unused-media__source-name.abele-obsidian-button_quiet {
  color: var(--text-normal);
  font-size: var(--font-ui-medium);
}
.abele-unused-media {
  min-width: min(28em, 100%);
}

.abele-unused-media__partial,
.abele-unused-media__missing {
  color: var(--text-muted);
  font-size: var(--font-ui-smaller);
}

.abele-unused-media .abele-empty-state_error .abele-empty-state__description {
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.abele-unused-media__item {
  cursor: var(--cursor);

  &:hover {
    background-color: var(--background-modifier-hover);
  }

  &_deleted .abele-entry-row__title,
  &_deleted .abele-file-thumb {
    opacity: 0.5;
  }
}

.abele-unused-media .abele-unused-media__check {
  margin: 0;

  // Done with or failed: nothing left to choose, but the row keeps its column.
  &:disabled {
    visibility: hidden;
  }
}

.abele-unused-media__path {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.abele-unused-media__error {
  color: var(--text-error);
  font-size: var(--font-ui-smaller);
}
</style>
