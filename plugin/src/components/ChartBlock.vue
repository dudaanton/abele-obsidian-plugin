<template>
  <EmptyState v-if="failure" class="abele-chart-error" variant="error" :text="failure" />
  <div v-else ref="root">
    <div
      ref="plot"
      class="abele-chart-export-target"
      @contextmenu="exportMenu.context"
      @pointerdown.capture="exportMenu.down"
      @pointermove.capture="exportMenu.move"
      @pointerup.capture="exportMenu.cancel"
      @pointercancel.capture="exportMenu.cancel"
      @lostpointercapture.capture="exportMenu.cancel"
      @click.capture="exportMenu.click"
    >
      <Chart
        class="abele-chart-container"
        :style="{ height: `${physicsChartHeight(config)}px` }"
        :source="built.option"
        :render="draw"
        :created="rememberChart"
      />
    </div>
    <div class="abele-scene-controls">
      <Icon icon="copy" :tooltip="t('streamC.diagramExport.actions')" @click="exportMenu.open" />
    </div>
  </div>
</template>

<script setup lang="ts">
// An `abele-chart` code block: the kit chart drawn from the block's config, or what is wrong
// with the block in its place. The kit chart owns ECharts — waiting for a width, resizing,
// drawing again in the new colours when the theme changes, and disposing on unmount.
import { viewWindow } from '@/helpers/viewDocument'
import { physicsChartHeight } from '@/editor/physicsPlot'
import { t } from '@/i18n'
import { computed, ref } from 'vue'
import { renderChartSvg, type EChartsType } from '@/bases/echarts'
import Icon from '@/components/obsidian/Icon.vue'
import { drawingBackground, svgToPng } from '@/mermaid/diagramExport'
import { useDiagramMenu } from '@/mermaid/diagramMenu'
import Chart from '@/components/obsidian/Chart.vue'
import EmptyState from '@/components/obsidian/EmptyState.vue'
import { buildEchartsOption, type ChartConfig } from '@/editor/chartOption'

const props = defineProps<{
  config?: ChartConfig
  error?: string
  source?: string
  sourcePath?: string
}>()
const root = ref<HTMLElement>()
const plot = ref<HTMLElement>()
let liveChart: EChartsType | undefined
function rememberChart(chart: EChartsType) {
  liveChart = chart
  return () => {
    liveChart = undefined
  }
}
const exportMenu = useDiagramMenu(
  () => root.value,
  () => {
    const host = plot.value
    const size = { width: host?.clientWidth ?? 0, height: host?.clientHeight ?? 0 }
    const legends = (liveChart?.getOption()?.legend ?? []) as {
      selected?: Record<string, boolean>
    }[]
    const selections = legends.map(({ selected }) => ({ selected: { ...selected } }))
    let svg: string | undefined
    const markup = () => {
      if (!host) return ''
      svg ??= new (viewWindow(host).XMLSerializer)().serializeToString(
        renderChartSvg(host.ownerDocument.win.createDiv(), size.width, size.height, (chart) => {
          draw(chart, false)
          if (selections.length) chart.setOption({ legend: selections })
        })
      )
      return svg
    }
    const visible = Boolean(host && size.width && size.height)
    return {
      source: props.source ?? '',
      sourcePath: props.sourcePath ?? '',
      title: props.config?.title,
      svg: visible ? markup : undefined,
      image:
        host && visible
          ? () => svgToPng(markup(), size, drawingBackground(host), host.ownerDocument.win)
          : undefined,
    }
  }
)

const chartError = (e: unknown) =>
  t('screens.chart.error', { error: e instanceof Error ? e.message : String(e) })

const built = computed<{ option?: Record<string, unknown>; error?: string }>(() => {
  if (props.error || !props.config) return { error: props.error ?? t('screens.chart.noSeries') }
  try {
    return { option: buildEchartsOption(props.config) }
  } catch (e) {
    return { error: chartError(e) }
  }
})
const drawError = ref<string | null>(null)
const failure = computed(() => drawError.value ?? built.value.error ?? null)

function draw(chart: EChartsType, animation = true) {
  try {
    const config = props.config
    const option =
      config &&
      (config.aspect === 'equal' ||
        config.shade?.length ||
        config.panels?.some((panel) => panel.shade?.length))
        ? buildEchartsOption(config, chart.getWidth())
        : built.value.option
    chart.setOption(animation ? (option ?? {}) : { ...option, animation: false }, true)
  } catch (e) {
    if (!animation) throw e
    drawError.value = chartError(e)
  }
}
</script>
