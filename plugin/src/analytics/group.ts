/**
 * Everything asked of one group of rows: its series over periods and each analysis on it.
 */
import { anomalies } from './anomalies'
import type { ChartLine } from './chartSpec'
import { correlation } from './correlate'
import { forecast, type Forecast } from './forecast'
import { fromUnits, sumUnits, toUnits } from './money'
import {
  nextPeriod,
  periodKey,
  periodStart,
  resample,
  rolling,
  type Agg,
  type Fill,
  type Period,
  type PeriodValue,
} from './resample'
import { filterRows, pickColumn, type Analysis, type AnalyzeSpec, type SourceReader } from './spec'
import { describe as summarize } from './stats'
import type { Column, Row, Table } from './table'
import { seasonality, trend } from './trend'

const SEASON: Record<Period, number> = { day: 7, week: 52, month: 12, quarter: 4, year: 1 }
const MAX_ROWS_LISTED = 30

// ── series of one group ──

export interface Point {
  date: string | null
  value: number | null
  /** Money in units, for exact totals. */
  units: number | null
  row: Row
}

export interface Ctx {
  spec: AnalyzeSpec
  valueCol: Column
  dateCol: Column | null
  money: boolean
  scale: number
  period: Period | null
  agg: Agg
  fill: Fill
  weekStartsOnMonday: boolean
  /** For a level: the column that tells one account's balance from another's. */
  levelKey?: string
  /** `YYYY-MM-DD`: a period holding it, or after it, is not over yet. */
  today: string
}

/** The column that tells one account's balance from another's, for a level. */
export const levelKeyOf = (col: Column, table: Table): string | undefined =>
  col.level && table.columns.some((c) => c.name === 'account') ? 'account' : undefined

function exactSum(ctx: Ctx) {
  return ctx.money
    ? (vs: number[]) => fromUnits(sumUnits(vs.map((v) => toUnits(v, ctx.scale))), ctx.scale)
    : undefined
}

/** A level's points by the account they are of; one list when nothing tells accounts apart. */
function byLevel(points: Point[], ctx: Ctx): Point[][] {
  const key = ctx.valueCol.level ? ctx.levelKey : undefined
  if (!key) return [points]
  const byAccount = new Map<string, Point[]>()
  for (const p of points) {
    const k = String(p.row[key] ?? '')
    let list = byAccount.get(k)
    if (!list) byAccount.set(k, (list = []))
    list.push(p)
  }
  return [...byAccount.values()]
}

/**
 * One account's last balance before the days asked for: what it still held as they began. It is
 * no row of theirs, only what `previous` carries on until the next one.
 */
function openingOf(points: Point[], ctx: Ctx, from?: string): Point | null {
  if (!from || !ctx.valueCol.level || ctx.fill !== 'previous') return null
  if (ctx.agg === 'sum' || ctx.agg === 'count') return null
  return points.reduce<Point | null>((last, p) => {
    if (!p.date || p.date >= from || p.value === null) return last
    return last?.date && last.date > p.date ? last : p
  }, null)
}

/** The rows that decide the series: those of the days asked for, and the balances before them. */
function countedRows(points: Point[], ctx: Ctx): Row[] {
  const { from, to } = ctx.spec
  const within = points.filter((p) => p.date && !(from && p.date < from) && !(to && p.date > to))
  const opening = byLevel(points, ctx).map((account) => openingOf(account, ctx, from))
  return [...within, ...opening.filter((p) => !!p)].map((p) => p.row)
}

function seriesOf(points: Point[], ctx: Ctx, period: Period): PeriodValue[] {
  // Several balances in one group (net worth by hand, three accounts asked for at once): each
  // account's level per period, carried over its own gaps, then the accounts added up — not
  // whichever account's balance happened to come last.
  const accounts = byLevel(points, ctx)
  if (accounts.length > 1) {
    // Every account over the same range, so one that stopped changing is still counted.
    const dates = points
      .map((p) => p.date)
      .filter((d): d is string => !!d)
      .sort()
    const range = { from: ctx.spec.from ?? dates[0], to: ctx.spec.to ?? dates[dates.length - 1] }
    const each = accounts.map((pts) => plainSeries(pts, ctx, period, range))
    const periods = [...new Set(each.flatMap((s) => s.map((p) => p.period)))].sort()
    const add = exactSum(ctx) ?? ((vs: number[]) => vs.reduce((a, b) => a + b, 0))
    return periods.map((period) => {
      const found = each.map((s) => s.find((p) => p.period === period)).filter((p) => !!p)
      const values = found.map((p) => p.value).filter((v): v is number => v !== null)
      return {
        period,
        value: values.length ? add(values) : null,
        n: found.reduce((n, p) => n + p.n, 0),
      }
    })
  }
  return plainSeries(points, ctx, period)
}

function plainSeries(
  points: Point[],
  ctx: Ctx,
  period: Period,
  range: { from?: string; to?: string } = ctx.spec
): PeriodValue[] {
  return resample(
    points
      .filter((p): p is Point & { date: string } => !!p.date)
      .map((p) => ({ date: p.date, value: p.value })),
    {
      period,
      agg: ctx.agg,
      fill: ctx.fill,
      from: range.from,
      to: range.to,
      opening: openingOf(points, ctx, range.from)?.value,
      weekStartsOnMonday: ctx.weekStartsOnMonday,
      add: exactSum(ctx),
    }
  )
}

export function total(points: Point[], ctx: Ctx): number | null {
  const values = points.map((p) => p.value).filter((v): v is number => v !== null)
  if (ctx.agg === 'count') return points.length
  if (ctx.agg === 'sum' && ctx.money) {
    return fromUnits(
      sumUnits(points.map((p) => p.units).filter((u): u is number => u !== null)),
      ctx.scale
    )
  }
  if (ctx.agg === 'first' || ctx.agg === 'last') {
    // Several accounts' balances are added up, as their series is, not one of them picked.
    const accounts = byLevel(points, ctx)
    if (accounts.length > 1) {
      const each = accounts.map((pts) => edge(pts, ctx.agg)).filter((v): v is number => v !== null)
      const add = exactSum(ctx) ?? ((vs: number[]) => vs.reduce((a, b) => a + b, 0))
      return each.length ? add(each) : null
    }
  }
  const s = summarize(values)
  switch (ctx.agg) {
    case 'sum':
      return s.sum ?? 0
    case 'mean':
      return s.mean
    case 'median':
      return s.median
    case 'min':
      return s.min
    case 'max':
      return s.max
    case 'first':
    case 'last':
      return edge(points, ctx.agg)
  }
}

/** The first or the last value there is, in the order the rows came. */
function edge(points: Point[], agg: Agg): number | null {
  const values = points.map((p) => p.value).filter((v): v is number => v !== null)
  return (agg === 'first' ? values[0] : values[values.length - 1]) ?? null
}

/**
 * How many periods at the end of a series are not over yet: the one running today, and the empty
 * ones up to a later end of the range. A sum or a count so far, taken for a whole period's, reads
 * as a sharp drop. Periods ahead that hold something were put there on purpose and stay, and so
 * does everything when the value is an average or a level.
 */
function unfinished(series: PeriodValue[], ctx: Ctx, period: Period): number {
  if (ctx.agg !== 'sum' && ctx.agg !== 'count') return 0
  const now = periodKey(ctx.today, period, ctx.weekStartsOnMonday)
  let at = series.length - 1
  while (at >= 0 && series[at].period > now && series[at].n === 0) at--
  return at >= 0 && series[at].period === now ? series.length - at : 0
}

/** The running period where something dated after it keeps it in a sum or a count; else ''. */
function runningInside(series: PeriodValue[], ctx: Ctx, period: Period): string {
  if (ctx.agg !== 'sum' && ctx.agg !== 'count') return ''
  const now = periodKey(ctx.today, period, ctx.weekStartsOnMonday)
  return series.some((p) => p.period === now) ? now : ''
}

export async function analyseGroup(
  points: Point[],
  analyses: Analysis[],
  ctx: Ctx,
  table: Table,
  readOther: SourceReader,
  warnings: Set<string>
): Promise<{ result: Record<string, unknown>; series: PeriodValue[] | null; chart: ChartLine[] }> {
  const result: Record<string, unknown> = {}
  const chart: ChartLine[] = []
  const overTime = analyses.some((a) =>
    ['trend', 'forecast', 'rolling', 'correlate', 'series'].includes(a.type)
  )
  const period = ctx.period ?? (overTime ? (ctx.money ? 'month' : 'day') : null)
  if (period && !ctx.period) ctx.period = period
  const series = period ? seriesOf(points, ctx, period) : null
  const values = series ? series.map((p) => p.value) : points.map((p) => p.value)
  const open = series && period ? unfinished(series, ctx, period) : 0
  /** The series without the periods that are not over, for what fits a line through it. */
  const closed = series && open ? series.slice(0, -open) : series
  const running = series && open ? series[series.length - open].period : ''
  const inside = series && period && !open ? runningInside(series, ctx, period) : ''
  const leftOut = (what: string) =>
    warnings.add(
      `${running} is not over yet, so the ${what} leaves it out; the series still lists what it holds so far.`
    )
  const tooFew = (what: string) =>
    warnings.add(
      `${running} is not over yet, but the ${what} counts it as a whole one: there are too few periods without it.`
    )
  const datedAhead = (what: string) =>
    warnings.add(
      `${inside} is not over yet, but the ${what} counts it as a whole one, and so the periods after it: something is dated ahead. End the range before ${inside} (to) for whole periods only.`
    )

  for (const a of analyses) {
    switch (a.type) {
      case 'describe': {
        const s = summarize(values)
        // A money total is added up in units from the rows themselves, so it is exact whether
        // the values described are the rows or the period sums they make.
        if (ctx.money && (!series || ctx.agg === 'sum')) {
          const { from, to } = ctx.spec
          const inRange = (d: string | null) =>
            !series || (!!d && (!from || d >= from) && (!to || d <= to))
          s.sum = fromUnits(
            sumUnits(
              points
                .filter((p) => inRange(p.date))
                .map((p) => p.units)
                .filter((u): u is number => u !== null)
            ),
            ctx.scale
          )
        }
        result.describe = { ...s, over: series ? `${period} ${ctx.agg}s` : 'rows' }
        break
      }
      case 'series':
        break // added below whenever there is a series
      case 'rolling': {
        // overTime above always builds a series for rolling, trend and correlation.
        if (!series) throw new Error('Rolling analysis requires a time series')
        const w = a.window ?? 3
        const r = rolling(values, w, a.agg ?? 'mean')
        result.rolling = {
          window: w,
          values: series.map((p, i) => ({ period: p.period, value: r[i] })),
        }
        chart.push({
          name: `rolling ${a.agg ?? 'mean'} (${w})`,
          points: new Map(series.map((p, i) => [p.period, r[i]])),
        })
        break
      }
      case 'trend':
        if (!series) throw new Error('Trend analysis requires a time series')
        // Two periods are the least a line goes through.
        if (open && closed && closed.filter((p) => p.value !== null).length >= 2) {
          leftOut('trend')
          result.trend = trend(closed)
        } else {
          if (open) tooFew('trend')
          else if (inside) datedAhead('trend')
          result.trend = trend(series)
        }
        break
      case 'seasonality': {
        const by = a.by ?? (period === 'day' ? 'weekday' : 'month')
        const base = seriesOf(points, ctx, by === 'weekday' ? 'day' : 'month')
        result.seasonality = seasonality(
          base.map((p) => ({
            date: periodStart(p.period, by === 'weekday' ? 'day' : 'month'),
            value: p.value,
          })),
          by
        )
        break
      }
      case 'forecast': {
        const p = period ?? 'month'
        const s = series ?? seriesOf(points, ctx, p)
        const known = s.filter((x) => x.value !== null)
        if (known.length < s.length)
          warnings.add(
            'Some periods are empty; the forecast works around them, each value kept in its own period. Fill them (fill: "zero" or "previous") if empty means zero or unchanged.'
          )
        const horizon = a.horizon ?? 3
        const from = (part: PeriodValue[], skip = 0) =>
          forecast(
            part.map((x) => x.value),
            {
              method:
                a.method ?? (part.length >= 2 * SEASON[p] && SEASON[p] > 1 ? 'seasonal' : 'linear'),
              horizon,
              skip,
              window: a.window,
              season: a.season ?? SEASON[p],
            }
          )
        let f: Forecast
        if (open && closed) {
          try {
            // Counted from the last whole period, answered for the same ones that were asked for.
            f = from(closed, open)
            leftOut('forecast')
          } catch {
            // Too little is left without it: as before, rather than no forecast at all.
            f = from(s)
            tooFew('forecast')
          }
        } else {
          f = from(s)
          if (inside) datedAhead('forecast')
        }
        let key = s[s.length - 1]?.period
        const labelled = f.points.map((pt) => {
          key = key ? nextPeriod(key, p) : String(pt.step)
          return { period: key, ...pt }
        })
        result.forecast = { ...f, points: labelled }
        chart.push({ name: 'forecast', points: new Map(labelled.map((x) => [x.period, x.value])) })
        chart.push({ name: 'low 80%', points: new Map(labelled.map((x) => [x.period, x.lo80])) })
        chart.push({ name: 'high 80%', points: new Map(labelled.map((x) => [x.period, x.hi80])) })
        break
      }
      case 'anomalies': {
        const found = anomalies(values, { method: a.method, threshold: a.threshold })
        result.anomalies = {
          ...found,
          items: found.items
            .slice(0, MAX_ROWS_LISTED)
            .map((it) =>
              series
                ? { period: series[it.index].period, value: it.value, score: it.score }
                : { ...pickRow(points[it.index].row), value: it.value, score: it.score }
            ),
          ...(found.items.length > MAX_ROWS_LISTED
            ? { more: found.items.length - MAX_ROWS_LISTED }
            : {}),
        }
        break
      }
      case 'correlate': {
        if (!series || !period) throw new Error('Correlation analysis requires a time series')
        const w = a.with
        const other = w.source ? await readOther(w.source) : table
        const col = pickColumn(other, w.value, ['number', 'money'], 'the value to correlate with')
        const dcol = pickColumn(other, w.date, ['date'], 'the date')
        const otherMoney = col.type === 'money'
        // Of the same table, the other column is read from the rows this answer is about — the
        // question's filters and this group — not from the whole table.
        const rows = filterRows(other, w.where, w.source ? other.rows : points.map((p) => p.row))
        // Made into periods as the main value is: a balance by its level, not by adding up
        // however many times it was written.
        const scale = col.scale ?? 2
        const agg = w.agg ?? (col.level ? 'last' : otherMoney ? 'sum' : 'mean')
        const pts: Point[] = rows.map((row) => {
          const raw = row[col.name]
          const units = otherMoney && typeof raw === 'number' ? raw : null
          const value = typeof raw !== 'number' ? null : otherMoney ? fromUnits(raw, scale) : raw
          return { date: row[dcol.name] as string | null, value, units, row }
        })
        const otherCtx: Ctx = {
          ...ctx,
          valueCol: col,
          dateCol: dcol,
          money: otherMoney,
          scale,
          agg,
          fill: agg === 'sum' ? 'zero' : col.level && agg === 'last' ? 'previous' : 'none',
          levelKey: levelKeyOf(col, other),
        }
        const currencies =
          otherMoney && !col.currency && other.columns.some((c) => c.name === 'currency')
            ? [
                ...new Set(
                  countedRows(pts, otherCtx)
                    .filter((r) => r[col.name] !== null)
                    .map((r) => String(r.currency || '?'))
                ),
              ]
            : []
        // Counting them adds nothing together; anything else would make yen into euros.
        if (currencies.length > 1 && agg !== 'count')
          throw new Error(
            `"${w.value}" to correlate with is in ${currencies.length} currencies (${currencies.join(', ')}), which are never added together. Give its source a currency to convert them into one, or pick one with where.`
          )
        const ys = seriesOf(pts, otherCtx, period)
        const byKey = new Map(ys.map((p) => [p.period, p.value]))
        const x = series.map((p) => p.value)
        const y = series.map((p) => byKey.get(p.period) ?? null)
        result.correlate = {
          with: w.value,
          period,
          ...correlation(x, y, { method: a.method, detrend: a.detrend }),
        }
        break
      }
    }
  }
  return { result, series, chart }
}

/** A row as it is shown beside an anomaly: date, the text columns, the file. */
function pickRow(row: Row): Row {
  const out: Row = {}
  for (const [k, v] of Object.entries(row)) {
    if (k === 'amount' || k === 'balance') continue
    if (v !== null && v !== '' && !(Array.isArray(v) && !v.length)) out[k] = v
  }
  return out
}
