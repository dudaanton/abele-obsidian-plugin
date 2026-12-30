<template>
  <div
    ref="root"
    class="abele-scene abele-lecture"
    :class="{ 'is-narrow': narrow, 'is-print': printing }"
  >
    <EmptyState v-if="error" variant="error" :text="t('screens.chart.error', { error })" />
    <template v-else>
      <div v-if="spec.title" class="abele-scene-title">{{ spec.title }}</div>
      <div
        ref="drawingFrame"
        class="abele-lecture-frame"
        :class="{ 'has-notes': drawing?.notes.length }"
        @contextmenu="exportMenu.context"
        @pointerdown.capture="exportMenu.down"
        @pointermove.capture="exportMenu.move"
        @pointerup.capture="exportMenu.cancel"
        @pointercancel.capture="exportMenu.cancel"
        @lostpointercapture.capture="exportMenu.cancel"
        @click.capture="exportMenu.click"
      >
        <div
          v-if="drawing"
          ref="plot"
          class="abele-lecture-plot"
          :class="{ 'is-active': active }"
          @pointerdown="start"
          @pointermove="move"
          @pointerup="stop"
          @pointercancel="stop"
          @lostpointercapture="stop"
        >
          <svg
            :width="width"
            :height="height"
            :viewBox="`0 0 ${width} ${height}`"
            role="img"
            :aria-label="spec.title || t('scene.drawing')"
          >
            <path
              v-for="(path, index) in projected?.paths"
              :key="index"
              :d="pathData(path)"
              :stroke-dasharray="dash[path.line ?? 'solid']"
              :fill="path.fill ? 'currentColor' : 'none'"
              :fill-opacity="path.fill ? 0.1 : undefined"
            />
            <path
              v-for="(head, index) in heads"
              :key="'head-' + index"
              :d="pathData({ points: head })"
              fill="none"
            />
            <circle
              v-for="([x, y], i) in projected?.dots"
              :key="`dot-${i}`"
              :cx="x"
              :cy="y"
              r="2.5"
            />
          </svg>
          <div
            v-for="(label, index) in projected?.labels"
            :key="index"
            class="abele-lecture-label"
            :style="labelStyle(label, index)"
          >
            <DrawingText :text="label.label" @measured="measureLabels" />
          </div>
        </div>
        <div
          v-if="drawing?.notes.length"
          class="abele-lecture-notes"
          :class="{ 'has-corners': drawing.notes.some((note) => note.corner) }"
        >
          <div
            v-for="(note, index) in drawing.notes"
            :key="index"
            class="abele-lecture-note"
            :class="{ 'is-positioned': !narrow && note.position }"
            :data-corner="note.corner"
            :style="noteStyle(note)"
          >
            <DrawingText :text="note.text" />
          </div>
        </div>
      </div>
      <div v-if="drawing && !printing" class="abele-scene-controls" @pointerdown.stop>
        <Button v-if="!active" :text="t('scene.activate')" @click="active = true" />
        <template v-else>
          <Button :text="t('scene.reset')" @click="reset" />
          <Button :text="t('scene.exit')" @click="exit" />
        </template>
        <Icon icon="copy" :tooltip="t('streamC.diagramExport.actions')" @click="exportMenu.open" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { viewWindow } from '@/helpers/viewDocument'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '@/i18n'
import Icon from '@/components/obsidian/Icon.vue'
import { useDiagramMenu } from '@/mermaid/diagramMenu'
import { embedMathFonts } from '@/mermaid/chtmlExport'
import {
  appendDrawingText,
  drawingBackground,
  drawingSvgToPng,
  svgMarkup,
} from '@/mermaid/diagramExport'
import Button from '@/components/obsidian/Button.vue'
import EmptyState from '@/components/obsidian/EmptyState.vue'
import DrawingText from '@/components/DrawingText.vue'
import { isPrintMode, printStyleScope } from '@/markdown/printMode'
import { trackPrintTask } from '@/markdown/printReady'
import {
  buildDrawing,
  drawingArrowHead,
  fitDrawingLabels,
  projectDrawing,
  type DrawingNote,
  type DrawingSpec,
  type DrawingView,
  type ProjectedDrawing,
} from '@/scene3d/drawing'

const {
  spec,
  source = '',
  sourcePath = '',
} = defineProps<{
  spec: DrawingSpec
  source?: string
  sourcePath?: string
}>()
const root = ref<HTMLElement>()
const plot = ref<HTMLElement>()
const drawingFrame = ref<HTMLElement>()
const exportMenu = useDiagramMenu(
  () => root.value,
  () => {
    const frame = drawingFrame.value
    const svg = plot.value?.querySelector('svg')
    let captured: SVGSVGElement | undefined
    const heading = root.value?.querySelector<HTMLElement>('.abele-scene-title')
    const titleHeight = heading?.offsetHeight ?? 0
    const markup = () => {
      if (!frame || !svg) throw new Error('No drawing to export')
      const rect = frame.getBoundingClientRect()
      const toDrawing = new (viewWindow(frame).DOMMatrix)()
        .scale(frame.offsetWidth / rect.width, frame.offsetHeight / rect.height)
        .translate(-rect.x, -rect.y + (titleHeight * rect.height) / frame.offsetHeight)
      const size = { width: frame.offsetWidth, height: frame.offsetHeight + titleHeight }
      const ns = 'http://www.w3.org/2000/svg'
      const output = frame.ownerDocument.createElementNS(ns, 'svg')
      output.setAttribute('width', String(size.width))
      output.setAttribute('height', String(size.height))
      const shapes = new (viewWindow(frame).DOMParser)().parseFromString(
        svgMarkup(svg),
        'image/svg+xml'
      ).documentElement
      const plotBounds = svg.getBoundingClientRect()
      const start = toDrawing.transformPoint({ x: plotBounds.x, y: plotBounds.y })
      shapes.setAttribute('x', String(start.x))
      shapes.setAttribute('y', String(start.y))
      output.append(shapes)
      if (heading) {
        const bounds = heading.getBoundingClientRect()
        const titleTransform = new (viewWindow(frame).DOMMatrix)()
          .scale(frame.offsetWidth / rect.width, frame.offsetHeight / rect.height)
          .translate(-rect.x, -bounds.top)
        appendDrawingText(output, heading, titleTransform)
      }
      for (const label of Array.from(
        frame.querySelectorAll('.abele-lecture-label, .abele-lecture-note')
      )) {
        appendDrawingText(output, label, toDrawing)
      }
      return output
    }
    const image = async () => {
      if (!frame) throw new Error('No drawing to export')
      captured ??= markup()
      const size = { width: frame.offsetWidth, height: frame.offsetHeight + titleHeight }
      return drawingSvgToPng(captured, size, drawingBackground(frame), frame.ownerDocument)
    }
    return {
      source,
      sourcePath,
      title: spec.title,
      svg:
        svg && frame
          ? async () => {
              captured ??= markup()
              const copy = captured.cloneNode(true) as SVGSVGElement
              await embedMathFonts(copy, frame.ownerDocument)
              return new (viewWindow(frame).XMLSerializer)().serializeToString(copy)
            }
          : undefined,
      image: svg && frame ? image : undefined,
    }
  }
)
const active = ref(false)
const printing = ref(false)
const error = ref('')
const narrow = ref(true)
const width = ref(390)
const layout = ref<ReturnType<typeof fitDrawingLabels>>({ boxes: [], scale: 1 })
const size = ref<{ width: number; height: number }[]>([])
const view = ref<DrawingView>()
const drawing = (() => {
  try {
    const data = buildDrawing(spec)
    view.value = { ...data.view }
    return data
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
})()
const projected = computed(() =>
  drawing && view.value
    ? projectDrawing(drawing, width.value, undefined, view.value, printing.value ? 365 : undefined)
    : undefined
)
const height = computed(() => projected.value?.height ?? 80)

function labelStyle(label: ProjectedDrawing['labels'][number], index: number) {
  const box = layout.value.boxes[index]
  const x = box ? box.x + box.width / 2 : label.at[0]
  const y = box ? box.y + box.height / 2 : label.at[1]
  return {
    left: `${(100 * x) / width.value}%`,
    top: `${(100 * y) / height.value}%`,
    '--abele-lecture-label-scale': String(layout.value.scale),
  }
}

const dash = { solid: undefined, dashed: '5 4', dotted: '1 4' }
let resize: ResizeObserver | undefined
let owner: Document | undefined
let pointer: { id: number; x: number; y: number } | undefined

const heads = computed(() =>
  (projected.value?.paths ?? []).flatMap((path) => {
    const head = path.arrow && drawingArrowHead(path.points)
    return head ? [head] : []
  })
)

function pathData(path: Pick<ProjectedDrawing['paths'][number], 'points' | 'closed'>) {
  const data = path.points
    .map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`)
    .join('')
  return path.closed ? data + 'Z' : data
}

function noteStyle(note: DrawingNote) {
  if (narrow.value || !note.position) return undefined
  const [x, y] = note.position
  return {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    transform: `translate(${-x * 100}%, ${-y * 100}%)`,
  }
}

function measureLabelBoxes() {
  const host = plot.value
  if (!host) return
  const displayWidth = host.getBoundingClientRect().width
  const units = displayWidth > 0 ? width.value / displayWidth : 1
  size.value = Array.from(
    host.querySelectorAll<HTMLElement>('.abele-lecture-label > span'),
    (label) => {
      const rect = label.getBoundingClientRect()
      const appliedScale =
        Number(label.parentElement?.style.getPropertyValue('--abele-lecture-label-scale')) || 1
      return {
        width: Math.max(10, Math.ceil((rect.width * units) / appliedScale)),
        height: Math.max(13, Math.ceil((rect.height * units) / appliedScale)),
      }
    }
  )
}

function measureLabels() {
  const host = plot.value
  if (!host) return
  measureLabelBoxes()
  if (printing.value) {
    trackPrintTask(
      host,
      nextTick().then(async () => {
        await host.ownerDocument.fonts?.ready
        measureLabelBoxes()
        await nextTick()
      })
    )
  }
}

watch(
  [projected, size],
  ([picture, dimensions]) => {
    if (picture && dimensions.length === picture.labels.length) {
      layout.value = fitDrawingLabels(
        picture,
        dimensions,
        width.value,
        height.value,
        !printing.value
      )
    }
  },
  { flush: 'post' }
)

function measure() {
  if (!plot.value || !root.value) return
  const available = root.value.clientWidth
  narrow.value = printing.value || (available > 0 ? available < 660 : narrow.value)
  width.value = plot.value.clientWidth || available || 390
  measureLabelBoxes()
}

function start(event: PointerEvent) {
  if (!active.value || event.button !== 0) return
  event.stopPropagation()
  if (!event.isPrimary) return
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
  plot.value?.setPointerCapture(event.pointerId)
}

function move(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId || !view.value) return
  event.stopPropagation()
  const dx = event.clientX - pointer.x
  const dy = event.clientY - pointer.y
  pointer.x = event.clientX
  pointer.y = event.clientY
  view.value = {
    ...view.value,
    azimuth: (view.value.azimuth + dx * 0.45) % 360,
    elevation: Math.max(-85, Math.min(85, view.value.elevation - dy * 0.45)),
  }
}

function stop(event: PointerEvent) {
  if (pointer?.id === event.pointerId) {
    event.stopPropagation()
    pointer = undefined
  }
}

function reset() {
  if (drawing) view.value = { ...drawing.view }
}

function exit() {
  if (pointer && plot.value?.hasPointerCapture(pointer.id))
    plot.value.releasePointerCapture(pointer.id)
  pointer = undefined
  active.value = false
  reset()
}

function onKey(event: KeyboardEvent) {
  if (active.value && event.key === 'Escape') exit()
}

onMounted(() => {
  const host = root.value
  if (!host || !plot.value) return
  owner = host.ownerDocument
  printing.value = isPrintMode(host)
  if (printing.value) {
    printStyleScope(host)
    trackPrintTask(
      host,
      nextTick().then(async () => {
        measure()
        await host.ownerDocument.fonts?.ready
        await nextTick()
        measure()
        await nextTick()
      })
    )
  }
  const win = owner.defaultView ?? window
  resize = new win.ResizeObserver(measure)
  resize.observe(host)
  resize.observe(plot.value)
  if (!printing.value) owner.addEventListener('keydown', onKey)
  measure()
})

onBeforeUnmount(() => {
  resize?.disconnect()
  owner?.removeEventListener('keydown', onKey)
})
</script>
