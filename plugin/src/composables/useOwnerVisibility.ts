import {
  getCurrentInstance,
  onScopeDispose,
  onUpdated,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue'

// A visible-to-visible move need not cross an intersection threshold. Refresh the
// clocks together, with one host subscription for the entire leaf.
const leaves = new WeakMap<HTMLElement, { refresh: Set<() => void>; stop: () => void }>()
function followLeaf(el: HTMLElement, observe: () => void) {
  const leaf = el.closest<HTMLElement>('.workspace-leaf-content')
  if (!leaf?.onWindowMigrated) return
  let group = leaves.get(leaf)
  if (!group) {
    const refresh = new Set<() => void>()
    const stop = leaf.onWindowMigrated(() => refresh.forEach((update) => update()))
    group = { refresh, stop }
    leaves.set(leaf, group)
  }
  group.refresh.add(observe)
  return () => {
    group.refresh.delete(observe)
    if (!group.refresh.size) {
      group.stop()
      leaves.delete(leaf)
    }
  }
}

/** A viewport observer belongs to the element's document, not the plugin's main window. */
export function useOwnerVisibility(
  target: MaybeRefOrGetter<HTMLElement | null | undefined>,
  onVisibility?: (visible: boolean) => void
) {
  const visible = shallowRef(false)
  let element: HTMLElement | null | undefined
  let doc: Document | undefined
  let observer: IntersectionObserver | undefined
  const report = (value: boolean) => {
    visible.value = value
    onVisibility?.(value)
  }
  const observe = () => {
    const next = toValue(target)
    if (element === next && doc === next?.ownerDocument) return
    observer?.disconnect()
    observer = undefined
    element = next
    doc = next?.ownerDocument
    if (visible.value) report(false)
    if (!next || !doc) return
    const owner = doc
    const win = owner.defaultView
    const Observer = win?.IntersectionObserver
    // Hosts without intersection reporting should keep a visible display live, not frozen.
    if (!Observer) {
      report(true)
      return
    }
    // A detached view can be adopted before Vue updates. An explicit document root
    // would never report the first intersection in the destination viewport.
    observer = new Observer((entries) => {
      if (element !== next || doc !== owner) return
      const latest = entries.reduce<IntersectionObserverEntry | undefined>(
        (last, entry) => (!last || entry.time >= last.time ? entry : last),
        undefined
      )
      if (latest) report(latest.isIntersecting)
    })
    observer.observe(next)
  }
  const stop = watch(
    () => toValue(target),
    (el, _, cleanup) => {
      observe()
      const leave = el && followLeaf(el, observe)
      if (leave) cleanup(leave)
    },
    { immediate: true, flush: 'post' }
  )
  // Teleport can adopt the same node into another document without replacing the template ref.
  if (getCurrentInstance()) onUpdated(observe)
  onScopeDispose(() => {
    stop()
    observer?.disconnect()
    element = undefined
    doc = undefined
  })
  return visible
}
