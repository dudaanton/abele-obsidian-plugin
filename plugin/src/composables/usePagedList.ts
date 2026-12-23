import { followViewWindow, isDomElement } from '@/helpers/viewDocument'
import { computed, hasInjectionContext, inject, ref, watch, type ComputedRef, type Ref } from 'vue'
import { PRINT_MODE } from '@/markdown/printMode'
import { useIntersectionObserver } from '@vueuse/core'
import { inViewNow } from '@/helpers/intersection'

/**
 * Renders a long list one page at a time, growing when a sentinel element scrolls into view.
 *
 * The lists in a note's footer are unbounded: a note attached to a wide group gathers a
 * relation per member, and every relation mounts a component. Measured on a 43k-file vault,
 * one group note produced 100,984 DOM nodes and blocked the main thread for 4.5 seconds —
 * the cost is the DOM, not the data behind it, which took 477ms to gather. Capping what is
 * mounted at a time keeps opening such a note flat regardless of how large the group is.
 *
 * Bind `sentinel` to an element placed after the last rendered item, and render that element
 * only while `hasMore` is true — an observer on a permanently visible sentinel would keep
 * asking for pages that do not exist.
 *
 * Known limitation, shared with the hand-rolled paging in TransactionsList and
 * TimeEntryListView that this generalises: IntersectionObserver reports threshold crossings,
 * not geometry changes, so a sentinel that stays on screen after a page is added does not
 * fire again. Pick a `pageSize` that reliably overflows the viewport and this never surfaces.
 */
export const DEFAULT_PAGE_SIZE = 20

export interface PagedList<T> {
  /** The slice to render: the first `page count × pageSize` entries of the source. */
  visible: ComputedRef<T[]>
  /** True while the source holds more entries than are currently rendered. */
  hasMore: ComputedRef<boolean>
  /** Total number of entries in the source, rendered or not. */
  total: ComputedRef<number>
  /** Bind to the element that marks the end of the rendered items. */
  sentinel: Ref<HTMLElement | null>
  /** Reveals one more page. Called automatically when the sentinel becomes visible. */
  showMore: () => void
  /** Collapses back to a single page — for when the source is refiltered from scratch. */
  reset: () => void
  /**
   * For a list with a search, called with its words each time they change. A search starts
   * from one page; closing it gives back the pages that were drawn before it, so the reader is
   * where they were — and nothing drawn while searching is remembered as how the list was left.
   */
  followSearch: (terms: readonly string[]) => void
}

/** Pages to start with, and where to report the pages drawn: a list under a note keeps them. */
export interface PageMemory {
  initial: number
  record: (pages: number) => void
}

/**
 * @param source getter for the full, already sorted and filtered list
 * @param pageSize how many entries to add per page; tune per list by how costly one entry is
 * @param memory the pages it was left at, and where to report them as they change
 */
export function usePagedList<T>(
  source: () => readonly T[],
  pageSize: number = DEFAULT_PAGE_SIZE,
  memory?: PageMemory
): PagedList<T> {
  const printing = hasInjectionContext() && inject(PRINT_MODE, false)
  const visibleCount = ref(pageSize * Math.max(1, memory?.initial ?? 1))
  /** What was drawn when a search opened, given back when it closes; null with no search. */
  let beforeSearch: number | null = null
  if (memory)
    watch(visibleCount, (count) => {
      if (beforeSearch === null) memory.record(Math.ceil(count / pageSize))
    })

  const all = computed(() => source())
  const visible = computed(() =>
    printing ? Array.from(all.value) : all.value.slice(0, visibleCount.value)
  )
  const hasMore = computed(() => !printing && all.value.length > visibleCount.value)
  const total = computed(() => all.value.length)

  const showMore = (): void => {
    if (hasMore.value) {
      visibleCount.value += pageSize
    }
  }

  const reset = (): void => {
    visibleCount.value = pageSize
  }

  const followSearch = (terms: readonly string[]): void => {
    if (terms.length) {
      beforeSearch ??= visibleCount.value
      visibleCount.value = pageSize
    } else if (beforeSearch !== null) {
      visibleCount.value = beforeSearch
      beforeSearch = null
    }
  }

  const sentinel = ref<HTMLElement | null>(null)
  useIntersectionObserver(sentinel, (entries) => {
    if (inViewNow(entries)) {
      showMore()
    }
  })

  // Native overflow scrolling can reach the end before an observer delivery. Check only
  // scrolls containing this sentinel, against both the scroller and the window viewport.
  watch(sentinel, (element, _, cleanup) => {
    if (!element) return
    const onScroll = (event: Event) => {
      const target = event.target
      if (!hasMore.value || !isDomElement(target) || !target.contains(element)) return
      const box = element.getBoundingClientRect()
      const clip = target.getBoundingClientRect()
      const view = element.ownerDocument.defaultView
      if (
        box.bottom > Math.max(0, clip.top) &&
        box.top < Math.min(view.innerHeight, clip.bottom) &&
        box.right > Math.max(0, clip.left) &&
        box.left < Math.min(view.innerWidth, clip.right)
      )
        showMore()
    }
    cleanup(
      followViewWindow(element, ({ document: doc }) => {
        doc.addEventListener('scroll', onScroll, { capture: true, passive: true })
        return () => doc.removeEventListener('scroll', onScroll, true)
      })
    )
  })

  return { visible, hasMore, total, sentinel, showMore, reset, followSearch }
}
