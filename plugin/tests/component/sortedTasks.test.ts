import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, reactive, ref, watch, type ComputedRef } from 'vue'
import dayjs from '@/helpers/dateLibrary'
import Footer from '@/components/Footer.vue'
import TimelineSidebar from '@/components/TimelineSidebar.vue'
import TodoList from '@/components/TodoList.vue'
import TodoSidebar from '@/components/TodoSidebar.vue'
import Timeline from '@/components/Timeline.vue'
import { useSortedTasks } from '@/composables/useSortedTasks'
import { Task } from '@/entities/Task'
import { GlobalStore } from '@/stores/GlobalStore'
import { configureAbele, useVault } from '../helpers/testEnv'
import { installFakeIntersectionObserver } from '../helpers/fakeIntersectionObserver'

let view: VueWrapper | undefined
let tasks: Map<string, Task>
const day = (n: number) => dayjs('2030-01-01').add(n, 'day')
const add = (n: number, dates: { created?: number; due?: number }) =>
  tasks.set(
    `Tasks/${n}.md`,
    reactive(
      new Task({
        wikilink: `[[Tasks/${n}]]`,
        createdAt: dates.created === undefined ? undefined : day(dates.created),
        due: dates.due === undefined ? undefined : day(dates.due),
      })
    ) as Task
  )
const names = (list: Task[]) => list.map((task) => Number(task.taskPath.match(/(\d+)\.md/)![1]))

beforeEach(() => {
  vi.useFakeTimers()
  useVault([])
  configureAbele().applySettings(undefined)
  installFakeIntersectionObserver()
  tasks = reactive(new Map<string, Task>()) as Map<string, Task>
  GlobalStore.getInstance().tasksList.value = { tasks } as never
})
afterEach(() => {
  view?.unmount()
  GlobalStore.getInstance().tasksList.value = null
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each([
  ['Todo', TodoSidebar, TodoList, 'created' as const],
  ['Timeline', TimelineSidebar, Timeline, 'due' as const],
])('works out the place of the changed task alone: %s', async (_name, panel, list, date) => {
  for (let n = 0; n < 1000; n++) add(n, { [date]: n % 300 })
  const place = vi.spyOn(Task.prototype, 'getSortTimestamp')
  view = mount(panel, {
    props: { active: true },
    global: { stubs: { TodoList: true, Timeline: true, Calendar: true } },
  })
  expect(place).toHaveBeenCalledTimes(1000)
  const shown = () => names(view!.getComponent(list).props('tasks') as Task[])
  const before = shown()
  expect(before.slice(0, 3)).toEqual([299, 599, 899])

  // Read from its note again with the same dates, as every edit of it does.
  place.mockClear()
  const task = tasks.get('Tasks/500.md')!
  if (date === 'created') task.createdAt = day(200)
  else task.due = day(200)
  await nextTick()
  expect(shown()).toEqual(before)
  expect(place.mock.calls.length).toBeLessThanOrEqual(1)

  if (date === 'created') task.createdAt = day(400)
  else task.due = day(400)
  await nextTick()
  expect(shown()[0]).toBe(500)
  expect(place.mock.calls.length).toBeLessThanOrEqual(2)
})

function sortedIn(active = ref(true)) {
  let sorted!: ComputedRef<Task[]>
  const rebuilds = vi.fn()
  view = mount(
    defineComponent({
      setup() {
        sorted = useSortedTasks(active)
        watch(sorted, rebuilds, { flush: 'sync' })
        return () => sorted.value.length
      },
    })
  )
  return { sorted: () => names(sorted.value), rebuilds, active }
}

it('shows the first change at once and takes the rest of a burst together', async () => {
  for (let n = 0; n < 100; n++) add(n, { due: n })
  const { sorted, rebuilds } = sortedIn()
  for (let n = 0; n < 100; n++) {
    tasks.get(`Tasks/${n}.md`)!.due = day(1000 - n)
    await vi.advanceTimersByTimeAsync(5)
    if (n === 0) expect(sorted()[0]).toBe(0)
  }
  await vi.advanceTimersByTimeAsync(250)
  expect(rebuilds.mock.calls.length).toBeLessThanOrEqual(4)
  expect(sorted()).toEqual(Array.from({ length: 100 }, (_, n) => n))
  // Settled, it answers at once again, a new or a deleted task included.
  await vi.advanceTimersByTimeAsync(500)
  tasks.delete('Tasks/0.md')
  await nextTick()
  expect(sorted()[0]).toBe(1)
})

it.each([
  ['Todo', TodoSidebar, TodoList, 'created' as const],
  ['Timeline', TimelineSidebar, Timeline, 'due' as const],
])(
  'drops each deleted task at once, in the middle of a burst: %s',
  async (_n, panel, list, date) => {
    for (let n = 0; n < 5; n++) add(n, { [date]: n })
    view = mount(panel, {
      props: { active: true },
      global: { stubs: { TodoList: true, Timeline: true, Calendar: true } },
    })
    const shown = () => names(view!.getComponent(list).props('tasks') as Task[])
    const remove = async (n: number) => {
      const task = tasks.get(`Tasks/${n}.md`)!
      task.cleanup()
      tasks.delete(`Tasks/${n}.md`)
      await nextTick()
    }
    await remove(4)
    expect(shown()).toEqual([3, 2, 1, 0])
    await vi.advanceTimersByTimeAsync(20)
    await remove(2)
    expect(shown()).toEqual([3, 1, 0])
    await vi.advanceTimersByTimeAsync(20)
    await remove(3)
    expect(shown()).toEqual([1, 0])
    await vi.advanceTimersByTimeAsync(500)
    expect(shown()).toEqual([1, 0])
  }
)

it('shows no dated task in Todo once it is deleted in the middle of a burst', async () => {
  add(0, { created: 0 })
  add(1, { due: 1 })
  view = mount(TodoSidebar, { props: { active: true }, global: { stubs: { TodoList: true } } })
  add(2, { created: 2 })
  await nextTick()
  tasks.get('Tasks/1.md')!.cleanup()
  tasks.delete('Tasks/1.md')
  await nextTick()
  expect(names(view.getComponent(TodoList).props('tasks') as Task[])).toEqual([2, 0])
})

it('is current the moment the panel is seen again, even in the middle of a burst', async () => {
  for (let n = 0; n < 3; n++) add(n, { due: n })
  const { sorted, active } = sortedIn()
  tasks.get('Tasks/0.md')!.due = day(10)
  await nextTick()
  active.value = false
  tasks.get('Tasks/1.md')!.due = day(20)
  await nextTick()
  expect(sorted()).toEqual([0, 2, 1])
  active.value = true
  expect(sorted()).toEqual([1, 0, 2])
})

it('keeps the tasks with no date at the end of whatever day it is', async () => {
  vi.setSystemTime(day(5).hour(12).toDate())
  add(0, {})
  add(1, { due: 6 })
  const { sorted } = sortedIn()
  expect(sorted()).toEqual([1, 0])
  vi.setSystemTime(day(9).hour(12).toDate())
  add(2, { due: 7 })
  await nextTick()
  expect(sorted()).toEqual([0, 2, 1])
})

it('asks each task under a note for its place once', () => {
  for (let n = 0; n < 200; n++) add(n, { due: n % 50 })
  const place = vi.spyOn(Task.prototype, 'getSortTimestamp')
  view = mount(Footer, {
    props: {
      footer: {
        loaded: true,
        load: () => {},
        filePath: 'Notes/Sample.md',
        type: 'note',
        noteRelations: new Proxy(
          { tasks },
          { get: (target, key) => (key === 'tasks' ? target.tasks : new Map()) }
        ),
      } as never,
    },
    shallow: true,
  })
  expect(place).toHaveBeenCalledTimes(200)
  expect(names(view.getComponent(Timeline).props('tasks') as Task[]).slice(0, 2)).toEqual([49, 99])
})
