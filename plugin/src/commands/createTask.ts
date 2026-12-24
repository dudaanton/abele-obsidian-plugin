import { t } from '@/i18n'
import { Task, TaskCreateDTO } from '@/entities/Task'
import { cleanNoteName, pathToWikilink } from '@/helpers/pathsHelpers'
import dayjs from 'dayjs'
import { createTaskEmbedded, getNewTaskPathFromString } from '@/helpers/tasksUtils'
import { getAvailablePath } from '@/helpers/vaultUtils'
import { replaceOnce } from '@/helpers/editorHelpers'
import { Editor, Notice } from 'obsidian'

const DEFAULT_TASK_NAME = 'New Task'

export const createTask = async (
  data?: TaskCreateDTO,
  focus = true,
  /** `beforeWrite` runs with nothing left to wait for before the note is written; it may throw. */
  options: { rethrowWriteError?: boolean; beforeWrite?: () => void } = {}
): Promise<{ task: Task; wikilink: string }> => {
  console.debug(data)
  const availablePath = await getAvailablePath(
    getNewTaskPathFromString(data?.title ?? DEFAULT_TASK_NAME)
  )
  if (!availablePath) {
    new Notice(t('area.failedToDetermineAvailablePathForTheNewTask'), 3000)
    return
  }

  let wikilink = pathToWikilink(availablePath)

  let taskModel: Task

  if (data) {
    taskModel = new Task({ ...data, createdAt: data.createdAt ?? dayjs(), id: '', wikilink })
  } else {
    taskModel = new Task({ id: '', wikilink, createdAt: dayjs() })
  }

  await taskModel.writeTaskToFile(focus, true, {
    rethrow: options.rethrowWriteError,
    beforeWrite: options.beforeWrite,
    newNote: {
      path: availablePath,
      created: (path) => {
        wikilink = pathToWikilink(path)
      },
    },
  })

  return { task: taskModel, wikilink }
}

export const createTaskAndInsert = async (editor: Editor) => {
  if (!editor) {
    new Notice(t('area.noActiveMarkdownEditorFound'), 3000)
    return
  }

  const cursor = editor.getCursor()
  const shouldCreateNewLine = cursor.ch > 0
  const selection = editor.getSelection()

  const availablePath = await getAvailablePath(
    getNewTaskPathFromString(cleanNoteName(selection) || DEFAULT_TASK_NAME)
  )
  if (!availablePath) {
    new Notice(t('area.failedToDetermineAvailablePathForTheNewTask'), 3000)
    return
  }

  const wikilink = pathToWikilink(availablePath)

  const embedded = (link: string) =>
    `${shouldCreateNewLine ? '\n' : ''}${createTaskEmbedded(link)}\n`
  const taskEmbedded = embedded(wikilink)

  if (selection) {
    editor.replaceSelection(taskEmbedded)
  } else {
    // If no selection, just insert the linkPath at the cursor position
    editor.replaceRange(taskEmbedded, cursor)
  }

  // setting cursor to the beginning of the next line
  editor.setSelection({ line: cursor.line + (shouldCreateNewLine ? 2 : 1), ch: 0 })

  const taskModel = new Task({ id: '', wikilink, createdAt: dayjs() })
  if (selection) {
    taskModel.title = selection.split('\n')[0] || DEFAULT_TASK_NAME
    taskModel.description = selection.split('\n').slice(1).join('\n') || ''
    taskModel.content = selection
  }

  try {
    return await taskModel.writeTaskToFile(true, true, {
      rethrow: true,
      newNote: {
        path: availablePath,
        // Before the note opens in place of this one.
        created: (path) => {
          if (path !== availablePath)
            replaceOnce(editor, taskEmbedded, embedded(pathToWikilink(path)))
        },
      },
    })
  } catch (error) {
    // The words have already given way to the link: with no task to hold them, they go back.
    console.debug('The task was not written, its words return to the note', error)
    replaceOnce(editor, taskEmbedded, selection)
  }
}
