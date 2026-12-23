import { toValue, watch, type MaybeRefOrGetter } from 'vue'
import { followViewWindow } from '@/helpers/viewDocument'

/** Rebind both when Vue replaces the element and when the host moves it intact. */
export function useViewWindow(
  root: MaybeRefOrGetter<HTMLElement | null | undefined>,
  attach: (el: HTMLElement, win: Window) => () => void
) {
  watch(
    () => toValue(root),
    (el, _, cleanup) => {
      if (el) cleanup(followViewWindow(el, (win) => attach(el, win)))
    },
    { immediate: true, flush: 'post' }
  )
}
