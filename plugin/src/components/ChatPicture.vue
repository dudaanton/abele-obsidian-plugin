<template>
  <button
    class="abele-chat-picture"
    :aria-label="t('streamB.preview.5df5f2', { v0: String(name) })"
    @click="onClick"
    @contextmenu="showMenu"
    @touchstart.passive="beginHold"
    @touchmove.passive="cancelHold"
    @touchend="cancelHold"
    @touchcancel="cancelHold"
  >
    <img
      v-if="previewUrl && !failed"
      :src="previewUrl"
      :alt="name"
      loading="lazy"
      @error="failed = true"
    />
    <Icon
      v-else-if="pending"
      icon="file"
      :interactive="false"
      class="abele-chat-picture__fallback"
    />
    <span>{{ name }}</span>
  </button>
  <GalleryViewer
    v-if="open && url"
    :images="viewerImages"
    :start-index="viewerStartIndex"
    :gallery-file-path="path"
    :chat-id="chatId"
    :replace-attachment="pending ? path : undefined"
    @close="open = false"
    @image-changed="localVersion++"
  />
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { uiTimers } from '@/helpers/viewDocument'
import { computed, ref, onMounted, onUnmounted, watch } from 'vue'
import { TFile, type EventRef } from 'obsidian'
import GalleryViewer from './GalleryViewer.vue'
import Icon from './obsidian/Icon.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { ChatService } from '@/ai/ChatService'
import { fileName } from '@/ai/attachments'
import { vaultUrl } from '@/helpers/vaultUrl'
import { useChatImageGallery } from '@/composables/useChatImageGallery'
import {
  galleryThumbnail,
  galleryThumbnailKey,
  needsGalleryThumbnail,
  releaseGalleryThumbnail,
} from '@/helpers/galleryThumbnails'
import { vaultDisk } from '@/sync/vaultPathLinks'

const props = defineProps<{
  path: string
  pending?: boolean
  chatId?: string
  version?: number
  linkMenu?: boolean
}>()
const emit = defineEmits<{ menu: [event: MouseEvent, preview: () => void] }>()
let hold: number | undefined
let held = false
function cancelHold() {
  uiTimers.clearTimeout(hold)
  hold = undefined
}
function showMenu(event: MouseEvent) {
  if (!props.linkMenu) return
  event.preventDefault()
  cancelHold()
  if (!held) emit('menu', event, openPreview)
}
function beginHold(event: TouchEvent) {
  if (!props.linkMenu) return
  cancelHold()
  held = false
  if (event.touches.length !== 1) return
  const { clientX, clientY } = event.touches[0]
  hold = uiTimers.setTimeout(() => {
    held = true
    emit('menu', new MouseEvent('contextmenu', { clientX, clientY }), openPreview)
  }, 500)
}
const open = ref(false)
const { viewerImages, viewerStartIndex, selectImage } = useChatImageGallery()
function onClick() {
  if (held) {
    held = false
    return
  }
  openPreview()
}
function openPreview() {
  if (!url.value) return
  selectImage({ url: url.value, alt: name.value, type: 'local', path: props.path }, props.pending)
  open.value = true
}
const localVersion = ref(0)
const failed = ref(false)
watch(
  () => [props.path, props.version, localVersion.value],
  () => {
    failed.value = false
  }
)
const name = computed(() => fileName(props.path))
// Capture the originating chat before the drawing tab takes focus.
const chatId = computed(() => props.chatId ?? ChatService.getInstance().activeTabId.value ?? '')
const { app } = GlobalStore.getInstance()
const url = computed(() => {
  void localVersion.value
  void props.version
  const file = app.vault.getAbstractFileByPath(props.path)
  return file instanceof TFile ? vaultUrl(app, file) : ''
})
const previewUrl = ref('')
watch(
  () => [url.value, props.pending, props.version, localVersion.value] as const,
  ([original, pending], _, onCleanup) => {
    const file = app.vault.getAbstractFileByPath(props.path)
    if (!pending || !(file instanceof TFile) || !needsGalleryThumbnail(file)) {
      previewUrl.value = original
      return
    }
    // Keep the full-size image out of the composer while the shared preview is prepared.
    // Only the path/version changes this job; typing never reads or decodes the attachment.
    previewUrl.value = ''
    const key = galleryThumbnailKey(file)
    let current = true
    onCleanup(() => {
      current = false
      releaseGalleryThumbnail(key)
    })
    void galleryThumbnail(
      file,
      () => vaultDisk(app.vault).readBinary(file.path),
      undefined,
      true
    ).then((preview) => {
      if (current) previewUrl.value = preview ?? original
    })
  },
  { immediate: true }
)
let modified: EventRef | undefined
onMounted(() => {
  // A containing resource view can supply one shared vault subscription.
  if (props.version !== undefined) return
  modified = app.vault.on('modify', (file) => {
    if (file.path === props.path) localVersion.value++
  })
})
onUnmounted(() => {
  cancelHold()
  if (modified) app.vault.offref(modified)
})
</script>

<style lang="scss">
// A picture in a message, as a note embeds one: the picture itself with its name quiet under it.
// It presses like a button but does not wear one: a phone's button is a pill and clipped it.
.abele-chat-picture {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--size-2-1);
  height: auto;
  max-width: min(200px, 100%);
  min-width: 0;
  padding: 0;
  border-radius: 0;
  background: none;
  box-shadow: none;
  white-space: normal;
  cursor: var(--cursor);

  &:hover,
  &:active {
    background: none;
    box-shadow: none;
  }

  img {
    display: block;
    max-width: 100%;
    max-height: 160px;
    border-radius: var(--radius-s);
    object-fit: contain;
  }

  &:focus-visible img {
    box-shadow: 0 0 0 2px var(--background-modifier-border-focus);
  }

  span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
    font-size: var(--font-ui-smaller);
  }
}
</style>
