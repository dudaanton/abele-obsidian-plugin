import { expect, it } from 'vitest'
import {
  countUses,
  isSelectValue,
  mergeSelectEdit,
  offer,
  optionOf,
  pick,
  selectFor,
  selectValues,
  unpick,
  type SelectOption,
  type SelectProperty,
} from '@/properties/select'

const property: SelectProperty = {
  key: 'stage',
  multiple: false,
  options: [
    { value: 'Ready', icon: 'check', color: 'green', description: 'Can begin' },
    { value: 'Waiting', description: 'Needs another step' },
  ],
}

it('matches configured keys and values without case, not by substrings', () => {
  expect(selectFor([property], ' STAGE ')).toBe(property)
  expect(selectFor([property], 'stages')).toBeNull()
  expect(selectFor(undefined, 'stage')).toBeNull()
  expect(optionOf(property, ' ready ')).toBe(property.options[0])
  expect(optionOf(property, 'old')).toBeNull()
})

it('offers options in order and searches descriptions, excluding held multiple values', () => {
  expect(offer(property, 'Ready', '')).toEqual(property.options)
  expect(offer(property, null, 'BEGIN')).toEqual([property.options[0]])
  expect(offer({ ...property, multiple: true }, ['ready'], '')).toEqual([property.options[1]])
})

it('writes names only and preserves unknown multiple values exactly as written', () => {
  const multi = { ...property, multiple: true }
  expect(pick(property, null, 'Ready')).toBe('Ready')
  expect(pick(multi, ['  legacy  ', 'Waiting'], 'Ready')).toEqual([
    '  legacy  ',
    'Waiting',
    'Ready',
  ])
  expect(pick(multi, ['ready'], 'Ready')).toEqual(['ready'])
  expect(unpick(multi, ['  legacy  ', 'Ready'], 'ready')).toEqual(['  legacy  '])
  expect(unpick(property, 'Ready', 'ready')).toBeNull()
  expect(selectValues('  legacy  ')).toEqual(['  legacy  '])
})

it('accepts only compatible values, leaving malformed data to the native widget', () => {
  for (const value of [null, undefined, '', 4, ['Ready', 3]])
    expect(isSelectValue(value)).toBe(true)
  for (const value of [false, {}, [null], ['Ready', {}]]) expect(isSelectValue(value)).toBe(false)
})

it('counts notes rather than repeated occurrences without modifying frontmatter', () => {
  const notes = [{ Stage: ['Ready', 'ready'] }, { stage: 'READY' }, { other: 'Ready' }, undefined]
  const before = JSON.stringify(notes)
  expect(countUses(() => notes, 'stage', 'Ready')).toBe(2)
  expect(JSON.stringify(notes)).toBe(before)
})

/** What the window does: the options as it opened, and the same ones as the person left them. */
const edit = (
  base: SelectProperty,
  change: (rows: { was?: SelectOption; now: SelectOption }[], draft: SelectProperty) => void,
  current: SelectProperty
) => {
  const draft = { ...base }
  const rows = base.options.map((o): { was?: SelectOption; now: SelectOption } => ({
    was: o,
    now: { ...o },
  }))
  change(rows, draft)
  const was = rows.map((r) => r.was)
  return mergeSelectEdit(base, { ...draft, options: rows.map((r) => r.now) }, was, current)
}
const stage = (...options: (string | SelectOption)[]): SelectProperty => ({
  key: 'stage',
  multiple: false,
  options: options.map((o) => (typeof o === 'string' ? { value: o } : o)),
})
const names = (p: SelectProperty) => p.options.map((o) => o.value)

it('leaves what arrived as it is where nothing was changed', () => {
  const current = { ...stage('Waiting', { value: 'Ready', color: 'red' }, 'Blocked'), key: 'Stage' }
  expect(edit(stage('Ready', 'Waiting', 'Gone'), () => undefined, current)).toEqual(current)
})

it('changes one field of an option and keeps the others that arrived', () => {
  const merged = edit(
    stage({ value: 'Ready', icon: 'check' }, 'Waiting'),
    (rows) => (rows[0].now = { ...rows[0].now, value: 'Complete ', description: 'Done' }),
    { ...stage({ value: 'Ready', icon: 'star', color: 'green' }, 'Waiting'), multiple: true }
  )
  expect(merged).toEqual({
    ...stage({ value: 'Complete', icon: 'star', color: 'green', description: 'Done' }, 'Waiting'),
    multiple: true,
  })
})

it('clears a field that was cleared, over a newer copy', () => {
  const merged = edit(
    stage({ value: 'Ready', color: 'green' }),
    (rows) => (rows[0].now.color = undefined),
    stage({ value: 'Ready', color: 'green', icon: 'star' })
  )
  expect(merged.options).toEqual([{ value: 'Ready', icon: 'star' }])
})

it('adds and removes only the options added and removed', () => {
  const merged = edit(
    stage('Ready', 'Waiting'),
    (rows) => {
      rows.shift()
      rows.push({ now: { value: 'Mine' } })
    },
    stage('Ready', 'Waiting', 'Theirs')
  )
  expect(names(merged)).toEqual(['Waiting', 'Mine', 'Theirs'])
})

it('keeps an option changed here though it was removed there, and drops an untouched one', () => {
  const merged = edit(
    stage('Ready', 'Waiting', 'Blocked'),
    (rows) => (rows[1].now.color = 'red'),
    stage('Blocked')
  )
  expect(merged.options).toEqual([{ value: 'Waiting', color: 'red' }, { value: 'Blocked' }])
})

it('makes one option of the same name given on both sides', () => {
  const added = edit(
    stage('Ready'),
    (rows) => rows.push({ now: { value: 'new', color: 'red' } }),
    stage('Ready', { value: 'New', icon: 'star' })
  )
  expect(added.options).toEqual([{ value: 'Ready' }, { value: 'new', icon: 'star', color: 'red' }])
  const renamed = edit(
    stage('Ready', 'Waiting'),
    (rows) => (rows[0].now.value = 'Complete'),
    stage('Ready', 'Waiting', 'Complete')
  )
  expect(names(renamed)).toEqual(['Complete', 'Waiting'])
  const both = edit(
    stage('Ready', 'Waiting'),
    (rows) => (rows[0].now.value = 'Complete'),
    stage({ value: 'Complete', color: 'green' }, 'Waiting')
  )
  expect(both.options).toEqual([{ value: 'Complete', color: 'green' }, { value: 'Waiting' }])
})

it('starts an option afresh when it was removed and added again', () => {
  const merged = edit(
    stage({ value: 'Ready', color: 'green' }, 'Waiting'),
    (rows) => {
      rows.shift()
      rows.push({ now: { value: 'Ready' } })
    },
    stage({ value: 'Ready', color: 'green' }, 'Waiting')
  )
  expect(merged.options).toEqual([{ value: 'Waiting' }, { value: 'Ready' }])
})

it('takes the order dragged here, or else the order that arrived', () => {
  const base = stage('A', 'B', 'C')
  const arrived = stage('C', 'X', 'A', 'B')
  expect(names(edit(base, (rows) => rows.reverse(), arrived))).toEqual(['C', 'X', 'B', 'A'])
  expect(names(edit(base, (rows) => (rows[0].now.icon = 'star'), arrived))).toEqual([
    'C',
    'X',
    'A',
    'B',
  ])
})

it('swaps two names without losing either option', () => {
  const base = stage({ value: 'A', color: 'red' }, { value: 'B', color: 'green' })
  const merged = edit(
    base,
    (rows) => {
      rows[0].now.value = 'B'
      rows[1].now.value = 'A'
    },
    base
  )
  expect(merged.options).toEqual([
    { value: 'B', color: 'red' },
    { value: 'A', color: 'green' },
  ])
})
