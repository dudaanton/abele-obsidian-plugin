import { nextTick, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import dayjs from 'dayjs'
import { Notice } from 'obsidian'
import type { Task } from '@/entities/Task'
import { DATE_FORMAT } from '@/constants/dates'
import { safeAreaBottom } from '@/modal/keyboardLift'
import { timelinePinnedTop, timelineScrollOwner, type TimelineAnchor } from './useTimelineScroll'

const THRESHOLD = 8
const LONG_PRESS = 450
const EDGE = 48
const EDGE_DELAY = 300
const SCROLL_SPEED = 90 // CSS pixels per second, independent of display refresh rate.

interface DragRange {
  key: string
  day: string
  first: string
  last: string
}
interface Landing {
  key: string
  day: string
}

/** Gesture ownership starts only after intent, never on a click or an ordinary touch pan. */
export function useTimelineDrag(
  root: Ref<HTMLElement | null>,
  tasks: () => readonly Task[],
  captureLayout?: () => () => Promise<void>,
  finishLayout?: () => void
) {
  const range = shallowRef<DragRange | null>(null)
  const landing = shallowRef<Landing | null>(null)
  const anchor = shallowRef<TimelineAnchor | null>(null)
  const targetDay = ref<string | null>(null)
  let dispose = () => {}
  let busy = false

  watch(
    root,
    (el) => {
      dispose()
      if (!el) return
      const doc = el.ownerDocument
      const win = doc.defaultView
      const owner = timelineScrollOwner(el)
      let candidate: {
        task: Task
        row: HTMLElement
        day: string
        x: number
        y: number
        id: number
        touch: boolean
        armed: boolean
      } | null = null
      let ghost: HTMLElement | null = null
      let original: HTMLElement | null = null
      let origin: DOMRect | null = null
      let previousLanding: Landing | null = null
      let restoreLayout: (() => Promise<void>) | null = null
      let x = 0,
        y = 0
      let pressTimer = 0
      let edgeTimer = 0
      let frame = 0
      let direction = 0
      let lastFrame = 0
      let blockClickUntil = 0
      let edgeFrames = 0
      let edgeStarts = 0
      let dragBottom: number | null = null
      let edgeBounds: {
        top: number
        bottom: number
        activationBottom: number
        measuredBottom: number
        safeBottom: number
        inset: number
        box: DOMRect
      } | null = null
      let safeAreaCache: { width: number; height: number; inset: number } | null = null

      const bottomInset = () => {
        if (!doc.body.classList.contains('is-phone')) return 0
        if (safeAreaCache?.width === win.innerWidth && safeAreaCache.height === win.innerHeight)
          return safeAreaCache.inset
        const hostInset =
          parseFloat(win.getComputedStyle(doc.body).getPropertyValue('--safe-area-inset-bottom')) ||
          0
        const inset = Math.max(0, safeAreaBottom(doc), hostInset)
        safeAreaCache = { width: win.innerWidth, height: win.innerHeight, inset }
        return inset
      }

      const recordEdgeProbe = (phase: string) => {
        if (!el.hasAttribute('data-abele-edge-probe')) return
        const navigation = Array.from(doc.querySelectorAll('.mobile-navbar, .mobile-toolbar')).map(
          (bar) => ({
            className: bar.className,
            box: bar.getBoundingClientRect().toJSON(),
            children: Array.from(bar.querySelectorAll('*'))
              .slice(0, 12)
              .map((child) => ({
                className: child.className,
                box: child.getBoundingClientRect().toJSON(),
              })),
          })
        )
        const coverY = Math.min(edgeBounds?.box.bottom ?? y, y + 24)
        el.dataset.abeleEdgeResult = JSON.stringify({
          phase,
          owner: { tag: owner.tagName, className: owner.className },
          currentOwner: timelineScrollOwner(el).className,
          bounds: edgeBounds && {
            top: edgeBounds.top,
            bottom: edgeBounds.bottom,
            activationBottom: edgeBounds.activationBottom,
            measuredBottom: edgeBounds.measuredBottom,
            safeBottom: edgeBounds.safeBottom,
            inset: edgeBounds.inset,
            box: edgeBounds.box.toJSON(),
          },
          point: { x, y },
          coverY,
          cover: doc
            .elementsFromPoint?.(x, coverY)
            .slice(0, 8)
            .map((item) => item.className),
          navigation,
          direction,
          starts: edgeStarts,
          frames: edgeFrames,
          scrollTop: owner.scrollTop,
          maxScrollTop: owner.scrollHeight - owner.clientHeight,
        })
      }

      const stopScroll = () => {
        win.clearTimeout(edgeTimer)
        win.cancelAnimationFrame(frame)
        edgeTimer = frame = direction = 0
      }
      const hitDay = () => {
        const hit = doc.elementFromPoint(x, y)?.closest<HTMLElement>('.abele-timeline__date-block')
        const day = hit && el.contains(hit) ? hit.dataset.abeleAnchor?.slice(5) : null
        targetDay.value =
          day && range.value && day >= range.value.first && day <= range.value.last ? day : null
      }
      const edgeDirection = () => {
        const box = owner.getBoundingClientRect()
        const top = timelinePinnedTop(owner)
        const inset = bottomInset()
        const viewportBottom = win.visualViewport
          ? win.visualViewport.offsetTop + win.visualViewport.height
          : win.innerHeight
        const safeBottom = doc.body.classList.contains('is-phone')
          ? Math.min(box.bottom, viewportBottom - inset)
          : box.bottom
        // Phone navigation floats over the scroll leaf; its top, not the obscured screen
        // bottom, is the edge a finger can use without pressing an app control.
        const measuredBottom = doc.body.classList.contains('is-phone')
          ? Math.min(
              safeBottom,
              ...Array.from(doc.querySelectorAll('.mobile-navbar, .mobile-toolbar')).flatMap(
                (bar) => {
                  const wrapper = bar.getBoundingClientRect()
                  const children = Array.from(bar.querySelectorAll('*')).flatMap((element) => {
                    const rect = element.getBoundingClientRect()
                    return rect.height &&
                      rect.width &&
                      rect.right > box.left &&
                      rect.left < box.right &&
                      rect.top > box.top &&
                      rect.top < box.bottom
                      ? [rect.top]
                      : []
                  })
                  const wrapperVisible =
                    wrapper.height &&
                    wrapper.top > box.top &&
                    wrapper.top < box.bottom &&
                    // Mobile navigation can be a zero-width wrapper with a real
                    // height; the wrapper still marks where its covered area begins.
                    (!wrapper.width || (wrapper.right > box.left && wrapper.left < box.right))
                  return wrapperVisible ? [wrapper.top, ...children] : children
                }
              )
            )
          : safeBottom
        // Navigation can retract during a phone drag. Keep the nearest edge
        // activation threshold reached by this gesture, while allowing the finger
        // into space exposed by the retraction.
        if (doc.body.classList.contains('is-phone') && range.value)
          dragBottom = Math.min(dragBottom ?? measuredBottom, measuredBottom)
        const bottom = measuredBottom
        const activationBottom = dragBottom ?? measuredBottom
        edgeBounds = { top, bottom, activationBottom, measuredBottom, safeBottom, inset, box }
        if (x < box.left || x > box.right || y < box.top || y > bottom) return 0
        // A header measurement can extend over the note scroller. It bounds the upper
        // edge, but a drag already at the lower edge must still be able to scroll down.
        if (y > activationBottom - EDGE) return 1
        if (y < top) return 0
        if (y < top + EDGE) return -1
        return 0
      }
      const scrollFrame = (at: number) => {
        edgeFrames++
        if (!range.value || edgeDirection() !== direction) {
          recordEdgeProbe('frame stopped')
          stopScroll()
          return
        }
        owner.scrollTop += (direction * SCROLL_SPEED * Math.min(50, at - lastFrame)) / 1000
        lastFrame = at
        recordEdgeProbe('frame scrolled')
        hitDay()
        frame = win.requestAnimationFrame(scrollFrame)
      }
      const updateEdge = () => {
        const next = edgeDirection()
        recordEdgeProbe('touch moved')
        if (next === direction) return
        stopScroll()
        direction = next
        if (next)
          edgeTimer = win.setTimeout(() => {
            edgeStarts++
            lastFrame = win.performance.now()
            recordEdgeProbe('timer fired')
            frame = win.requestAnimationFrame(scrollFrame)
          }, EDGE_DELAY)
      }
      const requestEdgeProbe = () => {
        if (!el.hasAttribute('data-abele-edge-probe')) return
        edgeDirection()
        recordEdgeProbe('requested')
      }
      const clearVisual = () => {
        stopScroll()
        dragBottom = null
        win.clearTimeout(pressTimer)
        ghost?.remove()
        ghost = null
        original?.classList.remove('abele-timeline__drag-source')
        original = null
        el.classList.remove('abele-timeline__dragging')
        targetDay.value = null
      }
      const end = async (cancel: boolean) => {
        win.clearTimeout(pressTimer)
        if (!range.value || !candidate) {
          candidate = null
          dragBottom = null
          return
        }
        recordEdgeProbe('drag ended')
        stopScroll()
        hitDay()
        const current = candidate
        const key = range.value.key
        const day = cancel ? null : targetDay.value
        const top = day
          ? ghost.getBoundingClientRect().top
          : current.row.getBoundingClientRect().top
        anchor.value = day ? { key, day, top } : null
        let rollback = !day
        blockClickUntil = Date.now() + 700
        candidate = null
        busy = true
        const previous = {
          date: current.task.date,
          due: current.task.due,
          dateTime: current.task.dateTime,
          dueTime: current.task.dueTime,
        }
        try {
          landing.value = day ? { key, day } : previousLanding
          if (day && day !== current.day) {
            // Shift the whole task, not only one occurrence of a date/due range. Persist with
            // the same API used by task creation/completion; no timeline-specific date writer.
            if (!current.task.content) await current.task.loadContent()
            if (current.task.taskNotFound) throw new Error('Task no longer exists')
            const shift = dayjs(day).diff(dayjs(current.day), 'day')
            for (const field of ['date', 'due', 'dateTime', 'dueTime'] as const)
              if (current.task[field]) current.task[field] = current.task[field].add(shift, 'day')
            await current.task.writeTaskToFile()
          }
        } catch {
          Object.assign(current.task, previous)
          landing.value = previousLanding
          anchor.value = null
          rollback = true
          new Notice('Could not move the task. Its date has not changed.')
        } finally {
          range.value = null
          clearVisual()
          if (rollback && restoreLayout) await restoreLayout()
          else await nextTick()
          if (!rollback) finishLayout?.()
          restoreLayout = null
          // The scroll composable has captured this one-shot anchor before the layout patch.
          anchor.value = null
          busy = false
        }
      }
      const start = () => {
        if (!candidate) return
        const { task, row, day } = candidate
        restoreLayout = captureLayout?.() ?? null
        origin = row.getBoundingClientRect()
        original = row
        ghost = row.cloneNode(true) as HTMLElement
        ghost.classList.add('abele-timeline__drag-card')
        ghost.removeAttribute('data-timeline-item')
        ghost.removeAttribute('data-abele-anchor')
        ghost.setAttribute('aria-hidden', 'true')
        ghost.inert = true
        for (const child of Array.from(ghost.querySelectorAll('[id]'))) child.removeAttribute('id')
        Object.assign(ghost.style, {
          left: `${origin.left}px`,
          top: `${origin.top}px`,
          width: `${origin.width}px`,
          margin: '0',
        })
        doc.body.append(ghost)
        row.classList.add('abele-timeline__drag-source')
        el.classList.add('abele-timeline__dragging')
        doc.getSelection()?.removeAllRanges()
        anchor.value = { key: `task:${task.id}`, day, top: origin.top }
        previousLanding = landing.value
        landing.value = null
        range.value = {
          key: `task:${task.id}`,
          day,
          first: dayjs(day).subtract(1, 'month').format(DATE_FORMAT),
          last: dayjs(day).add(1, 'month').format(DATE_FORMAT),
        }
        blockClickUntil = Date.now() + 700
        void nextTick(() => {
          anchor.value = null
          hitDay()
        })
      }
      const begin = (event: Event, px: number, py: number, id: number, touch: boolean) => {
        if (busy || candidate || range.value) return
        const target = event.target as HTMLElement
        // A checkbox, link or disclosure keeps its own click/tap action.
        if (target.closest('input, label, button, a, .abele-obsidian-icon')) return
        const row = target.closest<HTMLElement>('.abele-timeline__task[data-timeline-item]')
        if (!row || !el.contains(row)) return
        const task = tasks().find((t) => `task:${t.id}` === row.dataset.timelineItem)
        const day = row
          .closest<HTMLElement>('.abele-timeline__date-block')
          ?.dataset.abeleAnchor?.slice(5)
        if (!task || !day) return
        candidate = { task, row, day, x: px, y: py, id, touch, armed: !touch }
        if (doc.body.classList.contains('is-phone')) {
          x = px
          y = py
          edgeDirection()
          dragBottom = edgeBounds?.measuredBottom ?? null
        }
        if (touch)
          pressTimer = win.setTimeout(() => {
            if (candidate) candidate.armed = true
          }, LONG_PRESS)
      }
      const move = (event: Event, px: number, py: number) => {
        if (!candidate) return
        // WebKit decides native pan ownership on the first small movement, before our
        // threshold is crossed. An armed long press must reserve that first sample too.
        if (candidate.touch && candidate.armed) event.preventDefault()
        x = px
        y = py
        const distance = Math.hypot(x - candidate.x, y - candidate.y)
        if (!range.value) {
          if (distance < THRESHOLD) return
          if (!candidate.armed) {
            win.clearTimeout(pressTimer)
            candidate = null // This is a native pan; a later pause cannot turn it into a drag.
            dragBottom = null
            return
          }
          start()
          // Expansion is anchored at the original location; the first threshold-crossing
          // sample must not arm edge scrolling under a stationary finger either.
          // Further movement can request scrolling once the drag has started.
          event.preventDefault()
          return
        } else if (ghost && origin) {
          ghost.style.left = `${origin.left + x - candidate.x}px`
          ghost.style.top = `${origin.top + y - candidate.y}px`
        }
        event.preventDefault()
        hitDay()
        updateEdge()
      }
      const pointerDown = (event: PointerEvent) => {
        if (event.pointerType === 'touch' || event.button !== 0 || event.isPrimary === false) return
        begin(event, event.clientX, event.clientY, event.pointerId, false)
      }
      const pointerMove = (event: PointerEvent) => {
        if (candidate && !candidate.touch && candidate.id === event.pointerId)
          move(event, event.clientX, event.clientY)
      }
      const pointerEnd = (event: PointerEvent) => {
        if (candidate && !candidate.touch && candidate.id === event.pointerId) {
          x = event.clientX
          y = event.clientY
          void end(event.type !== 'pointerup')
        }
      }
      const touchStart = (event: TouchEvent) => {
        if (event.touches.length !== 1) {
          void end(true)
          return
        }
        const touch = event.touches[0]
        begin(event, touch.clientX, touch.clientY, touch.identifier, true)
      }
      const touchMove = (event: TouchEvent) => {
        if (!candidate?.touch) return
        if (event.touches.length !== 1) {
          void end(true)
          return
        }
        const touch = Array.from(event.touches).find((t) => t.identifier === candidate.id)
        if (touch) move(event, touch.clientX, touch.clientY)
      }
      const touchEnd = (event: TouchEvent) => {
        if (!candidate?.touch) return
        if (range.value) event.preventDefault()
        const touch = Array.from(event.changedTouches).find((t) => t.identifier === candidate.id)
        if (touch) {
          x = touch.clientX
          y = touch.clientY
        }
        void end(event.type === 'touchcancel')
      }
      const keydown = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && candidate) {
          event.preventDefault()
          event.stopImmediatePropagation()
          void end(true)
        }
      }
      const suppress = (event: Event) => {
        if (
          range.value ||
          Date.now() < blockClickUntil ||
          (event.type === 'contextmenu' && candidate?.touch && candidate.armed)
        ) {
          event.preventDefault()
          event.stopImmediatePropagation()
        }
      }
      const blur = () => {
        void end(true)
      }
      const visibility = () => {
        if (doc.hidden) blur()
      }
      el.addEventListener('pointerdown', pointerDown)
      doc.addEventListener('pointermove', pointerMove)
      doc.addEventListener('pointerup', pointerEnd)
      doc.addEventListener('pointercancel', pointerEnd)
      doc.addEventListener('lostpointercapture', pointerEnd, true)
      el.addEventListener('touchstart', touchStart, { passive: true })
      doc.addEventListener('touchmove', touchMove, { passive: false })
      doc.addEventListener('touchend', touchEnd, { passive: false })
      doc.addEventListener('touchcancel', touchEnd)
      doc.addEventListener('keydown', keydown, true)
      el.addEventListener('click', suppress, true)
      el.addEventListener('contextmenu', suppress, true)
      el.addEventListener('dragstart', suppress)
      el.addEventListener('abele-edge-probe', requestEdgeProbe)
      win.addEventListener('blur', blur)
      win.addEventListener('pagehide', blur)
      doc.addEventListener('visibilitychange', visibility)
      dispose = () => {
        clearVisual()
        candidate = null
        range.value = anchor.value = null
        void restoreLayout?.()
        restoreLayout = null
        el.removeEventListener('pointerdown', pointerDown)
        doc.removeEventListener('pointermove', pointerMove)
        doc.removeEventListener('pointerup', pointerEnd)
        doc.removeEventListener('pointercancel', pointerEnd)
        doc.removeEventListener('lostpointercapture', pointerEnd, true)
        el.removeEventListener('touchstart', touchStart)
        doc.removeEventListener('touchmove', touchMove)
        doc.removeEventListener('touchend', touchEnd)
        doc.removeEventListener('touchcancel', touchEnd)
        doc.removeEventListener('keydown', keydown, true)
        el.removeEventListener('click', suppress, true)
        el.removeEventListener('contextmenu', suppress, true)
        el.removeEventListener('dragstart', suppress)
        el.removeEventListener('abele-edge-probe', requestEdgeProbe)
        win.removeEventListener('blur', blur)
        win.removeEventListener('pagehide', blur)
        doc.removeEventListener('visibilitychange', visibility)
      }
    },
    { flush: 'post' }
  )
  onScopeDispose(() => dispose())
  return { range, landing, anchor, targetDay }
}
