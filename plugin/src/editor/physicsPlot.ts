import { t } from '@/i18n'
import type { ChartConfig, SeriesConfig } from './chartOption'
import { compileExpression, resolveParameters, type Scalar } from './physicsExpression'
import { parseMathLabel } from '@/math/labels'

export interface PlotAxis {
  variable?: string
  title?: string
  min?: Scalar
  max?: Scalar
  samples?: number
  scale?: 'linear' | 'log'
}

export interface PlotPanel {
  yAxis?: string
  y?: PlotAxis
  series: SeriesConfig[]
  markers?: Array<{ x?: Scalar; y?: Scalar; label?: string }>
  shade?: Array<{ from: Scalar; to: Scalar; label?: string }>
}

const scriptStyle = {
  sub: { fontSize: 9, verticalAlign: 'bottom' },
  super: { fontSize: 9, verticalAlign: 'top' },
}

type ShadedStart = {
  xAxis: number
  name?: string
  label?: {
    position: 'insideTopLeft'
    show: boolean
    fontSize: number
    lineHeight: number
    width: number
    height: number
    overflow: 'break'
    lineOverflow: 'truncate'
    rich: typeof scriptStyle
  }
}

function label(value?: string, rich = true) {
  return (
    value &&
    parseMathLabel(value)
      .map(({ script, text }) => (rich && script !== 'normal' ? `{${script}|${text}}` : text))
      .join('')
  )
}

export function buildPhysicsPlot(config: ChartConfig, width = 390) {
  const x = Array.isArray(config.x) ? undefined : config.x
  const params = resolveParameters(config.params)
  const names = Object.keys(params)
  const scalar = (expression: Scalar) => {
    const value = compileExpression(expression, names).evaluate(params)
    if (!Number.isFinite(value)) throw new Error('Use finite axis bounds, markers and ranges.')
    return value
  }
  const axis = (spec?: PlotAxis, fallback?: string) => {
    const min = spec?.min === undefined ? undefined : scalar(spec.min)
    const max = spec?.max === undefined ? undefined : scalar(spec.max)
    if (
      (min !== undefined && max !== undefined && min >= max) ||
      (spec?.scale === 'log' && ((min ?? 1) <= 0 || (max ?? 1) <= 0))
    ) {
      throw new Error('Use increasing axis bounds and positive bounds for a log axis.')
    }
    return {
      type: spec?.scale === 'log' ? 'log' : 'value',
      min,
      max,
      name: label(spec?.title ?? fallback),
    }
  }
  if (config.panels && config.series) throw new Error('Put series inside panels or at the root.')
  const panels = config.panels ?? [{ ...config, series: config.series }]
  if (!Array.isArray(panels) || panels.length < 1 || panels.length > 8) {
    throw new Error('Use between one and eight panels.')
  }
  const namedMarkers = new Set<string>()
  let omitted = 0
  let remaining = 50000
  let operations = 2000000
  const series = panels.flatMap((panel, index) => {
    if (!Array.isArray(panel.series) || !panel.series.length || panel.series.length > 16) {
      throw new Error('Use between one and sixteen series per panel.')
    }
    return panel.series.map((s, seriesIndex) => {
      const curve = s.parametric ?? s.polar
      const domain = curve ?? x
      const variable = domain?.variable ?? (s.polar ? 'theta' : s.parametric ? 't' : 'x')
      const bounds = axis(domain)
      const min = bounds.min ?? (Array.isArray(config.x) ? config.x[0] : 0)
      const max = bounds.max ?? (Array.isArray(config.x) ? config.x[1] : curve ? 2 * Math.PI : 10)
      if (bounds.type === 'log' && (min <= 0 || max <= 0)) {
        throw new Error('Set positive min and max for logarithmic sampling.')
      }
      const step = !curve && Array.isArray(config.x) ? config.x[2] : undefined
      const samples =
        domain?.samples ?? (step === undefined ? 201 : Math.floor((max - min) / step) + 1)
      const sources = s.parametric
        ? [s.parametric.x, s.parametric.y]
        : s.polar
          ? [s.polar.r]
          : s.formula
            ? [s.formula]
            : []
      let data: unknown = s.data
      if (sources.length) {
        if (
          !/^[A-Za-z_][A-Za-z_0-9]*$/.test(variable) ||
          [...names, 'pi', 'e'].includes(variable)
        ) {
          throw new Error('Use a variable name distinct from parameters and constants.')
        }
        remaining -= samples
        operations -=
          samples * 3 * sources.reduce<number>((cost, source) => cost + String(source).length, 0)
        if (!Number.isInteger(samples) || samples < 2 || remaining < 0 || operations < 0) {
          throw new Error('Reduce the sample counts or formula complexity.')
        }
        const compiled = sources.map((source) => compileExpression(source, [...names, variable]))
        const values = { ...params }
        const evaluate = (input: number): [number, number] => {
          values[variable] = input
          const a = compiled[0].evaluate(values)
          if (s.parametric) return [a, compiled[1].evaluate(values)]
          if (s.polar) return [a * Math.cos(input), a * Math.sin(input)]
          return [input, a]
        }
        const points: Array<[number, number | null]> = []
        let previous: { input: number; point: [number, number] } | undefined
        for (let i = 0; i < samples; i++) {
          const fraction = i / (samples - 1)
          const input =
            step !== undefined
              ? min + i * step
              : bounds.type === 'log'
                ? Math.exp(Math.log(min) * (1 - fraction) + Math.log(max) * fraction)
                : min * (1 - fraction) + max * fraction
          const point = evaluate(input)
          if (
            !curve &&
            previous &&
            x?.scale !== 'log' &&
            panel.y?.scale !== 'log' &&
            Math.sign(previous.point[1]) * Math.sign(point[1]) === -1
          ) {
            const weight = Math.abs(point[1]) / (Math.abs(previous.point[1]) + Math.abs(point[1]))
            const middle = previous.input * (1 - weight) + input * weight
            const midValue = evaluate(middle)[1]
            if (
              !Number.isFinite(midValue) ||
              Math.abs(midValue) > 2 * Math.max(Math.abs(previous.point[1]), Math.abs(point[1]))
            ) {
              points.push([middle, null])
            }
          }
          const outsideLogDomain =
            (x?.scale === 'log' && point[0] <= 0) || (panel.y?.scale === 'log' && point[1] <= 0)
          if (outsideLogDomain) omitted++
          const valid = point.every(Number.isFinite) && !outsideLogDomain
          points.push(valid ? point : [Number.isFinite(point[0]) ? point[0] : input, null])
          previous = { input, point }
        }
        data = points
      }
      return {
        type: s.type ?? config.type ?? 'line',
        name: label(s.name, false) ?? s.formula ?? `Series ${seriesIndex + 1}`,
        data,
        xAxisIndex: index,
        yAxisIndex: index,
        smooth: s.smooth ?? config.smooth ?? false,
        showSymbol: config.showDots ?? !sources.length,
        markLine:
          seriesIndex === 0 && panel.markers
            ? {
                symbol: 'none',
                data: panel.markers.map((marker) => {
                  if ((marker.x === undefined) === (marker.y === undefined)) {
                    throw new Error('Use exactly one of x or y for a marker.')
                  }
                  const horizontal = marker.x === undefined
                  const value = scalar(horizontal ? (marker.y ?? NaN) : marker.x)
                  const text = label(marker.label)
                  const key = JSON.stringify([horizontal, value, text])
                  const show = !!text && !namedMarkers.has(key)
                  if (show) namedMarkers.add(key)
                  const coordinate = horizontal ? 1 : 0
                  const domain = axis(horizontal ? panel.y : x)
                  let min = domain.min ?? Infinity
                  let max = domain.max ?? -Infinity
                  for (const point of Array.isArray(data) ? data : []) {
                    const one = Array.isArray(point)
                      ? point[coordinate]
                      : coordinate === 1
                        ? point
                        : undefined
                    if (typeof one !== 'number' || !Number.isFinite(one)) continue
                    if (domain.min === undefined) min = Math.min(min, one)
                    if (domain.max === undefined) max = Math.max(max, one)
                  }
                  const upper = value >= min / 2 + max / 2
                  return {
                    ...(horizontal ? { yAxis: value } : { xAxis: value }),
                    label: horizontal
                      ? {
                          show,
                          formatter: text,
                          rich: scriptStyle,
                          position: upper ? 'insideEndBottom' : 'insideEndTop',
                          distance: [12, 8],
                          rotate: 0,
                        }
                      : {
                          show,
                          formatter: text,
                          rich: scriptStyle,
                          position: 'insideMiddle',
                          align: upper ? 'right' : 'left',
                          padding: upper ? [0, 7, 0, 0] : [0, 0, 0, 7],
                          rotate: 0,
                        },
                  }
                }),
              }
            : undefined,
        markArea:
          seriesIndex === 0 && panel.shade
            ? {
                itemStyle: { opacity: 0.18 },
                data: panel.shade.map((range): [ShadedStart, { xAxis: number }] => [
                  { xAxis: scalar(range.from), name: label(range.label) },
                  { xAxis: scalar(range.to) },
                ]),
              }
            : undefined,
      }
    })
  })
  const title = label(config.title)
  const quantity = (name?: string) =>
    label(name, false)
      ?.replace(/\([^()]*\)\s*$/, '')
      .trim()
  const legendSeries = series.filter((item) => {
    const panel = panels[item.yAxisIndex]
    return (
      config.legend === true ||
      !config.panels ||
      panel.series.length !== 1 ||
      !panel.series[0].name ||
      quantity(panel.series[0].name) !== quantity(panel.y?.title ?? panel.yAxis ?? config.yAxis)
    )
  })
  const legend = config.legend !== false && series.length > 1 && legendSeries.length > 0
  const warning = omitted ? t('chart.logPointsOmitted', { count: omitted }) : undefined
  const top = warning ? 68 : title ? 52 : 26
  const bottom = legend ? 53 : 33
  const height = physicsChartHeight(config)
  const tickLabel = (value: number | string) =>
    typeof value === 'number' ? Number(value.toPrecision(4)).toString() : value
  const xAxes = panels.map((_, gridIndex) => ({
    ...axis(x, config.xAxis),
    ...(config.xLabels ? { type: 'category', data: config.xLabels } : {}),
    gridIndex,
    nameLocation: 'middle',
    nameGap: 25,
    name: gridIndex === panels.length - 1 ? label(x?.title ?? config.xAxis) : undefined,
    nameTextStyle: { rich: scriptStyle },
    axisLine: { onZero: false },
    axisLabel: {
      show: gridIndex === panels.length - 1,
      formatter: tickLabel,
      hideOverlap: true,
      showMinLabel: config.aspect === 'equal' && x?.min === undefined ? false : undefined,
      showMaxLabel: config.aspect === 'equal' && x?.max === undefined ? false : undefined,
    },
  }))
  const yAxes = panels.map((panel, gridIndex) => ({
    ...axis(panel.y, panel.yAxis ?? config.yAxis),
    gridIndex,
    nameGap: 13,
    nameTextStyle: { rich: scriptStyle },
    axisLine: { onZero: false },
    axisLabel: {
      formatter: tickLabel,
      showMinLabel: undefined as boolean | undefined,
      showMaxLabel: undefined as boolean | undefined,
    },
  }))
  const captions: string[] = []
  for (const item of series) {
    const domain = xAxes[item.xAxisIndex]
    const pixels = Math.max(1, width - (panels.length > 1 ? 56 : 60) - 24)
    const transform = domain.type === 'log' ? Math.log : (n: number) => n
    for (const [from, to] of item.markArea?.data ?? []) {
      if (!from.name) continue
      const min = domain.min ?? NaN
      const max = domain.max ?? NaN
      const low = Math.max(min, Math.min(from.xAxis, to.xAxis))
      const high = Math.min(max, Math.max(from.xAxis, to.xAxis))
      const span = (transform(high) - transform(low)) / (transform(max) - transform(min))
      const insideWidth = Math.floor(span * pixels) - 18
      const show = insideWidth >= 44
      if (!show) captions.push(from.name)
      from.label = {
        position: 'insideTopLeft',
        show,
        fontSize: insideWidth < 90 ? 10 : 12,
        lineHeight: 14,
        width: show ? insideWidth : 0,
        overflow: 'break',
        lineOverflow: 'truncate',
        height: 42,
        rich: scriptStyle,
      }
    }
  }
  const captionHeight = captions.length ? 18 * captions.length + 10 : 0
  const row = (height - top - bottom - captionHeight) / panels.length
  const grids = panels.map((_, index) => {
    const grid = {
      left: panels.length > 1 ? 56 : 60,
      right: 24,
      top: top + index * row,
      height: Math.max(16, row - 44),
      containLabel: false,
      outerBoundsMode: 'none',
    }
    const xAxis = xAxes[index]
    const yAxis = yAxes[index]
    if (config.aspect !== 'equal' || xAxis.type !== 'value' || yAxis.type !== 'value') return grid
    const low = [Infinity, Infinity]
    const high = [-Infinity, -Infinity]
    for (const item of series) {
      if (item.xAxisIndex !== index || !Array.isArray(item.data)) continue
      for (const point of item.data) {
        if (!Array.isArray(point)) continue
        for (const coordinate of [0, 1]) {
          const value = point[coordinate]
          if (!Number.isFinite(value)) continue
          low[coordinate] = Math.min(low[coordinate], value)
          high[coordinate] = Math.max(high[coordinate], value)
        }
      }
    }
    const pixels = [Math.max(1, width - grid.left - grid.right), Math.max(1, grid.height)]
    const bounds = [xAxis, yAxis].map((current, index) => {
      const min = current.min ?? low[index]
      const max = current.max ?? high[index]
      return Number.isFinite(max - min) ? [min, max] : [-1, 1]
    })
    const units = Math.max(...bounds.map(([min, max], i) => (max - min) / pixels[i])) || 1
    for (const [index, current] of [xAxis, yAxis].entries()) {
      const [min, max] = bounds[index]
      const padding = (pixels[index] * units - (max - min)) / 2
      current.min = min - padding
      current.max = max + padding
    }
    return { ...grid, containLabel: false, outerBoundsMode: 'none' }
  })
  for (const current of [...xAxes, ...yAxes]) {
    if (current.type === 'category') continue
    const span = (current.max ?? NaN) - (current.min ?? NaN)
    const power = Number.isFinite(span) && span > 0 ? 10 ** Math.floor(Math.log10(span / 5)) : 0
    const round = (value: number | undefined) => {
      if (value === undefined || (!power && current.type !== 'log')) return undefined
      const ratio = current.type === 'log' ? Math.log10(value) : value / power
      return Math.abs(ratio - Math.round(ratio)) < 1e-8
    }
    current.axisLabel.showMinLabel = round(current.min)
    current.axisLabel.showMaxLabel = round(current.max)
  }
  const legendLabels = new Map(
    series.map((item, index) => {
      const start = series.findIndex((entry) => entry.yAxisIndex === item.yAxisIndex)
      return [item.name, label(panels[item.yAxisIndex].series[index - start].name)]
    })
  )
  const heading =
    title || warning
      ? { text: title, subtext: warning, left: 'center', textStyle: { rich: scriptStyle } }
      : undefined
  return {
    animation: false,
    title: captions.length
      ? [
          ...(heading ? [heading] : []),
          {
            text: captions.join('\n'),
            left: 16,
            bottom: legend ? 26 : 0,
            textStyle: { rich: scriptStyle, fontSize: 11, lineHeight: 18 },
          },
        ]
      : heading,
    legend: legend
      ? {
          bottom: 0,
          type: 'scroll',
          formatter: (name: string) => legendLabels.get(name) ?? name,
          textStyle: { rich: scriptStyle },
          data: legendSeries.map(({ name, type, showSymbol }) => ({
            name,
            icon: type === 'line' && !showSymbol ? 'path://M0 3H24V5H0Z' : undefined,
            symbolKeepAspect: type === 'line' && !showSymbol ? true : undefined,
          })),
        }
      : undefined,
    tooltip: { trigger: 'axis' },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    dataZoom:
      panels.length > 1
        ? {
            type: 'inside',
            xAxisIndex: panels.map((_, index) => index),
            filterMode: 'none',
            zoomOnMouseWheel: 'ctrl',
            moveOnMouseMove: false,
            moveOnMouseWheel: false,
          }
        : undefined,
    grid: grids,
    xAxis: xAxes,
    yAxis: yAxes,
    series,
  }
}

export function physicsChartHeight(config?: ChartConfig) {
  const panels = config?.panels?.length ?? 0
  return panels > 1 ? Math.max(config?.height || 0, panels * 160) : config?.height || 300
}
