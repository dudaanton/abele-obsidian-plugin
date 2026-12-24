import { applyTimeToDate, parseDateOrNull, parseDateTimeOrNull } from '@/helpers/datesHelper'
import { readTaskDates } from '@/helpers/taskDates'
import { FileWatcher } from '@/helpers/FileWatcher'
import { getFrontmatterFromCache, parseNoteContent } from '@/helpers/notesUtils'
import {
  besideOccurrence,
  findNextOccurrencePath,
  matchesGeneratedPath,
  nextOccurrencePath,
  nextOccurrenceDates,
  possiblePreviousOccurrence,
  previousOccurrencePath,
  sameOccurrenceDay,
  seriesMark,
  type RecurringOccurrence,
} from '@/helpers/recurringTaskPager'
import { normalizePath, pathToWikilink } from '@/helpers/pathsHelpers'
import { getEditorForFile, getFileByPath, readCachedFileContent } from '@/helpers/vaultUtils'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { TaskNoteTemplate } from '@/templates/TaskNoteTemplate'
import dayjs from 'dayjs'
import { debounce, Notice, type EventRef, type TFile } from 'obsidian'
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import { toRaw } from 'vue'
import { requireTaskNote, Task } from './Task'
import { AUTO_COMPLETED, completeTaskParents } from '@/commands/taskCompletion'

const TASK_FIELDS = [
  'createdAt',
  'completedAt',
  'date',
  'dateTime',
  'due',
  'dueTime',
  'recurrence',
] as const
type TaskField = (typeof TASK_FIELDS)[number]

export class TaskHeader {
  public readonly id: string
  public filePath: string // path of the task file

  public createdAt: dayjs.Dayjs | null = null
  public completedAt: dayjs.Dayjs | null = null
  public date: dayjs.Dayjs | null = null
  public dateTime: dayjs.Dayjs | null = null
  public due: dayjs.Dayjs | null = null
  public dueTime: dayjs.Dayjs | null = null
  public recurrence: string | null = null
  public content = ''
  public previousOccurrence: string | null = null
  public nextOccurrence: string | null = null
  private pagerRefs: EventRef[] = []
  private pagerMetadataRefs: EventRef[] = []
  private pagerGeneration = 0

  public oldProps: Record<string, any> = {}

  public loaded = false
  public taskNotFound = false
  public watcherInitialized = false
  private fileWatcher: FileWatcher = null

  private changing: Promise<unknown> = Promise.resolve()

  // to avoid debounced calls after cleanup
  private cleanedUp = false

  constructor(data: { id: string; filePath: string }) {
    this.id = data.id
    this.filePath = normalizePath(data.filePath)
  }

  async load(force = false) {
    if (this.cleanedUp || (this.loaded && !force)) {
      return
    }

    const file = getFileByPath(this.filePath)
    const editor = file ? getEditorForFile(file) : null
    const task = editor ? await parseNoteContent(file, editor.getValue()) : null

    if (task) {
      this.taskNotFound = false
      this.readProperties(task)
    } else {
      this.taskNotFound = true
      this.recurrence = null
      this.content = ''
    }

    this.loaded = true
    this.initWatcher()
    await this.refreshPager()
  }

  private readProperties(task: Awaited<ReturnType<typeof parseNoteContent>>) {
    this.createdAt = parseDateOrNull(task.created)
    this.completedAt = parseDateOrNull(task.completed)
    this.recurrence = task.recurrence || null
    this.content = task.content
    Object.assign(this, readTaskDates(task))

    this.oldProps = { ...task, content: undefined }
  }

  /**
   * The properties as they stand in the editor. The header reloads only once the note is saved, so
   * what was typed or synced a moment ago is taken up here, before a change is made on top of it.
   */
  private async catchUp(file = getFileByPath(this.filePath)) {
    const editor = file ? getEditorForFile(file) : null
    if (editor && !this.cleanedUp)
      this.readProperties(await parseNoteContent(file, editor.getValue()))
  }

  /** One change after another: clearing a task makes several at once. */
  private inTurn<T>(change: () => Promise<T>): Promise<T> {
    const run = this.changing.then(change)
    this.changing = run.catch(() => {})
    return run
  }

  private edit(fields: TaskField[], change: () => void): Promise<void> {
    return this.inTurn(async () => {
      await this.catchUp()
      change()
      await this.writeContentToEditor(false, undefined, fields)
    })
  }

  private async refreshPager() {
    const generation = ++this.pagerGeneration
    // The arrows stay as they are until the new ones are known, not to vanish under a click.
    if (
      !this.recurrence ||
      (!this.date && !this.due) ||
      typeof AbeleConfig.getInstance().tasksFolder !== 'string' ||
      !this.content?.trim()
    ) {
      this.previousOccurrence = null
      this.nextOccurrence = null
      return
    }
    const app = GlobalStore.getInstance().app
    const current: RecurringOccurrence = {
      path: this.filePath,
      content: this.content,
      recurrence: this.recurrence,
      date: this.date,
      due: this.due,
      completedAt: this.completedAt,
      created: this.createdAt,
      series: seriesMark(this, this.oldProps?.groups),
    }
    const next = nextOccurrencePath(current)
    const nextDates = nextOccurrenceDates(current)

    const candidates: RecurringOccurrence[] = []
    for (const file of app.vault.getMarkdownFiles()) {
      if (file.path === this.filePath) continue
      const fm = getFrontmatterFromCache(file.path)
      if (fm?.recurrence !== this.recurrence) continue
      const due = parseDateOrNull(fm.due)
      const date = parseDateOrNull(fm.date)
      if (!due && !date) continue
      const candidate: RecurringOccurrence = {
        path: file.path,
        content: '',
        recurrence: fm.recurrence,
        date: applyTimeToDate(date, parseDateTimeOrNull(fm.date, fm.dateTime)),
        due: applyTimeToDate(due, parseDateTimeOrNull(fm.due, fm.dueTime)),
        completedAt: parseDateOrNull(fm.completed),
        created: parseDateOrNull(fm.created),
        series: seriesMark(readTaskDates(fm), fm.groups),
      }
      const possibleNext =
        !!next &&
        !!nextDates &&
        matchesGeneratedPath(candidate.path, next) &&
        sameOccurrenceDay(candidate.date, nextDates.date) &&
        sameOccurrenceDay(candidate.due, nextDates.due)
      if (
        !possibleNext &&
        !possiblePreviousOccurrence(current, candidate) &&
        !besideOccurrence(current, nextDates, candidate)
      )
        continue
      let parsed: Awaited<ReturnType<typeof parseNoteContent>>
      try {
        const content = await readCachedFileContent(file.path)
        if (content === null) continue
        parsed = await parseNoteContent(file, content)
      } catch (error) {
        console.debug('Recurring task pager could not read a candidate', error)
        continue
      }
      if (generation !== this.pagerGeneration) return
      candidates.push({ ...candidate, content: parsed.content })
    }
    if (generation === this.pagerGeneration && !this.cleanedUp) {
      this.nextOccurrence = findNextOccurrencePath(current, candidates)
      this.previousOccurrence = previousOccurrencePath(current, candidates)
    }
  }

  async toggle() {
    const file = getFileByPath(this.filePath)
    return this.inTurn(() => this.toggleIn(file))
  }

  private async toggleIn(file: TFile | null) {
    const editor = file ? getEditorForFile(file) : null
    if (!editor) return

    const done = !!this.completedAt
    await this.catchUp(file)
    // Done or reopened elsewhere already: the press asked for what the note says by now.
    if (this.loaded && done !== !!this.completedAt) return

    const currentContent = await parseNoteContent(file, editor.getValue())
    const task = new Task({
      ...this,
      wikilink: pathToWikilink(this.filePath),
      content: currentContent.content,
      oldProps: { ...currentContent, content: undefined },
    })
    try {
      await task.toggleCompletion(file)
      const shown = this.completedAt
      this.completedAt = task.completedAt
      try {
        await this.writeContentToEditor(true, file, ['completedAt'])
      } catch (error) {
        this.completedAt = shown
        new Notice(t('area.taskNotSaved', { error: errorWords(error) }))
        throw error
      }
      await completeTaskParents(task)
    } finally {
      task.cleanup()
    }
  }

  async addEventDate(relativeDate?: string) {
    return this.edit(['date'], () => {
      if (!this.date) {
        this.date = dayjs()

        if (relativeDate) {
          relativeDate = relativeDate.toLowerCase()
          if (relativeDate === 'tomorrow') {
            this.date = this.date.add(1, 'day')
          } else if (relativeDate === 'next week') {
            this.date = this.date.add(1, 'week')
          } else if (relativeDate === 'next month') {
            this.date = this.date.add(1, 'month')
          }
        }
      }
    })
  }

  async removeEventDate() {
    return this.edit(['date', 'dateTime'], () => {
      this.date = null
      this.dateTime = null
    })
  }

  async addDueDate(relativeDate?: string) {
    return this.edit(['due'], () => {
      if (!this.due) {
        this.due = dayjs()

        if (relativeDate) {
          relativeDate = relativeDate.toLowerCase()
          if (relativeDate === 'tomorrow') {
            this.due = this.due.add(1, 'day')
          } else if (relativeDate === 'next week') {
            this.due = this.due.add(1, 'week')
          } else if (relativeDate === 'next month') {
            this.due = this.due.add(1, 'month')
          }
        }
      }
    })
  }

  async removeDueDate() {
    return this.edit(['due', 'dueTime'], () => {
      this.due = null
      this.dueTime = null
    })
  }

  async removeRecurrence() {
    return this.edit(['recurrence'], () => {
      this.recurrence = null
    })
  }

  async setEventDate(date: dayjs.Dayjs, time?: string | null) {
    return this.edit(['date', 'dateTime'], () => {
      this.date = date
      if (time) {
        const [hours, minutes] = time.split(':').map((t) => parseInt(t, 10))
        this.dateTime = this.date.hour(hours).minute(minutes)
        this.date = this.date.hour(hours).minute(minutes)
      } else {
        this.dateTime = null
      }
    })
  }

  async setDueDate(date: dayjs.Dayjs, time?: string | null) {
    return this.edit(['due', 'dueTime'], () => {
      this.due = date
      if (time) {
        const [hours, minutes] = time.split(':').map((t) => parseInt(t, 10))
        this.dueTime = this.due.hour(hours).minute(minutes)
        this.due = this.due.hour(hours).minute(minutes)
      } else {
        this.dueTime = null
      }
    })
  }

  async addEventTime(time?: string) {
    return this.edit(['date', 'dateTime'], () => {
      if (!this.date) {
        this.date = dayjs()
      }
      if (time) {
        const [hours, minutes] = time.split(':').map((t) => parseInt(t, 10))
        this.dateTime = this.date.hour(hours).minute(minutes)
        this.date = this.date.hour(hours).minute(minutes)
      } else if (!this.dateTime) {
        this.dateTime = this.date.hour(12).minute(0)
        this.date = this.date.hour(12).minute(0)
      }
    })
  }

  async addDueTime(time?: string) {
    return this.edit(['due', 'dueTime'], () => {
      if (!this.due) {
        this.due = dayjs()
      }
      if (time) {
        const [hours, minutes] = time.split(':').map((t) => parseInt(t, 10))
        this.dueTime = this.due.hour(hours).minute(minutes)
        this.due = this.due.hour(hours).minute(minutes)
      } else if (!this.dueTime) {
        this.dueTime = this.due.hour(12).minute(0)
        this.due = this.due.hour(12).minute(0)
      }
    })
  }

  async addRecurrence(recurrence: string) {
    return this.edit(['recurrence'], () => {
      this.recurrence = recurrence
    })
  }

  async removeEventTime() {
    return this.edit(['dateTime'], () => {
      this.dateTime = null
    })
  }

  /**
   * With `source`, the change began on that very note, and no other is written in its place. With
   * `changed`, a property outside it that could not be read, half typed as yet, stays as it is.
   */
  async writeContentToEditor(manualCompletion = false, source?: TFile, changed?: TaskField[]) {
    const { app } = GlobalStore.getInstance()

    if (source) requireTaskNote(source)
    const file = source ?? getFileByPath(this.filePath)
    const editor = file ? getEditorForFile(file) : null
    if (!editor) return

    const currentContent = await parseNoteContent(file, editor.getValue())
    if (manualCompletion) delete currentContent[AUTO_COMPLETED]

    console.debug(this.createdAt)

    const properties = { ...this }
    if (changed)
      for (const field of TASK_FIELDS)
        if (!changed.includes(field) && properties[field] === null) delete properties[field]

    const newContent = new TaskNoteTemplate(app).createTemplate({
      ...properties,
      oldProps: { ...currentContent, content: undefined },
      content: currentContent.content,
    })

    if (source) requireTaskNote(source)
    editor.setValue(newContent)
  }

  initWatcher() {
    if (this.watcherInitialized) {
      return
    }
    const reload = debounce(() => this.load(true), AbeleConfig.getInstance().refreshDelay, true)
    this.fileWatcher = new FileWatcher(GlobalStore.getInstance().app, this.filePath, (event) => {
      // Followed at once, not with the reload: a task is renamed after its first line as it is
      // typed, and a date picked before a debounced rename landed was written to no file.
      if (event.oldPath && event.newPath && event.oldPath !== event.newPath) {
        this.filePath = event.newPath
      }
      reload()
    })
    const vault = GlobalStore.getInstance().app.vault
    // Each scan walks every note, and a sync reports its files one by one: one scan a burst.
    const scan = debounce(
      () => {
        if (this.cleanedUp) return
        void this.refreshPager().catch((error) =>
          console.debug('Recurring task pager refresh failed', error)
        )
      },
      AbeleConfig.getInstance().refreshDelay,
      true
    )
    const refresh = (file?: { path: string }) => {
      if (file) {
        const ownFolder = this.filePath.slice(0, this.filePath.lastIndexOf('/') + 1)
        const destinationFolder = AbeleConfig.getInstance().tasksFolder
        if (
          !file.path.startsWith(ownFolder) &&
          !(destinationFolder
            ? file.path.startsWith(`${destinationFolder}/`)
            : !file.path.includes('/'))
        )
          return
      }
      scan()
    }
    this.pagerRefs.push(
      vault.on('create', refresh),
      vault.on('delete', refresh),
      vault.on('rename', refresh)
    )
    const metadataCache = GlobalStore.getInstance().app.metadataCache
    if (typeof metadataCache.on === 'function')
      this.pagerMetadataRefs.push(
        metadataCache.on('changed', refresh),
        metadataCache.on('resolved', refresh)
      )

    this.watcherInitialized = true
  }

  cleanTaskData() {
    this.createdAt = null
    this.completedAt = null
    this.date = null
    this.dateTime = null
    this.due = null
    this.dueTime = null
    this.recurrence = null
    this.content = ''
    this.previousOccurrence = null
    this.nextOccurrence = null
    this.loaded = false
    this.taskNotFound = false
    this.oldProps = {}
  }

  cleanup() {
    this.cleanedUp = true

    this.fileWatcher?.cleanup()
    ++this.pagerGeneration
    // Raw handles: read back through the reactive store they are Vue's proxies, which Obsidian
    // does not know, and the listeners stayed for good.
    for (const ref of this.pagerRefs) GlobalStore.getInstance().app.vault.offref(toRaw(ref))
    this.pagerRefs = []
    for (const ref of this.pagerMetadataRefs)
      GlobalStore.getInstance().app.metadataCache.offref(toRaw(ref))
    this.pagerMetadataRefs = []
    this.fileWatcher = null
    this.watcherInitialized = false
    this.cleanTaskData()
  }
}
