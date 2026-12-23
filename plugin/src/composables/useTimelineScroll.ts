import { isDomElement, viewWindow, uiTimers } from '@/helpers/viewDocument'
import { nextTick, onScopeDispose, watch, type Ref } from 'vue'

/** The sidebar owns its scroll; under a note the very same list belongs to the editor's scroll. */
export function timelineScrollOwner(el: HTMLElement): HTMLElement {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return el.parentElement ?? el
}

/** The usable top of a phone pane is below its status bar and floating navigation. */
export function timelinePinnedTop(owner: HTMLElement): number {
  const viewport = owner.getBoundingClientRect()
  const top = viewport.top
  const body = owner.ownerDocument.body
  // A drawer lies over the note and its header; only its own top bounds it.
  if (!body.classList.contains('is-phone') || owner.closest('.workspace-drawer')) return top
  const bodyStyle = getComputedStyle(body)
  const safe = parseFloat(bodyStyle.getPropertyValue('--safe-area-inset-top')) || 0
  // Native navigation retains its tap region when the visual header collapses on a pan.
  const nativeHeader = parseFloat(bodyStyle.getPropertyValue('--view-header-height')) || 0
  // Phone navigation can float outside its scroll leaf, and its controls can overflow a
  // zero-height wrapper. Measure rendered chrome overlapping this pane, not just its header.
  const chromeBottom = Math.max(
    0,
    ...Array.from(body.querySelectorAll('.view-header')).flatMap((header) =>
      [header, ...Array.from(header.querySelectorAll('*'))].map((el) => {
        const box = el.getBoundingClientRect()
        return box.width &&
          box.height &&
          box.right > viewport.left &&
          box.left < viewport.right &&
          box.bottom > viewport.top &&
          box.top < viewport.bottom
          ? box.bottom
          : 0
      })
    )
  )
  return Math.max(top, safe + nativeHeader, chromeBottom)
}

export interface TimelineAnchor {
  key: string
  day: string
  top: number
}

/** Holds a surviving row through layout patches. All scrolling stays native. */
export function useTimelineScroll(
  items: Ref<HTMLElement | null>,
  history: Ref<HTMLElement | null>,
  anchorSpace: Ref<HTMLElement | null>,
  windowSource: () => unknown,
  survives?: (key: string, day: string | null) => boolean,
  requestedAnchor?: () => TimelineAnchor | null,
  dragging: () => boolean = () => false
) {
  let stopHolding: (replacement?: boolean) => void = () => {}
  let realignDrop: (() => void) | null = null
  let replayedClamp: (() => boolean) | null = null
  let disposeInput = () => {}
  let alignedScroll: { owner: HTMLElement; top: number } | null = null

  let leadingSpace = 0
  let releaseLeadingOnScroll = false
  let restoringDrag: number | null = null
  let layoutGeneration = 0
  let disposed = false
  let finishPending = false
  let settling = false
  let retainedDropSpace = false
  let finishDeadline = 0
  let resizeCallbacks = 0
  let lastResizeAt = 0
  let finishSettling = () => {}
  let cancelSettling = () => {}
  let dropAnchor: {
    owner: HTMLElement
    root: HTMLElement
    key: string
    day: string
    top: number
  } | null = null
  const alignSettledDrop = () => {
    const anchor = dropAnchor
    if (
      !anchor ||
      items.value !== anchor.root ||
      !anchor.root.isConnected ||
      !anchor.owner.isConnected ||
      timelineScrollOwner(anchor.root) !== anchor.owner
    )
      return
    const row = Array.from(anchor.root.querySelectorAll<HTMLElement>('[data-timeline-item]')).find(
      (el) =>
        el.dataset.timelineItem === anchor.key &&
        el.closest('.abele-timeline__date-block')?.getAttribute('data-abele-anchor') === anchor.day
    )
    if (!row) return
    const shift = row.getBoundingClientRect().top - anchor.top
    if (Math.abs(shift) <= 0.5) return
    // A native viewport restoration may arrive after the last resize callback. Absorb
    // only what this scroll owner can take; at its top the remaining gap must collapse.
    anchor.owner.scrollTop = Math.max(0, anchor.owner.scrollTop + shift)
    alignedScroll = { owner: anchor.owner, top: anchor.owner.scrollTop }
    recordSettleProbe('write: align settled drop')
  }
  const clearFinishDeadline = () => {
    uiTimers.clearTimeout(finishDeadline)
    finishDeadline = 0
  }
  const armFinishDeadline = () => {
    clearFinishDeadline()
    finishDeadline = uiTimers.setTimeout(() => {
      stopHolding()
      if (finishPending) settleDrop()
    }, 800)
  }
  const recordSettleProbe = (phase: string) => {
    const root = items.value
    if (!root?.hasAttribute('data-abele-settle-probe')) return
    const owner = timelineScrollOwner(root)
    const state = {
      phase,
      finishPending,
      settling,
      deadlineArmed: !!finishDeadline,
      anchored: !!realignDrop,
      leadingSpace,
      resizeCallbacks,
      lastResizeAt,
      at: performance.now(),
      scrollTop: owner.scrollTop,
      scrollHeight: owner.scrollHeight,
      clientHeight: owner.clientHeight,
      rootHeight: root.getBoundingClientRect().height,
      padding: root.style.paddingTop,
      space: anchorSpace.value?.style.height ?? '',
    }
    root.dataset.abeleSettleResult = JSON.stringify(state)
    root.dispatchEvent(new CustomEvent('abele-settle-trace', { detail: state }))
  }
  const invalidateRestoration = () => {
    layoutGeneration++
    restoringDrag = null
  }
  watch([items, anchorSpace], invalidateRestoration, { flush: 'sync' })
  // Cancellation is a rollback, not a drop anchor. Snapshot only this scroll owner's
  // layout so a temporary month cannot leave leading/trailing compensation behind.
  const captureDragLayout = () => {
    stopHolding(true)
    clearFinishDeadline()
    // Freeze the current collapse so the next drag measures the row where it is visible.
    const resumeSettlement = finishPending || settling
    if (finishPending) settleDrop()
    if (settling) cancelSettling()
    const root = items.value
    if (!root) return async () => {}
    const owner = timelineScrollOwner(root)
    const space = anchorSpace.value
    invalidateRestoration()
    const generation = layoutGeneration
    const ownsLayout = () =>
      !disposed &&
      generation === layoutGeneration &&
      items.value === root &&
      anchorSpace.value === space &&
      root.isConnected &&
      owner.isConnected &&
      owner.contains(root) &&
      timelineScrollOwner(root) === owner &&
      (!space || (space.isConnected && owner.contains(space)))
    const before = {
      top: owner.scrollTop,
      padding: root.style.paddingTop,
      height: space?.style.height ?? '',
      leading: leadingSpace,
      releaseLeading: releaseLeadingOnScroll,
    }
    return async () => {
      if (!ownsLayout()) return
      restoringDrag = generation
      stopHolding(true)
      try {
        await nextTick()
        // Disposal or a newer snapshot may have handed the editor back to its reader.
        // Check ownership after the patch, before touching any styles or bookkeeping.
        if (!ownsLayout() || restoringDrag !== generation) return
        root.style.paddingTop = before.padding
        if (space) space.style.height = before.height
        leadingSpace = before.leading
        releaseLeadingOnScroll = before.releaseLeading
        owner.scrollTop = before.top
        alignedScroll = { owner, top: owner.scrollTop }
        recordSettleProbe('write: restore drag layout')
        if (resumeSettlement) settleDrop()
      } finally {
        if (restoringDrag === generation) restoringDrag = null
      }
    }
  }
  const releaseSpace = () => {
    retainedDropSpace = false
    anchorSpace.value?.style.removeProperty('height')
    recordSettleProbe('write: release trailing space')
  }
  const settleDrop = () => {
    finishPending = false
    clearFinishDeadline()
    finishSettling()
    const root = items.value
    const space = anchorSpace.value
    if (!root) {
      dropAnchor = null
      return
    }
    const owner = timelineScrollOwner(root)
    const compensated = Math.min(owner.scrollTop, leadingSpace)
    const remaining = leadingSpace - compensated
    if (compensated) {
      owner.scrollTop -= compensated
      root.style.paddingTop = `${remaining}px`
      alignedScroll = { owner, top: owner.scrollTop }
      recordSettleProbe('write: compensate leading space')
    }
    leadingSpace = 0
    releaseLeadingOnScroll = false
    const hasTrailing = !!space?.style.height
    // Removing trailing room at the end of a short pane would lower its maximum
    // scrollTop and make the dropped row move. Keep that room until there is enough
    // natural range, or until the reader starts a new scroll.
    const trailingHeight = space ? parseFloat(getComputedStyle(space).height) || 0 : 0
    const naturalEnd = Math.max(
      0,
      owner.scrollHeight - owner.clientHeight - trailingHeight - remaining
    )
    const retainTrailing = hasTrailing && owner.scrollTop > naturalEnd + 0.5
    if (!remaining && !hasTrailing) {
      root.style.removeProperty('padding-top')
      alignSettledDrop()
      dropAnchor = null
      recordSettleProbe('settled')
      return
    }
    let timer = 0
    const cleanup = () => {
      uiTimers.clearTimeout(timer)
      settling = false
      root.classList.remove('abele-timeline__settling-leading')
      root.style.removeProperty('padding-top')
      if (space) {
        space.classList.remove('abele-timeline__settling-trailing')
        if (!retainTrailing) space.style.removeProperty('height')
      }
      retainedDropSpace = retainTrailing
      alignSettledDrop()
      dropAnchor = null
      finishSettling = () => {}
      cancelSettling = () => {}
      recordSettleProbe('settled')
    }
    const cancel = () => {
      uiTimers.clearTimeout(timer)
      const currentLeading = remaining ? parseFloat(getComputedStyle(root).paddingTop) || 0 : 0
      const currentTrailing =
        hasTrailing && space ? parseFloat(getComputedStyle(space).height) || 0 : 0
      root.classList.remove('abele-timeline__settling-leading')
      if (remaining) root.style.paddingTop = `${currentLeading}px`
      if (space) {
        space.classList.remove('abele-timeline__settling-trailing')
        if (hasTrailing) space.style.height = `${currentTrailing}px`
      }
      leadingSpace = currentLeading
      settling = false
      recordSettleProbe('write: cancel settlement')
      finishSettling = () => {}
      cancelSettling = () => {}
    }
    finishSettling = cleanup
    cancelSettling = cancel
    settling = true
    // Establish the old dimensions before changing them; the browser then animates the
    // portion native scrolling could not absorb instead of jumping the dropped row.
    void root.offsetHeight
    if (space) void space.offsetHeight
    if (remaining) root.classList.add('abele-timeline__settling-leading')
    if (hasTrailing && space && !retainTrailing)
      space.classList.add('abele-timeline__settling-trailing')
    timer = uiTimers.setTimeout(cleanup, 200)
    alignSettledDrop()
    recordSettleProbe('settling')
  }
  const finishDragLayout = () => {
    // Keep the resize/native-restoration hold until its quiet timeout. It calls
    // settleDrop when late title and viewport movement have stopped.
    finishPending = true
    clearFinishDeadline()
    // A pane can keep reporting size changes while the row stays anchored. Bound the
    // hold so temporary room cannot remain visible indefinitely after a completed drop.
    if (realignDrop) armFinishDeadline()
    recordSettleProbe('finish requested')
    if (!realignDrop) settleDrop()
  }
  const releaseUnusedSpace = (owner: HTMLElement) => {
    if (finishPending || settling) return
    if (releaseLeadingOnScroll && !dragging() && leadingSpace && owner.scrollTop >= leadingSpace) {
      const top = owner.scrollTop - leadingSpace
      items.value?.style.removeProperty('padding-top')
      leadingSpace = 0
      owner.scrollTop = top
      alignedScroll = { owner, top: owner.scrollTop }
      recordSettleProbe('write: release leading space on scroll')
    }
    const space = anchorSpace.value
    if (!space?.style.height) return
    const naturalEnd = Math.max(
      0,
      owner.scrollHeight - owner.clientHeight - (parseFloat(getComputedStyle(space).height) || 0)
    )
    // This room is only for a short list's completed toggle or insertion, never for input.
    // Give it back as soon as the reader returns to the natural scroll range.
    if (owner.scrollTop <= naturalEnd + 0.5) releaseSpace()
  }

  const placeScroll = (owner: HTMLElement, to: number, allowLeading = false) => {
    const before = owner.scrollTop
    const space = anchorSpace.value
    if (space) space.style.removeProperty('height')
    const clamped = owner.scrollTop
    if (allowLeading && to < 0 && items.value) {
      // A moved row can become the first row. Native scroll cannot go negative: retain
      // just enough leading room to keep that row at the finger's release position.
      leadingSpace += -to
      releaseLeadingOnScroll = false
      items.value.style.paddingTop = `${leadingSpace}px`
      to = 0
    }
    owner.scrollTop = Math.max(0, to)
    if (space && owner.scrollTop < to - 0.5) {
      // A short list otherwise has no scroll range with which to compensate for an insertion.
      // Temporarily exceed the viewport, measure the real range, then keep only the missing
      // space. This handles minimum-height scroll owners without guessing their gap.
      const offered = owner.clientHeight + to - owner.scrollTop
      space.style.height = `${offered}px`
      const excess = Math.max(0, owner.scrollHeight - owner.clientHeight - to)
      space.style.height = `${Math.max(0, offered - excess)}px`
      owner.scrollTop = to
    }
    // Scroll events arrive asynchronously and can coalesce several alignments. Only the
    // final position we actually wrote belongs to this hold, not a later reader movement.
    if (owner.scrollTop !== before || clamped !== before)
      alignedScroll = { owner, top: owner.scrollTop }
    recordSettleProbe('write: place scroll')
  }

  const hold = () => {
    if (settling) {
      cancelSettling()
      finishPending = true
      armFinishDeadline()
    }
    stopHolding(true)
    const root = items.value
    resizeCallbacks = 0
    lastResizeAt = 0
    if (!root) {
      if (finishPending) settleDrop()
      return () => {}
    }
    const owner = timelineScrollOwner(root)
    const viewport = owner.getBoundingClientRect()
    const top = timelinePinnedTop(owner) + (history.value?.getBoundingClientRect().height ?? 0)
    const requested =
      requestedAnchor?.() ??
      (finishPending && dropAnchor?.root === root && dropAnchor.owner === owner
        ? { key: dropAnchor.key, day: dropAnchor.day.slice('date:'.length), top: dropAnchor.top }
        : null)
    // At the start of a note the document itself is the anchor. Holding a footer
    // row while the editor lays out its title would scroll a newly opened note.
    if (!requested && !finishPending && owner.matches('.cm-scroller') && owner.scrollTop <= 0)
      return () => releaseUnusedSpace(owner)
    // Prefer an unfinished row: it survives both directions of the completed toggle.
    const candidates = Array.from(root.querySelectorAll<HTMLElement>('[data-timeline-item]'))
    const dayOf = (el: HTMLElement) =>
      el.closest('.abele-timeline__date-block')?.getAttribute('data-abele-anchor') ?? null
    const retained = candidates.filter(
      (el) => !survives || survives(el.dataset.timelineItem!, dayOf(el))
    )
    const visibleRow = (rows: HTMLElement[]) =>
      rows.find((el) => {
        const box = el.getBoundingClientRect()
        return (
          box.top >= top &&
          box.top < viewport.bottom &&
          !el.querySelector<HTMLInputElement>('input:checked')
        )
      }) ??
      rows.find((el) => {
        const box = el.getBoundingClientRect()
        return box.bottom > top && box.top < viewport.bottom
      })
    const read = visibleRow(candidates)
    // Prefer a surviving visible row at its own offset. If the whole read region is
    // removed (hidden history), bring the nearest remaining row to that read position.
    // Never move a note when its timeline is entirely outside the viewport.
    const visibleRetained = visibleRow(retained)
    const readTop = read?.getBoundingClientRect().top
    const row =
      visibleRetained ??
      (read &&
        retained.reduce<HTMLElement | undefined>(
          (nearest, el) =>
            !nearest ||
            Math.abs(el.getBoundingClientRect().top - readTop!) <
              Math.abs(nearest.getBoundingClientRect().top - readTop!)
              ? el
              : nearest,
          undefined
        ))
    if (!row && !requested) {
      if (finishPending) settleDrop()
      console.debug('[Abele timeline] no row to hold', {
        read: !!read,
        top,
        rows: candidates.length,
      })
      return () => (read ? releaseSpace() : releaseUnusedSpace(owner))
    }
    const key = requested?.key ?? row.dataset.timelineItem
    const day = requested ? 'date:' + requested.day : dayOf(row)
    if (requested) dropAnchor = { owner, root, key, day, top: requested.top }
    else if (!finishPending) dropAnchor = null
    const offset = requested
      ? requested.top - viewport.top
      : (visibleRetained ? row.getBoundingClientRect().top : readTop!) - viewport.top
    // Let this hold be the only layout anchor. Otherwise browser anchoring can write its
    // own scrollTop during late title rendering and look like external input to our guard.
    const browserAnchor = owner.style.getPropertyValue('overflow-anchor')
    const browserAnchorPriority = owner.style.getPropertyPriority('overflow-anchor')
    const browserAnchoring = getComputedStyle(owner).overflowAnchor !== 'none'
    const alreadyHeld = owner.classList.contains('abele-timeline__scroll-hold')
    owner.style.removeProperty('overflow-anchor')
    owner.classList.add('abele-timeline__scroll-hold')
    let heldTop = owner.scrollTop
    let heldHeight = owner.scrollHeight
    let rootHeight = root.getBoundingClientRect().height
    let ownerHeight = viewport.height
    // An editor at its end can restore the same distance from the bottom after a
    // title grows. Reader input releases the hold separately; this is layout movement.
    const editorRestored = () =>
      owner.matches('.cm-scroller') &&
      owner.scrollHeight !== heldHeight &&
      Math.abs(owner.scrollTop - heldTop - (owner.scrollHeight - heldHeight)) <= 0.5
    // A shrinking patch can clamp scrollTop before nextTick aligns the surviving row.
    // Reserve range only across that patch; align replaces it with the exact needed room.
    // An editor which already owns anchoring also owns its patch-time scroll range.
    // Reserving extra range there would trigger its deferred viewport restoration.
    // WebKit may not expose overflow-anchor at all. The editor still owns its range.
    const space = browserAnchoring && !owner.matches('.cm-scroller') ? anchorSpace.value : null
    const previousSpace = space?.style.height ?? ''
    let patchSpace = !!space
    if (space)
      space.style.height = `${Math.max(space.offsetHeight, owner.clientHeight + heldTop)}px`
    if (space) recordSettleProbe('write: reserve patch space')
    let live = true
    let timeout = 0
    const extend = () => {
      uiTimers.clearTimeout(timeout)
      timeout = uiTimers.setTimeout(() => stopHolding(), 800)
    }
    const align = () => {
      if (!live || !items.value) return
      const nextRootHeight = items.value.getBoundingClientRect().height
      const nextOwnerHeight = owner.getBoundingClientRect().height
      const resized =
        Math.abs(nextRootHeight - rootHeight) > 0.5 ||
        Math.abs(nextOwnerHeight - ownerHeight) > 0.5 ||
        owner.scrollHeight !== heldHeight
      // Native scrolling can move before its scroll event is delivered. A resize callback
      // or queued nextTick must not mistake that movement for a layout insertion.
      // A shorter list clamps scrollTop during the patch (an editor gets no room reserved for
      // it), mid-patch even below where the list ends up. A list that lost at least as much as the
      // scroll moved up is the layout moving, not the reader: reading never shortens the list.
      const clamped =
        owner.scrollTop < heldTop && heldHeight - owner.scrollHeight >= heldTop - owner.scrollTop
      if (
        Math.abs(owner.scrollTop - heldTop) > 0.5 &&
        !clamped &&
        !editorRestored() &&
        !(requested && resized) &&
        (!requested || dragging())
      ) {
        console.debug('[Abele timeline] hold released: the pane moved', {
          scrollTop: owner.scrollTop,
          heldTop,
          scrollHeight: owner.scrollHeight,
          heldHeight,
        })
        stopHolding()
        return
      }
      rootHeight = nextRootHeight
      ownerHeight = nextOwnerHeight
      const target = Array.from(
        items.value.querySelectorAll<HTMLElement>('[data-timeline-item]')
      ).find((el) => el.dataset.timelineItem === key && dayOf(el) === day)
      if (target) {
        const shift =
          target.getBoundingClientRect().top -
          (requested ? requested.top : owner.getBoundingClientRect().top + offset)
        if (resized || Math.abs(shift) > 0.5 || editorRestored()) extend()
        if (patchSpace || Math.abs(shift) > 0.5) {
          patchSpace = false
          placeScroll(owner, owner.scrollTop + shift, !!requested)
          console.debug('[Abele timeline] row held', {
            shift,
            scrollTop: owner.scrollTop,
            scrollHeight: owner.scrollHeight,
          })
          heldTop = owner.scrollTop
          heldHeight = owner.scrollHeight
        }
        // A native restoration can already have kept this row in place. Retain the
        // new editor position so the next title resize is judged against that layout.
        if (editorRestored()) {
          heldTop = owner.scrollTop
          heldHeight = owner.scrollHeight
          alignedScroll = { owner, top: owner.scrollTop }
        }
      } else {
        console.debug('[Abele timeline] hold released: its row is gone', { key, day })
        patchSpace = false
        releaseSpace()
        stopHolding()
      }
    }
    // Markdown titles load after the Vue patch. Correct their layout before it is painted too.
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new (viewWindow(root).ResizeObserver)(() => {
            resizeCallbacks++
            lastResizeAt = performance.now()
            align()
            recordSettleProbe('resize')
          })
    observer?.observe(root)
    if (requested) observer?.observe(owner)
    const frame = viewWindow(root).requestAnimationFrame(align)
    extend()
    stopHolding = (replacement = false) => {
      if (!live) return
      live = false
      if (realignDrop === align) realignDrop = null
      replayedClamp = null
      if (patchSpace && space) {
        if (previousSpace) space.style.height = previousSpace
        else space.style.removeProperty('height')
        patchSpace = false
        recordSettleProbe('write: restore patch space')
      }
      if (!alreadyHeld) owner.classList.remove('abele-timeline__scroll-hold')
      if (browserAnchor)
        owner.style.setProperty('overflow-anchor', browserAnchor, browserAnchorPriority)
      else owner.style.removeProperty('overflow-anchor')
      observer?.disconnect()
      viewWindow(root).cancelAnimationFrame(frame)
      uiTimers.clearTimeout(timeout)
      if (finishPending && !replacement) settleDrop()
      recordSettleProbe('hold stopped')
    }
    realignDrop = requested ? align : null
    // A phone's browser can replay the clamp of the shortened list after the row was put in the
    // room reserved under it, pulling the pane back into the list's own range with no input. The
    // reader never moved, so the row goes back, once; a second such scroll is not replayed layout.
    let replayed = false
    replayedClamp = requested
      ? null
      : () => {
          if (editorRestored()) {
            align()
            return true
          }
          const reserved = anchorSpace.value
          if (replayed || !reserved?.style.height) return false
          const naturalEnd = Math.max(
            0,
            owner.scrollHeight - owner.clientHeight - reserved.offsetHeight
          )
          if (owner.scrollTop >= heldTop || owner.scrollTop > naturalEnd + 0.5) return false
          replayed = true
          console.debug('[Abele timeline] row held again after a replayed clamp', {
            scrollTop: owner.scrollTop,
            heldTop,
          })
          heldTop = owner.scrollTop
          heldHeight = owner.scrollHeight
          align()
          return true
        }
    return align
  }

  watch(
    () => (items.value ? windowSource() : null),
    () => {
      if (restoringDrag !== null) return
      const align = hold()
      void nextTick(align)
    },
    { flush: 'pre' }
  )

  watch(
    [items, history],
    ([root, strip]) => {
      disposeInput()
      if (!root) {
        stopHolding()
        releaseSpace()
        return
      }
      const owner = timelineScrollOwner(root)
      // Sticky positioning starts at the padding edge. Place only this new strip at the
      // usable viewport edge, leaving the sidebar/editor spacing and phone chrome untouched.
      const positionStrip = () => {
        if (!strip) return
        const usable = timelinePinnedTop(owner)
        let inset =
          usable -
          owner.getBoundingClientRect().top -
          parseFloat(getComputedStyle(owner).paddingTop || '0')
        strip.style.setProperty('--abele-timeline-sticky-top', `${inset}px`)
        // Native editor panes can change their sticky origin as navigation opens. Verify
        // the pinned strip itself instead of treating owner padding as a universal origin.
        const box = strip.getBoundingClientRect()
        if (
          box.height &&
          box.top < usable - 0.5 &&
          root.getBoundingClientRect().bottom > usable + box.height
        ) {
          inset += usable - box.top
          strip.style.setProperty('--abele-timeline-sticky-top', `${inset}px`)
        }
      }
      positionStrip()
      let positionFrame = 0
      let followUntil = 0
      const followFrame = () => {
        positionStrip()
        positionFrame =
          performance.now() < followUntil ? viewWindow(root).requestAnimationFrame(followFrame) : 0
      }
      const followChrome = () => {
        releaseUnusedSpace(owner)
        if (!strip) return
        positionStrip()
        // Native navigation also moves via JS transforms, without resize/transitionend.
        // Follow only its finite settling interval, never keep a permanent animation loop.
        followUntil = performance.now() + 500
        if (!positionFrame) positionFrame = viewWindow(root).requestAnimationFrame(followFrame)
      }
      const resize =
        typeof ResizeObserver === 'undefined'
          ? null
          : new (viewWindow(root).ResizeObserver)(followChrome)
      resize?.observe(owner)
      resize?.observe(root)
      const chrome = owner.closest('.workspace-leaf')
      for (const header of Array.from(owner.ownerDocument.querySelectorAll('.view-header')))
        resize?.observe(header)
      chrome?.addEventListener('transitionend', followChrome)
      const scroll = () => {
        recordSettleProbe('event: owner scroll')
        // Match align's inclusive tolerance: an editor can round our write by exactly
        // half a pixel before this event, while late titles still need the same hold.
        const own =
          alignedScroll?.owner === owner && Math.abs(owner.scrollTop - alignedScroll.top) <= 0.5
        // More than one event can report the same editor-restored position. Retain
        // ownership until the position changes or fresh reader input releases it.
        if (!own) {
          alignedScroll = null
          // A layout patch can trigger a native scroll event before nextTick aligns
          // the grabbed row. The hold checks whether the list changed size; an edge
          // scroll with no resize still releases it.
          if (realignDrop) realignDrop()
          else if (!replayedClamp?.()) {
            if (settling && dropAnchor) alignSettledDrop()
            else {
              dropAnchor = null
              if (owner.classList.contains('abele-timeline__scroll-hold'))
                console.debug('[Abele timeline] hold released: a scroll it did not write', {
                  scrollTop: owner.scrollTop,
                  scrollHeight: owner.scrollHeight,
                })
              stopHolding()
            }
          }
        }
        followChrome()
        releaseUnusedSpace(owner)
      }
      // Input only releases a pending layout hold. No gesture ownership, prevention,
      // history reveal, synthetic displacement or extra scroll room on any input path.
      const releaseHold = (event: Event) => {
        // Owned drag movement is not a native pan. Keep the expansion's layout hold;
        // actual scroll events (including edge auto-scroll) still release it normally.
        if (dragging()) return
        const target = event.target
        if (
          (event.type === 'touchstart' || event.type === 'pointerdown') &&
          isDomElement(target) &&
          root.contains(target) &&
          target.closest('button, [role="button"], [role="switch"], a, input')
        )
          return
        recordSettleProbe('event: reader input')
        dropAnchor = null
        releaseLeadingOnScroll = true
        alignedScroll = null
        stopHolding()
        if (finishPending) settleDrop()
        if (settling) finishSettling()
        if (retainedDropSpace) releaseSpace()
      }
      owner.addEventListener('wheel', releaseHold, { passive: true })
      owner.addEventListener('touchstart', releaseHold, { passive: true })
      owner.addEventListener('touchmove', releaseHold, { passive: true })
      owner.addEventListener('keydown', releaseHold)
      owner.addEventListener('pointerdown', releaseHold, { passive: true })
      owner.addEventListener('click', releaseHold, { capture: true })
      owner.addEventListener('scroll', scroll, { passive: true })
      disposeInput = () => {
        resize?.disconnect()
        chrome?.removeEventListener('transitionend', followChrome)
        viewWindow(root).cancelAnimationFrame(positionFrame)
        owner.removeEventListener('wheel', releaseHold)
        owner.removeEventListener('touchstart', releaseHold)
        owner.removeEventListener('touchmove', releaseHold)
        owner.removeEventListener('keydown', releaseHold)
        owner.removeEventListener('pointerdown', releaseHold)
        owner.removeEventListener('click', releaseHold, { capture: true })
        owner.removeEventListener('scroll', scroll)
      }
    },
    { flush: 'post' }
  )
  onScopeDispose(() => {
    disposed = true
    dropAnchor = null
    finishPending = false
    clearFinishDeadline()
    finishSettling()
    invalidateRestoration()
    disposeInput()
    stopHolding()
    releaseSpace()
    items.value?.style.removeProperty('padding-top')
  })
  return { captureDragLayout, finishDragLayout }
}
