/** A press in the task's header over properties typed by hand since the header last read them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import dayjs from 'dayjs'
import TaskHeaderView from '@/components/TaskHeader.vue'
import DateTimePickerModal from '@/components/DateTimePickerModal.vue'
import RecurrencePickerModal from '@/components/RecurrencePickerModal.vue'
import Icon from '@/components/obsidian/Icon.vue'
import { TaskHeader } from '@/entities/TaskHeader'
import { parseNoteContent } from '@/helpers/notesUtils'
import { VaultWatcherWrapper } from '@/helpers/VaultWatcherWrapper'
import { AbeleConfig } from '@/services/AbeleConfig'
import { taskHarness, TASK_PATH } from '../helpers/taskHarness'

vi.mock('@/composables/useTimerButton', () => ({
  useTimerButton: () => ({
    showTimerButton: ref(false),
    isTimerActiveForNote: ref(false),
    timerElapsedText: ref(''),
    toggleTimer: vi.fn(),
  }),
}))
vi.mock('@/composables/useScriptButtons', () => ({
  useScriptButtons: () => ({ scriptButtons: ref([]), runButton: vi.fn() }),
}))

let env: ReturnType<typeof taskHarness>
let task: TaskHeader
let view: VueWrapper
const render = async (frontmatter: Record<string, unknown>) => {
  env = taskHarness(frontmatter)
  task = reactive(new TaskHeader({ id: 'header', filePath: TASK_PATH })) as TaskHeader
  view = mount(TaskHeaderView, { props: { task }, shallow: true })
  await flushPromises()
}
const press = async (name: string) => {
  await view
    .findAllComponents(Icon)
    .find((icon) => icon.classes().includes(`abele-task-header-view__${name}`))!
    .trigger('click')
  await flushPromises()
}
/** Typing in the properties: the header hears of it only when the note is saved. */
const type = (from: string, to: string) => {
  expect(env.text()).toContain(from)
  env.editor.setValue(env.text().replace(from, to))
}
const note = () => parseNoteContent(env.file, env.text())

beforeEach(() => {
  vi.stubEnv('TZ', 'Europe/Berlin')
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2028-01-31T10:00:00+01:00'))
  AbeleConfig.getInstance().tasksFolder = 'Tasks'
  vi.spyOn(console, 'debug').mockImplementation(() => {})
})
afterEach(() => {
  view.unmount()
  if (task.watcherInitialized) task.cleanup()
  VaultWatcherWrapper.destroy()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('a header behind the note', () => {
  it('sets the repeat and keeps the due date just typed', async () => {
    await render({ due: '2028-02-01' })
    type('2028-02-01', '2028-03-15')
    await press('recurrence')
    view.findComponent(RecurrencePickerModal).vm.$emit('confirm', 'every week')
    await flushPromises()
    expect(await note()).toMatchObject({ due: '2028-03-15', recurrence: 'every week' })
    expect(task.due.format('YYYY-MM-DD')).toBe('2028-03-15')
  })

  it('sets the date and keeps the repeat and the due date just typed', async () => {
    await render({ due: '2028-02-01', recurrence: 'every day' })
    type('every day', 'every month')
    type('2028-02-01', '2028-03-15')
    await press('date')
    view
      .findComponent(DateTimePickerModal)
      .vm.$emit('confirm', { date: dayjs('2028-03-10'), time: null })
    await flushPromises()
    expect(await note()).toMatchObject({
      date: '2028-03-10',
      due: '2028-03-15',
      recurrence: 'every month',
    })
  })

  it('ticks the task off with the due date just typed, and makes the next one from it', async () => {
    await render({ due: '2028-02-01', recurrence: 'every day' })
    type('2028-02-01', '2028-03-15')
    await press('toggle')
    expect(await note()).toMatchObject({ due: '2028-03-15', completed: '2028-01-31' })
    const next = env.app.vault.getMarkdownFiles().find((file) => file !== env.file)!
    expect(await env.read(next)).toContain("due: '2028-03-16'")
  })

  it('leaves a task finished meanwhile finished, with no second next one', async () => {
    await render({ due: '2028-02-01', recurrence: 'every day' })
    type('type: task\n', "type: task\ncompleted: '2028-01-30'\n")
    await press('toggle')
    expect(await note()).toMatchObject({ completed: '2028-01-30' })
    expect(env.app.vault.getMarkdownFiles()).toHaveLength(1)
    expect(task.completedAt?.format('YYYY-MM-DD')).toBe('2028-01-30')
  })

  it('leaves a date still being typed as it is when something else is changed', async () => {
    await render({ due: '2028-02-01' })
    type("'2028-02-01'", '2028-0')
    await press('recurrence')
    view.findComponent(RecurrencePickerModal).vm.$emit('confirm', 'every week')
    await flushPromises()
    expect(env.text()).toMatch(/due: '?2028-0'?\n/)
    expect(await note()).toMatchObject({ recurrence: 'every week' })
  })

  it('clears dates and repeat together, keeping the words typed since', async () => {
    await render({ date: '2028-02-01', due: '2028-02-03', recurrence: 'every day' })
    type('Water seedlings', 'Water every seedling')
    await press('clear')
    const cleared = await note()
    for (const key of ['date', 'due', 'recurrence']) expect(cleared).not.toHaveProperty(key)
    expect(cleared.content).toContain('Water every seedling')
  })
})
