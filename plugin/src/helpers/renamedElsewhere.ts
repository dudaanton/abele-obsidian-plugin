import { TFile, type App } from 'obsidian'
import { cleanFileName } from './pathsHelpers'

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
