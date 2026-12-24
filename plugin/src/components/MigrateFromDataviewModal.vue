<template>
  <ObsidianModal :title="t('screens.dataview.title')" @close="emit('close')">
    <div class="abele-migrate-dv-modal">
      <!-- Which tasks, until they are made into notes: then the window is the report alone. The
           plugin's ID is asked for only when Dataview was not found under its usual one. -->
      <template v-if="!processing && !completed">
        <Setting
          class="abele-migrate-dv-modal__setting"
          :name="t('screens.dataview.which')"
          :desc="t('screens.dataview.whichDesc')"
        >
          <Input v-model="query" placeholder='TASK where contains(tags, "#task")' as-text-area />
        </Setting>
        <Setting
          v-if="missingPlugin"
          class="abele-migrate-dv-modal__setting"
          :name="t('screens.dataview.id')"
          :desc="t('screens.dataview.idDesc')"
        >
          <Input v-model="dataviewId" placeholder="dataview" />
        </Setting>
      </template>

      <RunReport
        v-if="processing || completed"
        class="abele-migrate-dv-modal__report"
        :running="processing"
        :percent="percent"
        :finished="completed"
        :status="processing ? processingText : t('screens.dataview.made')"
        :facts="facts"
      />
      <FoundList
        v-else-if="searching || dvTasks || searchError"
        class="abele-migrate-dv-modal__found"
        icon="list-checks"
        :state="searching ? 'working' : searchError ? 'error' : dvTasks?.length ? 'list' : 'none'"
        :working-title="t('screens.dataview.working')"
        :none-title="t('screens.dataview.noneTitle')"
        :none-text="t('screens.dataview.noneText')"
        :error-title="missingPlugin ? t('screens.dataview.off') : t('screens.dataview.notRun')"
        :error-text="searchError"
        :summary="summary"
      >
        <!-- A task a line: an open ring, its words, and faint after them the note it sits in. -->
        <TreeItem
          v-for="(task, i) in shownTasks"
          :key="i"
          :text="task.text"
          :note="noteName(task.path)"
          icon="circle"
          plain
          flush
          role="listitem"
          class="abele-migrate-dv-modal__task"
        />
        <ObsidianButton
          v-if="(dvTasks?.length ?? 0) > shownTasks.length"
          quiet
          class="abele-migrate-dv-modal__more"
          :text="
            t('screens.dataview.showMore', { count: (dvTasks?.length ?? 0) - shownTasks.length })
          "
          :tooltip="t('screens.dataview.showMoreTip')"
          @click="allTasks = true"
        />
      </FoundList>
    </div>
    <template #footer>
      <ObsidianButton
        v-if="completed"
        :text="t('screens.common.done')"
        :tooltip="t('screens.common.closeWindow')"
        accent
        @click="emit('close')"
      />
      <template v-else>
        <ObsidianButton
          :text="dvTasks ? t('screens.dataview.again') : t('screens.dataview.find')"
          :tooltip="t('screens.dataview.findTip')"
          :accent="!dvTasks?.length"
          :disabled="searching || processing"
          @click="search"
        />
        <ObsidianButton
          v-if="dvTasks?.length && !completed"
          :text="t('screens.dataview.make', { count: dvTasks.length })"
          :tooltip="t('screens.dataview.makeTip')"
          accent
          :loading="processing"
          :disabled="searching || processing"
          @click="promptProceeding"
        />
      </template>
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { confirmDialog } from '@/components/obsidian/dialogs'
import ObsidianModal from './obsidian/Modal.vue'
import ObsidianButton from './obsidian/Button.vue'
import Setting from './obsidian/Setting.vue'
import Input from './obsidian/Input.vue'
import TreeItem from './obsidian/TreeItem.vue'
import FoundList from './obsidian/FoundList.vue'
import RunReport from './obsidian/RunReport.vue'
import { computed, ref } from 'vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { TFile } from 'obsidian'
import { createTask } from '@/commands/createTask'
import { createTaskEmbedded, getRecurrentTaskTitle } from '@/helpers/tasksUtils'
import dayjs from 'dayjs'
import { DATE_FORMAT } from '@/constants/dates'
import { extractDateFromFilename } from '@/helpers/datesHelper'

interface Position {
  start: {
    col: number
    line: number
    offset: number
  }
  end: {
    col: number
    line: number
    offset: number
  }
}

interface DVTask {
  text: string
  path: string
  position: Position
}

interface ParsedTask {
  text: string
  tags: string[]
  recurrence: string | null
  due: string | null
  completedAt: string | null
  scheduled: string | null
}

const dataviewId = ref('dataview')
const query = ref('TASK where contains(tags, "#task")')
const dvTasks = ref<DVTask[] | null>(null)

const searching = ref(false)
const processing = ref(false)
const completed = ref(false)

const searchError = ref('')
/** Dataview was not found under the ID tried, so the window asks for the one it has. */
const missingPlugin = ref(false)
const allTasks = ref(false)
const shownTasks = computed(() =>
  allTasks.value ? (dvTasks.value ?? []) : (dvTasks.value ?? []).slice(0, 8)
)

/** The note a task sits in, by its name alone: the row has room for the words first. */
const noteName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '')

/** How many tasks, and from how many notes. */
const summary = computed(() => {
  const tasks = dvTasks.value?.length ?? 0
  const notes = new Set(dvTasks.value?.map((task) => task.path)).size
  return t('screens.dataview.summary', {
    found: t('screens.common.inNotes', {
      items: t('screens.dataview.tasks', { count: tasks }),
      count: notes,
    }),
  })
})

const search = async () => {
  searching.value = true
  processing.value = false
  completed.value = false

  const { app } = GlobalStore.getInstance()

  const dv = (app as any).plugins?.plugins?.[dataviewId.value]

  searchError.value = ''
  dvTasks.value = null
  missingPlugin.value = !dv
  if (!dv) {
    searchError.value = t('screens.dataview.missing', { id: dataviewId.value })
    searching.value = false
    return
  }

  try {
    const res = await dv.api.query(query.value)
    if (res.error) throw res.error

    const tasks = res.value?.values
    if (!tasks || !Array.isArray(tasks) || !tasks[0].task)
      throw new Error(t('screens.dataview.noTasks'))

    dvTasks.value = tasks
  } catch (e) {
    searchError.value = e instanceof Error ? e.message : String(e)
    console.error(e)
  }

  searching.value = false
}

// const removeTextAtPosition = (content: string, position: Position): string => {
//   const start = position.start.offset
//   let end = position.end.offset
//
//   if (content.startsWith('\r\n', end)) {
//     end += 2
//   } else if (content.startsWith('\n', end)) {
//     end += 1
//   }
//
//   return content.slice(0, start) + content.slice(end)
// }

const LIST_MARK = /^[ \t>]*(?:[-*+]|\d+[.)])\s+\[.\]\s*/
const oneLine = (text: string) => text.replace(/[\s>]+/g, ' ').trim()

/**
 * Where the task stands in the note as it is now: where Dataview saw it or, when the note was
 * written to since, the one other place that has it. Null when that cannot be told for certain.
 * All its lines have to be there, and nothing more on the last one: what is replaced is never
 * anything but the task, nor a part of a longer one.
 */
const findTask = (content: string, task: DVTask): { start: number; end: number } | null => {
  const { start, end } = task.position
  const length = end.offset - start.offset
  const words = oneLine(task.text)
  const standsAt = (at: number) => {
    const text = content.slice(at, at + length)
    const mark = LIST_MARK.exec(text)?.[0]
    if (mark === undefined || !/^[ \t]*(?:\r?\n|$)/.test(content.slice(at + length))) return false
    const line = oneLine(text.slice(mark.length))
    // A block id at the end may be missing from the words Dataview gives.
    return line === words || line.replace(/ \^[\w-]+$/, '') === words
  }
  if (standsAt(start.offset)) return { start: start.offset, end: end.offset }

  const places: number[] = []
  for (const line of content.matchAll(/^([ \t>]*?)(?=(?:[-*+]|\d+[.)])\s+\[.\])/gm)) {
    const at = line.index + line[0].length
    if (standsAt(at)) places.push(at)
  }
  return places.length === 1 ? { start: places[0], end: places[0] + length } : null
}

const parseTask = (line: string): ParsedTask => {
  let text = line
  const tags: string[] = []

  const tagRegex = /#([\w-]+)/g
  text = text.replace(tagRegex, (_, tag) => {
    tags.push(tag)
    return ''
  })

  const extractAndRemove = (regex: RegExp): string | null => {
    const match = text.match(regex)
    if (match && match[1]) {
      text = text.replace(match[0], '')
      return match[1].trim()
    }
    return null
  }

  const recurrence = extractAndRemove(/🔁\s+([^📅✅⏳]+)/u)
  const due = extractAndRemove(/📅\s+(\d{4}-\d{2}-\d{2})/)
  const completedAt = extractAndRemove(/✅\s+(\d{4}-\d{2}-\d{2})/)
  const scheduled = extractAndRemove(/⏳\s+(\d{4}-\d{2}-\d{2})/)

  return {
    text: text.trim().replace(/\s{2,}/g, ' '),
    tags,
    recurrence,
    due,
    completedAt,
    scheduled,
  }
}

const promptProceeding = async () => {
  if (
    await confirmDialog({
      title: t('screens.dataview.askTitle'),
      message: t('screens.dataview.ask'),
      confirmText: t('screens.dataview.proceed'),
      confirmTooltip: t('screens.dataview.proceedTip'),
    })
  ) {
    await createTasksNotes()
  }
}

const processedTasksSuccessfully = ref(0)
const processedTasksFailed = ref(0)

const createTasksNotes = async () => {
  if (!dvTasks.value) return

  const tasks = [...dvTasks.value]

  tasks.sort((a, b) => {
    // offset biggest to smallest
    return b.position.start.offset - a.position.start.offset
  })

  completed.value = false
  processing.value = true
  processedTasksSuccessfully.value = 0
  processedTasksFailed.value = 0

  const { app } = GlobalStore.getInstance()

  for (const task of tasks) {
    const parsedTask = parseTask(task.text)

    const note = app.vault.getAbstractFileByPath(task.path)
    if (!(note instanceof TFile)) {
      processedTasksFailed.value += 1
      continue
    }

    console.debug(note)

    const noteCache = app.metadataCache.getFileCache(note)

    if (!noteCache) {
      processedTasksFailed.value += 1
      continue
    }

    let createdAt: dayjs.Dayjs

    if (noteCache.frontmatter?.created) {
      const date = dayjs(noteCache.frontmatter.created, DATE_FORMAT)

      if (date?.isValid()) {
        createdAt = date
      }
    }

    if (!createdAt) {
      const date = extractDateFromFilename(note.basename)

      if (date?.isValid()) {
        createdAt = date
      }
    }

    if (!createdAt) {
      createdAt = dayjs(note.stat.ctime)
    }

    let completedAt: dayjs.Dayjs

    if (parsedTask.completedAt) {
      const date = dayjs(parsedTask.completedAt, DATE_FORMAT)

      if (date?.isValid()) {
        completedAt = date
      }
    }

    let scheduled: dayjs.Dayjs

    if (parsedTask.scheduled) {
      const date = dayjs(parsedTask.scheduled, DATE_FORMAT)

      if (date?.isValid()) {
        scheduled = date
      }
    }

    let due: dayjs.Dayjs

    if (parsedTask.due) {
      const date = dayjs(parsedTask.due, DATE_FORMAT)

      if (date?.isValid()) {
        due = date
      }
    }

    let replaced = false
    try {
      if (!findTask(await app.vault.read(note), task))
        throw new Error(`The task is no longer in ${task.path}`)
      const createdTask = await createTask(
        {
          title: getRecurrentTaskTitle(parsedTask.text),
          createdAt,
          completedAt,
          date: scheduled,
          due,
          recurrence: parsedTask.recurrence,
          content: parsedTask.text,
          oldProps: {
            tags: parsedTask.tags,
          },
        },
        false,
        // The words leave the note only for a task that is really there.
        { rethrowWriteError: true }
      )
      if (createdTask) {
        const taskEmbedded = createTaskEmbedded(createdTask.wikilink)
        await app.vault.process(note, (current) => {
          const place = findTask(current, task)
          if (!place) return current
          replaced = true
          return current.slice(0, place.start) + taskEmbedded + current.slice(place.end)
        })
      }
    } catch (error) {
      // The change may have been worked out and then not written.
      replaced = false
      console.error('Could not make a task note from a Dataview task', error)
    }
    if (!replaced) {
      processedTasksFailed.value += 1
      continue
    }

    processedTasksSuccessfully.value += 1
  }

  processing.value = false
  completed.value = true
}

const percent = computed(() => {
  const total = dvTasks.value?.length ?? 0
  return total
    ? Math.round(((processedTasksSuccessfully.value + processedTasksFailed.value) / total) * 100)
    : undefined
})
const facts = computed(() =>
  [
    { label: t('screens.dataview.madeCount'), value: processedTasksSuccessfully.value },
    { label: t('screens.common.failed'), value: processedTasksFailed.value },
  ].filter((fact) => fact.value)
)

const processingText = computed(() => {
  return t('screens.dataview.making', {
    done: processedTasksSuccessfully.value + processedTasksFailed.value,
    total: dvTasks.value?.length || 0,
  })
})

const emit = defineEmits<{
  (e: 'close'): void
}>()
</script>

<style lang="scss">
.abele-migrate-dv-modal__report,
.abele-migrate-dv-modal__found {
  margin-top: var(--size-4-2);
}

// The task's words are what is read; the note it sits in stays faint after them, and goes under
// them where the window is narrow rather than squeezing beside them.
.abele-migrate-dv-modal__task {
  .abele-tree-item__inner {
    flex-wrap: wrap;
  }

  // Never wider than what is left beside the ring, so a long task wraps by it, not under it.
  .abele-tree-item__text {
    max-width: calc(100% - var(--icon-xs) - var(--size-4-1));
    color: var(--text-normal);
  }

  .abele-tree-item__note {
    flex: 1 1 10em;
  }

  // On a phone the note always takes a line of its own, starting under the words, not the ring.
  body.is-phone & .abele-tree-item__note {
    flex-basis: 100%;
    padding-inline-start: calc(var(--icon-xs) + var(--size-4-1));
  }
}

.abele-migrate-dv-modal .abele-migrate-dv-modal__more {
  align-self: flex-start;
  margin-top: var(--size-2-2);
  font-size: var(--font-ui-small);
}
</style>
