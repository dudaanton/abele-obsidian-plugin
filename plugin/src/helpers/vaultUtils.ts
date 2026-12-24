import { GlobalStore } from '@/stores/GlobalStore'
import { App, Editor, MarkdownView, TFile, WorkspaceLeaf } from 'obsidian'
import { cleanFileName } from './pathsHelpers'

/** Include files that Obsidian does not index, such as hidden workspace files. */
export async function storedFileExists(app: App, path: string): Promise<boolean> {
  return (await app.vault.adapter.stat(path))?.type === 'file'
}

export async function trashUnindexedFile(app: App, path: string): Promise<void> {
  if (!(await storedFileExists(app, path))) throw new Error(`File not found: ${path}`)
  if (!(await app.vault.adapter.trashSystem(path))) await app.vault.adapter.trashLocal(path)
}

export async function createVaultResource(
  app: App,
  path: string,
  content: string | ArrayBuffer
): Promise<void> {
  if (typeof content === 'string') await app.vault.create(path, content)
  else await app.vault.createBinary(path, content)
}

export async function removeVaultDirectory(app: App, path: string): Promise<void> {
  await app.vault.adapter.rmdir(path, true)
}

export const getFileByPathOrName = (pathOrName: string): TFile | null => {
  const app = GlobalStore.getInstance().app
  let file = app.vault.getFileByPath(pathOrName)

  if (!file) {
    file = app.metadataCache.getFirstLinkpathDest(pathOrName, '')

    if (!file) {
      console.warn(`File not found by path or name: ${pathOrName}`)
      return null
    }
  }

  return file
}

/**
 * Checks if a file exists in the vault
 * @param app Obsidian App instance
 * @param path Path to the file
 * @returns Boolean indicating if the file exists
 */
export function fileExists(path: string): boolean {
  const { app } = GlobalStore.getInstance()

  const file = app.vault.getAbstractFileByPath(path)
  return file instanceof TFile
}

/**
 * Gets a file from the vault by path
 * @param app Obsidian App instance
 * @param path Path to the file
 * @returns TFile or null if not found
 */
export function getFileByPath(path: string): TFile | null {
  const { app } = GlobalStore.getInstance()

  const file = app.vault.getAbstractFileByPath(path)
  return file instanceof TFile ? file : null
}

/**
 * Whether this very note is still in the vault. Asked of the file, not of its path: another note
 * may have been made under the name since, and a renamed one keeps its file.
 */
export const isStillInVault = (file: TFile | null): file is TFile =>
  !!file && getFileByPath(file.path) === file

/**
 * Whether the name a note is about to be given is already held by the same note.
 *
 * A note is renamed after its text on the device where the text changed, and both the new text
 * and the new name reach the others. When the text comes first, the note is due to be renamed
 * here too, and by then its new file may have arrived while the old one still waits to be
 * removed. Taking the next free name then, "Name (1)", would make a second note of the first:
 * the removal is for the old name and never touches it.
 */
export async function renamedElsewhere(app: App, file: TFile, wanted: string): Promise<boolean> {
  const slash = wanted.lastIndexOf('/') + 1
  const path = wanted.slice(0, slash) + cleanFileName(wanted.slice(slash))
  const other = app.vault.getAbstractFileByPath(path)
  if (!(other instanceof TFile) || other.path === file.path) return false
  const [there, here] = await Promise.all([app.vault.read(other), app.vault.read(file)])
  if (there !== here) return false
  console.debug('[Abele] the note already arrived under its new name; not renaming', file.path)
  return true
}

/** Read the persisted source used by model context; absent files have no source text. */
export async function readCachedFileContent(path: string): Promise<string | null> {
  const { app } = GlobalStore.getInstance()
  const file = app.vault.getFileByPath(path)
  return file ? app.vault.cachedRead(file) : null
}

export const readFileContent = async (file: TFile | string): Promise<string> => {
  if (typeof file === 'string') {
    const resolved = GlobalStore.getInstance().app.vault.getFileByPath(file)
    // `getFileByPath` reports a folder or a missing path as absent, where the old cast let
    // both through to fail later on a property access.
    if (!resolved) throw new Error(`File not found: ${file}`)
    file = resolved
  }

  const activeLeaf = GlobalStore.getInstance()
    .app.workspace.getLeavesOfType('markdown')
    .find((leaf: WorkspaceLeaf) => (leaf.view as MarkdownView).file?.path === file.path)

  const view = activeLeaf?.view as MarkdownView

  if (activeLeaf && view.editor) {
    // There is an open editor — read from it
    return view.editor.getValue()
  } else {
    // No editor — read from disk
    return GlobalStore.getInstance().app.vault.read(file)
  }
}

export function getEditorForFile(fileOrPath: TFile | string): Editor | null {
  const { app } = GlobalStore.getInstance()

  let file: TFile | null
  if (typeof fileOrPath === 'string') {
    file = getFileByPath(fileOrPath)
    if (!file) {
      console.warn(`File not found: ${fileOrPath}`)
      return null
    }
  } else {
    file = fileOrPath
  }

  const leaf = app.workspace
    .getLeavesOfType('markdown')
    .find((leaf) => (leaf.view as MarkdownView).file?.path === file.path)

  return (leaf?.view as MarkdownView)?.editor || null
}

export async function openFile(pathOrName: string): Promise<void> {
  const { app } = GlobalStore.getInstance()
  const file = getFileByPathOrName(pathOrName)

  const leaf = app.workspace.getActiveViewOfType(MarkdownView)?.leaf
  if (leaf) {
    await leaf.openFile(file)
  } else {
    app.workspace.openLinkText(pathOrName, '', false)
  }

  // await app.workspace.getLeaf(true).openFile(file)
}

/**
 * A safe file name length limit for most filesystems (e.g., NTFS, ext4, APFS).
 * The full path limit is different, but this constant is for the name component only.
 */
const MAX_FILENAME_LENGTH = 250 // Using 250 for a safer margin.

/**
 * Finds an available and valid path for a new file.
 * If the path is taken, it appends a numeric suffix " (n)".
 * It also cleans the filename of invalid characters and truncates it if it's too long.
 * @param originalPath The desired original path (e.g., "Notes/My File: Special Edition.md").
 * @param suitablePath An optional path that is known to be suitable (e.g., from a previous check).
 * @returns A promise that resolves to an available and valid path string.
 */
export async function getAvailablePath(
  originalPath: string,
  suitablePath?: string,
  suffixStyle: 'parenthesized' | 'space' = 'parenthesized'
): Promise<string> {
  const { vault } = GlobalStore.getInstance().app

  // 1. Separate path into directory and filename.
  const parentDir = originalPath.includes('/')
    ? originalPath.substring(0, originalPath.lastIndexOf('/'))
    : ''
  const originalFileName = originalPath.substring(parentDir.length > 0 ? parentDir.length + 1 : 0)

  // 2. Clean the filename part using the provided helper.
  const cleanedFileName = cleanFileName(originalFileName)
  const initialPath = parentDir ? `${parentDir}/${cleanedFileName}` : cleanedFileName

  const encoder = new TextEncoder()
  const filenameFits = encoder.encode(cleanedFileName).length <= MAX_FILENAME_LENGTH

  // 3. Immediately check if the cleaned path is available and has a valid length.
  if (
    suitablePath === initialPath ||
    (filenameFits && !(await vault.adapter.exists(initialPath)))
  ) {
    return initialPath
  }

  // A case-insensitive file system (macOS, Windows) reports the suitable file itself as
  // taking a name that differs from its own only in letter case. Unless the vault really
  // holds a different file under exactly that name, the name is the suitable file's.
  if (suitablePath && suitablePath.toLowerCase() === initialPath.toLowerCase() && filenameFits) {
    const holder = vault.getAbstractFileByPath(initialPath)
    if (!holder || holder.path === suitablePath) return initialPath
  }

  // 4. If the path is taken or the name is too long, we need to generate a new one.
  // Parse the cleaned name to separate the base and extension.
  const extensionIndex = cleanedFileName.lastIndexOf('.')
  const hasExtension = extensionIndex > -1 && extensionIndex > cleanedFileName.lastIndexOf('/')

  let baseName = hasExtension ? cleanedFileName.substring(0, extensionIndex) : cleanedFileName

  const extension = hasExtension ? cleanedFileName.substring(extensionIndex) : ''

  // 5. Truncate the baseName to ensure it will fit with a suffix like " (999)".
  // We reserve space for the suffix and potential extension.
  const suffixPlaceholder = suffixStyle === 'space' ? ' 999' : ' (999)'
  const maxBaseNameBytes =
    MAX_FILENAME_LENGTH - encoder.encode(extension + suffixPlaceholder).length
  let bytes = 0
  let end = 0
  for (const character of baseName) {
    bytes += encoder.encode(character).length
    if (bytes > maxBaseNameBytes) break
    end += character.length
  }
  baseName = baseName.slice(0, end).trimEnd()

  // 6. Loop to find the first available path with a numeric suffix.
  let counter = suffixStyle === 'space' ? 2 : 1
  while (true) {
    const suffix = suffixStyle === 'space' ? ` ${counter}` : ` (${counter})`
    const newFileName = `${baseName}${suffix}${extension}`
    const newPath = parentDir ? `${parentDir}/${newFileName}` : newFileName

    // If a suitablePath is provided and matches the newPath, return it immediately
    if (suitablePath && newPath === suitablePath) {
      return newPath
    }

    if (!(await vault.adapter.exists(newPath))) {
      return newPath
    }
    counter++
  }
}

/**
 * Reverse of metadataCache.resolvedLinks — target path -> the source paths linking to it.
 *
 * Shared by every getBacklinksByPath call inside one synchronous burst (e.g. the
 * NoteRelations 'resolved' queue drain, which runs fully synchronously). The link index
 * cannot change mid-tick, so this is safe; it self-clears on the next microtask and results
 * are never reused across ticks.
 *
 * Inverting the whole index at once is what keeps relation gathering linear. Answering each
 * path by scanning resolvedLinks separately — as this used to — costs (paths asked about) x
 * (notes in the vault), and NoteRelations asks about every node of a group tree in a single
 * burst: on a 43k-file vault one group note took seconds, all of it blocking the UI.
 *
 * Note: metadataCache.getBacklinksForFile is intentionally NOT used here — it computes
 * the full backlink dict on demand (heavier than this) and froze the app when
 * isRelatedPath recursed over pages with many cross-links.
 */
let backlinkIndex: Map<string, string[]> | null = null

function getBacklinkIndex(app: App): Map<string, string[]> {
  if (backlinkIndex) return backlinkIndex

  const index = new Map<string, string[]>()
  const allLinks = app.metadataCache.resolvedLinks

  // allLinks structure: { [sourcePath]: { [targetPath]: linkCount } }
  for (const sourcePath in allLinks) {
    const targets = allLinks[sourcePath]
    for (const targetPath in targets) {
      // A zero count means the link was resolved away; the previous per-path scan skipped
      // those with a truthy test, so keep doing that.
      if (!targets[targetPath]) continue

      const sources = index.get(targetPath)
      if (sources) sources.push(sourcePath)
      else index.set(targetPath, [sourcePath])
    }
  }

  backlinkIndex = index
  queueMicrotask(() => {
    backlinkIndex = null
  })

  return index
}

export function getBacklinksByPath(path: string): string[] {
  const { app } = GlobalStore.getInstance()

  app.metadataCache.trigger(path)

  // A fresh array on every call, exactly as before — callers are free to mutate it.
  return (getBacklinkIndex(app).get(path) ?? []).slice()
}

export function getOutgoingLinksByPath(path: string): string[] {
  const { app } = GlobalStore.getInstance()

  app.metadataCache.trigger(path)

  const file = app.vault.getFileByPath(path)
  if (!file) return []

  const outgoingLinks = []
  const links = app.metadataCache.getFileCache(file)?.links || []
  const frontmatterLinks = app.metadataCache.getFileCache(file)?.frontmatterLinks || []

  for (const link of [...links, ...frontmatterLinks]) {
    const linkFile = app.metadataCache.getFirstLinkpathDest(link.link, path)
    if (linkFile) {
      outgoingLinks.push(linkFile.path)
    }
  }

  return outgoingLinks
}
