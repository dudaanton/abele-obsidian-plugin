<template>
  <div
    ref="root"
    class="abele-mermaid"
    :class="{
      'abele-mermaid_full': full,
      'abele-mermaid_error': error !== null,
      'abele-mermaid_bar': barBelow,
    }"
  >
    <div v-if="error !== null" class="abele-mermaid__error">
      <div class="abele-mermaid__error-head">
        <div class="abele-mermaid__error-title">
          <Icon icon="alert-triangle" color="red" :interactive="false" />{{
            t('streamC.76525b262a7e2549')
          }}
        </div>
        <div class="abele-mermaid__error-actions">
          <Icon
            v-if="edit"
            icon="code-2"
            :tooltip="t('streamC.6c195c66e631e071')"
            @click="edit()"
          />
          <Icon icon="copy" :tooltip="t('streamC.1e3698941a27e72f')" @click="copySource" />
        </div>
      </div>
      <pre class="abele-mermaid__error-text">{{ error }}</pre>
    </div>
    <div
      v-else
      ref="frame"
      class="abele-mermaid__frame"
      :class="{ 'abele-mermaid__frame_dragging': dragging }"
      tabindex="0"
      role="figure"
      :aria-label="t('streamC.24743700e0c0f4ac')"
      @contextmenu="exportMenu.context"
      @lostpointercapture="exportMenu.cancel"
      @wheel="onWheel"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @click.capture="onDrawingClick"
      @keydown="onKey"
    >
      <div ref="canvas" class="abele-mermaid__canvas" />
    </div>
    <div v-if="error === null" class="abele-mermaid__bar">
      <div class="abele-mermaid__controls abele-mermaid__controls_top">
        <Icon v-if="edit" icon="code-2" :tooltip="t('streamC.6c195c66e631e071')" @click="edit()" />
        <Icon icon="copy" :tooltip="t('streamC.diagramExport.actions')" @click="openCopyMenu" />
        <Icon
          v-if="!full"
          icon="maximize-2"
          :tooltip="t('streamC.dd2e8905021048d4')"
          class="abele-mermaid__fullscreen"
          @click="fullOpen = true"
        />
      </div>
      <div class="abele-mermaid__controls abele-mermaid__pad">
        <span />
        <Icon
          icon="chevron-up"
          :tooltip="t('streamC.9953a4b5fdb50e20')"
          class="abele-mermaid__pan-up"
          @click="pan(0, 1)"
        />
        <Icon
          icon="zoom-in"
          :tooltip="t('streamC.0e47f09a748fa132')"
          class="abele-mermaid__zoom-in"
          @click="zoom(ZOOM_STEP)"
        />
        <Icon
          icon="chevron-left"
          :tooltip="t('streamC.31f1a4732f28d9e5')"
          class="abele-mermaid__pan-left"
          @click="pan(1, 0)"
        />
        <Icon
          icon="scan"
          :tooltip="t('streamC.29d85e711b4ef05f')"
          class="abele-mermaid__reset"
          @click="reset"
        />
        <Icon
          icon="chevron-right"
          :tooltip="t('streamC.783465164c30f182')"
          class="abele-mermaid__pan-right"
          @click="pan(-1, 0)"
        />
        <span />
        <Icon
          icon="chevron-down"
          :tooltip="t('streamC.0c585f2c38cfc2a5')"
          class="abele-mermaid__pan-down"
          @click="pan(0, -1)"
        />
        <Icon
          icon="zoom-out"
          :tooltip="t('streamC.bc7b631a689b45ca')"
          class="abele-mermaid__zoom-out"
          @click="zoom(1 / ZOOM_STEP)"
        />
      </div>
    </div>
    <Modal
      v-if="fullOpen"
      size="full"
      :title="t('streamC.913c5e96ccce08c1')"
      @close="fullOpen = false"
    >
      <MermaidDiagram :source="source" :source-path="sourcePath" full />
    </Modal>
  </div>
</template>

<script setup lang="ts">
import { viewWindow } from '@/helpers/viewDocument'
import { t } from '@/i18n'

/**
 * A mermaid diagram as GitHub shows one: the width of the note, in a frame you can zoom and
 * drag inside, with a full-screen view and copies of it a click away.
 *
 * Drawn only once it comes near the screen — a note with twenty diagrams draws the two in
 * view — and drawn again when the theme switches between light and dark. Drawing goes through
 * `renderDiagram`, which keeps every drawing by source and theme, so scrolling back, reopening
 * a note or opening the full-screen view costs nothing.
 *
 * The page keeps its scroll. The wheel zooms only with Mod held (or a trackpad pinch, which
 * arrives as the same thing); without it the note scrolls past the diagram as it would past a
 * picture. On a phone a finger inside the frame moves the diagram and two fingers zoom it;
 * outside the frame the page scrolls as ever.
 */
import { nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { Keymap, Notice, Platform } from 'obsidian'
import Icon from '@/components/obsidian/Icon.vue'
import Modal from '@/components/obsidian/Modal.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { printStyleScope } from '@/markdown/printMode'
import { renderDiagram, placeDiagram } from '@/mermaid/renderMermaid'
import {
  drawingBackground,
  exportSvgPicture,
  portableDiagramSvg,
  svgMarkup,
  drawingSvgToPng,
} from '@/mermaid/diagramExport'
import { embedMathFonts } from '@/mermaid/chtmlExport'
import { useDiagramMenu } from '@/mermaid/diagramMenu'
import type { DiagramTheme } from '@/mermaid/mermaidSource'
import {
  fitView,
  frameHeight,
  panBy,
  pinch,
  zoomAt,
  MIN_FRAME_HEIGHT,
  type Point,
  type Size,
  type View,
} from '@/mermaid/panZoom'

const props = defineProps<{
  source: string
  /** The note the diagram is in, for resolving a node that links to a note. */
  sourcePath: string
  /** The full-screen view: fills its dialog and may enlarge a small diagram to do so. */
  full?: boolean
  /** In the editor: puts the cursor into the block, which shows its source. */
  edit?: () => void
}>()

const ZOOM_STEP = 1.25
/** How far one press of an arrow moves the diagram, in screen pixels. */
const PAN_STEP = 80
/** Movement under this many pixels is a click, not a drag. */
const DRAG_THRESHOLD = 4
/** A frame in a note is never taller than this, nor than most of the window. */
const MAX_FRAME_HEIGHT = 640
const MAX_FRAME_SHARE = 0.7
/** How far the full-screen view enlarges a small diagram to fill the screen. */
const FULL_MAX_SCALE = 2

/**
 * On a phone or a tablet the controls are always shown — there is no hover to call them up —
 * so laid over the diagram they cover its right edge for good. There they stand in a bar of
 * their own under the frame instead.
 */
const barBelow = Platform.isMobile

const root = ref<HTMLElement>()
const frame = ref<HTMLElement>()
const canvas = ref<HTMLElement>()
const error = ref<string | null>(null)
const fullOpen = ref(false)
const dragging = ref(false)
const svgEl = shallowRef<SVGSVGElement | null>(null)

let minimumScale = 0
let drawnWidth = 0
const availableWidth = () => Math.floor((root.value?.clientWidth ?? 0) / 16) * 16
let natural: Size = { width: 0, height: 0 }
let view: View = { scale: 1, x: 0, y: 0 }
/** Still showing the whole diagram: a resize refits it. Any zoom or drag ends that. */
let fitted = true
let visible = false
let generation = 0
let gone = false
let intersection: IntersectionObserver | null = null
let resize: ResizeObserver | null = null

const win = (): Window => root.value?.doc.win ?? window

const currentTheme = (): DiagramTheme =>
  root.value?.doc.body.classList.contains('theme-dark') ? 'dark' : 'light'

const apply = () => {
  canvas.value?.setCssStyles({
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
  })
}

const setView = (next: View) => {
  view = next
  apply()
}

/** The frame's size, after giving a frame in a note the height its diagram needs. */
const frameSize = (): Size => {
  const el = frame.value
  if (!el) return { width: 0, height: 0 }
  if (props.full) return { width: el.clientWidth, height: el.clientHeight }
  const width = root.value?.clientWidth ?? 0
  const cap = Math.min(MAX_FRAME_HEIGHT, Math.round(win().innerHeight * MAX_FRAME_SHARE))
  const height = frameHeight(width, natural, cap)
  el.setCssStyles({ height: `${height}px` })
  return { width, height }
}

const layout = () => {
  const size = frameSize()
  if (fitted) {
    const fit = fitView(size, natural, props.full ? FULL_MAX_SCALE : 1)
    setView(!props.full && fit.scale < minimumScale ? { scale: minimumScale, x: 0, y: 0 } : fit)
  }
}

async function draw(): Promise<void> {
  const mine = ++generation
  const scope = root.value && printStyleScope(root.value)
  const styleTarget = scope || root.value
  const style = styleTarget ? win().getComputedStyle(styleTarget) : null
  drawnWidth = availableWidth()
  const result = await renderDiagram(props.source, scope ? 'light' : currentTheme(), {
    availableWidth: drawnWidth || undefined,
    fontFamily: style?.getPropertyValue('--font-text').trim() || style?.fontFamily || undefined,
    fontFamilyMono: style?.getPropertyValue('--font-monospace').trim() || undefined,
    fontSize: parseFloat(style?.fontSize ?? '') || undefined,
  })
  if (mine !== generation || gone) return
  if ('error' in result) {
    error.value = result.error
    svgEl.value = null
    return
  }
  error.value = null
  await nextTick()
  if (mine !== generation || gone || !canvas.value) return
  canvas.value.empty()
  svgEl.value = placeDiagram(canvas.value, result)
  minimumScale = result.minimumScale ?? 0
  natural = { width: result.width, height: result.height }
  layout()
  observeSize()
}

const observeSize = () => {
  if (resize || !root.value) return
  resize = new ResizeObserver(() => {
    if (minimumScale && drawnWidth !== availableWidth()) void draw()
    else layout()
  })
  resize.observe(props.full && frame.value ? frame.value : root.value)
}

const start = () => {
  if (visible) return
  visible = true
  intersection?.disconnect()
  intersection = null
  void draw()
}

onMounted(() => {
  // Room for the controls until the diagram says how much it needs.
  if (!props.full) frame.value?.setCssStyles({ height: `${MIN_FRAME_HEIGHT}px` })
  if (props.full) {
    start()
    return
  }
  const Observer = (win() as Window & { IntersectionObserver?: typeof IntersectionObserver })
    .IntersectionObserver
  if (!Observer || !root.value) {
    start()
    return
  }
  // A screen ahead of time, so a diagram scrolled towards is drawn by the time it arrives.
  intersection = new Observer(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) start()
    },
    { rootMargin: '100% 0px' }
  )
  intersection.observe(root.value)
})

onUnmounted(() => {
  gone = true
  intersection?.disconnect()
  resize?.disconnect()
})

watch(
  () => GlobalStore.getInstance().themeVersion.value,
  () => {
    if (visible) void draw()
  }
)

watch(
  () => props.source,
  () => {
    fitted = true
    if (visible) void draw()
  }
)

const centre = (): Point => {
  const size = { width: frame.value?.clientWidth ?? 0, height: frame.value?.clientHeight ?? 0 }
  return { x: size.width / 2, y: size.height / 2 }
}

const zoom = (factor: number) => {
  fitted = false
  setView(zoomAt(view, factor, centre()))
}

/** Moves the view the way an arrow points: `pan(0, 1)` shows more of what is above. */
const pan = (right: number, down: number) => {
  fitted = false
  setView(panBy(view, right * PAN_STEP, down * PAN_STEP))
}

const reset = () => {
  fitted = true
  layout()
}

const pointAt = (event: { clientX: number; clientY: number }): Point => {
  const box = frame.value?.getBoundingClientRect()
  return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) }
}

const onWheel = (event: WheelEvent) => {
  // Without a modifier the wheel belongs to the page. A trackpad pinch arrives as a wheel
  // with Ctrl held, so it zooms here too.
  if (!event.ctrlKey && !event.metaKey) return
  event.preventDefault()
  const lines = event.deltaMode === 1 ? 16 : 1
  fitted = false
  setView(zoomAt(view, Math.exp(-event.deltaY * lines * 0.002), pointAt(event)))
}

const pointers = new Map<number, Point>()
let gestureStart = new Map<number, Point>()
let gestureView: View = view
let moved = 0
/** A drag just ended: the click that follows it is not a click on a link. */
let dragged = false

const beginGesture = () => {
  gestureStart = new Map(pointers)
  gestureView = view
}

const inControls = (event: Event) =>
  !!(event.target as Element | null)?.closest?.('.abele-mermaid__controls')

const onPointerDown = (event: PointerEvent) => {
  exportMenu.down(event)
  if (inControls(event)) return
  if (event.pointerType === 'mouse' && event.button !== 0) return
  frame.value?.setPointerCapture?.(event.pointerId)
  pointers.set(event.pointerId, pointAt(event))
  if (pointers.size === 1) moved = 0
  beginGesture()
}

const onPointerMove = (event: PointerEvent) => {
  exportMenu.move(event)
  if (!pointers.has(event.pointerId)) return
  const now = pointAt(event)
  pointers.set(event.pointerId, now)
  const [first, second] = [...pointers.keys()]
  if (second === undefined) {
    const from = gestureStart.get(first)
    if (!from) return
    moved = Math.max(moved, Math.hypot(now.x - from.x, now.y - from.y))
    if (moved < DRAG_THRESHOLD) return
    dragging.value = true
    fitted = false
    setView(panBy(gestureView, now.x - from.x, now.y - from.y))
    return
  }
  const [a, b] = [gestureStart.get(first), gestureStart.get(second)]
  const [c, d] = [pointers.get(first), pointers.get(second)]
  if (!a || !b || !c || !d) return
  const from: [Point, Point] = [a, b]
  const to: [Point, Point] = [c, d]
  moved = Math.max(moved, DRAG_THRESHOLD)
  fitted = false
  setView(pinch(gestureView, from, to))
}

const onPointerUp = (event: PointerEvent) => {
  exportMenu.cancel()
  if (!pointers.delete(event.pointerId)) return
  if (pointers.size === 0) {
    dragged = moved >= DRAG_THRESHOLD
    dragging.value = false
  }
  // One finger lifted out of two: the other carries on from where the view is now.
  beginGesture()
}

const onClick = (event: MouseEvent) => {
  if (dragged) {
    dragged = false
    event.preventDefault()
    event.stopPropagation()
    return
  }
  const link = (event.target as Element | null)?.closest?.('a.internal-link')
  if (!link) return
  event.preventDefault()
  event.stopPropagation()
  const target = link.getAttribute('href')
  if (target) {
    void GlobalStore.getInstance().app.workspace.openLinkText(
      target,
      props.sourcePath,
      Keymap.isModEvent(event)
    )
  }
}

const onKey = (event: KeyboardEvent) => {
  if (event.target !== frame.value) return
  const moves: Record<string, () => void> = {
    ArrowUp: () => pan(0, 1),
    ArrowDown: () => pan(0, -1),
    ArrowLeft: () => pan(1, 0),
    ArrowRight: () => pan(-1, 0),
    '+': () => zoom(ZOOM_STEP),
    '=': () => zoom(ZOOM_STEP),
    '-': () => zoom(1 / ZOOM_STEP),
    '0': reset,
  }
  const move = moves[event.key]
  if (!move || event.metaKey || event.ctrlKey || event.altKey) return
  event.preventDefault()
  event.stopPropagation()
  move()
}

const copyText = async (text: string, done: string) => {
  try {
    await win().navigator.clipboard.writeText(text)
    new Notice(done)
  } catch (reason) {
    console.debug('Abele: copying a diagram failed', reason)
    new Notice(t('streamC.e32ddb60c1f345a3'))
  }
}

const copySource = () => copyText(props.source, t('streamC.7620eda5e4d0df49'))

const markup = (): string => {
  if (!svgEl.value || !root.value) return ''
  const font = win().getComputedStyle(root.value).getPropertyValue('--font-text').trim()
  return svgMarkup(svgEl.value, font)
}

const exportMenu = useDiagramMenu(
  () => root.value,
  () => {
    const svg = svgEl.value
    const element = root.value
    const title =
      svg
        ?.querySelector('title, .pele-title, .chart-title, .diagram-title, .titleText')
        ?.textContent?.trim() || /^\s*title:\s*["']?(.+?)["']?\s*$/m.exec(props.source)?.[1]
    const hasChtml = svg?.querySelector('mjx-container[jax="CHTML"]')
    let portable: SVGSVGElement | undefined
    const drawing = () => (portable ??= portableDiagramSvg(svg, natural, markup()))
    return {
      source: props.source,
      sourcePath: props.sourcePath ?? '',
      title,
      svg: svg
        ? async () => {
            if (!hasChtml) return markup()
            const copy = drawing().cloneNode(true) as SVGSVGElement
            await embedMathFonts(copy, svg.ownerDocument)
            return new (viewWindow(svg).XMLSerializer)().serializeToString(copy)
          }
        : undefined,
      image:
        svg && element
          ? () =>
              hasChtml
                ? drawingSvgToPng(
                    drawing(),
                    natural,
                    drawingBackground(element),
                    element.ownerDocument
                  )
                : exportSvgPicture(svg, natural, element, markup())
          : undefined,
    }
  }
)
const onDrawingClick = (event: MouseEvent) => {
  exportMenu.click(event)
  if (!event.defaultPrevented) onClick(event)
}
const openCopyMenu = exportMenu.open

defineExpose({ openCopyMenu })
</script>

<style lang="scss">
.abele-mermaid {
  --pele-bg: var(--background-primary);
  --pele-fg: var(--text-normal);
  --pele-muted: var(--text-muted);
  --pele-line: var(--text-normal);
  --pele-surface-alt: var(--background-secondary-alt);
  --pele-radius: var(--radius-s);
  --pele-surface: var(--background-secondary);
  --pele-border: var(--background-modifier-border);
  --pele-font: var(--font-text);
  --pele-font-mono: var(--font-monospace);
  --pele-accent: var(--interactive-accent);
  --pele-series-1: var(--color-red);
  --pele-series-2: var(--color-orange);
  --pele-series-3: var(--color-yellow);
  --pele-series-4: var(--color-green);
  --pele-series-5: var(--color-cyan);
  --pele-series-6: var(--color-blue);
  --pele-series-7: var(--color-purple);
  --pele-series-8: var(--color-pink);
  position: relative;
  margin: var(--size-4-2) 0;
}

.abele-mermaid_full {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  margin: 0;
}

/**
 * The frame clips the diagram, which is what lets it be any size inside it: nothing past the
 * frame's edge reaches the note, so a wide diagram never makes the note scroll sideways.
 * `touch-action: none` hands a finger inside the frame to the diagram — the page still
 * scrolls from anywhere outside it.
 */
.abele-mermaid__frame {
  position: relative;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  cursor: grab;
  border: var(--border-width) solid var(--background-modifier-border);
  border-radius: var(--radius-m);
  outline: none;

  &:focus-visible {
    box-shadow: 0 0 0 var(--size-2-1) var(--background-modifier-border-focus);
  }
}

.abele-mermaid__frame_dragging {
  cursor: grabbing;
}

.abele-mermaid_full .abele-mermaid__frame {
  flex: 1 1 auto;
  min-height: 0;
}

.abele-mermaid__canvas {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;

  svg {
    display: block;
    max-width: none;
  }
}

/**
 * The controls sit over the diagram's corners and show while the pointer is over the diagram or
 * a control has focus. Their bar lies over the frame and lets the pointer through to it
 * everywhere but on a control.
 */
.abele-mermaid__bar {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.abele-mermaid__controls {
  position: absolute;
  display: flex;
  gap: var(--size-2-1);
  padding: var(--size-2-1);
  background-color: var(--background-primary);
  border: var(--border-width) solid var(--background-modifier-border);
  border-radius: var(--radius-s);
  cursor: default;
  pointer-events: none;

  .clickable-icon {
    pointer-events: auto;
  }
  opacity: 0;
  transition: opacity var(--anim-duration-fast) ease-in-out;
}

.abele-mermaid:hover .abele-mermaid__controls,
.abele-mermaid:focus-within .abele-mermaid__controls {
  opacity: 1;
}

.abele-mermaid__controls_top {
  top: var(--size-4-2);
  right: var(--size-4-2);
}

.abele-mermaid__pad {
  display: grid;
  grid-template-columns: repeat(3, auto);
  right: var(--size-4-2);
  bottom: var(--size-4-2);
}

/**
 * On a phone: one row under the frame, the diagram's own buttons at the start and the moves at
 * the end, so nothing covers the diagram.
 */
.abele-mermaid_bar .abele-mermaid__bar {
  position: static;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  column-gap: var(--size-4-2);
  margin-top: var(--size-2-2);

  .abele-mermaid__controls {
    position: static;
    display: flex;
    gap: 0;
    opacity: 1;
    border: none;
    padding: 0;
    background: none;
  }

  .abele-mermaid__pad > span {
    display: none;
  }
  .abele-mermaid__pan-left {
    order: 1;
  }
  .abele-mermaid__pan-up {
    order: 2;
  }
  .abele-mermaid__pan-down {
    order: 3;
  }
  .abele-mermaid__pan-right {
    order: 4;
  }
  .abele-mermaid__zoom-out {
    order: 5;
  }
  .abele-mermaid__reset {
    order: 6;
  }
  .abele-mermaid__zoom-in {
    order: 7;
  }
}

.abele-mermaid_full.abele-mermaid_bar .abele-mermaid__bar {
  flex: 0 0 auto;
}

// In the same frame a drawn diagram has: one red glyph says what went wrong, and Mermaid's
// own words follow quietly, not a second alarm around them.
.abele-mermaid__error {
  padding: var(--size-4-3);
  border: var(--border-width) solid var(--background-modifier-border);
  border-radius: var(--radius-m);
}

.abele-mermaid__error-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--size-4-2);
}

.abele-mermaid__error-title {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  color: var(--text-normal);
}

.abele-mermaid__error-actions {
  display: flex;
  gap: var(--size-2-1);
}

// Not the note's code block: a preformatted line in a note is drawn as one, and this is the
// error's words, not code to read.
.abele-mermaid .abele-mermaid__error-text {
  margin: var(--size-4-2) 0 0;
  padding: 0;
  background: none;
  border: none;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: var(--font-monospace);
  font-size: var(--font-smaller);
  color: var(--text-muted);
}

/** Where Mermaid lays a diagram out before it is shown: in the page, out of sight. */
.abele-mermaid-scratch {
  position: absolute;
  top: 0;
  left: 0;
  visibility: hidden;
  pointer-events: none;
}
</style>
