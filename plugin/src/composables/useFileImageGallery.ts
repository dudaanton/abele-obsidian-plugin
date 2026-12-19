import { onBeforeUnmount, ref, watch } from 'vue'
import type { ViewerImage } from '@/helpers/viewerImage'
import type { RepositorySource } from '@/repository/source'
import type { PathTarget } from '@/node/NodePathModel'
import { NodePathService } from '@/node/NodePathService'
import { isNodeImagePath } from '@/node/nodeImagePreview'

/** A file preview supplies its own pixels; siblings remain lazy and bound to its source. */
export function useFileImageGallery(
  props: {
    path: string
    repository?: RepositorySource
    revision?: string
    codeTarget?: PathTarget
  },
  url: () => string
) {
  const viewerOpen = ref(false),
    viewerImages = ref<ViewerImage[]>([]),
    viewerStartIndex = ref(0)
  let generation = 0
  watch(
    () => [props.path, props.repository, props.revision, props.codeTarget],
    () => {
      ++generation
      viewerOpen.value = false
    }
  )
  onBeforeUnmount(() => {
    ++generation
  })
  async function openImage() {
    if (!url()) return
    const own = ++generation,
      path = props.path,
      preview = url()
    const source = props.repository,
      revision = props.revision ?? 'WORKTREE',
      target = props.codeTarget
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
    let images: ViewerImage[] = []
    try {
      if (source?.image) {
        const read = source.image.bind(source)
        const page = await source.folder(revision, folder)
        images = page.entries
          .filter((entry) => entry.kind === 'file' && isNodeImagePath(entry.path))
          .map((entry) => ({
            url: '',
            path: entry.path,
            alt: entry.name,
            type: 'node',
            load: () => read(revision, entry.path),
          }))
      } else if (target) {
        const port = NodePathService.getInstance().model(target.registrationId).port
        if (port.tree) {
          let cursor: string | null | undefined
          do {
            const page = await port.tree(target, folder, cursor ?? undefined)
            for (const entry of page.entries)
              if (entry.kind === 'file' && isNodeImagePath(entry.path))
                images.push({
                  url: '',
                  path: entry.path,
                  alt: entry.name,
                  type: 'node',
                  load: async () => {
                    const file = await port.file(target, entry.path)
                    if (!file.image) throw new Error('Image unavailable')
                    return new Blob([file.image.bytes], { type: file.image.mime })
                  },
                })
            cursor = page.cursor
          } while (cursor && own === generation)
        }
      }
    } catch (error) {
      // The selected file is already readable, even when its folder cannot be listed offline.
      console.debug('[Abele viewer] Image folder unavailable', error)
    }
    if (own !== generation) return
    let index = images.findIndex((image) => image.path === path)
    if (index < 0) {
      index = images.length
      images.push({ url: preview, path, alt: path.split('/').pop() || path, type: 'node' })
    } else images[index] = { ...images[index], url: preview, load: undefined }
    viewerImages.value = images
    viewerStartIndex.value = index
    viewerOpen.value = true
  }
  return { viewerOpen, viewerImages, viewerStartIndex, openImage }
}
