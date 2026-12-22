import { isDomElement, isHtmlElement } from '@/helpers/viewDocument'
/**
 * Everything the quick button watches to know whether it is there, whether it is tucked away,
 * and where it rests. `QuickButton.vue` draws it and handles the finger.
 *
 * The page is read, not told: where a field has focus, whether words are selected, whether a
 * dialog or a drawer is open, what is at the bottom of the screen. So a new dialog or bar
 * elsewhere in the plugin needs nothing from here to be respected — as long as it is a dialog,
 * or named among the obstacles in `context.ts`.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { Platform, type App, type EventRef, type View } from 'obsidian'
import { settingsSlice } from '@/composables/settingsSlice'
import { KEYBOARD_EVENTS, TYPED, keyboardVar } from '@/modal/keyboard'
import { safeAreaBottom } from '@/modal/keyboardLift'
import { quickButtonSettingsFrom } from './settings'
import { boxOf, obstacles, quickContext, type QuickContext } from './context'
import { buttonTop, restLine } from './placement'
import { ScrollWatch, goneReason, type QuickPlatform } from './visibility'

/** A view that can say it is busy, or how far into itself the reader is. */
interface QuickAware {
  quickButtonBusy?: () => boolean
  quickButtonProgress?: () => number | null
  /** The view is read to the edges of the screen: the button rests tucked away there. */
  quickButtonTucked?: () => boolean
}

const aware = (view: View | null): QuickAware => (view ?? {}) as QuickAware

const platformNow = (): QuickPlatform =>
  Platform.isPhone ? 'phone' : Platform.isMobile ? 'tablet' : 'desktop'

/** How long a book that has just come to the front is left to find its place. */
const SETTLING_MS = 2000

/**
 * Put away by a swipe toward its edge, on this device only: a phone's screen is not the
 * tablet's, so it is kept in Obsidian's per-device storage, not in the synced settings.
 */
export const AWAY_KEY = 'abele-quick-button-away'

/** The scroll, in pixels taken together, that tucks the button away or brings it back. */
const SCROLL_STEP = 32

/** A theme's spacing step as a number of pixels, for arithmetic. */
function step(doc: Document, name: string, fallback: number): number {
  const value = parseFloat(doc.defaultView?.getComputedStyle(doc.body).getPropertyValue(name) ?? '')
  return Number.isFinite(value) && value > 0 ? value : fallback
}

export function useQuickButton(app: App, button: Ref<HTMLElement | null | undefined>) {
  let doc = document
  let win = window
  const drawerBody = shallowRef<HTMLElement | null>(null)
  const settings = settingsSlice((config) => quickButtonSettingsFrom(config.quickButton))

  const context = shallowRef<QuickContext>({ view: null, drawer: 'closed' })
  const typing = ref(false)
  const keyboard = ref(0)
  const selection = ref(false)
  const dialog = ref(false)
  const hiddenNav = ref(false)
  /** Tucked away by a scroll down or a page turned forward. */
  const scrolledAway = ref(false)
  /** Put away by a swipe, until it is tapped — whatever is scrolled or opened meanwhile. */
  const away = ref(!!app.loadLocalStorage?.(AWAY_KEY))
  const platform = platformNow()

  const busy = computed(() => {
    const view = aware(context.value.view)
    return typeof view.quickButtonBusy === 'function' ? !!view.quickButtonBusy() : false
  })

  const gone = computed(() =>
    goneReason({
      enabled: settings.value.enabled,
      platform,
      tablet: settings.value.tablet,
      typing: typing.value,
      keyboard: keyboard.value,
      selection: selection.value,
      dialog: dialog.value,
      drawer: context.value.drawer,
      viewBusy: busy.value,
    })
  )

  const restsTucked = computed(() => {
    const view = aware(context.value.view)
    return typeof view.quickButtonTucked === 'function' ? !!view.quickButtonTucked() : false
  })

  const tucked = computed(
    () => away.value || scrolledAway.value || hiddenNav.value || restsTucked.value
  )

  /**
   * The home indicator's height. Measured by an element put on the page and taken off, which the
   * page's own watcher would hear — so once, and again only when the window changes size.
   */
  let insetBottom = 0
  const measureInsets = () => {
    insetBottom = safeAreaBottom(doc)
  }

  /** The line it last rested on, for the drag to measure its lift from. */
  const line = ref(0)

  const place = () => {
    const el = button.value
    if (!el || gone.value) return
    const size = el.offsetHeight || 52
    const gap = step(doc, '--size-4-3', 12)
    const column = { left: el.offsetLeft, right: el.offsetLeft + size }
    const bars = obstacles(doc, context.value.view)
    observeLayout(bars)
    const shown = bars.filter((o) => o.getClientRects().length > 0)
    // Above the home indicator where nothing else is at the bottom — a tablet has no navigation bar.
    const nativeBar = doc.body.matches('.is-sidebar-web-view.has-native-chrome')
      ? doc.body.matches('.is-android')
        ? doc.querySelector('.has-native-bottom-bar')
          ? insetBottom + 72
          : 0
        : step(doc, '--native-toolbar-clearance', 76)
      : 0
    const bottom = win.innerHeight - Math.max(nativeBar, insetBottom)
    line.value = restLine(shown.map(boxOf), column, bottom)
    const header = context.value.view?.containerEl.querySelector<HTMLElement>('.view-header')
    const ceiling = Math.max(0, header ? header.getBoundingClientRect().bottom : 0) + gap
    const top = buttonTop({ line: line.value, size, gap, lift: settings.value.lift, ceiling })
    el.style.setProperty('--abele-floating-button-top', `${top}px`)
  }

  let frame = 0
  const schedule = () => {
    if (frame) return
    frame = win.requestAnimationFrame(() => {
      frame = 0
      if (gone.value || doc.visibilityState === 'hidden') {
        sizeWatch.disconnect()
        sized.clear()
        return
      }
      place()
    })
  }

  const scroll = new ScrollWatch(SCROLL_STEP)
  /** When the view in front last changed. */
  let arrivedAt = 0
  const refreshContext = () => {
    const next = quickContext(app)
    if (next.view !== context.value.view) {
      arrivedAt = Date.now()
      scroll.reset()
      scrolledAway.value = false
    }
    if (next.view !== context.value.view || next.drawer !== context.value.drawer)
      context.value = next
    const target =
      next.drawer === 'quick' ? (next.view?.containerEl.ownerDocument ?? document) : document
    if (target !== doc) {
      detach()
      doc = target
      win = doc.defaultView ?? window
      drawerBody.value = doc === document ? null : doc.body
      heightSeen = false
      attach()
    }
    schedule()
  }

  /**
   * Whether the keyboard is up. Obsidian's iPhone app says so itself, writing its height and
   * taking it away again — and there the editor can keep its focus with the keyboard put away,
   * so once that height has been seen it is the only word taken. Elsewhere (Android, the
   * emulator) a field with focus is what brings the keyboard up.
   */
  let heightSeen = false
  const readTyping = () => {
    const active = doc.activeElement as HTMLElement | null
    const focused = !!active && active !== doc.body && active.matches(TYPED)
    typing.value = focused && !heightSeen
  }
  const readKeyboard = () => {
    keyboard.value = keyboardVar(doc)
    if (keyboard.value > 0) heightSeen = true
    readTyping()
  }
  const readSelection = () => {
    const sel = doc.getSelection()
    const inside = sel?.anchorNode ? button.value?.contains(sel.anchorNode) : false
    selection.value = !!sel && !sel.isCollapsed && sel.rangeCount > 0 && !inside
  }
  const readBody = () => {
    dialog.value = !!doc.body.querySelector(':scope > .modal-container')
    hiddenNav.value = doc.body.classList.contains('is-hidden-nav')
    refreshContext()
  }

  /** Each scroller gets a key of its own, so a list beside the page does not add to it. */
  const keys = new WeakMap<EventTarget, string>()
  let nextKey = 0
  const onScroll = (event: Event) => {
    const target = event.target as HTMLElement | Document | null
    const el = isHtmlElement(target) ? target : null
    const root = context.value.view?.containerEl
    if (!el || !root || !root.contains(el)) return
    let key = keys.get(el)
    if (!key) keys.set(el, (key = `s${nextKey++}`))
    const said = scroll.feed(key, el.scrollTop)
    if (said) scrolledAway.value = said === 'tuck'
  }

  // A book is read by turning pages, not by scrolling: forward tucks it, back brings it back.
  // Not in the first moments a book is in front, while it opens at the place it was left.
  watch(
    () => {
      const view = context.value.view
      const progress = aware(view).quickButtonProgress
      const at = typeof progress === 'function' ? progress.call(view) : null
      return { view, at: typeof at === 'number' ? at : null }
    },
    (now, before) => {
      if (now.view !== before?.view || now.at === null || before?.at == null) return
      if (Date.now() - arrivedAt < SETTLING_MS) return
      if (now.at > before.at + 1e-4) scrolledAway.value = true
      else if (now.at < before.at - 1e-4) scrolledAway.value = false
      else return
      scroll.note(scrolledAway.value ? 'tuck' : 'show')
    }
  )

  watch([gone, tucked, () => settings.value.lift, () => settings.value.side], () => schedule(), {
    flush: 'post',
  })

  const onResize = () => {
    measureInsets()
    refreshContext()
  }

  const events: EventRef[] = []
  const bodyWatch = new MutationObserver(readBody)
  const rootWatch = new MutationObserver(readKeyboard)
  const layoutSelector =
    '.mobile-navbar, .mobile-toolbar, .abele-book-reader__foot, .abele-chat-input, .view-header'
  const sized = new Set<HTMLElement>()
  let sizeWatch: ResizeObserver
  const observeLayout = (bars: HTMLElement[]) => {
    const root = context.value.view?.containerEl
    const header = root?.querySelector<HTMLElement>('.view-header')
    const next = new Set([...bars, ...(root ? [root] : []), ...(header ? [header] : [])])
    for (const el of sized)
      if (!next.has(el)) {
        sizeWatch.unobserve(el)
        sized.delete(el)
      }
    for (const el of next)
      if (!sized.has(el)) {
        sizeWatch.observe(el)
        sized.add(el)
      }
  }
  const containsBar = (node: Node) =>
    node.nodeType === 1 &&
    ((node as Element).matches(layoutSelector) || !!(node as Element).querySelector(layoutSelector))
  const layoutWatch = new MutationObserver((records) => {
    if (gone.value || doc.visibilityState === 'hidden') return
    if (
      records.some((record) =>
        record.type === 'attributes'
          ? (record.target as Element).matches(layoutSelector)
          : [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(containsBar)
      )
    )
      schedule()
  })
  const onLayoutMotion = (event: Event) => {
    if (isDomElement(event.target) && event.target.matches(layoutSelector)) schedule()
  }
  const onVisibility = () => {
    if (doc.visibilityState !== 'hidden') refreshContext()
  }

  const attach = () => {
    sizeWatch = new win.ResizeObserver(schedule)
    for (const name of KEYBOARD_EVENTS) win.addEventListener(name, readKeyboard)
    win.addEventListener('resize', onResize)
    win.visualViewport?.addEventListener('resize', schedule)
    doc.addEventListener('focusin', readTyping)
    doc.addEventListener('focusout', readTyping)
    doc.addEventListener('selectionchange', readSelection)
    doc.addEventListener('scroll', onScroll, { capture: true, passive: true })
    bodyWatch.observe(doc.body, { childList: true, attributes: true, attributeFilter: ['class'] })
    rootWatch.observe(doc.documentElement, { attributes: true, attributeFilter: ['style'] })
    // Bar insertion/removal and size changes are enough; an idle phone needs no layout poll.
    layoutWatch.observe(doc.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden'],
    })
    doc.addEventListener('visibilitychange', onVisibility)
    // Transforms can move a bar without resizing it; the native navbar slides in this way.
    doc.addEventListener('transitionend', onLayoutMotion, true)
    doc.addEventListener('animationend', onLayoutMotion, true)
    measureInsets()
    readKeyboard()
    readSelection()
    readBody()
  }

  const detach = () => {
    for (const name of KEYBOARD_EVENTS) win.removeEventListener(name, readKeyboard)
    win.removeEventListener('resize', onResize)
    win.visualViewport?.removeEventListener('resize', schedule)
    doc.removeEventListener('focusin', readTyping)
    doc.removeEventListener('focusout', readTyping)
    doc.removeEventListener('selectionchange', readSelection)
    doc.removeEventListener('scroll', onScroll, { capture: true })
    bodyWatch.disconnect()
    rootWatch.disconnect()
    layoutWatch.disconnect()
    sizeWatch.disconnect()
    doc.removeEventListener('visibilitychange', onVisibility)
    doc.removeEventListener('transitionend', onLayoutMotion, true)
    doc.removeEventListener('animationend', onLayoutMotion, true)
    if (frame) win.cancelAnimationFrame(frame)
    frame = 0
    sized.clear()
  }

  onMounted(() => {
    const { workspace } = app
    events.push(workspace.on('active-leaf-change', refreshContext))
    events.push(workspace.on('layout-change', refreshContext))
    events.push(workspace.on('resize', refreshContext))
    attach()
  })

  onBeforeUnmount(() => {
    for (const ref of events) app.workspace.offref(ref)
    detach()
  })

  /** Pressed while tucked: it comes back, the menu opening over it. */
  const untuck = () => {
    scrolledAway.value = false
    scroll.note('show')
  }

  /** Swiped off toward its edge: it stays there, on this device, until it is tapped. */
  const putAway = () => {
    away.value = true
    app.saveLocalStorage?.(AWAY_KEY, true)
  }

  /** Tapped while put away: it comes back, and nothing more. */
  const bringBack = () => {
    away.value = false
    app.saveLocalStorage?.(AWAY_KEY, null)
    untuck()
  }

  return {
    drawerBody,
    settings,
    gone,
    tucked,
    away,
    line,
    place,
    schedule,
    untuck,
    putAway,
    bringBack,
    context,
  }
}
