<template>
  <div
    ref="galleryEl"
    class="abele-gallery"
    :class="{
      'abele-gallery_readonly': gallery.readonly,
      'abele-gallery_dragging': draggingFiles,
    }"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <div v-if="draggingFiles" class="abele-gallery__drop-zone">
      <ObsidianIcon icon="images" no-hover />
      <span>{{ t('screens.gallery.drop') }}</span>
    </div>
    <!-- Add, edit and everything else, as a tab's header has them; removing is in the last. -->
    <div v-if="!gallery.readonly" class="abele-gallery__header">
      <ObsidianIcon
        data-abele-native-tap
        class="abele-gallery__pick-device"
        icon="image-plus"
        :tooltip="deviceLabel"
        :aria-label="deviceLabel"
        @click="addFromDisk"
      />
      <ObsidianIcon
        class="abele-gallery__pick-vault"
        icon="folder-search"
        :tooltip="t('screens.gallery.fromVault')"
        :aria-label="t('screens.gallery.fromVault')"
        @click="openVaultPicker"
      />
      <ObsidianIcon
        :icon="editMode ? 'check' : 'pencil'"
        :tooltip="editMode ? t('screens.gallery.doneEditing') : t('screens.gallery.editTip')"
        :active="editMode"
        @click="editMode = !editMode"
      />
      <ObsidianIcon
        ref="layoutBtnRef"
        icon="more-horizontal"
        :tooltip="t('screens.gallery.layoutTip')"
        @click="layoutMenu.open"
      />
    </div>

    <p v-if="progress" role="status" class="abele-gallery__progress">
      {{ t('screens.gallery.addProgress', progress) }}
    </p>
    <GalleryVaultPicker
      v-if="vaultPickerOpen"
      :app="app"
      :existing="existingPaths"
      @close="vaultPickerOpen = false"
      @add="importVaultSelection"
    />

    <EmptyState
      v-if="gallery.images.length === 0"
      icon="images"
      :title="t('screens.gallery.emptyTitle')"
      :text="t('screens.gallery.emptyText')"
    >
      <template v-if="!gallery.readonly" #action>
        <div class="abele-gallery__add-actions">
          <Button
            data-abele-native-tap
            accent
            :disabled="busy"
            :text="deviceLabel"
            @click="addFromDisk"
          />
          <Button
            :disabled="busy"
            :text="t('screens.gallery.fromVault')"
            @click="openVaultPicker"
          />
        </div>
      </template>
    </EmptyState>

    <div v-else-if="editMode && !gallery.readonly" class="abele-gallery__edit-list" role="list">
      <EntryRow
        v-for="(image, index) in resolvedImages"
        :key="index"
        role="listitem"
        class="abele-gallery__edit-item"
        :data-gallery-index="index"
      >
        <template #leading>
          <FileThumb
            :key="image.path"
            :kind="image.poster ? 'image' : image.url ? image.mediaType : 'other'"
            :src="image.broken ? undefined : (image.poster ?? image.thumbnailUrl ?? undefined)"
            :icon="image.url ? undefined : 'image-off'"
            @media-result="(kind, loaded) => onEditMedia(image, kind, loaded)"
          />
        </template>
        <span class="abele-gallery__edit-name" :title="image.path">{{
          galleryItemName(image.path, image.type)
        }}</span>
        <template v-if="folderOf(image.path) || !image.url" #meta>
          <span v-if="!image.url" class="abele-gallery__edit-missing">{{
            t('screens.gallery.missing')
          }}</span>
          <span v-if="folderOf(image.path)">{{ folderOf(image.path) }}</span>
        </template>
        <template #actions>
          <ObsidianIcon
            v-if="coverNote && (image.type === 'local' || remoteCover(image))"
            icon="image"
            :tooltip="t('screens.gallery.coverTip')"
            :disabled="!image.url"
            @click="setAsCover(index)"
          />
          <ObsidianIcon
            icon="arrow-up"
            :tooltip="t('screens.gallery.up')"
            :disabled="index === 0"
            @click="moveImage(index, -1)"
          />
          <ObsidianIcon
            icon="arrow-down"
            :tooltip="t('screens.gallery.down')"
            :disabled="index === resolvedImages.length - 1"
            @click="moveImage(index, 1)"
          />
          <ObsidianIcon
            icon="x"
            :tooltip="t('screens.gallery.takeOut')"
            @click="removeImage(index)"
          />
        </template>
        <template #detail>
          <input
            type="text"
            class="abele-gallery__edit-description"
            :value="gallery.images[index].description"
            :placeholder="t('screens.gallery.caption')"
            :aria-label="
              t('screens.gallery.captionFor', { name: galleryItemName(image.path, image.type) })
            "
            spellcheck="true"
            @change="updateDescription(index, ($event.target as HTMLInputElement).value)"
          />
        </template>
      </EntryRow>
    </div>

    <div v-else-if="gallery.layout === 'masonry'" class="abele-gallery__masonry">
      <div
        v-for="(image, index) in resolvedImages"
        :key="index"
        class="abele-gallery__item"
        :class="{ 'abele-gallery__item--ambiguous': image.ambiguous }"
        :data-gallery-index="index"
      >
        <video
          v-if="image.url && !image.broken && image.mediaType === 'video'"
          :key="'video:' + image.path"
          v-gallery-video="{ src: image.thumbnailUrl, poster: image.poster }"
          class="abele-gallery__image"
          controls
          playsinline
          muted
          @loadedmetadata="onRemoteMedia(image, 'video', true)"
          @error="onRemoteMedia(image, 'video', false)"
        />
        <img
          v-else-if="image.url && !image.broken"
          :key="image.path"
          :src="image.thumbnailUrl"
          :alt="image.alt"
          :data-gallery-stage="image.stage"
          class="abele-gallery__image"
          loading="lazy"
          decoding="async"
          role="button"
          tabindex="0"
          :aria-label="t('screens.gallery.open', { name: galleryItemName(image.path, image.type) })"
          @error="onPreviewError(index)"
          @click.stop.prevent="openViewer(index)"
          @keydown.enter.prevent="openViewer(index)"
        />
        <div
          v-else
          class="abele-gallery__image-error"
          role="button"
          tabindex="0"
          :aria-label="t('screens.gallery.download', { path: image.path })"
          @click.stop.prevent="openViewer(index)"
          @keydown.enter.prevent="openViewer(index)"
        >
          <ObsidianIcon icon="image-off" no-hover />
          <span>{{ downloadErrors[image.path] || image.alt }}</span>
        </div>
      </div>
    </div>

    <div
      v-else-if="gallery.layout === 'slider'"
      class="abele-gallery__slider-wrap"
      :class="{
        'abele-gallery__slider-wrap--no-bg': !gallery.bg,
        'abele-gallery__slider-wrap--video': sliderHasVideo,
      }"
    >
      <div ref="gridEl" class="abele-gallery__slider" @scroll.passive="updateSliderIndex">
        <div
          v-for="(image, index) in resolvedImages"
          :key="index"
          class="abele-gallery__slider-item"
          :class="{ 'abele-gallery__item--ambiguous': image.ambiguous }"
          :data-gallery-index="index"
          :style="{ height: gallery.height + 'px' }"
        >
          <video
            v-if="image.url && !image.broken && image.mediaType === 'video'"
            :key="'video:' + image.path"
            v-gallery-video="{ src: image.thumbnailUrl, poster: image.poster }"
            class="abele-gallery__image abele-gallery__image--contain"
            controls
            playsinline
            muted
            @loadedmetadata="onRemoteMedia(image, 'video', true)"
            @error="onRemoteMedia(image, 'video', false)"
          />
          <img
            v-else-if="image.url && !image.broken"
            :key="image.path"
            :src="image.thumbnailUrl"
            :alt="image.alt"
            :data-gallery-stage="image.stage"
            class="abele-gallery__image abele-gallery__image--contain"
            loading="lazy"
            decoding="async"
            role="button"
            tabindex="0"
            :aria-label="
              t('screens.gallery.open', { name: galleryItemName(image.path, image.type) })
            "
            @error="onPreviewError(index)"
            @click.stop.prevent="openViewer(index)"
            @keydown.enter.prevent="openViewer(index)"
          />
          <div v-else class="abele-gallery__image-error">
            <ObsidianIcon
              icon="download"
              :tooltip="t('screens.gallery.downloadOpen')"
              @click.stop="openViewer(index)"
            />
            <span>{{ downloadErrors[image.path] || image.alt }}</span>
          </div>
        </div>
      </div>
      <template v-if="resolvedImages.length > 1">
        <ObsidianIcon
          icon="chevron-left"
          :tooltip="t('screens.gallery.previous')"
          class="abele-gallery__slider-nav abele-gallery__slider-nav--prev"
          @click.stop="slideBy(-1)"
          @mousedown.prevent
        />
        <ObsidianIcon
          icon="chevron-right"
          :tooltip="t('screens.gallery.next')"
          class="abele-gallery__slider-nav abele-gallery__slider-nav--next"
          @click.stop="slideBy(1)"
          @mousedown.prevent
        />
      </template>
    </div>

    <div v-else :class="['abele-gallery__grid', `abele-gallery__grid--${gallery.layout}`]">
      <div
        v-for="(image, index) in resolvedImages"
        :key="index"
        class="abele-gallery__item"
        :class="{ 'abele-gallery__item--ambiguous': image.ambiguous }"
        :data-gallery-index="index"
      >
        <video
          v-if="image.url && !image.broken && image.mediaType === 'video'"
          :key="'video:' + image.path"
          v-gallery-video="{ src: image.thumbnailUrl, poster: image.poster }"
          class="abele-gallery__image"
          controls
          playsinline
          muted
          @loadedmetadata="onRemoteMedia(image, 'video', true)"
          @error="onRemoteMedia(image, 'video', false)"
        />
        <img
          v-else-if="image.url && !image.broken"
          :key="image.path"
          :src="image.thumbnailUrl"
          :alt="image.alt"
          :data-gallery-stage="image.stage"
          class="abele-gallery__image"
          loading="lazy"
          decoding="async"
          role="button"
          tabindex="0"
          :aria-label="t('screens.gallery.open', { name: galleryItemName(image.path, image.type) })"
          @error="onPreviewError(index)"
          @click.stop.prevent="openViewer(index)"
          @keydown.enter.prevent="openViewer(index)"
        />
        <div
          v-else
          class="abele-gallery__image-error"
          role="button"
          tabindex="0"
          :aria-label="t('screens.gallery.download', { path: image.path })"
          @click.stop.prevent="openViewer(index)"
          @keydown.enter.prevent="openViewer(index)"
        >
          <ObsidianIcon icon="image-off" no-hover />
          <span>{{ downloadErrors[image.path] || image.alt }}</span>
        </div>
      </div>
    </div>

    <input
      ref="fileInputRef"
      type="file"
      accept="image/*,video/*"
      multiple
      style="display: none"
      @change="onFilesSelected"
    />

    <GalleryViewer
      v-if="viewerOpen"
      :images="viewerImages"
      :start-index="viewerStartIndex"
      :gallery-file-path="gallery.filePath"
      :readonly="gallery.readonly"
      @close="viewerOpen = false"
      @image-changed="imageVersion++"
    />
  </div>
</template>

<script lang="ts">
import { vGalleryVideo } from '@/helpers/galleryVideo'
import { viewWindow, uiTimers } from '@/helpers/viewDocument'
/** Track which galleries are in edit mode (survives widget recreation on doc change) */
const editModeFiles = new Set<string>()
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, nextTick, ref, watch } from 'vue'
import { Notice, Platform, TFile } from 'obsidian'
import { externalLinkPath, prepareExternalFile } from '@/sync/external/fileAccess'
import { vaultDisk } from '@/sync/vaultPathLinks'
import { Gallery } from '@/entities/Gallery'
import { GlobalStore } from '@/stores/GlobalStore'
import { useGalleryImports } from '@/composables/useGalleryImports'
import ObsidianIcon from './obsidian/Icon.vue'
import EmptyState from './obsidian/EmptyState.vue'
import Button from './obsidian/Button.vue'
import EntryRow from './obsidian/EntryRow.vue'
import FileThumb from './obsidian/FileThumb.vue'
import GalleryVaultPicker from './GalleryVaultPicker.vue'
import GalleryViewer, { type ViewerImage } from './GalleryViewer.vue'
import { chooseCover } from '@/commands/setCover'
import { Choice, useMenu } from '@/composables/useMenu'
import { reduceImageFile, formatBytes, type ReduceResult } from '@/helpers/reduceImage'
import { t } from '@/i18n'
import {
  galleryCoverAddress,
  galleryItemName,
  galleryMedia,
  isMediaPath,
  reportGalleryMedia,
  type GalleryImageEntry,
  type GalleryMediaAttempt,
} from '@/helpers/galleryUtils'
import {
  galleryThumbnail,
  galleryThumbnailKey,
  needsGalleryThumbnail,
  releaseGalleryThumbnail,
} from '@/helpers/galleryThumbnails'
import { vaultUrl } from '@/helpers/vaultUrl'
import { confirmDialog } from '@/components/obsidian/dialogs'

const props = defineProps<{
  gallery: Gallery
}>()

const galleryEl = ref<HTMLElement | null>(null)
const imageVersion = ref(0)
const thumbnailUrls = ref<Record<string, string | null>>({})
const originalFallbacks = ref<Record<string, boolean>>({})
const mediaAttempts = ref(new WeakMap<GalleryImageEntry, GalleryMediaAttempt>())
const brokenPreviews = ref<Record<string, boolean>>({})
const imageStages = ref<Record<number, string>>({})
const downloadErrors = ref<Record<string, string>>({})
let observer: IntersectionObserver | null = null
let rescueTimer: number | null = null
const attempted = new Set<string>()
const retainedThumbnails = new Map<string, string>()
const preparing = new Set<number>()
const visibleSince = new Map<number, number>()
const rescuedByTimer = new Set<number>()
let disposed = false
function onRemoteMedia(
  image: { entry: GalleryImageEntry; type: string; path: string },
  kind: 'image' | 'video',
  loaded: boolean
) {
  if (image.type !== 'remote') return
  const attempt = reportGalleryMedia(image.path, mediaAttempts.value.get(image.entry), kind, loaded)
  if (attempt) mediaAttempts.value.set(image.entry, attempt)
  else mediaAttempts.value.delete(image.entry)
}

function onPreviewError(index: number) {
  const image = resolvedImages.value[index]
  if (image?.type === 'remote') {
    onRemoteMedia(image, 'image', false)
    return
  }
  if (!image?.key || !image.thumbnailUrl?.startsWith('blob:') || brokenPreviews.value[image.key])
    return
  console.debug('Gallery preview failed to load; using original image', image.path)
  brokenPreviews.value[image.key] = true
  imageStages.value[index] = 'error-original'
}
async function prepareImage(index: number, retry = false) {
  if (disposed) return
  if (preparing.has(index)) return
  const image = props.gallery.images[index]
  if (!image || image.type !== 'local') return
  const { app } = GlobalStore.getInstance()
  const path = externalLinkPath(app, image.path, props.gallery.filePath)
  if (!path) return
  preparing.add(index)
  imageStages.value[index] = 'preparing'
  try {
    if (retry || !attempted.has(path)) {
      attempted.add(path)
      await prepareExternalFile(app, path)
      if (disposed) return
      imageVersion.value++
    }
    const file = app.vault.getFileByPath(path)
    const key = file && needsGalleryThumbnail(file) ? galleryThumbnailKey(file) : null
    for (const [oldKey, oldPath] of retainedThumbnails) {
      if (oldPath === path && oldKey !== key) {
        releaseGalleryThumbnail(oldKey)
        retainedThumbnails.delete(oldKey)
        delete thumbnailUrls.value[oldKey]
      }
    }
    if (!file || !key) {
      imageStages.value[index] = file ? 'original' : 'missing'
      return
    }
    if (Object.hasOwn(thumbnailUrls.value, key) || retainedThumbnails.has(key)) return
    retainedThumbnails.set(key, path)
    const url = await galleryThumbnail(
      file,
      () => vaultDisk(app.vault).readBinary(file.path),
      undefined,
      true
    )
    if (disposed || !retainedThumbnails.has(key)) return
    thumbnailUrls.value[key] = url
    imageStages.value[index] = url ? 'preview' : 'original'
  } catch {
    if (disposed) return
    const file = app.vault.getFileByPath(path)
    if (file && needsGalleryThumbnail(file)) thumbnailUrls.value[galleryThumbnailKey(file)] = null
    downloadErrors.value[image.path] = t('screens.gallery.unavailable')
    imageStages.value[index] = 'error-original'
  } finally {
    preparing.delete(index)
  }
}
function rescueVisibleImages() {
  const root = galleryEl.value
  if (disposed || !root?.isConnected) return
  // Nothing is waiting for a preview: leave the page unmeasured.
  if (!resolvedImages.value.some((image) => image.url && image.key && !image.thumbnailUrl)) return
  const rootBounds = root.getBoundingClientRect()
  if (rootBounds.width <= 0) return
  const height = root.ownerDocument.defaultView?.innerHeight ?? 0
  root.querySelectorAll<HTMLElement>('[data-gallery-index]').forEach((element) => {
    const index = Number(element.dataset.galleryIndex)
    const image = resolvedImages.value[index]
    if (!image?.url || !image.key || image.thumbnailUrl) return
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0 || rect.top >= height || rect.bottom < 0) return
    if (!visibleSince.has(index)) visibleSince.set(index, Date.now())
    if (!preparing.has(index) && !retainedThumbnails.has(image.key)) {
      if (!rescuedByTimer.has(index)) {
        rescuedByTimer.add(index)
        console.debug('Gallery preview observer missed a visible image', image.path)
      }
      void prepareImage(index)
    }
    const visibleFor = Date.now() - (visibleSince.get(index) ?? Date.now())
    if (visibleFor >= 1500 && !originalFallbacks.value[image.key]) {
      originalFallbacks.value[image.key] = true
      imageStages.value[index] = 'timeout-original'
    }
  })
}
async function observeImages() {
  await nextTick()
  if (disposed) return
  observer?.disconnect()
  if (typeof IntersectionObserver === 'undefined') {
    props.gallery.images.forEach((_, index) => {
      void prepareImage(index)
    })
    return
  }
  observer = new (viewWindow(galleryEl.value).IntersectionObserver)((entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) {
        observer?.unobserve(entry.target)
        void prepareImage(Number((entry.target as HTMLElement).dataset.galleryIndex))
      }
  })
  galleryEl.value?.querySelectorAll('[data-gallery-index]').forEach((el) => {
    const index = Number((el as HTMLElement).dataset.galleryIndex)
    if (!imageStages.value[index]) imageStages.value[index] = 'observed'
    observer?.observe(el)
  })
}
onMounted(() => {
  void observeImages()
  rescueTimer = uiTimers.setInterval(rescueVisibleImages, 500)
})
watch(() => props.gallery.images, observeImages, { deep: true })
onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  if (rescueTimer !== null) uiTimers.clearInterval(rescueTimer)
  for (const key of retainedThumbnails.keys()) releaseGalleryThumbnail(key)
})
const editMode = ref(editModeFiles.has(props.gallery.filePath))
const fileInputRef = ref<HTMLInputElement | null>(null)
const gridEl = ref<HTMLElement | null>(null)
const { app } = GlobalStore.getInstance()
const vaultPickerOpen = ref(false)
const deviceLabel = computed(() =>
  t(Platform.isMobile ? 'screens.gallery.addPhotos' : 'screens.gallery.addFiles')
)
const existingPaths = computed(
  () =>
    new Set(
      props.gallery.images.flatMap((image) => {
        if (image.type !== 'local') return []
        return [
          props.gallery.resolveImageFile(image)?.path ??
            externalLinkPath(app, image.path, props.gallery.filePath) ??
            image.path,
        ]
      })
    )
)

function openVaultPicker() {
  if (!busy.value && !props.gallery.readonly) vaultPickerOpen.value = true
}

function importVaultSelection(paths: string[]) {
  vaultPickerOpen.value = false
  void addFromVault(paths.filter((path) => !existingPaths.value.has(path)))
}
const layoutBtnRef = ref<InstanceType<typeof ObsidianIcon> | null>(null)
const {
  draggingFiles,
  busy,
  progress,
  addFromVault,
  addFromDisk,
  addFromClipboard,
  onDragEnter,
  onDragOver,
  onDragLeave,
  onDrop,
  onFilesSelected,
} = useGalleryImports(props, fileInputRef)

watch(editMode, (val) => {
  if (val) editModeFiles.add(props.gallery.filePath)
  else editModeFiles.delete(props.gallery.filePath)
  void observeImages()
})

/**
 * Bumped when a picture this gallery could not find appears in the vault. On a phone the note
 * often arrives from sync before its attachments do, and the link was resolved once, when the
 * gallery was drawn — so the picture stayed missing until the note was opened again.
 */
const vaultTick = ref(0)
const unresolved = () => resolvedImages.value.some((image) => image.type === 'local' && !image.url)
const onVaultChange = (file: unknown) => {
  if (file instanceof TFile && isMediaPath(file.path) && unresolved()) {
    vaultTick.value++
    void observeImages()
  }
}
{
  const { vault } = GlobalStore.getInstance().app
  const refs = [
    vault.on('create', onVaultChange),
    vault.on('rename', onVaultChange),
    vault.on('modify', (file) => {
      if (file instanceof TFile && isMediaPath(file.path)) {
        imageVersion.value++
        void observeImages()
      }
    }),
  ]
  onBeforeUnmount(() => refs.forEach((r) => vault.offref(r)))
}

const resolvedImages = computed(() => {
  // A picture changed in place has a new address: this reads it again.
  void imageVersion.value
  void vaultTick.value
  const { app } = GlobalStore.getInstance()
  return props.gallery.images.map((image, index) => {
    const file = props.gallery.resolveImageFile(image)
    const media =
      image.type === 'remote' ? galleryMedia(image.path, mediaAttempts.value.get(image)) : null
    const url = media ? media.src : file ? vaultUrl(app, file) : null
    const key = file && needsGalleryThumbnail(file) ? galleryThumbnailKey(file) : null
    const thumbnail = key ? thumbnailUrls.value[key] : undefined
    let thumbnailUrl: string | null | undefined = url
    if (key) {
      if (brokenPreviews.value[key]) thumbnailUrl = url
      else if (thumbnail === undefined)
        thumbnailUrl = originalFallbacks.value[key] ? url : undefined
      else thumbnailUrl = thumbnail ?? url
    }
    return {
      entry: image,
      url,
      key,
      thumbnailUrl,
      poster: media?.poster,
      coverAddress: media ? galleryCoverAddress(media) : undefined,
      stage: imageStages.value[index] ?? (key ? 'unobserved' : 'original'),
      alt: image.alt,
      type: image.type,
      path: image.path,
      mediaType: media?.kind ?? image.mediaType ?? 'image',
      broken: media?.broken ?? false,
      ambiguous: media?.ambiguous ?? false,
    }
  })
})

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

const viewerOpen = ref(false)
const viewerStartIndex = ref(0)

const viewerImages = computed<ViewerImage[]>(() =>
  // The caption is read by the picture's own place in the gallery, before the missing ones are
  // left out: counted after, every picture past a missing one showed its neighbour's.
  resolvedImages.value
    .map((img, i) => ({
      url: img.url,
      alt: img.alt,
      type: img.type,
      path: img.path,
      description: props.gallery.images[i]?.description || '',
    }))
    .filter((img): img is ViewerImage => !!img.url)
)

async function openViewer(index: number) {
  await prepareImage(index, true)
  if (!resolvedImages.value[index]?.url) {
    new Notice(
      downloadErrors.value[props.gallery.images[index].path] || t('screens.gallery.fileUnavailable')
    )
    return
  }
  let viewerIdx = 0
  for (let i = 0; i < index; i++) {
    if (resolvedImages.value[i].url) viewerIdx++
  }
  viewerStartIndex.value = viewerIdx
  viewerOpen.value = true
}

const settingsChoices = computed<Choice[]>(() => [
  { title: t('screens.gallery.fromClipboard'), event: 'clipboard', icon: 'clipboard-paste' },
  {
    title: t('screens.gallery.layout'),
    separator: true,
    icon: 'layout-grid',
    subMenu: [
      { title: t('screens.gallery.grid'), event: 'layout', value: 'grid', icon: 'layout-grid' },
      {
        title: t('screens.gallery.masonry'),
        event: 'layout',
        value: 'masonry',
        icon: 'gallery-vertical-end',
      },
      { title: t('screens.gallery.column'), event: 'layout', value: 'column', icon: 'rows-3' },
      {
        title: t('screens.gallery.slider'),
        event: 'layout',
        value: 'slider',
        icon: 'gallery-horizontal',
      },
    ].map((c) => ({ ...c, checked: c.value === props.gallery.layout })),
  },
  {
    title: t('screens.gallery.height'),
    icon: 'ruler',
    subMenu: [200, 300, 400, 500, 600].map((h) => ({
      title: `${h}px`,
      event: 'height',
      value: String(h),
      checked: h === props.gallery.height,
    })),
  },
  {
    title: props.gallery.bg
      ? t('screens.gallery.hideBackground')
      : t('screens.gallery.showBackground'),
    event: 'bg',
    icon: props.gallery.bg ? 'eye-off' : 'eye',
  },
  {
    title: t('screens.gallery.reduce'),
    event: 'reduce-size',
    icon: 'minimize-2',
  },
  // Apart from the rest: these take the gallery out of the note.
  { title: t('screens.gallery.removeOnly'), event: 'header', icon: 'minus', separator: true },
  { title: t('screens.gallery.removeAll'), event: 'all', icon: 'trash-2', warning: true },
])

async function handleSettingsMenu(event: string, value: string) {
  if (event === 'clipboard') await addFromClipboard()
  else if (event === 'layout') props.gallery.setLayout(value)
  else if (event === 'height') props.gallery.setHeight(parseInt(value))
  else if (event === 'bg') props.gallery.setBg(!props.gallery.bg)
  else if (event === 'reduce-size') await reduceAllImages()
  else await handleDeleteMenu(event)
}

async function reduceAllImages() {
  const { app } = GlobalStore.getInstance()
  const localImages = props.gallery.images.filter(
    (img) => img.type === 'local' && img.mediaType !== 'video'
  )

  if (localImages.length === 0) {
    new Notice(t('screens.gallery.nothingToReduce'))
    return
  }

  let reduced = 0
  let totalOriginal = 0
  let totalNew = 0
  let left = 0

  for (const img of localImages) {
    const file = app.metadataCache.getFirstLinkpathDest(img.path, props.gallery.filePath)
    if (!(file instanceof TFile)) continue

    let result: ReduceResult
    try {
      result = await reduceImageFile(file)
    } catch (error) {
      // One picture this device cannot open does not stop the ones after it.
      console.error('Gallery picture could not be reduced', file.path, error)
      left++
      continue
    }
    if (result.formatKept || result.changed) {
      left++
      continue
    }
    totalOriginal += result.originalSize
    totalNew += result.newSize
    if (result.reduced) reduced++
  }

  imageVersion.value++

  if (left > 0) new Notice(t('streamB.picturesLeftAsTheyWere', { count: left }))
  if (left === localImages.length) return

  if (reduced === 0) {
    new Notice(t('screens.gallery.allOptimized'))
  } else {
    new Notice(
      t('screens.gallery.reduced', {
        reduced,
        total: localImages.length,
        before: formatBytes(totalOriginal),
        after: formatBytes(totalNew),
      })
    )
  }
}

const layoutMenu = useMenu(layoutBtnRef, settingsChoices, (event, value) => {
  void handleSettingsMenu(event, value)
})

// --- Slider ---

const sliderIndex = ref(0)
const sliderHasVideo = computed(() => {
  const slide = resolvedImages.value[sliderIndex.value]
  return !!slide?.url && !slide.broken && slide.mediaType === 'video'
})

function updateSliderIndex() {
  const el = gridEl.value
  if (el?.clientWidth) sliderIndex.value = Math.round(Math.abs(el.scrollLeft) / el.clientWidth)
}

watch(gridEl, () => {
  sliderIndex.value = 0
})

function slideBy(dir: number) {
  const el = gridEl.value
  if (!el) return

  const itemWidth = el.clientWidth
  const maxScroll = el.scrollWidth - itemWidth
  const currentScroll = el.scrollLeft

  if (dir > 0 && currentScroll >= maxScroll - 1) {
    // At the end → loop to start
    el.scrollTo({ left: 0, behavior: 'smooth' })
  } else if (dir < 0 && currentScroll <= 1) {
    // At the start → loop to end
    el.scrollTo({ left: maxScroll, behavior: 'smooth' })
  } else {
    el.scrollBy({ left: itemWidth * dir, behavior: 'smooth' })
  }
}

// --- Edit mode actions ---

const coverNote = computed(() => {
  void vaultTick.value
  if (props.gallery.readonly) return undefined
  const { app } = GlobalStore.getInstance()
  const file = app.vault.getAbstractFileByPath(props.gallery.filePath)
  return file instanceof TFile && file.extension === 'md' ? file : undefined
})

type ResolvedImage = (typeof resolvedImages.value)[number]
const editMediaLoaded = ref(new WeakMap<GalleryImageEntry, string>())
function onEditMedia(image: ResolvedImage, kind: 'image' | 'video', loaded: boolean) {
  onRemoteMedia(image, kind, loaded)
  if (image.type !== 'remote') return
  if (loaded && image.coverAddress) editMediaLoaded.value.set(image.entry, image.coverAddress)
  else editMediaLoaded.value.delete(image.entry)
}

function remoteCover(image: ResolvedImage) {
  return coverNote.value && image.coverAddress === editMediaLoaded.value.get(image.entry)
    ? image.coverAddress
    : undefined
}

async function setAsCover(index: number) {
  const note = coverNote.value
  const image = resolvedImages.value[index]
  if (!note || !image) return
  if (image.type === 'local') {
    const { app } = GlobalStore.getInstance()
    const file = app.metadataCache.getFirstLinkpathDest(image.path, props.gallery.filePath)
    if (file instanceof TFile) await chooseCover(file, note)
  } else {
    const address = remoteCover(image)
    if (address) await chooseCover(address, note)
  }
}

function removeImage(index: number) {
  props.gallery.removeImage(index)
}

function moveImage(index: number, direction: -1 | 1) {
  props.gallery.moveImage(index, direction)
}

function updateDescription(index: number, description: string) {
  props.gallery.updateDescription(index, description)
}

// --- Removing ---

async function handleDeleteMenu(event: string) {
  if (event === 'header') {
    props.gallery.removeHeaderOnly()
  } else if (event === 'all') {
    const { app } = GlobalStore.getInstance()
    const localFiles = props.gallery.images
      .filter((img) => img.type === 'local')
      .map((img) => app.metadataCache.getFirstLinkpathDest(img.path, props.gallery.filePath))
      .filter((f): f is TFile => f instanceof TFile)
    const n = localFiles.length
    if (
      n &&
      !(await confirmDialog({
        title: t('screens.gallery.askTitle'),
        message: t('screens.gallery.ask', { count: n }),
        confirmText: t('screens.unusedMedia.askYes'),
        confirmTooltip: t('screens.gallery.askYesTip'),
      }))
    )
      return

    // The note may have changed while the question was open: the pictures stay with the gallery.
    if (!props.gallery.removeBlock()) {
      new Notice(t('streamB.galleryNotRemoved'))
      return
    }

    for (const file of localFiles) {
      await app.fileManager.trashFile(file)
    }
  }
}
</script>

<style lang="scss" src="./gallery/gallery.scss"></style>

<style scoped>
.abele-gallery__add-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--size-4-2);
}

.abele-gallery__progress {
  color: var(--text-muted);
  font-size: var(--font-ui-small);
}
</style>
