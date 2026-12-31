import { ref, type Ref } from 'vue'
import { Notice } from 'obsidian'
import type { Gallery } from '@/entities/Gallery'
import { GlobalStore } from '@/stores/GlobalStore'
import {
  createImportedBinary,
  externalImageSize,
  imageFileForImport,
} from '@/media/importImageFile'
import { ensureAttachmentFolder } from '@/media/attachmentFolder'
import { prepareExternalFile } from '@/sync/external/fileAccess'
import { vaultDisk } from '@/sync/vaultPathLinks'
import { isMediaPath } from '@/helpers/galleryUtils'
import { t } from '@/i18n'

export function useGalleryImports(
  props: { gallery: Gallery },
  fileInputRef: Ref<HTMLInputElement | null>
) {
  const draggingFiles = ref(false)
  let dragDepth = 0

  /** Whether the note took them; when it did not, says where the files are. */
  function addToNote(paths: string[]): boolean {
    if (props.gallery.addImages(paths)) return true
    new Notice(t('streamB.galleryNotAdded', { paths: paths.join(', ') }))
    return false
  }

  const busy = ref(false)
  const progress = ref<{ current: number; total: number } | null>(null)

  async function importBatch<T>(
    items: T[],
    name: (item: T) => string,
    save: (item: T) => Promise<string | { reason: string }>,
    showProgress = items.length > 1
  ) {
    if (busy.value || props.gallery.readonly || !items.length) return
    busy.value = true
    try {
      const paths: string[] = []
      for (const [index, item] of items.entries()) {
        if (showProgress) progress.value = { current: index + 1, total: items.length }
        let result: string | { reason: string }
        try {
          result = await save(item)
        } catch (error) {
          result = { reason: error instanceof Error ? error.message : String(error) }
        }
        if (typeof result === 'string') {
          paths.push(result)
        } else {
          new Notice(
            t('screens.chatAttach.importFailed', { name: name(item), reason: result.reason })
          )
        }
      }
      if (paths.length && addToNote(paths)) {
        new Notice(t('screens.gallery.added', { count: paths.length }))
      }
    } finally {
      progress.value = null
      busy.value = false
    }
  }

  async function addFromVault(paths: string[]) {
    const { app } = GlobalStore.getInstance()
    await importBatch(
      paths,
      (path) => path,
      async (path) => {
        const original = await prepareExternalFile(app, path)
        const local = app.vault.getFileByPath(original)
        if (!local) return { reason: t('screens.gallery.fileUnavailable') }
        return (await imageFileForImport(app, local)).path
      }
    )
  }

  function addFromDisk() {
    if (!busy.value && !props.gallery.readonly) fileInputRef.value?.click()
  }

  async function addFromClipboard() {
    if (busy.value || props.gallery.readonly) return
    busy.value = true
    try {
      const items = await navigator.clipboard.read()
      const { app } = GlobalStore.getInstance()
      const attachmentFolder = await ensureAttachmentFolder(app, props.gallery.filePath)

      const paths: string[] = []
      let failed = false
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith('image/'))
        if (!imageType) continue

        const ext = imageType.split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg')
        const timestamp = Date.now()
        const baseName = `clipboard-${timestamp}`
        const basePath = attachmentFolder
          ? `${attachmentFolder}/${baseName}.${ext}`
          : `${baseName}.${ext}`

        try {
          const blob = await item.getType(imageType)
          let finalPath = basePath
          let counter = 1
          while (
            externalImageSize() === undefined &&
            (await vaultDisk(app.vault).exists(finalPath))
          ) {
            finalPath = attachmentFolder
              ? `${attachmentFolder}/${baseName} ${counter}.${ext}`
              : `${baseName} ${counter}.${ext}`
            counter++
          }

          const created = await createImportedBinary(app, finalPath, blob, undefined, true)
          paths.push(created.path)
        } catch (error) {
          failed = true
          new Notice(
            t('screens.chatAttach.importFailed', {
              name: `${baseName}.${ext}`,
              reason: error instanceof Error ? error.message : String(error),
            })
          )
        }
      }

      if (paths.length > 0) {
        if (addToNote(paths)) new Notice(t('screens.gallery.pasted', { count: paths.length }))
      } else if (!failed) {
        new Notice(t('screens.gallery.clipboardEmpty'))
      }
    } catch {
      new Notice(t('screens.gallery.clipboardFailed'))
    } finally {
      busy.value = false
    }
  }

  function carriesSystemFiles(event: DragEvent): boolean {
    const transfer = event.dataTransfer
    return !!transfer && (Array.from(transfer.types).includes('Files') || transfer.files.length > 0)
  }

  function onDragEnter(event: DragEvent) {
    if (props.gallery.readonly || !carriesSystemFiles(event)) return
    event.preventDefault()
    event.stopPropagation()
    dragDepth++
    draggingFiles.value = true
  }

  function onDragOver(event: DragEvent) {
    if (props.gallery.readonly || !carriesSystemFiles(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }

  function onDragLeave(event: DragEvent) {
    if (props.gallery.readonly || !draggingFiles.value) return
    event.preventDefault()
    event.stopPropagation()
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) draggingFiles.value = false
  }

  async function onDrop(event: DragEvent) {
    if (props.gallery.readonly || !carriesSystemFiles(event)) return
    event.preventDefault()
    event.stopPropagation()
    dragDepth = 0
    draggingFiles.value = false
    await addExternalFiles(Array.from(event.dataTransfer?.files ?? []))
  }

  async function onFilesSelected(e: Event) {
    const input = e.target as HTMLInputElement
    const files = Array.from(input.files ?? [])
    input.value = ''
    await addExternalFiles(files)
  }

  async function addExternalFiles(files: File[]) {
    if (!files.length || busy.value || props.gallery.readonly) return
    const { app } = GlobalStore.getInstance()
    let folder: Promise<string> | undefined
    await importBatch(
      files,
      (file) => file.name,
      async (file) => {
        if (!isMediaPath(file.name)) return { reason: t('screens.gallery.onlyMedia') }
        const attachmentFolder = await (folder ??= ensureAttachmentFolder(
          app,
          props.gallery.filePath
        ))
        const basePath = attachmentFolder ? `${attachmentFolder}/${file.name}` : file.name
        let finalPath = basePath
        let counter = 1
        while (
          externalImageSize() === undefined &&
          (await vaultDisk(app.vault).exists(finalPath))
        ) {
          const dot = file.name.lastIndexOf('.')
          const base = dot > 0 ? file.name.slice(0, dot) : file.name
          const ext = dot > 0 ? file.name.slice(dot) : ''
          finalPath = attachmentFolder
            ? `${attachmentFolder}/${base} ${counter}${ext}`
            : `${base} ${counter}${ext}`
          counter++
        }
        const created = await createImportedBinary(app, finalPath, file, undefined, true)
        return created.path
      },
      files.length > 1 || files.some((file) => file.size >= 5 * 1024 * 1024)
    )
  }

  return {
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
  }
}
