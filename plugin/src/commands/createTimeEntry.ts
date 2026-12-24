import { t } from '@/i18n'
import { TimeEntryCreateDTO, DATETIME_FORMAT } from '@/entities/TimeEntry'
import { TimeEntryNoteTemplate } from '@/templates/TimeEntryNoteTemplate'
import { extractAliasOrNameFromWikilink } from '@/helpers/pathsHelpers'
import { renderTemplate } from '@/helpers/notesUtils'
import { sayFailure } from '@/helpers/sayFailure'
import dayjs from 'dayjs'
import { getAvailablePath } from '@/helpers/vaultUtils'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { DATE_FORMAT } from '@/constants/dates'
import { TimeEntryList } from '@/entities/TimeEntryList'
import { Notice, TFile } from 'obsidian'
import { toRaw } from 'vue'

function getTimeLabel(dt: dayjs.Dayjs | null | undefined): string {
  if (!dt) return ''
  return dt.format('HH-mm')
}

function getGroupsLabel(groups?: string[]): string {
  if (!groups?.length) return 'Timer'
  return groups.map((g) => extractAliasOrNameFromWikilink(g)).join(', ')
}

function getNewTimeEntryPath(params?: {
  start?: dayjs.Dayjs
  end?: dayjs.Dayjs | null
  groups?: string[]
}): string {
  const config = AbeleConfig.getInstance()
  const template = config.timeEntryPathTemplate

  const data: Record<string, string> = {
    date: (params?.start || dayjs()).format(DATE_FORMAT),
    groups: getGroupsLabel(params?.groups),
    start: getTimeLabel(params?.start || dayjs()),
    end: getTimeLabel(params?.end),
  }

  let rendered = renderTemplate(template, data)
  if (!rendered.endsWith('.md')) {
    rendered += '.md'
  }

  return rendered
}

/** Ends a timer unless its note already has an end: one stopped on another device keeps its own. */
export const stopTimeEntryFile = async (file: TFile, at = dayjs()): Promise<void> => {
  const { fileManager } = GlobalStore.getInstance().app
  await sayFailure('area.timerNotStopped', () =>
    fileManager.processFrontMatter(file, (frontmatter) => {
      if (!frontmatter.end) frontmatter.end = at.format(DATETIME_FORMAT)
    })
  )
}

/** One start or stop at a time, so that a second tap sees what the first one made. */
let lastAction: Promise<unknown> = Promise.resolve()
const inTurn = <T>(action: () => Promise<T>): Promise<T> => {
  const result = lastAction.then(action)
  lastAction = result.catch(() => {})
  return result
}

/** The timer last started here, while the list does not hold its note yet: it waits for the index. */
let started: { file: TFile; key: string; list: TimeEntryList; at: number } | null = null
/** Past this, asking for the same timer again is no second tap: the first is stopped, a new one made. */
const SECOND_TAP_MS = 60_000

const currentList = () =>
  toRaw(GlobalStore.getInstance().timeEntryList.value) as unknown as TimeEntryList | null

function startedUnlisted(list: TimeEntryList): typeof started {
  if (!started) return null
  const { file } = started
  const gone = GlobalStore.getInstance().app.vault.getAbstractFileByPath(file.path) !== file
  if (started.list !== list || gone || list.entries.has(file.path)) started = null
  return started
}

const stopRunning = async (): Promise<boolean> => {
  const { app } = GlobalStore.getInstance()
  const list = currentList()
  if (!list) return false

  const files = list.activeEntries.value.map((active) =>
    app.vault.getAbstractFileByPath(active.entryPath)
  )
  const unlisted = startedUnlisted(list)
  if (unlisted) files.push(unlisted.file)
  if (!files.length) return false

  const now = dayjs()
  // One note that cannot be written leaves its own timer running, not the others too.
  const failed: unknown[] = []
  for (const file of files) {
    if (!(file instanceof TFile)) continue
    try {
      await stopTimeEntryFile(file, now)
      if (started?.file === file) started = null
    } catch (error) {
      failed.push(error)
    }
  }
  if (failed.length) throw failed[0]
  started = null

  return true
}

export const stopActiveTimeEntry = (): Promise<boolean> => inTurn(stopRunning)

export const createTimeEntry = (data?: TimeEntryCreateDTO, focus = true): Promise<void> =>
  inTurn(() => startTimer(data, focus))

const startTimer = async (data: TimeEntryCreateDTO | undefined, focus: boolean): Promise<void> => {
  const list = currentList()
  const key = JSON.stringify([data?.start?.valueOf() ?? null, data?.groups ?? []])
  // The same timer asked for again before anything on screen could show that it runs.
  const unlisted = list && startedUnlisted(list)
  if (unlisted?.key === key && Date.now() - unlisted.at < SECOND_TAP_MS) return

  // Stop any active timer first
  await stopRunning()

  const now = dayjs()
  const start = data?.start || now
  const groups = data?.groups || []

  const availablePath = await getAvailablePath(getNewTimeEntryPath({ start, groups }))
  if (!availablePath) {
    new Notice(t('area.failedToDetermineAvailablePathForTheNewTimeEntry'), 3000)
    return
  }

  const pathNoExt = availablePath.endsWith('.md') ? availablePath.slice(0, -3) : availablePath
  const parts = pathNoExt.split('/')
  const entryName = parts.pop() || 'Timer'
  const entryFolder = parts.join('/')

  const { app } = GlobalStore.getInstance()
  const template = new TimeEntryNoteTemplate(app)

  await template.createNoteWithTemplate(
    { start, end: null, groups, entryName, entryFolder },
    focus,
    false,
    {
      newNote: {
        path: availablePath,
        // Only the note made here is this timer's: whatever has the name it asked for may not be.
        created: (path) => {
          const file = app.vault.getAbstractFileByPath(path)
          if (list && file instanceof TFile) started = { file, key, list, at: Date.now() }
        },
      },
    }
  )
}
