/**
 * Balances, currencies and the running month in an analysis: accounts are added up wherever a
 * group holds several, the other side of a correlation follows the same rules as the main one,
 * and a period that is not over yet is not taken for a whole one.
 */
import { describe, expect, it } from 'vitest'
import { analyzeTable } from '@/analytics/analyze'
import type { Table } from '@/analytics/table'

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
