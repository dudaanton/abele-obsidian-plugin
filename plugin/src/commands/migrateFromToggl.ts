import { t } from '@/i18n'
import { request as requestUrl } from '@/helpers/http'
import { GlobalStore } from '@/stores/GlobalStore'
import { TimeEntryNoteTemplate } from '@/templates/TimeEntryNoteTemplate'
import { getAvailablePath } from '@/helpers/vaultUtils'
import { cleanFileName, extractAliasOrNameFromWikilink } from '@/helpers/pathsHelpers'
import { renderTemplate } from '@/helpers/notesUtils'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DATETIME_FORMAT } from '@/entities/TimeEntry'
import { DATE_FORMAT } from '@/constants/dates'
import dayjs from 'dayjs'

const TOGGL_API = 'https://api.track.toggl.com/api/v9'

interface TogglTimeEntry {
  id: number
  description: string | null
  start: string
  stop: string | null
  duration: number
  project_id: number | null
  workspace_id: number
  tags: string[]
}

interface TogglProject {
  id: number
  name: string
  workspace_id: number
}

export interface TogglMigrationResult {
  entriesCreated: number
  notesCreated: number
  skipped: number
  errors: string[]
}

export interface TogglMigrationProgress {
  stage: string
  percent: number
  result: TogglMigrationResult
}

function authHeader(apiToken: string): string {
  return 'Basic ' + btoa(`${apiToken}:api_token`)
}

async function fetchTogglTimeEntries(
  apiToken: string,
  startDate: dayjs.Dayjs,
  endDate: dayjs.Dayjs
): Promise<TogglTimeEntry[]> {
  const response = await requestUrl({
    url: `${TOGGL_API}/me/time_entries?start_date=${startDate.format('YYYY-MM-DD')}&end_date=${endDate.add(1, 'day').format('YYYY-MM-DD')}`,
    headers: {
      Authorization: authHeader(apiToken),
      'Content-Type': 'application/json',
    },
  })

  return response.json as TogglTimeEntry[]
}

async function fetchTogglProjects(apiToken: string): Promise<Map<number, string>> {
  const response = await requestUrl({
    url: `${TOGGL_API}/me/projects`,
    headers: {
      Authorization: authHeader(apiToken),
      'Content-Type': 'application/json',
    },
  })

  const projects = response.json as TogglProject[]
  const map = new Map<number, string>()
  for (const p of projects) {
    map.set(p.id, p.name)
  }
  return map
}

async function ensureNote(folder: string, name: string, groups?: string[]): Promise<void> {
  const { app } = GlobalStore.getInstance()
  const safeName = cleanFileName(name) || 'Untitled'
  const path = `${folder}/${safeName}.md`

  if (app.vault.getAbstractFileByPath(path)) return

  // Ensure folder exists
  const parts = path.split('/')
  parts.pop()
  let current = ''
  for (const part of parts) {
    current = current ? `${current}/${part}` : part
    if (!app.vault.getAbstractFileByPath(current)) {
      await app.vault.createFolder(current)
    }
  }

  let content = ''
  if (groups?.length) {
    const yaml = groups.map((g) => `  - "${g}"`).join('\n')
    content = `---\ngroups:\n${yaml}\n---\n`
  }

  await app.vault.create(path, content)
}

/** Where and when an entry was, for telling one imported before its id was kept. */
const entryKey = (start: unknown, end: unknown, groups: string[]) =>
  JSON.stringify([start, end, groups])

/** The entries the vault already holds: by the id kept in them, or by what they say. */
function importedEntries(): { ids: Set<number>; keys: Set<string> } {
  const { app } = GlobalStore.getInstance()
  const ids = new Set<number>()
  const keys = new Set<string>()
  for (const file of app.vault.getMarkdownFiles()) {
    const fm = app.metadataCache.getFileCache(file)?.frontmatter as
      | Record<string, unknown>
      | undefined
    if (fm?.type !== 'time-entry') continue
    if (fm.togglId !== undefined && fm.togglId !== null) ids.add(Number(fm.togglId))
    // One with neither a description nor a project was saved with no groups at all.
    else if (Array.isArray(fm.groups ?? []))
      keys.add(entryKey(fm.start, fm.end, (fm.groups ?? []) as string[]))
  }
  return { ids, keys }
}

export async function migrateFromToggl(
  apiToken: string,
  startDate: dayjs.Dayjs,
  endDate: dayjs.Dayjs,
  onProgress?: (progress: TogglMigrationProgress) => void
): Promise<TogglMigrationResult> {
  const result: TogglMigrationResult = {
    entriesCreated: 0,
    notesCreated: 0,
    skipped: 0,
    errors: [],
  }

  const report = (stage: string, percent: number) => {
    onProgress?.({ stage, percent, result: { ...result } })
  }

  report(t('screens.toggl.fetchProjects'), 5)
  let projectMap: Map<number, string>
  try {
    projectMap = await fetchTogglProjects(apiToken)
  } catch (e) {
    result.errors.push(t('screens.toggl.projectsFailed', { error: String(e) }))
    projectMap = new Map()
  }

  report(t('screens.toggl.fetchEntries'), 15)
  let entries: TogglTimeEntry[]
  try {
    entries = await fetchTogglTimeEntries(apiToken, startDate, endDate)
  } catch (e) {
    result.errors.push(t('screens.toggl.entriesFailed', { error: String(e) }))
    return result
  }

  report(t('screens.toggl.found', { count: entries.length }), 20)

  const { app } = GlobalStore.getInstance()
  const config = AbeleConfig.getInstance()
  const createdNotes = new Set<string>()
  const imported = importedEntries()
  const total = entries.length

  for (let i = 0; i < total; i++) {
    const entry = entries[i]
    const percent = 20 + Math.round(((i + 1) / total) * 75)

    try {
      if (!entry.stop || imported.ids.has(entry.id)) {
        result.skipped++
        continue
      }

      const groups: string[] = []
      const description = entry.description?.trim()
      const projectName = entry.project_id ? projectMap.get(entry.project_id) : null

      // Ensure project note exists
      if (projectName) {
        const safeProject = cleanFileName(projectName)
        const projectKey = `Toggl/${safeProject}`
        if (!createdNotes.has(projectKey)) {
          await ensureNote('Toggl', projectName)
          createdNotes.add(projectKey)
          result.notesCreated++
        }
      }

      // Ensure description note exists, with project as its group
      if (description) {
        const safeName = cleanFileName(description)
        const noteKey = `Toggl/${safeName}`
        groups.push(`[[${noteKey}|${safeName}]]`)
        if (!createdNotes.has(noteKey)) {
          const descGroups: string[] = []
          if (projectName) {
            const safeProject = cleanFileName(projectName)
            descGroups.push(`[[Toggl/${safeProject}|${safeProject}]]`)
          }
          await ensureNote('Toggl', description, descGroups)
          createdNotes.add(noteKey)
          result.notesCreated++
        }
      } else if (projectName) {
        // No description — link time entry directly to project
        const safeProject = cleanFileName(projectName)
        groups.push(`[[Toggl/${safeProject}|${safeProject}]]`)
      }

      const start = dayjs(entry.start)
      const end = dayjs(entry.stop)

      if (
        imported.keys.has(
          entryKey(start.format(DATETIME_FORMAT), end.format(DATETIME_FORMAT), groups)
        )
      ) {
        result.skipped++
        continue
      }

      const groupsLabel =
        groups.length > 0
          ? groups.map((g) => extractAliasOrNameFromWikilink(g)).join(', ')
          : 'Timer'

      const pathData: Record<string, string> = {
        date: start.format(DATE_FORMAT),
        groups: groupsLabel,
        start: start.format('HH-mm'),
        end: end.format('HH-mm'),
      }

      let rendered = renderTemplate(config.timeEntryPathTemplate, pathData)
      if (!rendered.endsWith('.md')) rendered += '.md'

      const availablePath = await getAvailablePath(rendered)
      if (!availablePath) {
        result.errors.push(t('screens.toggl.noPath', { id: entry.id }))
        result.skipped++
        continue
      }

      const pathNoExt = availablePath.endsWith('.md') ? availablePath.slice(0, -3) : availablePath
      const parts = pathNoExt.split('/')
      const entryName = parts.pop() || 'Timer'
      const entryFolder = parts.join('/')

      const template = new TimeEntryNoteTemplate(app)
      await template.createNoteWithTemplate(
        { start, end, groups, entryName, entryFolder, togglId: entry.id },
        false,
        false,
        // One that could not be written is told of below, not counted.
        { rethrow: true, newNote: { path: availablePath } }
      )

      result.entriesCreated++
      report(t('screens.toggl.importing', { done: i + 1, total }), percent)
    } catch (e) {
      result.errors.push(t('screens.toggl.entryFailed', { id: entry.id, error: String(e) }))
    }
  }

  report(t('screens.common.done'), 100)
  return result
}
