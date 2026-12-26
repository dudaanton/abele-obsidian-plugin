import { chatImageLink } from './chatImageLink'
import { requireSmallChat } from '@/ai/chatReadPolicy'
import { TFile } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import type { UserContentPart } from './client'
import { isImagePath, VAULT_IMAGE_PREFIX } from './tools/ReadImageTool'
import { chatForAgent, isChatLog } from './chatText'
import { contentHash } from './readGuard'
import { createImportedBinary } from '@/media/importImageFile'
import { ensureAttachmentFolder } from '@/media/attachmentFolder'
import { isHeicImport } from '@/media/imageImport'
import { parseCanvasFile } from '@/canvas/fileData'
import { canvasOutline } from '@/canvas/core/read'

const MAX_TEXT_FILE_SIZE = 100 * 1024 // 100 KB

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif']
const TEXT_EXTENSIONS = [
  'md',
  'txt',
  'json',
  'canvas',
  'csv',
  'xml',
  'yaml',
  'yml',
  'toml',
  'js',
  'ts',
  'jsx',
  'tsx',
  'css',
  'scss',
  'html',
  'htm',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'c',
  'cpp',
  'h',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'bat',
  'sql',
  'graphql',
  'proto',
  'env',
  'ini',
  'conf',
  'cfg',
  'properties',
  'log',
  'diff',
  'patch',
]
const ALLOWED_EXTENSIONS = [...IMAGE_EXTENSIONS, ...TEXT_EXTENSIONS]

export function isAllowedAttachment(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() || ''
  return ALLOWED_EXTENSIONS.includes(ext)
}

export const ALLOWED_ACCEPT = ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',')

/** What an attachment showed the agent of a text file: all of it, or the lines before the cut. */
export interface AttachmentSeen {
  path: string
  hash: string
  lines?: [number, number]
}

/**
 * Resolve attachment vault paths into UserContentPart[] for the API.
 * Images → image_url with vault: reference (resolved to base64 at send time).
 * Text files → inline text content, each reported to `onSeen` — the agent has read it.
 * Another chat → only what was said in it, never the file: see `chatForAgent`.
 */
export async function resolveAttachmentsForApi(
  paths: string[],
  onSeen?: (seen: AttachmentSeen) => void
): Promise<UserContentPart[]> {
  const { app } = GlobalStore.getInstance()
  const parts: UserContentPart[] = []

  for (const path of paths) {
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) {
      parts.push({ type: 'text', text: `[Attachment unavailable: ${path}]` })
      continue
    }

    if (isHeicImport(path)) {
      // Native conversion was unavailable: a binary file, not text or model image input.
      parts.push({ type: 'text', text: `[File attachment: ${path} (HEIC/HEIF; not converted)]` })
    } else if (isImagePath(path)) {
      const link = chatImageLink(file)
      const reference = link === `[[${path}]]` ? '' : ` (${link})`
      parts.push({ type: 'text', text: `[Image: ${path}${reference}]` })
      parts.push({ type: 'image_url', image_url: { url: `${VAULT_IMAGE_PREFIX}${path}` } })
    } else if (isChatLog(path)) {
      // Checked before the text branch below, which would hand over the raw log — and the log
      // is every note the other chat's agent read and every result its tools returned.
      try {
        requireSmallChat(file)
        parts.push({ type: 'text', text: chatForAgent(await app.vault.read(file), file.basename) })
      } catch {
        parts.push({ type: 'text', text: `[Cannot read: ${path}]` })
      }
    } else {
      try {
        const whole = await app.vault.read(file)
        if (isChatLog(file.path, whole)) {
          parts.push({ type: 'text', text: chatForAgent(whole, file.basename) })
          continue
        }
        let content =
          file.extension === 'canvas'
            ? JSON.stringify(canvasOutline(parseCanvasFile(whole), { detail: 'full' }), null, 2)
            : whole
        let lines: [number, number] | undefined
        if ((file.extension === 'canvas' ? content.length : file.stat.size) > MAX_TEXT_FILE_SIZE) {
          content = content.slice(0, MAX_TEXT_FILE_SIZE)
          if (file.extension !== 'canvas') lines = [1, content.split('\n').length]
          content += '\n\n[... truncated]'
        }
        parts.push({ type: 'text', text: `--- ${file.name} ---\n${content}` })
        // A derived outline is not a read of the source bytes for guarded text writes.
        if (file.extension !== 'canvas')
          onSeen?.({ path: file.path, hash: contentHash(whole), ...(lines ? { lines } : {}) })
      } catch {
        parts.push({ type: 'text', text: `[Cannot read: ${path}]` })
      }
    }
  }

  return parts
}

/**
 * Import an external file (from system file picker) into the vault attachment folder.
 */
export async function importExternalFile(file: File): Promise<TFile> {
  const { app } = GlobalStore.getInstance()

  const folder = await ensureAttachmentFolder(app)

  const basePath = folder ? `${folder}/${file.name}` : file.name
  return createImportedBinary(app, basePath, file, undefined, true)
}

/**
 * Import an image from the clipboard into the vault attachment folder.
 * Returns the vault path of the created file, or null if no image found.
 */
export async function importClipboardImage(): Promise<string | null> {
  const items = await navigator.clipboard.read()

  for (const item of items) {
    const imageType = item.types.find((t) => t.startsWith('image/'))
    if (!imageType) continue

    const blob = await item.getType(imageType)
    const ext = imageType.split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg')
    const file = new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imageType })
    const created = await importExternalFile(file)
    return created.path
  }

  return null
}

export function getAttachmentIcon(path: string): string {
  if (isImagePath(path)) return 'image'
  if (isChatLog(path)) return 'messages-square'
  const ext = path.split('.').pop()?.toLowerCase() || ''
  if (['md', 'txt', 'json', 'csv', 'xml', 'yaml', 'yml', 'toml'].includes(ext)) {
    return 'file-text'
  }
  return 'file'
}

/** What an attachment is called on its chip. A chat by its title, which is its file's name. */
export function fileName(path: string): string {
  const name = path.split('/').pop() || path
  return isChatLog(name) ? name.slice(0, -'.abchat'.length) : name
}
