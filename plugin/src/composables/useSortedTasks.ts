import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { Task } from '@/entities/Task'
import type { TasksList } from '@/entities/TasksList'
import { pausedWhileHidden } from '@/helpers/pausedWhileHidden'
import { uiTimers } from '@/helpers/viewDocument'
import { GlobalStore } from '@/stores/GlobalStore'

/** How long the list stands still after a change before it takes the rest of a burst. */
export const TASKS_SETTLE_MS = 250

interface Row {
  path: string
  task: Task
  at: number
}

/**
 * Every task of the vault, latest first, for a panel that is on screen.
 *
 * A task's place is worked out again only when its own dates change, and a reload that leaves
 * them the same moves nothing. The first change of a burst shows at once; the rest, as sync
 * brings them, are taken together. `ties` orders tasks of the same time; left out, they keep the
 * order of the vault.
 */
export function useSortedTasks(
  active: Ref<boolean>,
  ties: (a: string, b: string) => number = () => 0
): ComputedRef<Task[]> {
  const places = new WeakMap<Task, ComputedRef<number | null>>()
  const placeOf = (task: Task): number => {
    let place = places.get(task)
    if (!place) {
      place = computed(() => (task.getTaskDate() ? task.getSortTimestamp() : null))
      places.set(task, place)
    }
    // One with no date stands at the end of today, and today is another day tomorrow.
    return place.value ?? task.getSortTimestamp()
  }

  let last: Row[] = []
  const sort = (): Row[] => {
    const list = GlobalStore.getInstance().tasksList.value as TasksList | null
    const rows: Row[] = []
    for (const [path, task] of list?.tasks.entries() ?? [])
      rows.push({ path, task, at: placeOf(task) })
    rows.sort((a, b) => b.at - a.at || ties(a.path, b.path))
    // The same list again is no news to what is drawn from it.
    if (rows.length !== last.length || rows.some(({ task }, i) => task !== last[i].task))
      last = rows
    return last
  }

  const settling = ref(false)
  let timer: number | undefined
  const settled = () => {
    uiTimers.clearTimeout(timer)
    settling.value = false
  }
  const following = computed(() => active.value && !settling.value)
  const sorted = pausedWhileHidden(following, sort)
  // A deleted task is blank from that moment, so it does not wait for the burst to end.
  let shown: Task[] = []
  const present = pausedWhileHidden(active, () => {
    const list = GlobalStore.getInstance().tasksList.value as TasksList | null
    const tasks = sorted.value
      .filter(({ path, task }) => list?.tasks.get(path) === task)
      .map(({ task }) => task)
    if (tasks.length !== shown.length || tasks.some((task, i) => task !== shown[i])) shown = tasks
    return shown
  })
  watch(sorted, () => {
    if (!active.value) return
    settling.value = true
    uiTimers.clearTimeout(timer)
    timer = uiTimers.setTimeout(settled, TASKS_SETTLE_MS)
  })
  // Seen again, the panel is current at once.
  watch(active, settled, { flush: 'sync' })
  onScopeDispose(() => uiTimers.clearTimeout(timer))
  return present
}
