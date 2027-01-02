import { createTask } from '@/commands/createTask'
import { AUTO_COMPLETED, completeTaskParents } from '@/commands/taskCompletion'
import { DATE_FORMAT } from '@/constants/dates'
import { parseDateOrNull } from '@/helpers/datesHelper'
import { readTaskDates, type TaskDates } from '@/helpers/taskDates'
import { FileWatcher, followAndReload } from '@/helpers/FileWatcher'
import { getFrontmatterFromCache, getNoteData } from '@/helpers/notesUtils'
import {
  extractAliasOrNameFromWikilink,
  getNameFromPath,
  normalizePath,
  wikilinkToPath,
} from '@/helpers/pathsHelpers'
import { RecurrenceParser } from '@/helpers/RecurrenceParser'
import {
  matchesGeneratedPath,
  nextOccurrenceDates,
  sameOccurrenceDay,
  sameSeries,
  seriesMark,
  titleStem,
} from '@/helpers/recurringTaskPager'
import {
  createTaskLinkRegex,
  getNewTaskPathFromString,
  getRecurrentTaskTitle,
  removeTaskLinks,
} from '@/helpers/tasksUtils'
import {
  DEFAULT_LABEL_PROPERTY,
  parseLabels,
  parsePriority,
  PRIORITY_PROPERTY,
  type TaskPriority,
} from '@/helpers/taskMeta'
import {
  getBacklinksByPath,
  getEditorForFile,
  getFileByPath,
  getFileByPathOrName,
  isStillInVault,
} from '@/helpers/vaultUtils'
import { genid } from '@/helpers/vueUtils'
import { groupEntries } from '@/properties/groups'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { TaskNoteTemplate } from '@/templates/TaskNoteTemplate'
import type { NewNote } from '@/templates/GenericTemplate'
import dayjs from '@/helpers/dateLibrary'
import { Notice, type TFile } from 'obsidian'
import { shallowReactive } from 'vue'
import { t } from '@/i18n'
import { agentText } from '@/i18n/streamBText'
import { errorWords } from '@/i18n/saidWords'

export interface TaskCreateDTO {
  title?: string
  description?: string
  createdAt?: dayjs.Dayjs
  completedAt?: dayjs.Dayjs
  date?: dayjs.Dayjs
  dateTime?: dayjs.Dayjs
  due?: dayjs.Dayjs
  dueTime?: dayjs.Dayjs
  recurrence?: string
  content?: string
  oldProps?: Record<string, any>
}

/**
 * Next occurrences written since the plugin started, each with the note it was made from and the
 * dates that note had then. Known before their metadata is, and through a rename of either note.
 */
const madeOccurrences = new WeakMap<
  TFile,
  { source: TFile | null } & Pick<TaskDates, 'date' | 'due'>
>()

/**
 * To be asked right before each write of a change that began on `file`: a note deleted since, even
 * with another made under its name, is not to be written.
 */
export function requireTaskNote(file: TFile | null): asserts file is TFile {
  if (!isStillInVault(file)) throw new Error(agentText('area.taskNotFound'))
}

/** The next occurrence being made now: a second one waits, not to be given the same free name. */
let making: Promise<void> = Promise.resolve()

/**
 * The stored date moved by days, any time written inside it kept. Counted from the day as written:
 * with a time zone beside it, the same moment may be another day here. `day` is for a value that
 * has no such day in it.
 */
function shiftStored(stored: unknown, days: number, day: dayjs.Dayjs): string {
  const parts =
    typeof stored === 'string' ? /^(\d{4}-\d{2}-\d{2})([T ].*)?$/.exec(stored.trim()) : null
  if (!parts) return day.format(DATE_FORMAT)
  return dayjs(parts[1]).add(days, 'day').format(DATE_FORMAT) + (parts[2] ?? '')
}

export class Task {
  public readonly id: string
  private _taskPath: string // path of the task file
  private _taskName: string // name of the task file, without extension
  public readonly filePath?: string // path of the file, where the task link is located

  public title = ''
  public description = ''
  public createdAt: dayjs.Dayjs | null = null
  public completedAt: dayjs.Dayjs | null = null
  public date: dayjs.Dayjs | null = null
  public dateTime: dayjs.Dayjs | null = null
  public due: dayjs.Dayjs | null = null
  public dueTime: dayjs.Dayjs | null = null
  public recurrence: string | null = null
  get priority(): TaskPriority | null {
    const config = AbeleConfig.getInstance()
    void config.version.value
    return parsePriority(this.oldProps?.[config.taskPriorityProperty || PRIORITY_PROPERTY])
  }

  set priority(value: TaskPriority | null) {
    const key = AbeleConfig.getInstance().taskPriorityProperty || PRIORITY_PROPERTY
    if (value === null) delete this.oldProps[key]
    else this.oldProps[key] = value
  }
  public content: string

  // Keep the tracked target for the lifetime of the task. Frontmatter values are
  // snapshots, so their arrays and nested objects do not need Vue proxies.
  private readonly properties = shallowReactive<Record<string, any>>({})

  get oldProps(): Record<string, any> {
    return this.properties
  }

  set oldProps(next: Record<string, any>) {
    for (const key of Object.keys(this.properties)) {
      if (!Object.hasOwn(next, key)) delete this.properties[key]
    }
    for (const [key, value] of Object.entries(next)) {
      const previous = this.properties[key]
      if (
        Array.isArray(previous) &&
        Array.isArray(value) &&
        previous.length === value.length &&
        previous.every((entry, index) => Object.is(entry, value[index]))
      )
        continue
      this.properties[key] = value
    }
  }

  public loaded = false
  public taskNotFound = false
  public watcherInitialized = false
  private fileWatcher: FileWatcher = null

  // to avoid debounced calls after cleanup
  private cleanedUp = false
  // a second click waits for the first one to be written
  private toggling: Promise<void> | null = null
  // a move to another day shown already and not written yet
  private shifting = false
  // a reload asked for during either, which would have taken it back
  private reloadAfterChange = false

  constructor(data: TaskCreateDTO & { id?: string; wikilink: string; filePath?: string }) {
    this.id = data.id || genid()
    this._taskPath = wikilinkToPath(data.wikilink)
    this._taskName = extractAliasOrNameFromWikilink(data.wikilink)
    this.filePath = data.filePath ? normalizePath(data.filePath) : undefined

    this.title = data.title || ''
    this.description = data.description || ''
    this.createdAt = data.createdAt || null
    this.completedAt = data.completedAt || null
    this.date = data.date || null
    this.dateTime = data.dateTime || null
    this.due = data.due || null
    this.dueTime = data.dueTime || null
    this.recurrence = data.recurrence || null
    this.content = data.content || ''
    this.oldProps = data.oldProps || {}
  }

  static resolveDate(params: {
    date?: dayjs.Dayjs | string | null
    due?: dayjs.Dayjs | string | null
    created?: dayjs.Dayjs | string | null
  }): dayjs.Dayjs | null {
    const date = typeof params.date === 'string' ? parseDateOrNull(params.date) : params.date
    const due = typeof params.due === 'string' ? parseDateOrNull(params.due) : params.due
    const created =
      typeof params.created === 'string' ? parseDateOrNull(params.created) : params.created

    if (date && due) {
      return date.isBefore(due) ? date : due
    }
    return date ?? due ?? created ?? null
  }

  getTaskDate(): dayjs.Dayjs | null {
    return Task.resolveDate({ date: this.date, due: this.due, created: this.createdAt })
  }

  // is used to sort tasks by date
  getTaskDateOrToday(): dayjs.Dayjs {
    return this.getTaskDate() ?? dayjs()
  }

  get hasTime(): boolean {
    return !!(this.dateTime || this.dueTime)
  }

  getSortTimestamp(): number {
    const date = this.getTaskDateOrToday()
    return this.hasTime ? date.unix() : date.endOf('day').unix()
  }

  async loadContent() {
    const task = await getNoteData(this.taskPath)

    if (task) {
      this.taskNotFound = false
      this.applyContent(task.content)
    } else {
      this.taskNotFound = true
    }
  }

  private applyContent(content: string) {
    const lines = content.split('\n').filter((line: string) => line.trim() !== '')
    this.title = lines.length > 0 ? lines[0] : 'New Task'
    this.description = lines.slice(1).join('\n')
    this.content = content
  }

  private applyProperties(frontmatter: Record<string, any>) {
    this.recurrence = frontmatter.recurrence || null
    Object.assign(this, readTaskDates(frontmatter))

    this.oldProps = { ...frontmatter, content: undefined }
  }

  /**
   * Takes the text and properties from the note itself, for a change about to be made to it: the
   * metadata cache may still hold the version before the last save. Completion is returned, not
   * applied, as the caller is usually the one changing it. `shift` moves the dates read by days in
   * the same step, so a card moved already is never drawn back on its old day. A note that is gone
   * leaves the task as it was.
   */
  async readNote(shift = 0): Promise<{ completedAt: dayjs.Dayjs | null } | null> {
    const note = await getNoteData(this.taskPath)
    if (!note) {
      if (!this.content) this.taskNotFound = true
      return null
    }
    this.taskNotFound = false
    this.createdAt = parseDateOrNull(note.created)
    this.applyProperties(note)
    this.moveDates(shift)
    this.applyContent(note.content)
    return { completedAt: parseDateOrNull(note.completed) }
  }

  async load(force = false) {
    if (this.cleanedUp || (this.loaded && !force)) {
      return
    }
    // The cache may be of any moment before the click or drop: applied now, it would undo the
    // completion or the dates that are about to be written.
    if (this.loaded && (this.toggling !== null || this.shifting)) {
      this.reloadAfterChange = true
      return
    }
    this.loaded = true

    const frontmatter = getFrontmatterFromCache(this.taskPath)

    if (frontmatter) {
      this.taskNotFound = false
      this.createdAt = parseDateOrNull(frontmatter.created)
      this.completedAt = parseDateOrNull(frontmatter.completed)
      this.applyProperties(frontmatter)
    } else {
      this.taskNotFound = true
    }

    this.initWatcher()
  }

  /**
   * Labels from whichever property the settings name. A getter rather than a field set in
   * `load`, so changing that property in the settings relabels every task on screen at once:
   * the config's version is read to make it redraw.
   */
  get labels(): string[] {
    const config = AbeleConfig.getInstance()
    void config.version.value
    return parseLabels(this.oldProps?.[config.taskLabelProperty || DEFAULT_LABEL_PROPERTY])
  }

  /** The task's groups, one written without a list too. A task named there is its parent. */
  get groups(): string[] {
    return groupEntries(this.properties.groups)
  }

  /** Path to the task file with extension */
  get taskPath(): string {
    // Obsidian will automatically rewrite wikilinks with shortest path by default
    if (this._taskPath) return getFileByPathOrName(this._taskPath)?.path || this._taskPath

    const { tasksFolder } = AbeleConfig.getInstance()

    return normalizePath(tasksFolder ? `${tasksFolder}/${this._taskName}` : this._taskName)
  }

  get taskFolder(): string {
    const parts = this.taskPath.split('/')
    parts.pop()
    return parts.join('/')
  }

  /**
   * Name of the task file without extension. The note's own name once it exists, not the text
   * of the link: a task embedded under an alias was written back to a new note named after
   * the alias, which took a copy of the text while the real note stayed as it was.
   */
  get taskName(): string {
    const file = this._taskPath ? getFileByPathOrName(this._taskPath) : null
    return file?.basename ?? this._taskName
  }

  /** `source` is the note this task was in when its completion began. */
  async createNewRecurrentTask(source = getFileByPath(this.taskPath)) {
    const run = making.then(() => this.makeNextOccurrence(source))
    making = run.catch(() => {})
    return run
  }

  private async makeNextOccurrence(source: TFile | null) {
    const recurrenceParser = new RecurrenceParser()
    if (this.recurrence && recurrenceParser.parse(this.recurrence)) {
      let newTaskDue: dayjs.Dayjs | null = null
      let newTaskDate: dayjs.Dayjs | null = null

      if (this.due) {
        newTaskDue = recurrenceParser.getNextDate(this.due, this.recurrence, this.completedAt)
      }

      if (this.date) {
        newTaskDate = recurrenceParser.getNextDate(this.date, this.recurrence, this.completedAt)
      }

      const newTaskTitle = getRecurrentTaskTitle(this.content, newTaskDue || newTaskDate)

      // Ticked, unticked and ticked again: the occurrence made the first time is still there.
      if (await this.hasOpenOccurrence(source, newTaskTitle, newTaskDate, newTaskDue)) return

      const cleanedContent = this.content?.replace(/- \[x\]/gi, '- [ ]') || ''

      const made = await createTask(
        {
          ...this.toCreateDTO(),
          title: newTaskTitle,
          content: cleanedContent,
          completedAt: null,
          due: newTaskDue,
          date: newTaskDate,
        },
        false,
        {
          rethrowWriteError: true,
          // The note may have gone during the waits before this: nothing is to follow it then.
          beforeWrite: () => {
            try {
              requireTaskNote(source)
            } catch (error) {
              new Notice(t('area.taskNotSaved', { error: errorWords(error) }))
              throw error
            }
          },
        }
      )
      const file = made ? getFileByPath(made.task.taskPath) : null
      if (file) madeOccurrences.set(file, { source, date: this.date, due: this.due })
    }
  }

  /**
   * Whether the next occurrence this task made is still open. Another series may have the same
   * title and dates, so a note is taken for this task's own only when it was made from it, or,
   * where that is no longer known, when it looks the same and no other task accounts for it. One
   * made on another day stays the next one, though a rule counted from completion says a later
   * day now, and so does one moved by hand, until the dates of this task it was counted
   * from are changed.
   */
  private async hasOpenOccurrence(
    own: TFile | null,
    title: string,
    date: dayjs.Dayjs | null,
    due: dayjs.Dayjs | null
  ): Promise<boolean> {
    const { app } = GlobalStore.getInstance()
    const generated = getNewTaskPathFromString(title)
    const files = app.vault.getMarkdownFiles()
    // Tasks whose own next occurrence is known, and so is not among the ones counted here.
    const settled = new Set<TFile | null>([own])
    // Such a rule takes nothing from the dates of the task, so a change of them changes nothing.
    const fromCompletion = new RecurrenceParser().parse(this.recurrence ?? '')?.fromCompletion
    const alike: (Pick<TaskDates, 'date' | 'due'> & { open: boolean })[] = []
    for (const file of files) {
      const from = madeOccurrences.get(file)
      const source = from?.source
      if (source && source === own) {
        const note = await this.readSameTitle(file)
        if (!note || note.completed) continue
        const dates = readTaskDates(note)
        if (
          fromCompletion ||
          (sameOccurrenceDay(from.date, this.date) && sameOccurrenceDay(from.due, this.due)) ||
          (sameOccurrenceDay(dates.date, date) && sameOccurrenceDay(dates.due, due))
        )
          return true
        continue
      }
      const earlier = this.madeEarlier(file, date, due)
      if (!earlier && !matchesGeneratedPath(file.path, generated)) continue
      // Only a note Obsidian knows, or one made here a moment ago and not indexed yet: a file
      // left by a write that failed is no occurrence to rely on.
      const known = madeOccurrences.has(file)
      if (!known && !getFrontmatterFromCache(file.path)) continue
      const note = await this.readSameTitle(file)
      if (!note) continue
      const dates = readTaskDates(note)
      if (!earlier && (!sameOccurrenceDay(dates.date, date) || !sameOccurrenceDay(dates.due, due)))
        continue
      if (source) settled.add(source)
      else if (this.looksLikeSeriesOf(note))
        alike.push({ ...dates, open: file !== own && !note.completed })
    }
    if (!alike.some((note) => note.open)) return false

    // Each finished task of a series just like this one made one of those.
    for (const file of files) {
      if (settled.has(file)) continue
      const frontmatter = getFrontmatterFromCache(file.path)
      if (frontmatter?.recurrence !== this.recurrence || !frontmatter.completed) continue
      const note = await this.readSameTitle(file)
      if (!note?.completed || !this.looksLikeSeriesOf(note)) continue
      const dates = readTaskDates(note)
      const completed = parseDateOrNull(note.completed)
      // The note keeps the day it was done, not the hour: a rule of hours may end a day later.
      const made = [completed, completed?.endOf('day') ?? null].map((completedAt) =>
        dates.date || dates.due
          ? nextOccurrenceDates({
              path: file.path,
              content: note.content,
              recurrence: this.recurrence,
              date: dates.date,
              due: dates.due,
              completedAt,
            })
          : { date: null, due: null }
      )
      const isMade = (one: Pick<TaskDates, 'date' | 'due'>) =>
        made.some(
          (next) =>
            next && sameOccurrenceDay(next.date, one.date) && sameOccurrenceDay(next.due, one.due)
        )
      // One already done first, so that an open one is left only when there is one for each.
      const closed = alike.findIndex((one) => !one.open && isMade(one))
      const at = closed < 0 ? alike.findIndex(isMade) : closed
      if (at >= 0) alike.splice(at, 1)
    }
    return alike.some((note) => note.open)
  }

  /**
   * Whether a note may be the occurrence made when this task was ticked on an earlier day, by a
   * rule counted from completion: named after its own day, which is past this task's and not past
   * the one the rule says now.
   */
  private madeEarlier(file: TFile, date: dayjs.Dayjs | null, due: dayjs.Dayjs | null): boolean {
    const from = this.due ?? this.date
    const upTo = due ?? date
    if (!from || !upTo || !new RecurrenceParser().parse(this.recurrence ?? '')?.fromCompletion)
      return false
    const frontmatter = getFrontmatterFromCache(file.path)
    if (frontmatter?.type !== 'task' || frontmatter.recurrence !== this.recurrence) return false
    const found = readTaskDates(frontmatter)
    const day = found.due ?? found.date
    return (
      !!day &&
      !found.due === !due &&
      !found.date === !date &&
      day.isAfter(from, 'day') &&
      !day.isAfter(upTo, 'day') &&
      matchesGeneratedPath(
        file.path,
        getNewTaskPathFromString(getRecurrentTaskTitle(this.content, day))
      )
    )
  }

  /** The note when it is a task of this one's title and rule. */
  private async readSameTitle(file: TFile): Promise<Record<string, any> | null> {
    const note = await getNoteData(file.path).catch((error: unknown): null => {
      console.debug('Could not read a possible next occurrence', error)
      return null
    })
    return note?.type === 'task' &&
      note.recurrence === this.recurrence &&
      titleStem(note.content) === titleStem(this.content)
      ? note
      : null
  }

  private looksLikeSeriesOf(note: Record<string, any>): boolean {
    return sameSeries(
      {
        created: parseDateOrNull(note.created),
        series: seriesMark(readTaskDates(note), note.groups),
      },
      { created: this.createdAt, series: seriesMark(this, this.oldProps?.groups) }
    )
  }

  /** Shared completion transition; each surface persists the original note in its own way. */
  async toggleCompletion(source?: TFile | null) {
    delete this.oldProps[AUTO_COMPLETED]
    if (this.completedAt) {
      this.completedAt = null
    } else {
      this.completedAt = dayjs()
      try {
        if (!this.content) {
          await this.loadContent()
        }
        await this.createNewRecurrentTask(source)
      } catch (error) {
        this.completedAt = null
        throw error
      }
    }
  }

  async toggle() {
    const before = this.toggling
    const source = getFileByPath(this.taskPath)
    const run = (async () => {
      if (before) await before.catch(() => {})
      try {
        await this.toggleInNote(source)
      } finally {
        await this.reloadMissed()
      }
    })()
    this.toggling = run
    try {
      await run
    } finally {
      if (this.toggling === run) this.toggling = null
    }
  }

  /** The reload held back by a change, from the note itself: its cache may not have the change. */
  private async reloadMissed() {
    // Again when one more was asked for during the read.
    while (this.reloadAfterChange && !this.cleanedUp) {
      this.reloadAfterChange = false
      try {
        const note = await this.readNote()
        if (note) this.completedAt = note.completedAt
        else this.taskNotFound = true
      } catch (error) {
        console.debug('Could not reload a task after its change', error)
      }
    }
  }

  private async toggleInNote(source: TFile | null) {
    const shown = this.completedAt
    // The card answers the click at once; the note is read before anything is written to it.
    this.completedAt = shown ? null : dayjs()
    const notSaved = (error: unknown) => {
      // The note is as it was, so the card is too, and no parent follows it.
      this.completedAt = shown
      new Notice(t('area.taskNotSaved', { error: errorWords(error) }))
    }
    let note: Awaited<ReturnType<Task['readNote']>>
    try {
      note = await this.readNote()
      // Before a next occurrence is made of a task that is no longer there.
      if (!note) throw new Error(agentText('area.taskNotFound'))
      requireTaskNote(source)
    } catch (error) {
      notSaved(error)
      throw error
    }
    if (!shown && note.completedAt) {
      // Done elsewhere already, its next occurrence made there.
      this.completedAt = note.completedAt
      return
    }
    this.completedAt = shown
    await this.toggleCompletion(source)
    const completed = this.completedAt?.format(DATE_FORMAT)
    try {
      await this.writeTaskToFile(false, true, {
        rethrow: true,
        source,
        change: (frontmatter) => {
          if (completed) frontmatter.completed = completed
          else delete frontmatter.completed
          delete frontmatter[AUTO_COMPLETED]
        },
      })
    } catch (error) {
      notSaved(error)
      throw error
    }
    await completeTaskParents(this)
  }

  /**
   * Moves the whole task by days, in the note as it is now. Only `date` and `due` are written: a
   * time beside them, or inside them, stays as it is. The card moves at once, not when the note has
   * been read: a dropped card was drawn on its old day meanwhile, and then jumped. It goes back if
   * the note could not be written.
   */
  async shiftDays(days: number) {
    const source = getFileByPath(this.taskPath)
    const { date, due, dateTime, dueTime } = this
    this.shifting = true
    this.moveDates(days)
    try {
      await this.shiftInNote(days, source)
    } catch (error) {
      Object.assign(this, { date, due, dateTime, dueTime })
      throw error
    } finally {
      this.shifting = false
      await this.reloadMissed()
    }
  }

  private moveDates(days: number) {
    if (!days) return
    for (const field of ['date', 'due', 'dateTime', 'dueTime'] as const)
      if (this[field]) this[field] = this[field].add(days, 'day')
  }

  private async shiftInNote(days: number, source: TFile | null) {
    if (!(await this.readNote(days))) throw new Error('Task no longer exists')
    const { date, due } = this
    let written: TaskDates | null = null
    await this.writeTaskToFile(false, true, {
      rethrow: true,
      source,
      change: (frontmatter) => {
        if (date) frontmatter.date = shiftStored(frontmatter.date, days, date)
        if (due) frontmatter.due = shiftStored(frontmatter.due, days, due)
        written = readTaskDates(frontmatter)
      },
    })
    // The card lands on the day now in the note.
    if (written) Object.assign(this, written)
  }

  /**
   * With `change`, the note keeps everything but the properties the change touches, and one that is
   * gone is not made again: `source` is the note the change began on. Without `change` the note is
   * written whole, made if there is none. With `newNote` a new one is made there, or under the next
   * free name, which is then this task's.
   */
  async writeTaskToFile(
    focus = false,
    overwrite = true,
    options: {
      rethrow?: boolean
      change?: (frontmatter: Record<string, unknown>) => void
      source?: TFile | null
      beforeWrite?: () => void
      newNote?: NewNote
    } = {}
  ) {
    const { app } = GlobalStore.getInstance()
    const { change, newNote } = options
    if (change) {
      const { source: file = getFileByPath(this.taskPath) } = options
      requireTaskNote(file)
      await app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
        // Again after its read, which goes by the path.
        requireTaskNote(file)
        frontmatter.type = 'task'
        change(frontmatter)
      })
      return
    }
    return new TaskNoteTemplate(app).createNoteWithTemplate(this, focus, overwrite, {
      rethrow: options.rethrow,
      beforeWrite: options.beforeWrite,
      newNote: newNote && {
        path: newNote.path,
        created: (path) => {
          this._taskPath = path
          this._taskName = getNameFromPath(path)
          newNote.created?.(path)
        },
      },
    })
  }

  removeOrphanedLink() {
    if (!this.filePath) return

    const file = getFileByPath(this.filePath)
    if (!file) return

    const editor = getEditorForFile(file)
    if (!editor) return

    const content = editor.getValue()

    const regExp = createTaskLinkRegex(this.taskPath, this.taskName)

    const newContent = removeTaskLinks(content, regExp)
    if (newContent !== content) {
      editor.setValue(newContent)
    }
  }

  async removeTaskEmbedds() {
    const { app } = GlobalStore.getInstance()

    // Find all files that point to this task
    const backlinks = getBacklinksByPath(this.taskPath)

    // there are four supported formats:
    // 1. full path wikilink with alias: [[path/to/task|alias]]
    // 2. full path wikilink without alias: [[path/to/task]]
    // 3. file name wikilink with alias: [[task|alias]]
    // 4. file name wikilink without alias: [[task]]
    const regExp = createTaskLinkRegex(this.taskPath, this.taskName)

    for (const backlink of backlinks) {
      const file = getFileByPath(backlink)
      if (file) {
        const editor = getEditorForFile(file)
        if (editor) {
          const content = editor.getValue()
          const newContent = removeTaskLinks(content, regExp)
          if (newContent !== content) {
            editor.setValue(newContent)
          }
        } else {
          const content = await app.vault.read(file)
          // Taken out of the text as it is at the moment of writing, not of the read above.
          if (removeTaskLinks(content, regExp) !== content)
            await app.vault.process(file, (current) => removeTaskLinks(current, regExp))
        }
      }
    }
  }
  async remove() {
    const { app } = GlobalStore.getInstance()

    await this.removeTaskEmbedds()

    const file = getFileByPath(this.taskPath)
    if (file) {
      await app.fileManager.trashFile(file)
    }

    this.cleanup()
  }

  get dates() {
    const dates = []
    if (this.date) {
      dates.push(this.date.format(DATE_FORMAT))
    }
    if (this.due) {
      if (this.date && this.date.isBefore(this.due, 'day')) {
        // adding all the dates between date and due
        let current = this.date.add(1, 'day')
        while (current.isBefore(this.due, 'day')) {
          dates.push(current.format(DATE_FORMAT))
          current = current.add(1, 'day')
        }
        dates.push(this.due.format(DATE_FORMAT))
      } else if (!this.date || !this.date.isSame(this.due, 'day')) {
        dates.push(this.due.format(DATE_FORMAT))
      }
    }
    return dates
  }

  isTaskRelatedToDate(date: dayjs.Dayjs) {
    return this.dates.includes(date.format(DATE_FORMAT))
  }

  initWatcher() {
    if (this.watcherInitialized) {
      return
    }
    this.fileWatcher = new FileWatcher(
      GlobalStore.getInstance().app,
      this.taskPath,
      followAndReload(
        (newPath) => {
          this._taskPath = newPath
          this._taskName = getNameFromPath(newPath)
        },
        () => {
          this.load(true)
          this.loadContent()
        },
        AbeleConfig.getInstance().refreshDelay
      ),
      // The delay above may run out before Obsidian has indexed the note.
      () => void this.load(true)
    )

    this.watcherInitialized = true
  }

  toCreateDTO(): TaskCreateDTO {
    return {
      title: this.title,
      description: this.description,
      createdAt: this.createdAt,
      completedAt: this.completedAt,
      date: this.date,
      dateTime: this.dateTime,
      due: this.due,
      dueTime: this.dueTime,
      recurrence: this.recurrence,
      content: this.content,
      oldProps: this.oldProps,
    }
  }

  cleanTaskData() {
    this.title = ''
    this.description = ''
    this.createdAt = null
    this.completedAt = null
    this.date = null
    this.dateTime = null
    this.due = null
    this.dueTime = null
    this.recurrence = null
    this.priority = null
    this.content = ''
    this.loaded = false
    this.taskNotFound = false
    this.oldProps = {}
  }

  cleanup() {
    this.cleanedUp = true
    this.fileWatcher?.cleanup()
    this.fileWatcher = null
    this.watcherInitialized = false
    this.cleanTaskData()
  }
}
