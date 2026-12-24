import { assertExternalDestinationAvailable } from '@/sync/external/destination'
import { TFile } from 'obsidian'
import { dumpCalendarYaml as dump, loadCalendarYaml as load } from '@/helpers/yamlDates'
import { GlobalStore } from '@/stores/GlobalStore'
import { UserTemplate } from './UserTemplate'
import { parseTemplateVariables, applyTemplateVariables, TemplateVariable } from './TemplateParser'
import { getAvailablePath, getEditorForFile } from '@/helpers/vaultUtils'
import { getFolderFromPath } from '@/helpers/pathsHelpers'
import { ensureVaultFolder } from '@/helpers/vaultFolders'
import { prepareTemplate, type TemplateExecutionSettings } from './TemplateTrust'

/** Whether YAML reads the bare value as what was entered: its text, or a number, date or flag. */
function readsAsEntered(value: string): boolean {
  let read: unknown
  try {
    read = (load(`value: ${value}`) as { value?: unknown }).value
  } catch {
    return false
  }
  // A template can quote a value itself, or give a list or a link in brackets.
  if (typeof read === 'string') return read === value || /^(["'])[\s\S]*\1$/.test(value)
  if (value.startsWith('[')) return true
  if (read === null || read === undefined) return /^(~|null)?$/i.test(value)
  // `007` or a long id is read as another number.
  if (typeof read === 'number') return String(read) === value
  return typeof read !== 'object' || read instanceof Date
}

/** The value as it goes into the properties: quoted when YAML would read something else. */
function escapeFrontmatterValue(value: string): string {
  // Multi-line YAML list from formatListValue — already formatted
  if (value.includes('\n  - ')) return value
  const colon = value.includes(':') && !value.startsWith('[')
  // A JSON string is a double-quoted YAML scalar, line breaks included.
  if (colon || value.trim() !== value || !readsAsEntered(value)) return JSON.stringify(value)
  return value
}

/**
 * Grouped templates by templateDir for hierarchical display
 */
export interface TemplateGroup {
  name: string
  path: string
  templates: UserTemplate[]
  children: TemplateGroup[]
}

/**
 * Service for discovering and applying user templates
 */
export class TemplateService {
  private static instance: TemplateService

  public static getInstance(): TemplateService {
    if (!TemplateService.instance) {
      TemplateService.instance = new TemplateService()
    }
    return TemplateService.instance
  }

  /**
   * Discover all templates in the vault
   */
  discoverTemplates(): UserTemplate[] {
    const { app } = GlobalStore.getInstance()
    const templates: UserTemplate[] = []

    const files = app.vault.getMarkdownFiles()
    for (const file of files) {
      const template = UserTemplate.fromFile(file)
      if (template) {
        templates.push(template)
      }
    }

    return this.sortTemplates(templates)
  }

  /**
   * Get templates filtered by template_for type
   */
  getTemplatesByType(templateFor: string): UserTemplate[] {
    return this.discoverTemplates().filter((t) => t.templateFor === templateFor)
  }

  /**
   * Get all non-default templates
   */
  getNonDefaultTemplates(): UserTemplate[] {
    return this.discoverTemplates().filter((t) => !t.isDefault)
  }

  /**
   * Get the default template if exists
   */
  getDefaultTemplate(): UserTemplate | null {
    return this.discoverTemplates().find((t) => t.isDefault) ?? null
  }

  /**
   * Sort templates: with order first (ascending), then without order
   */
  private sortTemplates(templates: UserTemplate[]): UserTemplate[] {
    return templates.sort((a, b) => {
      // Both have order - sort by order
      if (a.order !== null && b.order !== null) {
        return a.order - b.order
      }
      // Only a has order - a comes first
      if (a.order !== null) return -1
      // Only b has order - b comes first
      if (b.order !== null) return 1
      // Neither has order - sort by name
      return a.name.localeCompare(b.name)
    })
  }

  /**
   * Build hierarchical structure from templates for UI
   */
  buildTemplateHierarchy(templates: UserTemplate[]): TemplateGroup {
    const root: TemplateGroup = {
      name: '',
      path: '',
      templates: [],
      children: [],
    }

    for (const template of templates) {
      const segments = template.dirSegments

      if (segments.length === 0) {
        root.templates.push(template)
        continue
      }

      let currentGroup = root
      let currentPath = ''

      for (const segment of segments) {
        currentPath = currentPath ? `${currentPath}/${segment}` : segment

        let childGroup = currentGroup.children.find((c) => c.name === segment)
        if (!childGroup) {
          childGroup = {
            name: segment,
            path: currentPath,
            templates: [],
            children: [],
          }
          currentGroup.children.push(childGroup)
        }
        currentGroup = childGroup
      }

      currentGroup.templates.push(template)
    }

    return root
  }

  /**
   * Apply template and create a new note
   */
  async createNoteFromTemplate(
    template: UserTemplate,
    userValues: Map<string, string>,
    signal?: AbortSignal,
    writeApp = GlobalStore.getInstance().app
  ): Promise<TFile> {
    signal?.throwIfAborted()
    // One snapshot and approval for body, properties, paths and callbacks.
    const { body, allowed, settings } = await prepareTemplate(template)

    // Parse and apply variables
    const { variables } = parseTemplateVariables(body)
    let content = await applyTemplateVariables(body, variables, userValues, allowed)

    // Apply target properties (template_prop_* -> frontmatter)
    content = await this.applyTargetProperties(content, settings, variables, userValues, allowed)

    // Determine target path
    const targetPath = await this.resolveTargetPath(settings, userValues, allowed)

    // Create file
    const file = await this.createFileWithPath(targetPath, content, signal, writeApp)

    // Execute callbacks
    if (allowed) await this.executeCallbacks(settings.callbacks, signal)

    return file
  }

  /**
   * Replace current note content with template
   */
  async replaceNoteWithTemplate(
    template: UserTemplate,
    targetFile: TFile,
    userValues: Map<string, string>
  ): Promise<void> {
    const { app } = GlobalStore.getInstance()

    const { body, allowed, settings } = await prepareTemplate(template)
    const { variables } = parseTemplateVariables(body)
    let content = await applyTemplateVariables(body, variables, userValues, allowed)

    // Apply target properties
    content = await this.applyTargetProperties(content, settings, variables, userValues, allowed)

    await app.vault.modify(targetFile, content)
    if (allowed) await this.executeCallbacks(settings.callbacks)
  }

  /**
   * Insert template content at cursor position
   */
  async insertTemplateAtCursor(
    template: UserTemplate,
    userValues: Map<string, string>
  ): Promise<string> {
    const { body, allowed, settings } = await prepareTemplate(template)
    const { variables } = parseTemplateVariables(body)
    const content = await applyTemplateVariables(body, variables, userValues, allowed)

    if (allowed) await this.executeCallbacks(settings.callbacks)

    return content
  }

  /**
   * Apply default template to a newly created file.
   * The create hook requests an atomic empty-note guard; explicit callers may replace content.
   */
  async applyDefaultTemplate(file: TFile, onlyIfEmpty = false): Promise<boolean> {
    console.debug('apply default template for file', file.path)
    const defaultTemplate = this.getDefaultTemplate()
    if (!defaultTemplate) return false

    const { body, allowed, settings } = await prepareTemplate(defaultTemplate)
    const { variables, userVariables } = parseTemplateVariables(body)

    // Automatic application cannot ask for input, including in target-only properties.
    const hasPropertyInput = settings.targetProperties.some(
      (prop) => parseTemplateVariables(prop.value).userVariables.length > 0
    )
    if (userVariables.length > 0 || hasPropertyInput) {
      console.warn('Default template has user variables, skipping auto-application')
      return false
    }

    let content = await applyTemplateVariables(body, variables, new Map(), allowed)

    // Apply target properties
    content = await this.applyTargetProperties(content, settings, variables, new Map(), allowed)

    const { app: vaultApp } = GlobalStore.getInstance()
    if (onlyIfEmpty) {
      let applied = false
      await vaultApp.vault.process(file, (current) => {
        // Recheck both sources at the write boundary, after all async template work.
        if (current.trim() || getEditorForFile(file)?.getValue().trim()) return current
        applied = true
        return content
      })
      if (!applied) return false
    } else {
      await vaultApp.vault.modify(file, content)
    }

    if (allowed) await this.executeCallbacks(settings.callbacks)

    return true
  }

  /**
   * Apply target properties (template_prop_*) to content frontmatter
   * Resolves variables in property values and adds them to frontmatter
   */
  private async applyTargetProperties(
    content: string,
    template: TemplateExecutionSettings,
    variables: TemplateVariable[],
    userValues: Map<string, string>,
    allowed: boolean
  ): Promise<string> {
    if (template.targetProperties.length === 0) {
      return content
    }

    // Resolve variables in each property value
    const resolvedProps: Array<{ name: string; value: string }> = []
    for (const prop of template.targetProperties) {
      // Parse variables from property value itself (may contain variables not in body)
      const { variables: propVariables } = parseTemplateVariables(prop.value)
      const resolvedValue = await applyTemplateVariables(
        prop.value,
        propVariables,
        userValues,
        allowed
      )
      resolvedProps.push({ name: prop.name, value: resolvedValue })
    }

    // Check if content has frontmatter
    const frontmatterRegex = /^---\s*\n([\s\S]*?)\n---/
    const match = content.match(frontmatterRegex)

    if (match) {
      const frontmatterContent = match[1]
      const afterFrontmatter = content.slice(match[0].length)

      const newProps = resolvedProps
        .map((p) => `${p.name}: ${escapeFrontmatterValue(p.value)}`)
        .join('\n')
      const existing = (load(frontmatterContent) || {}) as Record<string, unknown>
      // Preserve the original YAML when appending distinct keys. Overlapping keys need
      // a mapping merge, including quoted keys and multi-line or nested values.
      if (resolvedProps.some((prop) => Object.hasOwn(existing, prop.name))) {
        const overrides = load(newProps) as Record<string, unknown>
        const merged = dump({ ...existing, ...overrides }, { lineWidth: -1 })
        return `---\n${merged}---${afterFrontmatter}`
      }

      return `---\n${frontmatterContent.trimEnd()}\n${newProps}\n---${afterFrontmatter}`
    } else {
      // Create new frontmatter with properties
      const newProps = resolvedProps
        .map((p) => `${p.name}: ${escapeFrontmatterValue(p.value)}`)
        .join('\n')
      return `---\n${newProps}\n---\n${content}`
    }
  }

  /**
   * Resolve target path for new note
   */
  private async resolveTargetPath(
    template: TemplateExecutionSettings,
    userValues: Map<string, string>,
    allowed: boolean
  ): Promise<string> {
    const { app } = GlobalStore.getInstance()

    let folder = ''
    let name = 'Untitled'

    // Resolve target_folder if specified
    if (template.targetFolder) {
      const { variables: folderVars } = parseTemplateVariables(template.targetFolder)
      folder = await applyTemplateVariables(template.targetFolder, folderVars, userValues, allowed)
    } else {
      // Use Obsidian's default location for new files
      const defaultLocation = (app.vault as any).getConfig?.('newFileLocation') || 'root'
      if (defaultLocation === 'current') {
        const activeFile = app.workspace.getActiveFile()
        if (activeFile) {
          folder = activeFile.parent?.path || ''
        }
      } else if (defaultLocation === 'folder') {
        folder = (app.vault as any).getConfig?.('newFileFolderPath') || ''
      }
      // 'root' means empty folder (vault root)
    }

    // Resolve target_name if specified
    if (template.targetName) {
      const { variables: nameVars } = parseTemplateVariables(template.targetName)
      console.debug(
        '[resolveTargetPath] targetName:',
        JSON.stringify(template.targetName),
        'parsedVars:',
        nameVars.map((v) => ({ raw: v.raw, name: v.name, type: v.type })),
        'userValues:',
        Object.fromEntries(userValues)
      )
      name = await applyTemplateVariables(template.targetName, nameVars, userValues, allowed)
      console.debug('[resolveTargetPath] resolved name:', JSON.stringify(name))
    }

    // Build full path
    const basePath = folder ? `${folder}/${name}.md` : `${name}.md`

    // Get available path (handles conflicts)
    return await getAvailablePath(basePath)
  }

  /**
   * Create file with full path, creating directories if needed
   */
  private async createFileWithPath(
    filePath: string,
    content: string,
    signal?: AbortSignal,
    app = GlobalStore.getInstance().app
  ): Promise<TFile> {
    console.debug(content)

    assertExternalDestinationAvailable(app, filePath)
    await ensureVaultFolder(app.vault, getFolderFromPath(filePath), signal)

    signal?.throwIfAborted()
    assertExternalDestinationAvailable(app, filePath)
    return await app.vault.create(filePath, content)
  }

  /**
   * Execute callbacks sequentially
   */
  private async executeCallbacks(callbacks: string[], signal?: AbortSignal): Promise<void> {
    const { app } = GlobalStore.getInstance()

    for (const commandId of callbacks) {
      signal?.throwIfAborted()
      try {
        await (app as any).commands.executeCommandById(commandId)
      } catch (error) {
        console.error(`Failed to execute callback command: ${commandId}`, error)
      }
    }
  }
}
