import { buildPhysicsPlot, type PlotAxis, type PlotPanel } from './physicsPlot'
import { preprocessFormula, type Scalar } from './physicsExpression'
import Formula from 'fparser'
import { t } from '@/i18n'

const MAX_FORMULA_SAMPLES = 10000

/** What an `abele-chart` block says, and the ECharts option it is drawn with. */

export interface SeriesConfig {
  name?: string
  data?: Array<[string | number, number]> | number[]
  formula?: string
  parametric?: PlotAxis & { x: Scalar; y: Scalar }
  polar?: PlotAxis & { r: Scalar }
  type?: 'line' | 'bar' | 'scatter'
  smooth?: boolean
}

export interface ChartConfig {
  type?: 'line' | 'bar' | 'scatter' | 'pie'
  height?: number
  title?: string
  x?: [number, number, number?] | PlotAxis // [from, to, step?]
  xLabels?: string[]
  xAxis?: string
  yAxis?: string
  smooth?: boolean
  showDots?: boolean
  legend?: boolean
  precision?: number
  series?: SeriesConfig[]
  panels?: PlotPanel[]
  params?: Record<string, Scalar>
  y?: PlotAxis
  markers?: PlotPanel['markers']
  shade?: PlotPanel['shade']
  aspect?: 'equal'
}

function evaluateFormula(
  expr: string,
  from: number,
  to: number,
  step: number,
  budget: { remaining: number }
): Array<[number, number | null]> {
  const processed = preprocessFormula(expr)
  const formula = new Formula(processed)
  const points: Array<[number, number | null]> = []
  const mayHavePole = /\/|\btan\s*\(/.test(processed)
  let previous: { x: number; y: number } | undefined

  for (let x = from; step > 0 ? x <= to : x >= to; x += step) {
    // Count attempts, including undefined points and steps too small to advance a float.
    // Share the budget across series so adding formulas cannot multiply the work limit.
    if (budget.remaining-- <= 0)
      throw new Error(t('chart.sampleLimit', { limit: MAX_FORMULA_SAMPLES }))
    try {
      const y = formula.evaluate({ x })
      if (typeof y === 'number' && Number.isFinite(y)) {
        if (mayHavePole && previous && Math.sign(previous.y) * Math.sign(y) === -1) {
          const weight = Math.abs(y) / (Math.abs(previous.y) + Math.abs(y))
          const middle = previous.x * (1 - weight) + x * weight
          const midValue = formula.evaluate({ x: middle })
          if (
            !Number.isFinite(midValue) ||
            Math.abs(midValue) > 2 * Math.max(Math.abs(previous.y), Math.abs(y))
          ) {
            points.push([middle, null])
          }
        }
        previous = { x, y }
        points.push([Math.round(x * 1e10) / 1e10, y])
        continue
      }
    } catch {
      // An undefined result is a gap on the continuous axis.
    }
    points.push([Math.round(x * 1e10) / 1e10, null])
    previous = undefined
  }

  return points
}

export function buildEchartsOption(config: ChartConfig, width?: number): Record<string, any> {
  if (
    config.panels ||
    config.params ||
    config.y ||
    config.markers ||
    config.shade ||
    config.aspect ||
    (config.x && typeof config.x === 'object' && !Array.isArray(config.x)) ||
    config.series?.some((series) => series.parametric || series.polar)
  ) {
    return buildPhysicsPlot(config, width)
  }
  const series = config.series ?? []
  const chartType = config.type || 'line'
  const showLegend = config.legend !== false && series.length > 1

  // Determine if we're using formulas (continuous x) or data points (category x)
  const hasFormula = series.some((s) => s.formula)
  const xRange = (config.x || [0, 10]) as [number, number, number?]
  const step = xRange[2] ?? (xRange[1] - xRange[0]) / 200
  if (
    hasFormula &&
    (!Array.isArray(xRange) ||
      !Number.isFinite(xRange[0]) ||
      !Number.isFinite(xRange[1]) ||
      !Number.isFinite(step) ||
      step === 0 ||
      (xRange[0] < xRange[1] && step < 0) ||
      (xRange[0] > xRange[1] && step > 0))
  ) {
    throw new Error(t('chart.invalidRange'))
  }

  const seriesList: any[] = []
  const budget = { remaining: MAX_FORMULA_SAMPLES }

  for (const s of series) {
    const seriesType = s.type || chartType
    const name =
      s.name || (s.formula != null ? String(s.formula) : '') || `Series ${seriesList.length + 1}`

    if (s.formula) {
      const points = evaluateFormula(s.formula, xRange[0], xRange[1], step, budget)
      seriesList.push({
        name,
        type: seriesType === 'pie' ? 'line' : seriesType,
        data: points,
        smooth: s.smooth ?? config.smooth ?? seriesType === 'line',
        showSymbol: config.showDots ?? false,
        emphasis: { disabled: true },
      })
    } else if (s.data) {
      if (chartType === 'pie') {
        // Pie data: [{name, value}]
        const pieData = Array.isArray(s.data)
          ? s.data.map((d) => {
              if (Array.isArray(d)) return { name: String(d[0]), value: d[1] }
              return { name: String(d), value: d }
            })
          : []
        seriesList.push({
          name,
          type: 'pie',
          data: pieData,
          radius: ['35%', '65%'],
          emphasis: { disabled: true },
        })
      } else {
        seriesList.push({
          name,
          type: seriesType,
          data: s.data,
          smooth: s.smooth ?? config.smooth ?? false,
          showSymbol: config.showDots ?? true,
          emphasis: { disabled: true },
        })
      }
    }
  }

  const precision = config.precision ?? 2
  const fmt = (v: number) => (typeof v === 'number' ? v.toFixed(precision) : v)

  if (chartType === 'pie') {
    return {
      animation: false,
      tooltip: { trigger: 'item', valueFormatter: fmt },
      legend: showLegend ? { bottom: 0, type: 'scroll' } : undefined,
      series: seriesList,
    }
  }

  const xAxisConfig: any = hasFormula
    ? { type: 'value', name: config.xAxis }
    : config.xLabels
      ? { type: 'category', data: config.xLabels, name: config.xAxis }
      : { type: 'category', name: config.xAxis }

  return {
    animation: false,
    tooltip: { trigger: 'axis', valueFormatter: fmt },
    legend: showLegend ? { bottom: 0, type: 'scroll' } : undefined,
    title: config.title ? { text: config.title, left: 'center', top: 0 } : undefined,
    grid: {
      left: 12,
      right: 12,
      top: config.title ? 36 : 12,
      bottom: showLegend ? 40 : 24,
      containLabel: true,
    },
    xAxis: xAxisConfig,
    yAxis: { type: 'value', name: config.yAxis },
    series: seriesList,
  }
}
