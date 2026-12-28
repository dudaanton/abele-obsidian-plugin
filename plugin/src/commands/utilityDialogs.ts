import { t } from '@/i18n'
import { prepareExternalFile } from '@/sync/external/fileAccess'
import { Notice, TFile } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { vaultUrl } from '@/helpers/vaultUrl'
import { openComponentDialog, type ComponentDialog } from '@/modal/componentDialog'
import type { ViewerImage } from '@/helpers/viewerImage'

const dialogs = {
  findAndReplace: () => import('@/components/FindAndReplaceModal.vue'),
  migrateFromDataview: () => import('@/components/MigrateFromDataviewModal.vue'),
  saveMedia: () => import('@/components/SaveMediaModal.vue'),
  importFiles: () => import('@/components/ImportFilesModal.vue'),
  unusedMedia: () => import('@/components/UnusedMediaModal.vue'),
  shrinkPictures: () => import('@/components/ShrinkPicturesModal.vue'),
  deduplicateMedia: () => import('@/components/DeduplicateMediaModal.vue'),
  migrateFromFirefly: () => import('@/components/MigrateFromFireflyModal.vue'),
  migrateDataviewFields: () => import('@/components/MigrateDataviewFieldsModal.vue'),
  migrateFromToggl: () => import('@/components/MigrateFromTogglModal.vue'),
}

/** Repeated commands still share one open dialog; closing releases all of its local state. */
export async function openUtilityDialog(name: keyof typeof dialogs): Promise<void> {
  try {
    await openComponentDialog(async () => (await dialogs[name]()).default, {}, { key: name }).ready
  } catch (error) {
    new Notice(
      t('screens.common.dialogFailed', {
        error: error instanceof Error ? error.message : String(error),
      })
    )
  }
}

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'svg',
  'heic',
  'heif',
])
let preview: ComponentDialog | null = null

/** The file menu's preview keeps the same folder ordering and selected starting picture. */
export async function previewImage(path: string, listedPaths?: readonly string[]): Promise<void> {
  const { app } = GlobalStore.getInstance()
  if (listedPaths) {
    const images = listedPaths.map(
      (listed): ViewerImage => ({
        url: '',
        alt: listed.slice(listed.lastIndexOf('/') + 1),
        type: 'local',
        path: listed,
        resolveUrl: async () => {
          const prepared = await prepareExternalFile(app, listed)
          const file = app.vault.getFileByPath(prepared)
          if (!file) throw new Error('Picture unavailable')
          return vaultUrl(app, file)
        },
      })
    )
    await openImageViewer(images, path, true)
    return
  }
  try {
    path = await prepareExternalFile(app, path)
  } catch {
    new Notice(t('screens.gallery.unavailable'))
    return
  }
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) return
  const files = file.parent
    ? file.parent.children
        .filter(
          (child): child is TFile =>
            child instanceof TFile && IMAGE_EXTENSIONS.has(child.extension.toLowerCase())
        )
        .sort((a, b) => a.name.localeCompare(b.name))
    : [file]
  const images = files.map((image) => ({
    url: vaultUrl(app, image),
    alt: image.name,
    type: 'local' as const,
    path: image.path,
  }))
  await openImageViewer(images, path)
}

async function openImageViewer(images: ViewerImage[], path: string, stacked = false) {
  const startIndex = images.findIndex((image) => image.path === path)
  if (startIndex < 0) return
  preview?.close()
  const doc = typeof activeDocument === 'undefined' ? document : activeDocument
  const opener = doc.activeElement as HTMLElement | null
  const handle = openComponentDialog(
    async () => (await import('@/components/GalleryViewer.vue')).default,
    {
      images,
      startIndex,
      galleryFilePath: path,
      stacked,
      snapshot: stacked,
    },
    {
      onClosed: () => {
        if (preview === handle) preview = null
        if (stacked && opener?.isConnected) opener.focus({ preventScroll: true })
      },
    }
  )
  preview = handle
  try {
    await handle.ready
  } catch (error) {
    new Notice(
      t('screens.common.previewFailed', {
        error: error instanceof Error ? error.message : String(error),
      })
    )
  }
}
