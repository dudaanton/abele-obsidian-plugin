import { logicalPathExists } from '@/sync/external/destination'
import { prepareExternalFile } from '@/sync/external/fileAccess'
import { TFile, type App } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { logToolException } from '../client/toolException'
import type { ScopeResolver } from '../ScopeResolver'
import { nanoid } from 'nanoid'
import { arrayBufferToBase64, getMime } from '@/ai/imagePrep'
import { createImportedBinary } from '@/media/importImageFile'
import { ensureAttachmentFolder } from '@/media/attachmentFolder'

/**
 * Get the vault's configured attachment folder path, ensuring it exists.
 */
export async function getAttachmentFolder(
  signal?: AbortSignal,
  app = GlobalStore.getInstance().app
): Promise<string> {
  return ensureAttachmentFolder(app, undefined, signal)
}

/**
 * Save a base64 data URL image to the vault attachments folder.
 * Returns the vault path of the saved file.
 */
export async function saveImageToVault(
  dataUrl: string,
  nameHint?: string,
  signal?: AbortSignal,
  app: App = GlobalStore.getInstance().app,
  scope?: ScopeResolver
): Promise<string> {
  const folder = await getAttachmentFolder(signal, app)

  // Parse data URL: data:image/png;base64,iVBOR...
  const match = dataUrl.match(/^data:image\/(\w+);base64,(.+)$/)
  if (!match) throw new Error('Invalid image data URL')

  const ext = match[1] === 'jpeg' ? 'jpg' : match[1]
  const base64 = match[2]

  // Convert base64 to ArrayBuffer
  const raw = atob(base64)
  const buffer = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    buffer[i] = raw.charCodeAt(i)
  }

  const baseName = nameHint || `image-${nanoid(8)}`
  const basePath = folder ? `${folder}/${baseName}.${ext}` : `${baseName}.${ext}`

  // Avoid name collisions
  let targetPath = basePath
  let counter = 1
  while (logicalPathExists(app, targetPath)) {
    targetPath = folder
      ? `${folder}/${baseName} ${counter}.${ext}`
      : `${baseName} ${counter}.${ext}`
    counter++
  }

  const saved = await createImportedBinary(
    app,
    targetPath,
    new Blob([buffer], { type: `image/${match[1]}` }),
    signal
  )
  if (scope) includeSavedImage(scope, saved)
  return saved.path
}

/**
 * Read a vault image file as a base64 data URL.
 */
export async function readImageAsDataUrl(path: string): Promise<string> {
  const { app } = GlobalStore.getInstance()
  await prepareExternalFile(app, path)
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`)

  const binary = await app.vault.readBinary(file)
  const mime = getMime(file.extension)
  return `data:${mime};base64,${arrayBufferToBase64(binary)}`
}

/** The file is already durable. A scope update failure must not invite another generation. */
function includeSavedImage(scope: ScopeResolver, file: TFile): void {
  try {
    scope.grantCreatedFile(file)
  } catch (error) {
    logToolException(error)
  }
}
