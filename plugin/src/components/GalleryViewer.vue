<template>
  <component
    :is="embedded ? 'div' : ObsidianModal"
    :title="title"
    :single-line-title="embedded ? undefined : true"
    size="full"
    @close="close"
  >
    <div class="abele-gallery-viewer" @click.self="close">
      <!-- Where in the gallery, and the file's size and date: one quiet line under the title. -->
      <div class="abele-gallery-viewer__info">{{ facts }}</div>

      <!-- The picture's frame, with the strips that turn it along its sides. -->
      <div
        class="abele-gallery-viewer__stage"
        :class="{ 'abele-gallery-viewer__stage--video': media?.kind === 'video' }"
      >
        <template v-if="images.length > 1">
          <ObsidianIcon
            icon="chevron-left"
            :tooltip="t('screens.viewer.previous')"
            no-hover
            class="abele-gallery-viewer__nav abele-gallery-viewer__nav--prev"
            @click.stop="prev"
            @mousedown.prevent
          />
          <ObsidianIcon
            icon="chevron-right"
            :tooltip="t('screens.viewer.next')"
            no-hover
            class="abele-gallery-viewer__nav abele-gallery-viewer__nav--next"
            @click.stop="next"
            @mousedown.prevent
          />
        </template>

        <div
          ref="frame"
          class="abele-gallery-viewer__image-wrap"
          tabindex="0"
          data-ignore-swipe="true"
          @wheel="onWheel"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
          @dblclick="onDoubleClick"
          @click.self="close"
        >
          <video
            v-if="displayUrl && !failed && !loading && !media?.broken && media?.kind === 'video'"
            :key="'video:' + currentIndex + ':' + currentImage.path"
            v-gallery-video="{ src: displayUrl, poster: media.poster, onPosterLoad }"
            class="abele-gallery-viewer__video"
            controls
            playsinline
            @pointerdown.stop
            @dblclick.stop
            @click.stop
            @loadedmetadata="onMediaResult('video', true)"
            @error="onMediaResult('video', false)"
          />
          <img
            v-else-if="displayUrl && !failed && !loading && !media?.broken"
            :key="currentIndex + ':' + currentImage.path"
            ref="imageEl"
            :src="displayUrl"
            :alt="currentImage.alt"
            class="abele-gallery-viewer__image"
            :style="imageStyle"
            draggable="false"
            @click.stop
            @load="onImageLoad"
            @error="onMediaResult('image', false)"
          />
          <EmptyState
            v-if="loading || failed || media?.broken"
            :variant="loading ? 'loading' : 'error'"
            :text="t(loading ? 'kit.loadingImage' : 'kit.imageMissing')"
          />
        </div>
      </div>

      <div v-if="currentImage.description" class="abele-gallery-viewer__caption">
        {{ currentImage.description }}
      </div>

      <!-- What can be done with the picture, as glyphs in a row the way a tab's header has them. -->
      <div class="abele-gallery-viewer__toolbar" role="toolbar" @click.stop>
        <ObsidianIcon
          icon="copy"
          :tooltip="t('screens.viewer.copy')"
          :disabled="loading || failed || media?.broken || media?.kind === 'video'"
          @click="copyImage"
        />
        <ObsidianIcon
          icon="link"
          :tooltip="
            currentImage.type === 'node'
              ? t('streamB.copyPath.720ff4')
              : isLocal
                ? t('screens.viewer.copyVaultPath')
                : t('screens.viewer.copyAddress')
          "
          @click="copyPath"
        />
        <ObsidianIcon
          v-if="drawable"
          icon="crop"
          :tooltip="t('screens.viewer.crop')"
          @click="drawOnImage(true)"
        />
        <ObsidianIcon
          v-if="drawable"
          icon="pen-line"
          :tooltip="t('screens.viewer.draw')"
          @click="drawOnImage()"
        />
        <ObsidianIcon
          v-if="isLocal && !snapshot && media?.kind !== 'video'"
          icon="rotate-cw"
          :tooltip="t('screens.viewer.turn')"
          @click="rotateImage"
        />
        <ObsidianIcon
          v-if="currentImage.type === 'remote' && !snapshot"
          icon="download"
          :tooltip="t('screens.viewer.save')"
          @click="downloadImage"
        />
        <ObsidianIcon
          v-if="!snapshot && (isLocal || coverSource)"
          icon="more-horizontal"
          :tooltip="t('screens.viewer.more')"
          @click="showMoreMenu"
        />
      </div>
    </div>
  </component>
</template>

<script setup lang="ts">
import { vGalleryVideo } from '@/helpers/galleryVideo'
import { viewWindow, viewDocument } from '@/helpers/viewDocument'
import { ref, computed, nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { useViewWindow } from '@/composables/useViewWindow'
import { t } from '@/i18n'
import { saidWords } from '@/i18n/saidWords'
import EmptyState from './obsidian/EmptyState.vue'
import { displayLocale } from '@/i18n/screensText'
import { useViewerImageSource } from '@/composables/useViewerImageSource'
import { externalLinkPath, recordExternalOpening } from '@/sync/external/fileAccess'
import { FileSystemAdapter, Menu, Notice, Platform, TFile } from 'obsidian'
import { headerValue, request as requestUrl } from '@/helpers/http'
import ObsidianIcon from './obsidian/Icon.vue'
import ObsidianModal from './obsidian/Modal.vue'
import { useViewerPanZoom } from '@/composables/useViewerPanZoom'
import { GlobalStore } from '@/stores/GlobalStore'
import { createImportedBinary } from '@/media/importImageFile'
import { chooseCover } from '@/commands/setCover'
import {
  canRewritePicture,
  encodePicture,
  formatBytes,
  reduceImageFile,
  replacePicture,
} from '@/helpers/reduceImage'
import { useFilesInAgent } from '@/helpers/useFilesInAgent'
import { AbeleConfig } from '@/services/AbeleConfig'
import { vaultUrl } from '@/helpers/vaultUrl'
import { openImageInk } from '@/drawing/files'
import { isDrawable } from '@/drawing/pictureEntries'
import {
  galleryCoverAddress,
  galleryItemName,
  galleryMedia,
  remoteGalleryFileName,
  reportGalleryMedia,
  type GalleryMediaAttempt,
  type MediaType,
} from '@/helpers/galleryUtils'
import { ShellModal } from '@/modal/ShellModal'

import type { ViewerImage } from '@/helpers/viewerImage'
export type { ViewerImage } from '@/helpers/viewerImage'

const props = defineProps<{
  images: ViewerImage[]
  startIndex: number
  galleryFilePath: string
  /** A generated snapshot in a workspace leaf, with the same image gestures. */
  embedded?: boolean
  /** A viewer opened above one of our dialogs owns Escape before the host's dialog scope. */
  stacked?: boolean
  snapshot?: boolean
  isActive?: () => boolean
  chatId?: string
  /** An unsent image: the drawing returned to the chat replaces this attachment. */
  replaceAttachment?: string
}>()

const emit = defineEmits<{
  close: []
  'image-changed': []
}>()

const currentIndex = ref(props.startIndex)
const urlOverride = ref<string | null>(null)

const imageEl = ref<HTMLImageElement | null>(null)

const currentImage = computed(() => props.images[currentIndex.value])
watch(
  currentImage,
  (image) => {
    if (image?.type !== 'local') return
    const { app } = GlobalStore.getInstance()
    const path = externalLinkPath(app, image.path, props.galleryFilePath)
    if (path) recordExternalOpening(app, path)
  },
  { immediate: true }
)
const isLocal = computed(() => currentImage.value.type === 'local')

const fileInfo = computed(() => {
  if (!isLocal.value) return null
  const { app } = GlobalStore.getInstance()
  const file = app.vault.getAbstractFileByPath(currentImage.value.path)
  if (!(file instanceof TFile)) return null
  const s = file.stat
  return {
    name: file.name,
    size: formatBytes(s.size),
    modified: new Date(s.mtime).toLocaleDateString(displayLocale(), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }),
  }
})

/**
 * The file's name. Not the caption, which stands under the picture: a gallery's `alt` is the
 * caption or, with none, the whole link, so it was the caption twice or a path in the title.
 */
const title = computed(
  () =>
    fileInfo.value?.name ||
    galleryItemName(currentImage.value.path, currentImage.value.type) ||
    currentImage.value.alt ||
    t('screens.viewer.picture')
)
const facts = computed(() =>
  [
    props.images.length > 1 ? `${currentIndex.value + 1} / ${props.images.length}` : '',
    fileInfo.value?.size ?? '',
    fileInfo.value?.modified ?? '',
  ]
    .filter(Boolean)
    .join(' · ')
)

/** A picture in the vault that can be drawn on: the pen opens it in a drawing tab. */
const drawable = computed(() => !props.snapshot && isLocal.value && isDrawable(resolveFile()))

// One editor for both: cropping opens it with the frame in hand, drawing with the pen.
async function drawOnImage(crop = false) {
  const file = resolveFile()
  if (!file) return
  close()
  // Closing unmounts the Vue shell on the next tick; the native backdrop then animates
  // out. Do not put an active editor behind that still-interactive backdrop.
  await nextTick()
  await ShellModal.whenClosed()
  await openImageInk(
    GlobalStore.getInstance().app,
    file.path,
    props.chatId,
    null,
    props.replaceAttachment,
    crop
  )
}

const { url: sourceUrl, loading, failed } = useViewerImageSource(currentImage)
const mediaAttempt = ref<GalleryMediaAttempt>()
watch([currentIndex, () => currentImage.value.path], () => (mediaAttempt.value = undefined))
const media = computed(() =>
  currentImage.value.type === 'node'
    ? null
    : galleryMedia(currentImage.value.path, mediaAttempt.value)
)
const displayUrl = computed(
  () =>
    urlOverride.value ||
    (media.value && sourceUrl.value === currentImage.value.path ? media.value.src : sourceUrl.value)
)
const mediaLoaded = ref(false)
const posterLoaded = ref(false)
watch(currentImage, () => {
  mediaLoaded.value = false
  posterLoaded.value = false
})

function onPosterLoad() {
  posterLoaded.value = true
}

function onImageLoad() {
  onMediaResult('image', true)
  fit()
}

function onMediaResult(kind: MediaType, loaded: boolean) {
  mediaLoaded.value = loaded
  const path = currentImage.value.path
  if (currentImage.value.type === 'remote' && media.value?.ambiguous) {
    const attempt = reportGalleryMedia(path, mediaAttempt.value, kind, loaded)
    if (attempt !== undefined || mediaAttempt.value !== undefined) {
      mediaAttempt.value = attempt
      return
    }
  }
  if (!loaded) failed.value = true
}

const frame = ref<HTMLElement | null>(null)
const {
  view,
  fit,
  reset,
  onWheel,
  onDoubleClick,
  onKey,
  onPointerDown,
  onPointerMove,
  onPointerUp,
} = useViewerPanZoom(
  frame,
  () => ({
    width: imageEl.value?.naturalWidth ?? 0,
    height: imageEl.value?.naturalHeight ?? 0,
  }),
  {
    close,
    maxFitScale: 1,
    shouldFocus: props.isActive,
    wheelZoom: true,
    swipe: (direction) => (direction === 'next' ? next() : prev()),
  }
)
const imageStyle = computed(() => ({
  // Transform geometry uses natural pixels. A workspace pane's responsive image rules must
  // not shrink the untransformed image a second time (the modal has no such host rules).
  width: imageEl.value?.naturalWidth ? `${imageEl.value.naturalWidth}px` : undefined,
  height: imageEl.value?.naturalHeight ? `${imageEl.value.naturalHeight}px` : undefined,
  maxWidth: 'none',
  maxHeight: 'none',
  transform: `translate(${view.value.x}px, ${view.value.y}px) scale(${view.value.scale})`,
}))

function resetTransform() {
  reset()
  urlOverride.value = null
}

watch(currentIndex, resetTransform)

function prev() {
  currentIndex.value = (currentIndex.value - 1 + props.images.length) % props.images.length
}

function next() {
  currentIndex.value = (currentIndex.value + 1) % props.images.length
}

let closed = false
onBeforeUnmount(() => {
  closed = true
})

function close() {
  closed = true
  emit('close')
}

// --- Toolbar actions ---

function resolveFile(): TFile | null {
  const { app } = GlobalStore.getInstance()
  return app.metadataCache.getFirstLinkpathDest(currentImage.value.path, props.galleryFilePath)
}

class PictureCopyError extends Error {}

async function copyImage() {
  const win = viewWindow(frame.value)
  const src = displayUrl.value
  const remote = currentImage.value.type === 'remote' && /^https?:\/\//i.test(src)
  const png = copyPng(win, src, remote).catch((error: unknown) => {
    if (error instanceof PictureCopyError) throw error
    throw new PictureCopyError('Image preparation failed')
  })
  // The clipboard implementation can reject before it subscribes to the image promise.
  void png.catch(() => {})
  try {
    let item: ClipboardItem
    try {
      item = new win.ClipboardItem({ 'image/png': png })
    } catch {
      // Older implementations require the resolved Blob. The usual path starts the write
      // before leaving the tap, as WebKit requires.
      const blob = await png
      item = new win.ClipboardItem({ 'image/png': blob })
    }
    await Promise.all([win.navigator.clipboard.write([item]), png])
    if (!closed) new Notice(t('screens.viewer.copied'))
  } catch (error) {
    if (closed) return
    console.debug(
      'Gallery picture copy failed',
      error instanceof PictureCopyError ? error.message : 'Clipboard write was rejected'
    )
    new Notice(t('screens.viewer.copyFailed'))
  }
}

async function copyPng(
  win: ReturnType<typeof viewWindow>,
  src: string,
  remote: boolean
): Promise<Blob> {
  let blob: Blob
  if (remote) {
    // The host can read the same image the viewer displays even when its server omits CORS.
    const response = await requestUrl({ url: src, throw: false }).catch(() => {
      throw new PictureCopyError('Image request failed')
    })
    if (response.status < 200 || response.status >= 300) {
      throw new PictureCopyError(`Image request returned HTTP ${response.status}`)
    }
    const type =
      headerValue(response.headers, 'content-type')?.split(';')[0].trim().toLowerCase() ?? ''
    if (type && type !== 'application/octet-stream' && !type.startsWith('image/')) {
      throw new PictureCopyError('Response was not an image')
    }
    blob = new win.Blob([response.arrayBuffer], { type })
  } else {
    try {
      blob = await (await win.fetch(src)).blob()
    } catch {
      throw new PictureCopyError('Image resource could not be read')
    }
    if (blob.type === 'image/png') return blob
  }

  const url = win.URL.createObjectURL(blob)
  try {
    const img = await loadImage(url, win).catch(() => {
      throw new PictureCopyError('Image bytes could not be decoded')
    })
    if (blob.type === 'image/png') return blob
    const canvas = win.createEl('canvas')
    try {
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const context = canvas.getContext('2d')
      if (!context) throw new PictureCopyError('Canvas context unavailable')
      context.drawImage(img, 0, 0)
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!png) throw new PictureCopyError('PNG encoding failed')
      return png
    } finally {
      canvas.width = 0
      canvas.height = 0
    }
  } finally {
    win.URL.revokeObjectURL(url)
  }
}

function copyPath() {
  void viewWindow(frame.value).navigator.clipboard.writeText(currentImage.value.path)
  new Notice(t('screens.viewer.pathCopied'))
}

function openOnDisk() {
  const file = resolveFile()
  if (!file) return

  // Obsidian exposes no cross-platform way to reveal a file in the OS file manager, so this
  // reaches for Electron — which exists only on desktop. On mobile, and if anything about the
  // call fails, the path is copied instead.
  if (Platform.isDesktop) {
    try {
      const { app } = GlobalStore.getInstance()
      const basePath = (app.vault.adapter as FileSystemAdapter).getBasePath()
      if (basePath) {
        const electron = require('electron')
        electron.remote?.shell?.showItemInFolder(`${basePath}/${file.path}`) ??
          electron.shell?.showItemInFolder(`${basePath}/${file.path}`)
        return
      }
    } catch {
      // Falls through to copying the path.
    }
  }

  void viewWindow(frame.value).navigator.clipboard.writeText(currentImage.value.path)
  new Notice(t('screens.viewer.pathCopiedNoFolder'))
}

function noticeFormatKept(file: TFile) {
  new Notice(t('streamB.pictureFormatKept', { name: file.name }))
}

function noticePictureChanged(file: TFile) {
  new Notice(t('streamB.pictureChanged', { name: file.name }))
}

async function rotateImage() {
  const file = resolveFile()
  if (!file) return
  if (!canRewritePicture(file)) {
    noticeFormatKept(file)
    return
  }

  const { app } = GlobalStore.getInstance()

  const buffer = await app.vault.readBinary(file)
  const blob = new Blob([buffer])
  const imgUrl = URL.createObjectURL(blob)

  try {
    const img = await loadImage(imgUrl)
    const canvas = createEl('canvas')
    canvas.width = img.naturalHeight
    canvas.height = img.naturalWidth
    const ctx = canvas.getContext('2d')
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate(Math.PI / 2)
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2)

    const rotatedBlob = await encodePicture(canvas, file, 0.95)
    if (!rotatedBlob) {
      noticeFormatKept(file)
      return
    }
    const rotatedBuffer = await rotatedBlob.arrayBuffer()

    if (!(await replacePicture(file, buffer, rotatedBuffer))) {
      noticePictureChanged(file)
      return
    }

    // Force image reload in viewer and gallery grid
    urlOverride.value = vaultUrl(app, file)
    emit('image-changed')
    new Notice(t('screens.viewer.rotated'))
  } finally {
    URL.revokeObjectURL(imgUrl)
  }
}

/** Re-encode image through canvas to strip all EXIF/IPTC metadata */
async function stripMetadata() {
  const file = resolveFile()
  if (!file) return
  if (!canRewritePicture(file)) {
    noticeFormatKept(file)
    return
  }

  const { app } = GlobalStore.getInstance()
  const buffer = await app.vault.readBinary(file)
  const blob = new Blob([buffer])
  const imgUrl = URL.createObjectURL(blob)

  try {
    const img = await loadImage(imgUrl)
    const canvas = createEl('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)

    const cleanBlob = await encodePicture(canvas, file, 0.95)
    if (!cleanBlob) {
      noticeFormatKept(file)
      return
    }
    const cleanBuffer = await cleanBlob.arrayBuffer()

    const saved = cleanBuffer.byteLength
    const original = buffer.byteLength
    if (!(await replacePicture(file, buffer, cleanBuffer))) {
      noticePictureChanged(file)
      return
    }

    urlOverride.value = vaultUrl(app, file)
    emit('image-changed')
    const diff = original - saved
    new Notice(
      diff > 0
        ? t('screens.viewer.strippedSize', {
            before: formatBytes(original),
            after: formatBytes(saved),
          })
        : t('screens.viewer.stripped')
    )
  } finally {
    URL.revokeObjectURL(imgUrl)
  }
}

/** Re-encode image at reduced quality/size */
async function reduceSize() {
  const file = resolveFile()
  if (!file) return

  const result = await reduceImageFile(file)
  if (result.formatKept) {
    noticeFormatKept(file)
    return
  }
  if (result.changed) {
    noticePictureChanged(file)
    return
  }
  if (!result.reduced) {
    new Notice(t('screens.viewer.optimized'))
    return
  }

  const { app } = GlobalStore.getInstance()
  urlOverride.value = vaultUrl(app, file)
  emit('image-changed')
  new Notice(
    t('screens.viewer.reduced', {
      before: formatBytes(result.originalSize),
      after: formatBytes(result.newSize),
    })
  )
}

async function downloadImage() {
  const image = currentImage.value
  if (image.type !== 'remote') return
  const attempt = mediaAttempt.value

  try {
    const { app } = GlobalStore.getInstance()
    // `requestUrl` rather than `fetch`: this is always a remote address, and going out from
    // the main process means a host that sends no CORS headers still serves the image.
    const media = galleryMedia(image.path, attempt)
    const response = await requestUrl({
      url: media.kind === 'video' ? media.src : image.path,
      throw: false,
    })
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`HTTP ${response.status}`)
    }
    const buffer = response.arrayBuffer

    const contentType = response.headers['content-type'] || ''
    const fileName = remoteGalleryFileName(image.path, contentType, attempt)

    const file = await createImportedBinary(
      app,
      fileName,
      new Blob([buffer], { type: contentType })
    )
    new Notice(t('screens.viewer.downloaded', { path: file.path }))
  } catch (e) {
    new Notice(t('screens.viewer.downloadFailed', { error: saidWords(String(e)) }))
  }
}

function coverNote() {
  if (props.snapshot) return
  const { app } = GlobalStore.getInstance()
  const file = app.vault.getAbstractFileByPath(props.galleryFilePath)
  if (file instanceof TFile && file.extension === 'md') return file
}

const coverSource = computed(() => {
  if (failed.value || !coverNote()) return undefined
  if (isLocal.value) return resolveFile()
  if (!loading.value && currentImage.value.type === 'remote' && media.value) {
    const loaded = media.value.kind === 'video' ? posterLoaded.value : mediaLoaded.value
    if (loaded) return galleryCoverAddress(media.value, displayUrl.value)
  }
  return undefined
})

async function setAsCover() {
  const source = coverSource.value
  const note = coverNote()
  if (source && note) await chooseCover(source, note)
}

function showMoreMenu(e: MouseEvent) {
  const menu = new Menu()
  if (isLocal.value) {
    menu.addItem((item) =>
      item
        .setTitle(t('screens.viewer.reveal'))
        .setIcon('folder-open')
        .onClick(() => openOnDisk())
    )
    menu.addItem((item) =>
      item
        .setTitle(t('screens.viewer.strip'))
        .setIcon('eraser')
        .onClick(() => stripMetadata())
    )
    menu.addItem((item) =>
      item
        .setTitle(t('screens.gallery.reduce'))
        .setIcon('minimize-2')
        .onClick(() => reduceSize())
    )
  }
  if (isLocal.value ? !failed.value && coverNote() : coverSource.value) {
    menu.addItem((item) =>
      item
        .setTitle(t('screens.viewer.setCover'))
        .setIcon('image')
        .onClick(() => {
          void setAsCover().catch((): void => {
            // chooseCover already displayed the failure.
          })
        })
    )
  }
  if (isLocal.value && AbeleConfig.getInstance().ai.enabled) {
    menu.addItem((item) =>
      item
        .setTitle(t('screens.viewer.toAgent'))
        .setIcon('bot')
        .onClick(() => {
          const file = resolveFile()
          if (file) void useFilesInAgent([file])
        })
    )
  }
  menu.showAtPosition({ x: e.clientX, y: e.clientY })
}

// --- Helpers ---

function loadImage(src: string, win = viewWindow(frame.value)): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new win.Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

function ownsKeyboard() {
  if (props.isActive?.() === false) return false
  const modal = props.stacked && frame.value?.closest('.modal-container')
  return !modal || [...modal.ownerDocument.querySelectorAll('.modal-container')].at(-1) === modal
}

function onKeydown(e: KeyboardEvent) {
  if (!ownsKeyboard()) return
  if (
    e.key.startsWith('Arrow') &&
    e.composedPath().some((target) => (target as Element).localName === 'video')
  )
    return
  switch (e.key) {
    case 'Escape':
      e.stopPropagation()
      close()
      break
    case 'ArrowLeft':
      e.stopPropagation()
      prev()
      break
    case 'ArrowRight':
      e.stopPropagation()
      next()
      break
    default:
      onKey(e)
  }
}

onMounted(() => {
  if (props.isActive?.() !== false) {
    // Blur active element to prevent keyboard popup on mobile
    ;(viewDocument(frame.value).activeElement as HTMLElement)?.blur()
  }
})

useViewWindow(frame, (_, { document: doc }) => {
  doc.addEventListener('keydown', onKeydown, true)
  const win = doc.defaultView
  const closeStacked = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !ownsKeyboard()) return
    event.preventDefault()
    event.stopImmediatePropagation()
    close()
  }
  if (props.stacked) win?.addEventListener('keydown', closeStacked, true)
  return () => {
    doc.removeEventListener('keydown', onKeydown, true)
    if (props.stacked) win?.removeEventListener('keydown', closeStacked, true)
  }
})
</script>

<style lang="scss">
.abele-gallery-viewer {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
  user-select: none;
}
.abele-gallery-viewer__info {
  min-height: 1lh;
  color: var(--text-muted);
  font-size: var(--font-ui-small);
  font-variant-numeric: tabular-nums;
  text-align: center;
  pointer-events: none;
}
// The viewer turns from its edges, as the slider does: a clear strip down each side, so a press
// anywhere near the side turns it. Pointed at, the strip shades towards the edge in the page's
// own colour and its arrow comes up; nothing covers the picture.
.abele-gallery-viewer .abele-gallery-viewer__nav {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 1;
  width: 5em;
  height: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 0;
  background: transparent;
  color: var(--icon-color);
  opacity: var(--icon-opacity);
  transition:
    opacity 120ms ease,
    background-color 120ms ease;
  &:hover,
  &:focus-visible {
    background-color: transparent;
    color: var(--icon-color-hover);
    opacity: 1;
  }
  &:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 2px var(--background-modifier-border-focus);
  }
  &--prev {
    left: 0;
    &:hover,
    &:focus-visible {
      background-image: linear-gradient(
        to right,
        color-mix(in srgb, var(--background-primary) 70%, transparent),
        transparent
      );
    }
  }
  &--next {
    right: 0;
    &:hover,
    &:focus-visible {
      background-image: linear-gradient(
        to left,
        color-mix(in srgb, var(--background-primary) 70%, transparent),
        transparent
      );
    }
  }
}
.abele-gallery-viewer__stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  overflow: hidden;
  border-radius: var(--radius-m);
}
.abele-gallery-viewer__image-wrap {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  touch-action: none;
  outline: none;
  background-color: var(--background-secondary);
  border-radius: var(--radius-m);
}
.abele-gallery-viewer__image {
  position: absolute;
  top: 0;
  left: 0;
  max-width: none;
  max-height: none;
  transform-origin: 0 0;
  transition: none;
}
.abele-gallery-viewer__video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.abele-gallery-viewer .abele-gallery-viewer__stage--video .abele-gallery-viewer__nav {
  bottom: 3em;
}
.abele-gallery-viewer__caption {
  color: var(--text-normal);
  font-size: var(--font-ui-small);
  text-align: center;
  overflow-wrap: anywhere;
  pointer-events: none;
}
.abele-gallery-viewer__toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--size-2-2);
}
</style>
