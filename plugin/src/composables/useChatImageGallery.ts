import { inject, ref, type InjectionKey } from 'vue'
import { TFile } from 'obsidian'
import type { ChatMessage } from '@/ai/types'
import { chatImageSources } from '@/ai/chatImageSources'
import { remoteViewerImage, type ViewerImage } from '@/helpers/viewerImage'
import { vaultUrl } from '@/helpers/vaultUrl'
import { GlobalStore } from '@/stores/GlobalStore'
import { isImagePath } from '@/ai/tools/ReadImageTool'

export const CHAT_IMAGE_GALLERY: InjectionKey<() => ViewerImage[]> = Symbol('chat-image-gallery')

/** Resolve only when opened; streaming text must not rebuild a gallery in every message. */
export function resolveChatImages(messages: readonly ChatMessage[]): ViewerImage[] {
  const { app } = GlobalStore.getInstance()
  const images = new Map<string, ViewerImage>()
  for (const path of chatImageSources(messages)) {
    if (/^https?:\/\//i.test(path)) {
      const image = remoteViewerImage(path)
      if (image) images.set(image.path, image)
      continue
    }
    const file = app.metadataCache.getFirstLinkpathDest(path, '')
    if (file instanceof TFile && isImagePath(file.path))
      images.set(file.path, {
        url: vaultUrl(app, file),
        path: file.path,
        alt: file.name,
        type: 'local',
      })
  }
  return [...images.values()]
}

export function useChatImageGallery() {
  const source = inject(CHAT_IMAGE_GALLERY, null)
  const viewerImages = ref<ViewerImage[]>([])
  const viewerStartIndex = ref(0)
  // A snapshot keeps the current picture stable if new messages arrive or a branch changes.
  function selectImage(image: ViewerImage, isolated = false) {
    const images = isolated ? [] : (source?.() ?? [])
    let index = images.findIndex((entry) => entry.type === image.type && entry.path === image.path)
    if (index < 0) {
      index = images.length
      images.push(image)
    }
    viewerImages.value = images
    viewerStartIndex.value = index
  }
  return { viewerImages, viewerStartIndex, selectImage }
}
