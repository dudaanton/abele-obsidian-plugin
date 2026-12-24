import { TFile } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { TemplateService } from '@/templates/TemplateService'
import { addGroup, groupLink, groupLinkpath } from '@/properties/groups'
import { getAvailablePath, openFile } from '@/helpers/vaultUtils'

/**
 * Create a new note with the given file as its group
 */
export async function createNoteInGroup(groupFile: TFile): Promise<void> {
  const { app } = GlobalStore.getInstance()

  // Determine folder from the group file
  const folder = groupFile.parent?.path || ''
  const basePath = folder ? `${folder}/Untitled.md` : 'Untitled.md'
  const filePath = await getAvailablePath(basePath)

  // Create empty file
  const file = await app.vault.create(filePath, '')

  // Apply default template
  await TemplateService.getInstance().applyDefaultTemplate(file)

  // Set groups frontmatter
  await app.fileManager.processFrontMatter(file, (frontmatter) => {
    // Beside the groups the template gave it, and by a link that means this very note.
    const link = groupLink(app.metadataCache.fileToLinktext(groupFile, file.path, true))
    const target = (entry: string) => {
      const linkpath = groupLinkpath(entry)
      return app.metadataCache.getFirstLinkpathDest(linkpath, file.path)?.path ?? linkpath
    }
    const groups = addGroup(frontmatter.groups, link, target)
    if (groups) frontmatter.groups = groups
  })

  // Open the new note
  await openFile(file.path)
}
