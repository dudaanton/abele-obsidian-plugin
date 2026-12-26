import { addChatImageLinkActions, chatImageLink } from '@/ai/chatImageLink'
import { t } from '@/i18n'
import { computed, ref } from 'vue'
import { Menu, Notice, TFile } from 'obsidian'
import type { ChatMessage } from '@/ai/types'
import { toolImage } from '@/ai/chatArtifacts'
import { isImagePath } from '@/ai/tools/ReadImageTool'
import { normalizeMapBlock, type MapConfig } from '@/helpers/mapConfig'
import { toolSummary as toolSummaryOf } from '@/ai/toolLine'
import { toolFilePaths } from '@/ai/toolFiles'
import { GlobalStore } from '@/stores/GlobalStore'
import { openVaultFile } from '@/ai/openChat'
import { ChatService } from '@/ai/ChatService'
import { openImageInk } from '@/drawing/files'
import { DRAWABLE_PICTURES } from '@/drawing/viewType'
import { vaultUrl } from '@/helpers/vaultUrl'
import type { ViewerImage } from '@/helpers/viewerImage'
import { tapActivation } from '@/helpers/tapActivation'
import { useChatImageGallery } from './useChatImageGallery'

interface ChatMessageMediaProps {
  message: ChatMessage
  resourceOpener?: (path: string) => void
}

export function useChatMessageMedia(props: ChatMessageMediaProps, insertLink?: (link: string) => void) {
  /**
   * The map a map tool drew, ready to render — or nothing, for every other tool.
   *
   * A chat is not as tall as a note, so the map is shorter here. It remains interactive: the
   * answer is often where a person first wants to zoom in or press a nearby building or place.
   */
  const mapConfig = computed<MapConfig | null>(() => {
    const block = props.message.toolMap
    if (!block) return null

    const parsed = normalizeMapBlock({ height: 220, interactive: true, ...block })
    return 'error' in parsed ? null : parsed
  })

  const toolSummary = computed(() => toolSummaryOf(props.message))

  /** Path to open when clicking the tool summary (result path for mv/cp, otherwise path param) */
  const toolFilePath = computed(() => toolFilePaths(props.message)[0] ?? '')

  const imagePath = computed(() =>
    props.resourceOpener ? '' : (toolImage(props.message)?.path ?? '')
  )

  const viewerOpen = ref(false)
  const contentPicture = ref<ViewerImage | null>(null)
  const { viewerImages, viewerStartIndex, selectImage } = useChatImageGallery()

  /** Replies may send an image by embed, not just by a tool's result or attachment. */
  function previewContentImage(event: MouseEvent) {
    const target = event.target as HTMLElement
    if (target.tagName !== 'IMG' || !target.closest('.abele-markdown')) return
    if (props.resourceOpener) {
      props.resourceOpener((target as HTMLImageElement).src)
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const { app } = GlobalStore.getInstance()
    const link = target.closest('.internal-embed')?.getAttribute('src')
    const file = link ? app.metadataCache.getFirstLinkpathDest(link, '') : null
    const url = (target as HTMLImageElement).src
    if (file instanceof TFile && isImagePath(file.path)) {
      contentPicture.value = {
        url: vaultUrl(app, file),
        alt: file.name,
        type: 'local',
        path: file.path,
      }
    } else if (/^https?:\/\//i.test(url)) {
      contentPicture.value = {
        url,
        alt: target.getAttribute('alt') || '',
        type: 'remote',
        path: url,
      }
    } else return
    selectImage(contentPicture.value)
    event.preventDefault()
    event.stopPropagation()
  }

  const openImagePreview = () => {
    if (imageUrl.value && imagePath.value) {
      selectImage({
        url: imageUrl.value,
        alt: imagePath.value.split('/').pop() || '',
        type: 'local',
        path: imagePath.value,
      })
      viewerOpen.value = true
    }
  }

  /** A picture of the chat that can be drawn on: a vault picture, not a drawing's SVG. */
  const drawable = (path: string) =>
    DRAWABLE_PICTURES.includes(path.slice(path.lastIndexOf('.') + 1).toLowerCase())

  /** Opens the picture to draw on; sending it back comes to this chat. */
  const drawOn = (path: string): void =>
    void openImageInk(
      GlobalStore.getInstance().app,
      path,
      ChatService.getInstance().activeTabId.value ?? ''
    )

  const onAttachmentContextMenu = (e: MouseEvent, path: string) => {
    attachmentTap.cancel()
    if (!isImagePath(path) || props.resourceOpener) return
    const menu = new Menu()
    addPictureActions(menu, path)
    menu.showAtPosition({ x: e.clientX, y: e.clientY })
  }

  function addPictureActions(menu: Menu, path: string) {
    const file = GlobalStore.getInstance().app.vault.getAbstractFileByPath(path)
    if (file instanceof TFile) addChatImageLinkActions(menu, chatImageLink(file), insertLink)
    if (drawable(path)) {
      menu.addItem((item) =>
        item.setTitle(t('screens.chatAttach.draw')).setIcon('pen-line').onClick(() => drawOn(path))
      )
    }
  }

  function onContentImageMenu(event: MouseEvent): boolean {
    const target = event.target as HTMLElement
    if (target.tagName !== 'IMG' || props.resourceOpener) return false
    const link = target.closest('.internal-embed')?.getAttribute('src')
    const file = link
      ? GlobalStore.getInstance().app.metadataCache.getFirstLinkpathDest(link, '')
      : null
    if (file instanceof TFile && isImagePath(file.path)) {
      event.preventDefault()
      onAttachmentContextMenu(event, file.path)
      return true
    }
    const url = (target as HTMLImageElement).src
    if (!/^https?:\/\//i.test(url)) return false
    event.preventDefault()
    const menu = new Menu()
    const linkUrl = url.replaceAll('<', '%3C').replaceAll('>', '%3E')
    addChatImageLinkActions(menu, `<${linkUrl}>`, insertLink)
    menu.showAtPosition({ x: event.clientX, y: event.clientY })
    return true
  }

  const onImageContextMenu = (e: MouseEvent) => {
    const menu = new Menu()
    if (imagePath.value) addPictureActions(menu, imagePath.value)
    menu.addItem((item) => {
      item
        .setTitle(t('screens.chatAttach.preview'))
        .setIcon('eye')
        .onClick(() => openImagePreview())
    })
    menu.addItem((item) => {
      item
        .setTitle(t('screens.chatAttach.openFile'))
        .setIcon('file')
        .onClick(() => {
          if (imagePath.value) void openVaultFile(imagePath.value)
        })
    })
    menu.addItem((item) => {
      item
        .setTitle(t('screens.chatAttach.copyPath'))
        .setIcon('link')
        .onClick(() => {
          if (imagePath.value) {
            navigator.clipboard.writeText(imagePath.value)
            new Notice(t('screens.chatAttach.pathCopied'))
          }
        })
    })
    menu.showAtPosition({ x: e.clientX, y: e.clientY })
  }

  const imageUrl = computed(() => {
    const path = imagePath.value
    if (!path) return ''
    const { app } = GlobalStore.getInstance()
    const file = app.vault.getAbstractFileByPath(path)
    return file instanceof TFile ? vaultUrl(app, file) : ''
  })

  // A chat attached here goes to the sidebar; opened in the editor it would close the note.
  const openAttachment = (path: string): void => {
    if (props.resourceOpener) props.resourceOpener(path)
    else void openVaultFile(path)
  }

  const attachmentTap = tapActivation<string>((_event, path) => openAttachment(path))
  const onAttachmentTouchStart = attachmentTap.touchstart
  const onAttachmentTouchMove = attachmentTap.touchmove
  const onAttachmentTouchEnd = attachmentTap.touchend
  const cancelAttachmentTouch = attachmentTap.cancel
  const onAttachmentClick = attachmentTap.click

  return {
    mapConfig,
    toolSummary,
    toolFilePath,
    imagePath,
    imageUrl,
    viewerOpen,
    viewerImages,
    viewerStartIndex,
    contentPicture,
    previewContentImage,
    onContentImageMenu,
    openImagePreview,
    onAttachmentContextMenu,
    onImageContextMenu,
    openAttachment,
    onAttachmentClick,
    onAttachmentTouchStart,
    onAttachmentTouchMove,
    onAttachmentTouchEnd,
    cancelAttachmentTouch,
  }
}
