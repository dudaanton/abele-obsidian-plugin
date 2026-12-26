import { parseYaml } from 'obsidian'
import { createChartDocsTool } from '@/ai/tools/ChartDocsTool'
import { expect, it } from 'vitest'
import { buildEchartsOption } from '@/editor/chartOption'
import { chartLibrary } from '@/bases/echartsRuntime'

it.each([340, 390, 520, 1050])(
  'keeps rendered plot text rectangles apart at %i px',
  async (width) => {
    const docs = (await createChartDocsTool().execute('sample', {})).content[0].text
    const source = docs.split('## Physics plots')[1].match(/```yaml\n([\s\S]*?)\n```/)![1]
    const chart = chartLibrary().init(null, undefined, {
      renderer: 'svg',
      ssr: true,
      width,
      height: 480,
    })
    try {
      chart.setOption(buildEchartsOption(parseYaml(source), width))
      const wanted = /RL step response|First|time|constant|\(A\)|\(V\)|\(J\)|\(s\)|τ|U\/R/
      const labels = chart
        .getZr()
        .storage.getDisplayList()
        .flatMap((element) => {
          const style = element.style as { text?: string }
          if (!style.text || !wanted.test(style.text)) return []
          const rect = element.getBoundingRect().clone()
          if (element.transform) rect.applyTransform(element.transform)
          return [{ text: style.text, rect }]
        })
      expect(labels.length).toBeGreaterThanOrEqual(8)
      for (const [i, a] of labels.entries()) {
        for (const b of labels.slice(i + 1)) {
          expect(a.rect.intersect(b.rect), a.text + ' / ' + b.text).toBe(false)
        }
      }
    } finally {
      chart.dispose()
    }
  }
)

it('samples an RL response on a common time domain', () => {
  const option = buildEchartsOption({
    params: { tau: 'L / R', L: 0.2, R: 10, U: 12 },
    x: { variable: 't', min: 0, max: '5 * tau', samples: 401 },
    panels: [
      { series: [{ formula: 'U / R * (1 - exp(-t / tau))' }] },
      { series: [{ formula: 'U * exp(-t / tau)' }] },
      { series: [{ formula: 'L / 2 * (U / R * (1 - exp(-t / tau)))^2' }] },
    ],
  })
  expect(option.series[0].data[80][0]).toBeCloseTo(0.02)
  expect(option.series[0].data[80][1]).toBeCloseTo(0.7585, 4)
  expect(option.series[1].data[80][1]).toBeCloseTo(4.4146, 4)
  expect(option.series[0].data[400][1]).toBeCloseTo(1.2, 1)
  expect(option.series[2].data[400][1]).toBeCloseTo(0.144, 2)
})

it.each(['1 / t', 'tan(t)'])('breaks a line at an off-grid pole in %s', (formula) => {
  const x = formula.startsWith('tan')
    ? { variable: 't', min: 1.4, max: 1.8, samples: 2 }
    : { variable: 't', min: -0.2, max: 0.3, samples: 2 }
  const points = buildEchartsOption({ x, series: [{ formula }] }).series[0].data
  expect(points).toHaveLength(3)
  expect(points[1][1]).toBeNull()
})

it('preserves signed polar radii and samples logarithmic domains geometrically', () => {
  const rose = buildEchartsOption({
    aspect: 'equal',
    series: [{ polar: { r: '2 * cos(3 * theta)', samples: 5 } }],
  })
  expect(rose.series[0].data[2][0]).toBeCloseTo(2)
  const log = buildEchartsOption({
    x: { min: 10, max: 1000, scale: 'log', samples: 3 },
    y: { scale: 'log' },
    series: [{ formula: 'x - 20' }],
  })
  expect(log.series[0].data[0][1]).toBeNull()
  expect(log.series[0].data[1][0]).toBeCloseTo(100)
})

it('rejects cyclic parameters, property access and unlisted functions', () => {
  for (const params of [{ a: 'b', b: 'a' }, { a: 'pi.constructor' }, { a: 'random()' }]) {
    expect(() => buildEchartsOption({ params, series: [{ formula: 'x' }] })).toThrow()
  }
})

it('parses and builds every YAML example returned by chart_docs', async () => {
  const result = await createChartDocsTool().execute('sample', {})
  const text = result.content.map((block) => ('text' in block ? block.text : '')).join('')
  const examples = [...text.matchAll(/```yaml\n([\s\S]*?)\n```/g)]
  expect(examples.length).toBeGreaterThanOrEqual(10)
  for (const [, yaml] of examples) {
    expect(() =>
      buildEchartsOption(parseYaml(yaml) as Parameters<typeof buildEchartsOption>[0])
    ).not.toThrow()
  }
})

it('keeps closed parametric curves in sampling order at a narrow width', () => {
  const width = 390
  const chart = buildEchartsOption(
    {
      aspect: 'equal',
      xAxis: 'x (m)',
      yAxis: 'y (m)',
      series: [{ parametric: { x: 'cos(t)', y: 'sin(t)', samples: 5 } }],
    },
    width
  )
  const points = chart.series[0].data
  expect(points.map(([x, y]: [number, number]) => [Math.round(x), Math.round(y)])).toEqual([
    [1, 0],
    [0, 1],
    [-1, 0],
    [-0, -1],
    [1, -0],
  ])
  const [xAxis] = chart.xAxis
  const [yAxis] = chart.yAxis
  const [grid] = chart.grid
  expect((xAxis.max - xAxis.min) / (width - grid.left - grid.right)).toBeCloseTo(
    (yAxis.max - yAxis.min) / grid.height,
    10
  )
})

it('reserves separate panel titles and labels repeated markers only once', () => {
  const plot = buildEchartsOption({
    panels: [
      {
        yAxis: 'i (A)',
        series: [{ name: 'i(t)', formula: 'x' }],
        markers: [
          { x: 1, label: 'tau' },
          { y: 1, label: 'U/R' },
        ],
      },
      {
        yAxis: 'u (V)',
        series: [{ name: 'u(t)', formula: 'x' }],
        markers: [{ x: 1, label: 'tau' }],
      },
    ],
  })
  expect(plot.legend).toBeUndefined()
  expect(plot.yAxis[1].nameGap).toBeLessThan(
    plot.grid[1].top - plot.grid[0].top - plot.grid[0].height
  )
  expect(plot.series[0].markLine.data[1].label.position).not.toBe('middle')
  expect(plot.series[1].markLine.data[0].label.show).toBe(false)
})

it('uses line samples without symbols for formula series in the legend', () => {
  const plot = buildEchartsOption({
    params: { gain: 2 },
    series: [
      { name: 'Input', formula: 'x' },
      { name: 'Output', formula: 'gain * x' },
    ],
  })
  expect(plot.series.every((series: { showSymbol: boolean }) => !series.showSymbol)).toBe(true)
  expect(plot.legend.data.map((entry: { icon: string }) => entry.icon)).toEqual([
    'path://M0 3H24V5H0Z',
    'path://M0 3H24V5H0Z',
  ])
  expect(
    plot.legend.data.every((entry: { symbolKeepAspect: boolean }) => entry.symbolKeepAspect)
  ).toBe(true)
})

it('wraps a shaded caption to its visible range and keeps capital indices', () => {
  const plot = buildEchartsOption(
    {
      x: { min: 0, max: 10 },
      panels: [
        {
          yAxis: 'u_L (V)',
          series: [{ formula: 'x' }],
          shade: [{ from: 0, to: 2, label: 'First time constant' }],
        },
      ],
    },
    390
  )
  expect(plot.yAxis[0].name).toBe('u{sub|L} (V)')
  expect(plot.yAxis[0].nameTextStyle.rich.sub.fontSize).toBeLessThan(12)
  expect(plot.series[0].markArea.data[0][0].label).toMatchObject({
    position: 'insideTopLeft',
    overflow: 'break',
    width: expect.any(Number),
  })
  expect(plot.series[0].markArea.data[0][0].label.width).toBeLessThan(62)
})
