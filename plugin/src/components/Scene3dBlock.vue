<template>
  <div ref="root" class="abele-scene">
    <EmptyState v-if="error" variant="error" :text="t('screens.chart.error', { error })" />
    <template v-else>
      <div v-if="spec.title" class="abele-scene-title">{{ spec.title }}</div>
      <div
        ref="plot"
        class="abele-scene-view"
        @contextmenu="exportMenu.context"
        @pointerdown.capture="exportMenu.down"
        @pointermove.capture="exportMenu.move"
        @pointerup.capture="exportMenu.cancel"
        @pointercancel.capture="exportMenu.cancel"
        @lostpointercapture.capture="exportMenu.cancel"
        @click.capture="exportMenu.click"
      />
      <div v-if="!printing && ready" class="abele-scene-controls">
        <Button v-if="!active" :text="t('scene.activate')" @click="activate" />
        <template v-else>
          <Button :text="t('scene.reset')" @click="renderer?.reset()" />
          <Button :text="t('scene.exit')" @click="exit" />
        </template>
        <Icon icon="copy" :tooltip="t('streamC.diagramExport.actions')" @click="exportMenu.open" />
      </div>
    </template>
  </div>
</template>

<script lang="ts">
const sceneJobs = new WeakMap<Document, Promise<void>>()

function enqueueScene(doc: Document, draw: () => Promise<void>): Promise<void> {
  const next = (sceneJobs.get(doc) ?? Promise.resolve()).then(draw, draw)
  sceneJobs.set(doc, next)
  const release = () => {
    if (sceneJobs.get(doc) === next) sceneJobs.delete(doc)
  }
  void next.then(release, release)
  return next
}
</script>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import { t } from '@/i18n'
import Icon from '@/components/obsidian/Icon.vue'
import { useDiagramMenu } from '@/mermaid/diagramMenu'
import Button from '@/components/obsidian/Button.vue'
import EmptyState from '@/components/obsidian/EmptyState.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { isPrintMode } from '@/markdown/printMode'
import { trackPrintTask } from '@/markdown/printReady'
import type { SceneGeometry, SceneSpec } from '@/scene3d/geometry'
import { sceneRenderer } from '@/scene3d/runtime'
import GeometryWorker from '@/scene3d/geometry.worker?worker&inline'

const {
  spec,
  source = '',
  sourcePath = '',
} = defineProps<{
  spec: SceneSpec
  source?: string
  sourcePath?: string
}>()
const root = ref<HTMLElement>()
const plot = ref<HTMLElement>()
const ready = ref(false)
const active = ref(false)
const error = ref('')
const printing = ref(false)
let renderer: ReturnType<Awaited<ReturnType<typeof sceneRenderer>>['attach']> | undefined
const exportMenu = useDiagramMenu(
  () => root.value,
  () => ({
    source,
    sourcePath,
    title: spec.title,
    image: renderer?.exportImage,
  })
)
let visibility: IntersectionObserver | undefined
let resize: ResizeObserver | undefined
let worker: Worker | undefined
let cancel: (() => void) | undefined
let generation = 0
let pending = false
let activateWhenReady = false

function dispose(keepControl = false) {
  generation++
  pending = false
  cancel?.()
  cancel = undefined
  worker?.terminate()
  worker = undefined
  renderer?.dispose()
  renderer = undefined
  if (!keepControl) {
    ready.value = false
    activateWhenReady = false
  }
  active.value = false
}

function draw(host: HTMLElement) {
  const request = ++generation
  pending = true
  return enqueueScene(host.ownerDocument, async () => {
    if (request !== generation) return
    await renderScene(host, request)
    if (request === generation) pending = false
  })
}

async function renderScene(host: HTMLElement, request: number) {
  try {
    const data = await new Promise<SceneGeometry | undefined>((resolve, reject) => {
      worker = new GeometryWorker()
      cancel = () => resolve(undefined)
      worker.onmessage = ({ data }: MessageEvent<{ scene?: SceneGeometry; error?: string }>) => {
        if (data.error) reject(new Error(data.error))
        else resolve(data.scene)
      }
      worker.onerror = () => reject(new Error(t('scene.unavailable')))
      worker.postMessage(toRaw(spec))
    })
    if (!data || request !== generation) return
    worker?.terminate()
    worker = undefined
    cancel = undefined
    const runtime = await sceneRenderer(host.ownerDocument)
    if (request !== generation) return
    renderer = runtime.attach(host, data, () => {
      active.value = false
    })
    if (printing.value) await renderer.snapshotReady()
    ready.value = true
    if (activateWhenReady) {
      activateWhenReady = false
      active.value = renderer.activate()
    }
  } catch (reason) {
    if (request !== generation) return
    dispose()
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

function activate() {
  if (active.value || activateWhenReady) return
  try {
    if (renderer?.activate()) {
      active.value = true
      return
    }
  } catch (reason) {
    console.warn('Abele: recreating scene after activation failed', reason)
  }
  const host = plot.value
  if (!host) return
  activateWhenReady = true
  if (pending) return
  dispose(true)
  void draw(host)
}

function exit() {
  renderer?.exit()
  active.value = false
}

let visible = false
onMounted(() => {
  const host = plot.value
  if (!host) return
  printing.value = isPrintMode(host)
  if (printing.value) {
    trackPrintTask(host, draw(host))
    return
  }
  const win = host.ownerDocument.defaultView ?? window
  resize = new win.ResizeObserver(() => renderer?.resize())
  resize.observe(host)
  visibility = new win.IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    if (visible && !ready.value && !pending && !error.value) void draw(host)
    if (!visible) dispose()
  })
  visibility.observe(host)
  host.ownerDocument.addEventListener('keydown', onKey)
})

function onKey(event: KeyboardEvent) {
  if (active.value && event.key === 'Escape') exit()
}

watch(
  () => GlobalStore.getInstance().themeVersion.value,
  () => {
    const host = plot.value
    if (!host || !visible || printing.value) return
    dispose(true)
    void draw(host)
  }
)

onBeforeUnmount(() => {
  root.value?.ownerDocument.removeEventListener('keydown', onKey)
  visibility?.disconnect()
  resize?.disconnect()
  dispose()
})
</script>
