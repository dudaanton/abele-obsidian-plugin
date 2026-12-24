/**
 * Balances, currencies and the running month in an analysis: accounts are added up wherever a
 * group holds several, the other side of a correlation follows the same rules as the main one,
 * and a period that is not over yet is not taken for a whole one.
 */
import { describe, expect, it } from 'vitest'
import { analyzeTable } from '@/analytics/analyze'
import type { AnalyzeSpec } from '@/analytics/spec'
import type { Row, Table } from '@/analytics/table'

const none = async (): Promise<Table> => {
  throw new Error('no other source')
}

const balances = (rows: [string, string, number, string?][]): Table => ({
  columns: [
    { name: 'date', type: 'date' },
    { name: 'account', type: 'string' },
    { name: 'balance', type: 'money', scale: 2, level: true },
    { name: 'currency', type: 'string' },
  ],
  rows: rows.map(([date, account, balance, currency = 'EUR']) => ({
    date,
    account,
    balance: Math.round(balance * 100),
    currency,
  })),
  meta: {},
})

const amounts = (rows: [string, number, string?][]): Table => ({
  columns: [
    { name: 'date', type: 'date' },
    { name: 'amount', type: 'money', scale: 2 },
    { name: 'currency', type: 'string' },
  ],
  rows: rows.map(([date, amount, currency = 'EUR']) => ({
    date,
    amount: Math.round(amount * 100),
    currency,
  })),
  meta: {},
})

const steps = (values: number[]): Table => ({
  columns: [
    { name: 'date', type: 'date' },
    { name: 'steps', type: 'number' },
  ],
  rows: values.map((v, i): Row => ({ date: `2025-0${i + 1}-15`, steps: v })),
  meta: {},
})

type Group = { group: string; last: number }

describe('a balance total', () => {
  const accounts = balances([
    ['2025-01-01', 'Card', 100],
    ['2025-01-02', 'Card', 120.1],
    ['2025-01-01', 'Savings', 50.2],
    ['2025-01-01', 'Dollars', 90, 'USD'],
  ])

  it('adds the accounts of a currency up', async () => {
    const a = await analyzeTable(accounts, { by: 'currency', chart: true }, none)
    expect(a.groups).toEqual([
      expect.objectContaining({ group: 'EUR', last: 170.3 }),
      expect.objectContaining({ group: 'USD', last: 90 }),
    ])
    expect(a.chart).toContain('170.3')
  })

  it('does so when several currencies are kept apart without being asked for', async () => {
    const a = await analyzeTable(accounts, {}, none)
    expect((a.groups as Group[]).map((g) => [g.group, g.last])).toEqual([
      ['EUR', 170.3],
      ['USD', 90],
    ])
  })

  it('ranks the currencies by what they add up to', async () => {
    const t = balances([
      ['2025-01-01', 'One', 60],
      ['2025-01-01', 'Two', 60],
      ['2025-01-01', 'Dollars', 90, 'USD'],
    ])
    const a = await analyzeTable(t, { by: 'currency' }, none)
    expect((a.groups as Group[]).map((g) => g.group)).toEqual(['EUR', 'USD'])
  })

  it('adds up the accounts folded into "other", in the total and in the series', async () => {
    const t = balances([
      ['2025-01-01', 'Large', 500],
      ['2025-01-01', 'Small one', 20],
      ['2025-01-02', 'Small one', 30],
      ['2025-01-01', 'Small two', 5],
    ])
    const a = await analyzeTable(
      t,
      { by: 'account', limit: 2, period: 'day', analyses: ['series'] },
      none
    )
    expect(a.groups).toEqual([
      expect.objectContaining({ group: 'Large', last: 500 }),
      expect.objectContaining({ group: 'other (2)', last: 35 }),
    ])
    const other = (a.results as Record<string, { series: { value: number }[] }>)['other (2)']
    expect(other.series.map((p) => p.value)).toEqual([25, 35])
  })

  it('leaves one account alone as it was', async () => {
    const a = await analyzeTable(accounts, { by: 'account' }, none)
    expect((a.groups as Group[]).find((g) => g.group.startsWith('Card'))?.last).toBe(120.1)
  })
})

describe('correlating with a balance', () => {
  const ask = (other: Table, main: number[]) =>
    analyzeTable(
      steps(main),
      {
        period: 'month',
        analyses: [{ type: 'correlate', with: { source: 'other', value: 'balance' } }],
      },
      async () => other
    )

  it('takes the level at the end of each period, however often it was written', async () => {
    const constant = balances([
      ['2025-01-01', 'Card', 1000],
      ['2025-02-01', 'Card', 1000],
      ['2025-02-02', 'Card', 1000],
      ['2025-02-03', 'Card', 1000],
      ['2025-03-01', 'Card', 1000],
      ['2025-03-02', 'Card', 1000],
    ])
    const a = await ask(constant, [1, 3, 2])
    expect(a.correlate).toMatchObject({ r: null, n: 3 })
    expect((a.correlate as { hint: string }).hint).toContain('constant')
  })

  it('carries each account over its empty periods and adds the accounts up', async () => {
    // Together 100, 200 (Card carried), 250: exactly as the steps go.
    const two = balances([
      ['2025-01-01', 'Card', 60],
      ['2025-03-01', 'Card', 110],
      ['2025-01-01', 'Savings', 40],
      ['2025-02-01', 'Savings', 140],
      ['2025-03-31', 'Savings', 140],
    ])
    const a = await ask(two, [100, 200, 250])
    expect(a.correlate).toMatchObject({ r: 1, n: 3 })
  })
})

describe('correlating with money', () => {
  const spec = (over: object = {}): AnalyzeSpec => ({
    period: 'month',
    analyses: [{ type: 'correlate', with: { source: 'other', value: 'amount', ...over } }],
  })
  const mixed = amounts([
    ['2025-01-02', 10],
    ['2025-02-02', 20],
    ['2025-02-03', 3000, 'JPY'],
    ['2025-03-02', 30],
  ])

  it('asks for a currency instead of adding yen to euros', async () => {
    await expect(analyzeTable(steps([1, 2, 3]), spec(), async () => mixed)).rejects.toThrow(
      /EUR, JPY.*currency/
    )
  })

  it('answers for one currency, and where only the transactions are counted', async () => {
    const one = spec({ where: [{ column: 'currency', value: 'EUR' }] })
    expect((await analyzeTable(steps([1, 2, 3]), one, async () => mixed)).correlate).toMatchObject({
      r: 1,
      n: 3,
    })
    const count = spec({ agg: 'count' })
    expect(
      (await analyzeTable(steps([1, 2, 1]), count, async () => mixed)).correlate
    ).toMatchObject({ r: 1, n: 3 })
  })
})

describe('the period that is not over yet', () => {
  const months = amounts([
    ['2025-01-10', 100],
    ['2025-02-10', 100],
    ['2025-03-10', 100],
    ['2025-04-10', 100],
    ['2025-05-10', 100],
    ['2025-06-02', 10],
  ])
  const ask = (table: Table, spec: AnalyzeSpec, today: string) =>
    analyzeTable(table, { period: 'month', ...spec }, none, true, today)
  const both: AnalyzeSpec['analyses'] = [
    'trend',
    { type: 'forecast', method: 'linear', horizon: 2 },
  ]
  type Points = { points: { period: string; step: number; value: number }[] }

  it('is left out of the trend and the forecast, and said to be', async () => {
    const a = await ask(months, { analyses: both }, '2025-06-03')
    expect(a.trend).toMatchObject({ last: { value: 100 }, lastVsPreviousPct: 0 })
    // The same months as were asked for: the ones after the month that is running.
    expect((a.forecast as Points).points).toEqual([
      expect.objectContaining({ period: '2025-07', step: 1, value: 100 }),
      expect.objectContaining({ period: '2025-08', step: 2, value: 100 }),
    ])
    expect((a.warnings as string[]).join()).toContain('2025-06')
    // What was spent so far is still listed and still counted.
    expect((a.series as { value: number }[]).map((p) => p.value)).toEqual([
      100, 100, 100, 100, 100, 10,
    ])
  })

  it('takes the empty months up to a later end with it', async () => {
    const a = await ask(months, { analyses: both, to: '2025-08-31' }, '2025-06-03')
    expect(a.trend).toMatchObject({ last: { value: 100 } })
    expect((a.forecast as Points).points.map((p) => [p.period, p.value])).toEqual([
      ['2025-09', 100],
      ['2025-10', 100],
    ])
  })

  it('counts a month that is over, and says nothing', async () => {
    const a = await ask(months, { analyses: both }, '2025-07-01')
    expect(a.trend).toMatchObject({ last: { value: 10 } })
    expect(a.warnings).toBeUndefined()
  })

  it('counts the running month where too little is left without it, and says that', async () => {
    const few = amounts([
      ['2025-03-10', 100],
      ['2025-04-10', 90],
      ['2025-05-10', 80],
      ['2025-06-02', 10],
    ])
    const a = await ask(few, { analyses: ['forecast'] }, '2025-06-03')
    expect((a.forecast as Points).points).toHaveLength(3)
    expect((a.warnings as string[]).join()).toMatch(/2025-06.*too few/)
  })

  it('leaves an average and a balance as they were', async () => {
    const a = await ask(months, { agg: 'mean', analyses: ['trend'] }, '2025-06-03')
    expect(a.trend).toMatchObject({ last: { value: 10 } })
    expect(a.warnings).toBeUndefined()
  })

  // A hundred a day for ten days, a little so far today.
  const days = amounts([
    ...Array.from({ length: 10 }, (_, i): [string, number] => [
      `2025-07-${String(i + 1).padStart(2, '0')}`,
      100,
    ]),
    ['2025-07-11', 10],
  ])
  const ahead = (horizon?: number, method: 'linear' | 'moving-average' = 'linear') =>
    ask(
      days,
      { period: 'day', to: '2025-12-31', analyses: [{ type: 'forecast', method, horizon }] },
      '2025-07-11'
    )

  it('answers as many days as were asked for, however far ahead the range ends', async () => {
    for (const method of ['linear', 'moving-average'] as const) {
      const f = (await ahead(undefined, method)).forecast as Points & { horizon: number }
      expect(f.horizon).toBe(3)
      expect(f.points.map((p) => [p.period, p.step, p.value])).toEqual([
        ['2026-01-01', 1, 100],
        ['2026-01-02', 2, 100],
        ['2026-01-03', 3, 100],
      ])
    }
  })

  it('answers no more than the most a forecast gives, and no fewer', async () => {
    const f = (await ahead(500)).forecast as Points & { horizon: number }
    expect(f.horizon).toBe(120)
    expect(f.points).toHaveLength(120)
    expect(f.points[119]).toMatchObject({ period: '2026-04-30', step: 120 })
  })

  it('says the running month is counted where something is dated after it', async () => {
    const planned = amounts([
      ['2025-01-10', 100],
      ['2025-02-10', 100],
      ['2025-03-10', 100],
      ['2025-04-10', 100],
      ['2025-05-10', 100],
      ['2025-06-02', 10],
      ['2025-07-15', 40],
    ])
    const a = await ask(planned, { analyses: both }, '2025-06-03')
    expect(a.trend).toMatchObject({ last: { value: 40 } })
    const said = a.warnings as string[]
    expect(said).toHaveLength(2)
    expect(said[0]).toMatch(/2025-06 is not over yet, but the trend counts it/)
    expect(said[1]).toMatch(/2025-06 is not over yet, but the forecast counts it/)
    // An average so far is an average, and a list of the months draws no line through them.
    const mean = await ask(planned, { agg: 'mean', analyses: both }, '2025-06-03')
    expect(mean.warnings).toBeUndefined()
    const listed = await ask(planned, { analyses: ['series'] }, '2025-06-03')
    expect(listed.warnings).toBeUndefined()
  })
})

describe('the days asked for', () => {
  const asked = (value: string, table: Table) =>
    analyzeTable(
      steps([0, 1, 2, 3]),
      {
        period: 'month',
        from: '2025-02-01',
        to: '2025-04-30',
        analyses: [{ type: 'correlate', with: { source: {} as never, value } }],
      },
      async () => table
    )

  it('counts a balance written before them and not changed since', async () => {
    const range: AnalyzeSpec = { period: 'month', from: '2025-02-01', to: '2025-04-30' }
    const table = balances([
      ['2025-01-10', 'Card', 40],
      ['2025-01-20', 'Card', 100],
      ['2025-04-05', 'Card', 70],
      ['2025-02-05', 'Savings', 10],
      ['2025-03-05', 'Savings', 20],
      ['2025-04-05', 'Savings', 60],
    ])
    const a = await analyzeTable(table, { ...range, analyses: ['series'] }, none)
    expect((a.series as { value: number }[]).map((p) => p.value)).toEqual([110, 120, 130])
    // The totals go up evenly, as the steps do; without the card they would not.
    expect((await asked('balance', table)).correlate).toMatchObject({ n: 3, r: 1 })
  })

  it('refuses several currencies only where they are counted', async () => {
    const spent = amounts([
      ['2025-01-31', 900, 'JPY'],
      ['2025-02-10', 1],
      ['2025-03-10', 2],
      ['2025-04-10', 3],
      ['2025-05-01', 900, 'JPY'],
    ])
    expect((await asked('amount', spent)).correlate).toMatchObject({ n: 3, r: 1 })
    spent.rows.push({ date: '2025-04-30', amount: 100, currency: 'JPY' })
    await expect(asked('amount', spent)).rejects.toThrow(/2 currencies/)
    // A balance from before the days asked for is still a part of the sum.
    const held = balances([
      ['2025-01-10', 'Card', 100, 'JPY'],
      ['2025-02-10', 'Savings', 5],
    ])
    await expect(asked('balance', held)).rejects.toThrow(/2 currencies/)
  })
})
